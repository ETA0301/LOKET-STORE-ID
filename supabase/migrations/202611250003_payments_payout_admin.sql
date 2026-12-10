-- ETATIX production foundation: Midtrans Snap metadata, organizer finance,
-- platform settings, audit trail, and idempotent payment state transitions.
-- Apply after migrations 001 and 002 on the new Supabase project.

alter table public.etx_payments
  add column if not exists snap_token text,
  add column if not exists redirect_url text,
  add column if not exists provider_transaction_id text,
  add column if not exists payment_type text;

create index if not exists etx_payments_provider_tx_idx
  on public.etx_payments(provider, provider_transaction_id);

create table if not exists public.etx_platform_settings (
  setting_key text primary key,
  setting_value jsonb not null,
  updated_by uuid references public.etx_profiles(id),
  updated_at timestamptz not null default now()
);

create table if not exists public.etx_organizer_ledger (
  id uuid primary key default gen_random_uuid(),
  organizer_id uuid not null references public.etx_organizers(id) on delete restrict,
  order_id uuid references public.etx_orders(id) on delete restrict,
  entry_type text not null check (entry_type in ('ticket_sale','platform_fee','refund','payout','adjustment')),
  direction text not null check (direction in ('credit','debit')),
  amount numeric(14,2) not null check (amount > 0),
  currency char(3) not null default 'IDR',
  description text,
  created_at timestamptz not null default now()
);
create index if not exists etx_ledger_organizer_idx
  on public.etx_organizer_ledger(organizer_id, created_at desc);
create unique index if not exists etx_ledger_order_type_unique
  on public.etx_organizer_ledger(order_id, entry_type) where order_id is not null;

