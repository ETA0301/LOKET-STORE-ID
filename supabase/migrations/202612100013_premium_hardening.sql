-- LOKET STORE migration 013 — Premium hardening.
-- Restores race-condition-tolerant settlement that migration 011 inadvertently removed,
-- introduces an explicit 'archived' event status, and tightens RLS for archived events.
--
-- Safe to apply after migrations 001–012 on an existing project. All statements are
-- idempotent (CREATE OR REPLACE / IF NOT EXISTS / DO blocks).

-- 1. Add 'archived' to the event status CHECK constraint -----------------
-- Previously migration 012 reused 'cancelled' for archived events, which conflated
-- organizer-cancelled events with admin-archived ones and broke reporting semantics.
do $$
declare
  v_existing text;
begin
  select pg_get_constraintdef(oid) into v_existing
  from pg_constraint
  where conrelid = 'public.etx_events'::regclass and contype = 'c' and conname = 'etx_events_status_check';
  if v_existing is null or v_existing not ilike '%archived%' then
    alter table public.etx_events drop constraint if exists etx_events_status_check;
    alter table public.etx_events add constraint etx_events_status_check
      check (status in ('draft','pending_review','published','rejected','cancelled','completed','archived'));
  end if;
end;
$$;

-- Backfill: previously archived events were stored as 'cancelled' by migration 012.
-- Migrate them to 'archived' so the new status is used consistently.
update public.etx_events
set status = 'archived', updated_at = now()
where status = 'cancelled'
  and exists (
    select 1 from public.etx_audit_logs a
    where a.entity_type = 'event'
      and a.entity_id = public.etx_events.id::text
      and a.action = 'event.archived'
  );

