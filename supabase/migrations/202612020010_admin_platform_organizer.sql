-- LOKET STORE 010: allow Super Admin to create platform-owned events
-- Run after migrations 001-009.
create or replace function public.etx_admin_ensure_platform_organizer()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := auth.uid();
  v_email text;
  v_organizer_id uuid;
begin
  if v_admin is null or not exists (
    select 1 from public.etx_profiles p
    where p.id = v_admin and p.platform_role = 'admin'
  ) then
    raise exception 'not authorized';
  end if;

  select u.email into v_email from auth.users u where u.id = v_admin;

  insert into public.etx_organizers (
    name, slug, description, contact_email, verification_status
  ) values (
    'LOKET STORE',
    'loket-store-platform',
    'Organizer resmi milik platform LOKET STORE, dikelola oleh Super Admin.',
    coalesce(nullif(v_email, ''), 'admin@loket.store'),
    'verified'
  )
  on conflict (slug) do update
    set name = excluded.name,
        description = excluded.description,
        verification_status = 'verified',
        updated_at = now()
  returning id into v_organizer_id;

  insert into public.etx_audit_logs(actor_id, action, entity_type, entity_id, metadata)
  values (v_admin, 'organizer.platform_ready', 'organizer', v_organizer_id::text,
          jsonb_build_object('slug', 'loket-store-platform'));

  return v_organizer_id;
end;
$$;

revoke all on function public.etx_admin_ensure_platform_organizer() from public, anon;
grant execute on function public.etx_admin_ensure_platform_organizer() to authenticated;
