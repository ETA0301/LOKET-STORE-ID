-- LOKET STORE migration 016 — safe ticket-type removal + organizer content-edit RPC.
--
-- Fixes two dashboard features that were referencing backend logic not provided by
-- migrations 001–015:
--
--   1. `etx_remove_ticket_type` is invoked by the /admin and /organizer dashboards
--      ("Hapus kategori tiket") but was never defined. Without this RPC the button
--      fails with a "function not found" error and the safe-archive semantics
--      promised by the UI (disable categories that have transaction history,
--      physically delete those that do not) cannot be delivered.
--
--   2. The organizer "Edit event" modal updates `etx_events` directly from the
--      browser. The RLS `etx_event_member_update` policy (recreated in migration
--      013) has a WITH CHECK that only permits the resulting status to be one of
--      ('draft','pending_review','cancelled','completed'). A published event
--      therefore cannot be updated by an organizer — the UPDATE silently violates
--      the WITH CHECK and the dashboard shows "Gagal mengedit event." A
--      SECURITY DEFINER RPC scoped to content fields lets organizers update their
--      event details across all non-archived statuses without weakening the
--      status-transition controls (status, organizer_id, slug, schedule, cover,
--      and purchase-routing fields remain governed by their existing RLS policies
--      and the etx_guard_event_purchase_settings trigger).
--
-- Safe to apply after migrations 001–015 on an existing project that already
-- contains data. All statements are idempotent (CREATE OR REPLACE). No data is
-- deleted or rewritten by this migration itself.

-- 1. Safe ticket-type removal / archive --------------------------------------
-- If the category has ever been used in an order item or issued ticket, it is
-- deactivated (archived) so historical transactions and e-tickets remain intact
-- and reporting stays accurate. Otherwise the row is physically deleted.
-- Authorization: Super Admin OR an owner/manager of the event's organizer.
create or replace function public.etx_remove_ticket_type(p_ticket_type_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type        public.etx_ticket_types%rowtype;
  v_event       public.etx_events%rowtype;
  v_has_history boolean;
  v_is_admin    boolean;
  v_is_member   boolean;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;

  select * into v_type from public.etx_ticket_types where id = p_ticket_type_id for update;
  if not found then raise exception 'Kategori tiket tidak ditemukan.'; end if;

  select * into v_event from public.etx_events where id = v_type.event_id;
  if not found then raise exception 'Event untuk kategori tiket tidak ditemukan.'; end if;

  select exists (
    select 1 from public.etx_profiles p
    where p.id = auth.uid() and p.platform_role = 'admin'
  ) into v_is_admin;

  select exists (
    select 1 from public.etx_organizer_members m
    where m.organizer_id = v_event.organizer_id
      and m.user_id = auth.uid()
      and m.member_role in ('owner','manager')
  ) into v_is_member;

  if not (v_is_admin or v_is_member) then
    raise exception 'Anda tidak memiliki izin mengelola kategori tiket ini.';
  end if;

  -- A category is "in use" once it appears in any order item or issued ticket.
  -- `etx_order_items.ticket_type_id` has ON DELETE RESTRICT (migration 001), so a
  -- category with history cannot be deleted anyway; we deactivate it instead.
  select (
    exists (select 1 from public.etx_order_items oi where oi.ticket_type_id = p_ticket_type_id)
    or exists (select 1 from public.etx_issued_tickets it where it.ticket_type_id = p_ticket_type_id)
  ) into v_has_history;

  if v_has_history then
    update public.etx_ticket_types
      set is_active = false, updated_at = now()
      where id = p_ticket_type_id;

    insert into public.etx_audit_logs(actor_id, action, entity_type, entity_id, metadata)
    values (auth.uid(), 'ticket_type.archived', 'ticket_type', p_ticket_type_id::text,
            jsonb_build_object('event_id', v_event.id, 'name', v_type.name,
                               'reason', 'transaction_history'));

    return jsonb_build_object(
      'success', true,
      'action', 'archived',
      'message', 'Kategori dinonaktifkan. Riwayat transaksi dan e-ticket tetap aman.'
    );
  end if;

  delete from public.etx_ticket_types where id = p_ticket_type_id;

  insert into public.etx_audit_logs(actor_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'ticket_type.deleted', 'ticket_type', p_ticket_type_id::text,
          jsonb_build_object('event_id', v_event.id, 'name', v_type.name));

  return jsonb_build_object(
    'success', true,
    'action', 'deleted',
    'message', 'Kategori tiket berhasil dihapus.'
  );
end;
$$;

revoke all on function public.etx_remove_ticket_type(uuid) from public, anon;
grant execute on function public.etx_remove_ticket_type(uuid) to authenticated;

-- 2. Organizer content-only event edit ---------------------------------------
-- Lets an organizer owner/manager update display/content fields of their own event
-- regardless of status (except 'archived'). Status, organizer_id, slug, schedule,
-- cover image, and purchase-routing fields are intentionally NOT exposed here.
-- Runs as SECURITY DEFINER so the etx_event_member_update WITH CHECK (which
-- restricts the resulting status set) does not block legitimate content edits on
-- published / pending_review / completed events.
create or replace function public.etx_organizer_update_event_content(
  p_event_id    uuid,
  p_title       text,
  p_description text,
  p_category    text,
  p_city        text,
  p_venue_name  text,
  p_address     text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.etx_events%rowtype;
  v_title text;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;

  select * into v_event from public.etx_events where id = p_event_id for update;
  if not found then raise exception 'Event tidak ditemukan.'; end if;
  if v_event.status = 'archived' then
    raise exception 'Event diarsipkan dan tidak dapat diubah. Hubungi Super Admin untuk membuka kembali.';
  end if;

  if not exists (
    select 1 from public.etx_organizer_members m
    where m.organizer_id = v_event.organizer_id
      and m.user_id = auth.uid()
      and m.member_role in ('owner','manager')
  ) then
    raise exception 'Anda tidak memiliki izin mengubah event ini.';
  end if;

  v_title := btrim(coalesce(p_title, ''));
  if length(v_title) < 1 or length(v_title) > 160 then
    raise exception 'Nama event wajib diisi (1–160 karakter).';
  end if;

  -- The etx_guard_event_purchase_settings trigger (migration 014) only raises when
  -- a purchase-routing field changes and the caller is not Super Admin. This RPC
  -- never touches those fields, so the trigger is a no-op here.
  update public.etx_events
    set title       = v_title,
        description = nullif(btrim(coalesce(p_description, '')), ''),
        category    = nullif(btrim(coalesce(p_category, '')), ''),
        city        = nullif(btrim(coalesce(p_city, '')), ''),
        venue_name  = nullif(btrim(coalesce(p_venue_name, '')), ''),
        address     = nullif(btrim(coalesce(p_address, '')), ''),
        updated_at  = now()
    where id = p_event_id;

  insert into public.etx_audit_logs(actor_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'event.content_updated', 'event', p_event_id::text,
          jsonb_build_object('previous_title', v_event.title));
end;
$$;

revoke all on function public.etx_organizer_update_event_content(uuid,text,text,text,text,text,text)
  from public, anon;
grant execute on function public.etx_organizer_update_event_content(uuid,text,text,text,text,text,text)
  to authenticated;