create table if not exists public.etx_payout_requests (
  id uuid primary key default gen_random_uuid(),
  organizer_id uuid not null references public.etx_organizers(id) on delete restrict,
  requested_by uuid not null references public.etx_profiles(id),
  amount numeric(14,2) not null check (amount > 0),
  currency char(3) not null default 'IDR',
  bank_name text not null,
  account_name text not null,
  account_number_encrypted text,
  status text not null default 'requested' check (status in ('requested','approved','processing','paid','rejected','cancelled')),
  admin_note text,
  external_reference text,
  reviewed_by uuid references public.etx_profiles(id),
  reviewed_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists etx_payout_organizer_idx
  on public.etx_payout_requests(organizer_id, created_at desc);

create table if not exists public.etx_audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references public.etx_profiles(id),
  action text not null,
  entity_type text not null,
  entity_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists etx_audit_created_idx on public.etx_audit_logs(created_at desc);

alter table public.etx_platform_settings enable row level security;
alter table public.etx_organizer_ledger enable row level security;
alter table public.etx_payout_requests enable row level security;
alter table public.etx_audit_logs enable row level security;

-- Organizer owners/managers can read their own finance ledger.
create policy etx_ledger_member_read on public.etx_organizer_ledger
for select to authenticated using (
  exists (select 1 from public.etx_organizer_members m
          where m.organizer_id = etx_organizer_ledger.organizer_id
            and m.user_id = auth.uid()
            and m.member_role in ('owner','manager'))
);
create policy etx_payout_member_read on public.etx_payout_requests
for select to authenticated using (
  exists (select 1 from public.etx_organizer_members m
          where m.organizer_id = etx_payout_requests.organizer_id
            and m.user_id = auth.uid()
            and m.member_role in ('owner','manager'))
);
-- Payout requests are created through a trusted RPC/server workflow, not direct browser writes.
create policy etx_platform_settings_admin_read on public.etx_platform_settings
for select to authenticated using (
  exists (select 1 from public.etx_profiles p where p.id=auth.uid() and p.platform_role='admin')
);
create policy etx_audit_admin_read on public.etx_audit_logs
for select to authenticated using (
  exists (select 1 from public.etx_profiles p where p.id=auth.uid() and p.platform_role='admin')
);

grant select on public.etx_organizer_ledger, public.etx_payout_requests,
  public.etx_platform_settings, public.etx_audit_logs to authenticated;

-- Idempotent order settlement. A pending payment row is updated rather than
-- inserting a second row (the provider reference is unique).
create or replace function public.etx_mark_order_paid(
  p_order_id uuid, p_provider text, p_provider_reference text, p_payload jsonb
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_order public.etx_orders%rowtype; v_item record; v_org uuid;
begin
  select * into v_order from public.etx_orders where id=p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if v_order.status='paid' then return true; end if;
  if v_order.status <> 'pending' or v_order.expires_at < now() then raise exception 'ORDER_NOT_PAYABLE'; end if;

  update public.etx_orders set status='paid', paid_at=now(), updated_at=now() where id=p_order_id;
  update public.etx_payments
    set status='settlement', provider_reference=coalesce(provider_reference,p_provider_reference),
        raw_response=coalesce(p_payload,'{}'::jsonb), paid_at=now(), updated_at=now()
    where order_id=p_order_id and provider=p_provider;
  if not found then
    insert into public.etx_payments(order_id,provider,provider_reference,amount,status,raw_response,paid_at)
    values(p_order_id,p_provider,p_provider_reference,v_order.total_amount,'settlement',coalesce(p_payload,'{}'::jsonb),now());
  end if;

  select organizer_id into v_org from public.etx_events where id=v_order.event_id;
  for v_item in select * from public.etx_order_items where order_id=p_order_id loop
    update public.etx_ticket_types
      set quantity_reserved=greatest(0,quantity_reserved-v_item.quantity),
          quantity_sold=quantity_sold+v_item.quantity, updated_at=now()
      where id=v_item.ticket_type_id;
    insert into public.etx_issued_tickets(order_item_id,event_id,ticket_type_id,owner_id)
      select v_item.id,v_order.event_id,v_item.ticket_type_id,v_order.buyer_id
      from generate_series(1,v_item.quantity);
  end loop;
  if v_org is not null and v_order.subtotal > 0 then
    insert into public.etx_organizer_ledger(organizer_id,order_id,entry_type,direction,amount,currency,description)
    values(v_org,p_order_id,'ticket_sale','credit',v_order.subtotal,v_order.currency,'Penjualan tiket '||v_order.order_number)
    on conflict do nothing;
  end if;
  insert into public.etx_audit_logs(actor_id,action,entity_type,entity_id,metadata)
  values(null,'payment.settled','order',p_order_id::text,jsonb_build_object('provider',p_provider,'reference',p_provider_reference));
  return true;
end; $$;
revoke all on function public.etx_mark_order_paid(uuid,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.etx_mark_order_paid(uuid,text,text,jsonb) to service_role;

create or replace function public.etx_update_order_payment_status(
  p_order_id uuid, p_status public.etx_payment_status, p_payload jsonb default '{}'::jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare v_order public.etx_orders%rowtype; v_item record;
begin
  select * into v_order from public.etx_orders where id=p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if v_order.status='paid' then return; end if;
  update public.etx_payments set status=p_status,raw_response=coalesce(p_payload,'{}'::jsonb),updated_at=now()
    where order_id=p_order_id and provider='midtrans';
  if p_status in ('expired','failed') and v_order.status='pending' then
    update public.etx_orders set status='expired',updated_at=now() where id=p_order_id;
    for v_item in select ticket_type_id,quantity from public.etx_order_items where order_id=p_order_id loop
      update public.etx_ticket_types set quantity_reserved=greatest(0,quantity_reserved-v_item.quantity),updated_at=now()
      where id=v_item.ticket_type_id;
    end loop;
  end if;
end; $$;
revoke all on function public.etx_update_order_payment_status(uuid,public.etx_payment_status,jsonb) from public, anon, authenticated;
grant execute on function public.etx_update_order_payment_status(uuid,public.etx_payment_status,jsonb) to service_role;

-- First admin bootstrap must be performed by the project owner using SQL Editor
-- after the first user registers. Never expose service_role in client code.
