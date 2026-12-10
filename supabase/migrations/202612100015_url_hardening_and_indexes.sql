-- LOKET STORE migration 015 — defence-in-depth URL hardening and operational indexes.
-- Safe to apply after migrations 001–014 on an existing production project.
-- All statements are idempotent (CREATE OR REPLACE / IF NOT EXISTS / DO blocks).
--
-- Goals:
--   1. Reject `javascript:`, `data:`, and other dangerous schemes at the database layer
--      for any column that may be rendered as an `href` or `src` in the browser.
--      The application already routes these through `safeImageUrl` / `safeExternalUrl`,
--      but a CHECK constraint here blocks tampered rows before they ever reach the app.
--   2. Add operational indexes that speed up the most common RLS membership lookups,
--      buyer-facing order/ticket pages, and webhook signature verification queries.
--   3. Document the platform_role semantics inline so future maintainers do not
--      mistake 'admin' for a generic event organizer.

-- 1. URL CHECK constraints -----------------------------------------------------
-- These constraints use IF NOT EXISTS-style guards so they can be applied even
-- if a previous version of the project created the constraint with the same name
-- but a different definition. We drop+recreate only when the definition differs.

do $$
declare v_existing text;
begin
  -- etx_events.cover_image_url must be NULL or an absolute https URL.
  select pg_get_constraintdef(oid) into v_existing
  from pg_constraint
  where conrelid = 'public.etx_events'::regclass and contype = 'c' and conname = 'etx_events_cover_image_url_check';
  if v_existing is null or v_existing not ilike '%https://%' then
    alter table public.etx_events drop constraint if exists etx_events_cover_image_url_check;
    alter table public.etx_events add constraint etx_events_cover_image_url_check
      check (cover_image_url is null or cover_image_url ~* '^https://');
  end if;

  -- etx_organizers.logo_url must be NULL or an absolute https URL.
  select pg_get_constraintdef(oid) into v_existing
  from pg_constraint
  where conrelid = 'public.etx_organizers'::regclass and contype = 'c' and conname = 'etx_organizers_logo_url_check';
  if v_existing is null or v_existing not ilike '%https://%' then
    alter table public.etx_organizers drop constraint if exists etx_organizers_logo_url_check;
    alter table public.etx_organizers add constraint etx_organizers_logo_url_check
      check (logo_url is null or logo_url ~* '^https://');
  end if;

  -- etx_site_banners.image_url must be an absolute https URL.
  -- (target_url is intentionally more permissive — http:// is allowed for external
  --  partners that have not upgraded to https yet. The app's safeExternalUrl helper
  --  still rejects non-http(s) schemes at render time.)
  select pg_get_constraintdef(oid) into v_existing
  from pg_constraint
  where conrelid = 'public.etx_site_banners'::regclass and contype = 'c' and conname = 'etx_site_banners_image_url_check';
  if v_existing is null or v_existing not ilike '%https://%' then
    alter table public.etx_site_banners drop constraint if exists etx_site_banners_image_url_check;
    alter table public.etx_site_banners add constraint etx_site_banners_image_url_check
      check (image_url ~* '^https://');
  end if;
end;
$$;

-- Backfill any rows that may have been inserted with a non-https URL before this
-- migration. We null out suspicious values rather than raising, so existing data
-- is preserved (the URL simply stops being rendered).
update public.etx_events set cover_image_url = null, updated_at = now()
  where cover_image_url is not null and cover_image_url !~* '^https://';
update public.etx_organizers set logo_url = null, updated_at = now()
  where logo_url is not null and logo_url !~* '^https://';
update public.etx_site_banners set image_url = 'https://placeholder.invalid/banner-' || id::text
  where image_url is not null and image_url !~* '^https://';

-- 2. Operational indexes -------------------------------------------------------
-- Speed up RLS membership subqueries used by almost every admin/organizer policy.
create index if not exists etx_organizer_members_user_idx
  on public.etx_organizer_members(user_id);

-- Speed up "my applications" and admin pending queue lookups.
create index if not exists etx_organizer_applications_user_status_idx
  on public.etx_organizer_applications(user_id, status);

-- Webhook signature verification looks up etx_payments by (provider, provider_reference).
-- The 003 index covers (provider, provider_transaction_id); add the matching index
-- for provider_reference (the order_id used by Midtrans notifications).
create index if not exists etx_payments_provider_ref_idx
  on public.etx_payments(provider, provider_reference);

-- The guest status endpoint joins etx_issued_tickets back to etx_order_items on
-- order_id. Index the foreign-key side for faster joins.
create index if not exists etx_order_items_order_idx
  on public.etx_order_items(order_id);

-- Buyer-facing "my tickets" page orders by created_at desc per owner.
-- 001 already added (owner_id, created_at desc); this index also helps the
-- admin "tickets issued" report which filters by event_id without owner filter.
create index if not exists etx_issued_tickets_created_idx
  on public.etx_issued_tickets(created_at desc);

-- 3. Inline documentation ------------------------------------------------------
comment on column public.etx_profiles.platform_role is
  'Platform-level role: ''customer'' (default) or ''admin'' (Super Admin, full platform control). Event organizer is NOT a platform_role — it is modeled through etx_organizer_members. Self-promotion is blocked by trigger etx_profile_role_guard; the first admin must be bootstrapped via SQL Editor.';

comment on column public.etx_events.cover_image_url is
  'HTTPS URL of the event cover image, typically from the etx-site-media Supabase Storage bucket. Non-https values are rejected by etx_events_cover_image_url_check (migration 015) and by the app safeImageUrl helper.';

comment on column public.etx_events.purchase_url is
  'Per-event external purchase URL. Only used when purchase_mode=''external''. Must be an absolute http(s) URL (etx_events_purchase_url_check). The app re-validates with safeExternalUrl at render time.';
