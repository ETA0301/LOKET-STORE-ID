-- ETATIX migration 007: Super Admin content, event, buyer and ticket management.
-- Run after migrations 001-006. All privileged access is guarded by etx_profiles.platform_role.
create table if not exists public.etx_site_banners (
  id uuid primary key default gen_random_uuid(),
  title text not null default '',
  image_url text not null,
  storage_path text,
  target_url text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists etx_site_banners_active_idx
  on public.etx_site_banners(is_active, sort_order, created_at desc);

alter table public.etx_site_banners enable row level security;
grant select on public.etx_site_banners to anon, authenticated;
grant insert, update, delete on public.etx_site_banners to authenticated;

drop policy if exists etx_banners_public_read on public.etx_site_banners;
create policy etx_banners_public_read on public.etx_site_banners
for select to anon, authenticated using (is_active = true or exists (
  select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin'
));
drop policy if exists etx_banners_admin_insert on public.etx_site_banners;
create policy etx_banners_admin_insert on public.etx_site_banners
for insert to authenticated with check (exists (
  select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin'
));
drop policy if exists etx_banners_admin_update on public.etx_site_banners;
create policy etx_banners_admin_update on public.etx_site_banners
for update to authenticated using (exists (
  select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin'
)) with check (exists (
  select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin'
));
drop policy if exists etx_banners_admin_delete on public.etx_site_banners;
create policy etx_banners_admin_delete on public.etx_site_banners
for delete to authenticated using (exists (
  select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin'
));

-- Storage bucket for homepage banners and event cover images.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('etx-site-media', 'etx-site-media', true, 5242880,
        array['image/jpeg','image/png','image/webp','image/avif'])
on conflict (id) do update set public = true, file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','image/avif'];

drop policy if exists etx_site_media_public_read on storage.objects;
create policy etx_site_media_public_read on storage.objects
for select to anon, authenticated using (bucket_id = 'etx-site-media');
drop policy if exists etx_site_media_admin_insert on storage.objects;
create policy etx_site_media_admin_insert on storage.objects
for insert to authenticated with check (
  bucket_id = 'etx-site-media' and exists (
    select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin'
  )
);
drop policy if exists etx_site_media_admin_update on storage.objects;
create policy etx_site_media_admin_update on storage.objects
for update to authenticated using (
  bucket_id = 'etx-site-media' and exists (
    select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin'
  )
) with check (
  bucket_id = 'etx-site-media' and exists (
    select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin'
  )
);
drop policy if exists etx_site_media_admin_delete on storage.objects;
create policy etx_site_media_admin_delete on storage.objects
for delete to authenticated using (
  bucket_id = 'etx-site-media' and exists (
    select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin'
  )
);

-- Admins can manage all platform events and ticket categories, without bypassing auth.
drop policy if exists etx_admin_manage_events on public.etx_events;
create policy etx_admin_manage_events on public.etx_events
for all to authenticated using (exists (
  select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin'
)) with check (exists (
  select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin'
));
grant delete on public.etx_events to authenticated; -- INSERT/UPDATE remain column-scoped by migration 006.

drop policy if exists etx_admin_manage_ticket_types on public.etx_ticket_types;
create policy etx_admin_manage_ticket_types on public.etx_ticket_types
for all to authenticated using (exists (
  select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin'
)) with check (exists (
  select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin'
));
grant delete on public.etx_ticket_types to authenticated; -- INSERT/UPDATE remain column-scoped by migration 006.

-- Read-only access to sales and issued tickets for the Super Admin reporting screen.
drop policy if exists etx_admin_read_orders on public.etx_orders;
create policy etx_admin_read_orders on public.etx_orders
for select to authenticated using (exists (
  select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin'
));
grant select on public.etx_orders to authenticated;

drop policy if exists etx_admin_read_order_items on public.etx_order_items;
create policy etx_admin_read_order_items on public.etx_order_items
for select to authenticated using (exists (
  select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin'
));
grant select on public.etx_order_items to authenticated;

drop policy if exists etx_admin_read_tickets on public.etx_issued_tickets;
create policy etx_admin_read_tickets on public.etx_issued_tickets
for select to authenticated using (exists (
  select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin'
));
grant select on public.etx_issued_tickets to authenticated;

drop policy if exists etx_admin_read_payments on public.etx_payments;
create policy etx_admin_read_payments on public.etx_payments
for select to authenticated using (exists (
  select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin'
));
grant select on public.etx_payments to authenticated;
