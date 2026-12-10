-- ETATIX migration 006 — melengkapi alur event dan memperbaiki celah migration 001–005.
-- Aman dijalankan setelah migration 001–005 (idempotent: create or replace / if not exists).
--
-- Isi:
--   1. GRANT yang hilang: tanpa ini organizer TIDAK bisa membuat event / kategori tiket
--      (RLS policy sudah ada, tetapi hak tabel untuk role `authenticated` belum diberikan).
--   2. Moderasi event oleh admin (daftar pending + setujui/tolak) — sebelumnya tidak ada jalur publish.
--   3. Perbaikan settlement: pembayaran yang dikonfirmasi Midtrans beberapa detik setelah
--      batas waktu lokal tidak lagi ditolak (tiket tetap terbit bila stok masih tersedia).
--   4. Penjadwalan otomatis pelepasan stok pesanan kedaluwarsa (pg_cron, bila tersedia).

-- 1. Hak tabel (column-level agar kolom sensitif tidak bisa diubah dari browser) -----------------
grant insert (organizer_id, title, slug, description, category, venue_name, address, city,
              start_at, end_at, cover_image_url, status)
  on public.etx_events to authenticated;
grant update (title, slug, description, category, venue_name, address, city,
              start_at, end_at, cover_image_url, status, updated_at)
  on public.etx_events to authenticated;

grant insert (event_id, name, description, price, currency, quantity_total,
              sales_start_at, sales_end_at, is_active)
  on public.etx_ticket_types to authenticated;
grant update (name, description, price, quantity_total, sales_start_at, sales_end_at, is_active, updated_at)
  on public.etx_ticket_types to authenticated;

-- Pengajuan organizer: hanya kolom isian yang boleh diisi pemohon (bukan reviewed_by/reviewed_at).
revoke insert on public.etx_organizer_applications from authenticated;
grant insert (user_id, organization_name, contact_email, description, status)
  on public.etx_organizer_applications to authenticated;

-- 2. Moderasi event oleh admin -------------------------------------------------------------------
create or replace function public.etx_admin_list_pending_events()
returns table (
  id uuid, title text, slug text, city text, start_at timestamptz,
  organizer_name text, active_ticket_types integer, created_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin') then
    raise exception 'not authorized';
  end if;
  return query
    select e.id, e.title, e.slug, e.city, e.start_at, o.name,
           (select count(*)::integer from public.etx_ticket_types t where t.event_id = e.id and t.is_active),
           e.created_at
    from public.etx_events e
    join public.etx_organizers o on o.id = e.organizer_id
    where e.status = 'pending_review'
    order by e.created_at asc;
end;
$$;
revoke all on function public.etx_admin_list_pending_events() from public, anon;
grant execute on function public.etx_admin_list_pending_events() to authenticated;

create or replace function public.etx_admin_review_event(p_event_id uuid, p_decision text)
returns void
language plpgsql security definer set search_path = '' as $$
declare v_event public.etx_events%rowtype;
begin
  if not exists (select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin') then
    raise exception 'not authorized';
  end if;
  if p_decision is null or p_decision not in ('approved','rejected') then
    raise exception 'invalid decision';
  end if;
  select * into v_event from public.etx_events where id = p_event_id and status = 'pending_review' for update;
  if not found then raise exception 'event not found or not pending review'; end if;

  if p_decision = 'approved' then
    if not exists (select 1 from public.etx_organizers o where o.id = v_event.organizer_id and o.verification_status = 'verified') then
      raise exception 'organizer is not verified';
    end if;
    if not exists (select 1 from public.etx_ticket_types t where t.event_id = v_event.id and t.is_active) then
      raise exception 'event has no active ticket types';
    end if;
    update public.etx_events set status = 'published', published_at = now(), updated_at = now() where id = v_event.id;
  else
    update public.etx_events set status = 'rejected', updated_at = now() where id = v_event.id;
  end if;

  insert into public.etx_audit_logs(actor_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'event.' || p_decision, 'event', v_event.id::text, jsonb_build_object('slug', v_event.slug));
end;
$$;
revoke all on function public.etx_admin_review_event(uuid, text) from public, anon;
grant execute on function public.etx_admin_review_event(uuid, text) to authenticated;

-- 3. Settlement yang tahan terhadap race di batas kedaluwarsa -------------------------------------
create or replace function public.etx_mark_order_paid(
  p_order_id uuid, p_provider text, p_provider_reference text, p_payload jsonb
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_order public.etx_orders%rowtype; v_item record; v_org uuid;
begin
  select * into v_order from public.etx_orders where id = p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if v_order.status = 'paid' then return true; end if;

  if v_order.status = 'expired' then
    -- Midtrans mengonfirmasi pembayaran setelah job kedaluwarsa melepas stok: reservasi ulang.
    -- Bila stok sudah habis, transaksi dibatalkan (ORDER_NOT_PAYABLE) dan perlu refund manual.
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
    set status = 'settlement', provider_reference = coalesce(provider_reference, p_provider_reference),
        raw_response = coalesce(p_payload, '{}'::jsonb), paid_at = now(), updated_at = now()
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
          jsonb_build_object('provider', p_provider, 'reference', p_provider_reference));
  return true;
end;
$$;
revoke all on function public.etx_mark_order_paid(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.etx_mark_order_paid(uuid, text, text, jsonb) to service_role;

-- 4. Penjadwalan pelepasan stok (pg_cron). Jika ekstensi tidak tersedia, migration tetap lanjut. ----
do $$
begin
  create extension if not exists pg_cron;
  perform cron.schedule('etx-expire-pending-orders', '* * * * *', 'select public.etx_expire_pending_orders()');
exception when others then
  raise notice 'pg_cron tidak dapat diaktifkan otomatis (%). Jadwalkan public.etx_expire_pending_orders() setiap menit secara manual.', sqlerrm;
end;
$$;