-- 2. Update etx_admin_remove_event to use the explicit 'archived' status -------------
create or replace function public.etx_admin_remove_event(p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.etx_events%rowtype;
  v_has_history boolean;
begin
  if auth.uid() is null or not exists (
    select 1 from public.etx_profiles p
    where p.id = auth.uid() and p.platform_role = 'admin'
  ) then
    raise exception 'not authorized';
  end if;

  select * into v_event
  from public.etx_events
  where id = p_event_id
  for update;
  if not found then raise exception 'event not found'; end if;

  select (
    exists (select 1 from public.etx_orders o where o.event_id = p_event_id)
    or exists (select 1 from public.etx_issued_tickets t where t.event_id = p_event_id)
  ) into v_has_history;

  if v_has_history then
    update public.etx_events
    set status = 'archived', updated_at = now()
    where id = p_event_id;

    update public.etx_ticket_types
    set is_active = false, updated_at = now()
    where event_id = p_event_id;

    insert into public.etx_audit_logs(actor_id, action, entity_type, entity_id, metadata)
    values (auth.uid(), 'event.archived', 'event', p_event_id::text,
            jsonb_build_object('previous_status', v_event.status, 'reason', 'transaction_history'));
    return jsonb_build_object('action', 'archived');
  end if;

  delete from public.etx_events where id = p_event_id;
  insert into public.etx_audit_logs(actor_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'event.deleted', 'event', p_event_id::text,
          jsonb_build_object('previous_status', v_event.status));
  return jsonb_build_object('action', 'deleted');
end;
$$;

revoke all on function public.etx_admin_remove_event(uuid) from public, anon;
grant execute on function public.etx_admin_remove_event(uuid) to authenticated;

-- 3. Race-condition-tolerant settlement (restored from migration 006) -------------
-- Migration 011 dropped the 'expired' branch that re-reserves stock when Midtrans
-- confirms a payment seconds after the local 15-minute expiry job released the stock.
-- Without this, a customer who paid on time could lose their tickets because the
-- webhook arrived a few seconds late.
create or replace function public.etx_mark_order_paid(
  p_order_id uuid, p_provider text, p_provider_reference text, p_payload jsonb
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_order public.etx_orders%rowtype;
  v_item record;
  v_org uuid;
begin
  select * into v_order from public.etx_orders where id = p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if v_order.status = 'paid' then return true; end if;

  if v_order.status = 'expired' then
    -- Midtrans confirmed after the expiry job released the reservation.
    -- Re-reserve each item; if any category is now sold out, the order cannot be
    -- settled and must be refunded manually (raise ORDER_NOT_PAYABLE).
    for v_item in select * from public.etx_order_items where order_id = p_order_id loop
      update public.etx_ticket_types
        set quantity_reserved = quantity_reserved + v_item.quantity, updated_at = now()
        where id = v_item.ticket_type_id
          and quantity_total - quantity_reserved - quantity_sold >= v_item.quantity;
      if not found then raise exception 'ORDER_NOT_PAYABLE'; end if;
    end loop;
  elsif v_order.status <> 'pending' then
    raise exception 'ORDER_NOT_PAYABLE';
  end if;

  update public.etx_orders set status = 'paid', paid_at = now(), updated_at = now() where id = p_order_id;
  update public.etx_payments
    set status = 'settlement',
        provider_reference = coalesce(provider_reference, p_provider_reference),
        raw_response = coalesce(p_payload, '{}'::jsonb),
        paid_at = now(), updated_at = now()
    where order_id = p_order_id and provider = p_provider;
  if not found then
    insert into public.etx_payments(order_id, provider, provider_reference, amount, status, raw_response, paid_at)
    values (p_order_id, p_provider, p_provider_reference, v_order.total_amount, 'settlement', coalesce(p_payload, '{}'::jsonb), now());
  end if;

  select organizer_id into v_org from public.etx_events where id = v_order.event_id;
  for v_item in select * from public.etx_order_items where order_id = p_order_id loop
    update public.etx_ticket_types
      set quantity_reserved = greatest(0, quantity_reserved - v_item.quantity),
          quantity_sold = quantity_sold + v_item.quantity, updated_at = now()
      where id = v_item.ticket_type_id;
    insert into public.etx_issued_tickets(order_item_id, event_id, ticket_type_id, owner_id)
      select v_item.id, v_order.event_id, v_item.ticket_type_id, v_order.buyer_id
      from generate_series(1, v_item.quantity);
  end loop;
  if v_org is not null and v_order.subtotal > 0 then
    insert into public.etx_organizer_ledger(organizer_id, order_id, entry_type, direction, amount, currency, description)
    values (v_org, p_order_id, 'ticket_sale', 'credit', v_order.subtotal, v_order.currency, 'Penjualan tiket ' || v_order.order_number)
    on conflict do nothing;
  end if;
  insert into public.etx_audit_logs(actor_id, action, entity_type, entity_id, metadata)
  values (null, 'payment.settled', 'order', p_order_id::text,
          jsonb_build_object('provider', p_provider, 'reference', p_provider_reference,
                             'buyer_type', case when v_order.buyer_id is null then 'guest' else 'account' end));
  return true;
end;
$$;
revoke all on function public.etx_mark_order_paid(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.etx_mark_order_paid(uuid, text, text, jsonb) to service_role;

-- 4. Indexes for common storefront / admin queries -----------------------
create index if not exists etx_events_status_start_idx on public.etx_events(status, start_at);
create index if not exists etx_orders_status_expires_idx on public.etx_orders(status, expires_at);
create index if not exists etx_issued_tickets_event_status_idx on public.etx_issued_tickets(event_id, status);
create index if not exists etx_ticket_types_active_event_idx on public.etx_ticket_types(is_active, event_id);

-- 5. Archived events must never appear in the public catalog --------------
-- The existing event_public_read policy already filters status='published', but we
-- add a defensive policy for ticket types so archived events' categories cannot be
-- enumerated by anonymous users even if is_active is somehow flipped back.
drop policy if exists etx_ticket_type_archived_guard on public.etx_ticket_types;
create policy etx_ticket_type_archived_guard on public.etx_ticket_types
for select to anon, authenticated using (
  is_active = true
  and exists (
    select 1 from public.etx_events e
    where e.id = etx_ticket_types.event_id
      and e.status = 'published'
  )
);

-- 6. Guard: archived events cannot be flipped back to published by an organizer -----
-- Only Super Admin may unarchive (the admin policy allows all status transitions for admins).
drop policy if exists etx_event_member_update on public.etx_events;
create policy etx_event_member_update on public.etx_events
for update to authenticated
using (
  exists (
    select 1 from public.etx_organizer_members m
    where m.organizer_id = etx_events.organizer_id
      and m.user_id = auth.uid()
      and m.member_role in ('owner','manager')
  )
)
with check (
  status in ('draft','pending_review','cancelled','completed')
  and exists (
    select 1 from public.etx_organizer_members m
    where m.organizer_id = etx_events.organizer_id
      and m.user_id = auth.uid()
      and m.member_role in ('owner','manager')
  )
);
