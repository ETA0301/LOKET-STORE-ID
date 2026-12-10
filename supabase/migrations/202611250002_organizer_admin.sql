-- ETATIX organizer onboarding and admin review.
-- Apply only after 202611250001_etatix_core.sql in a staging project.

-- Prevent users from promoting themselves to platform admin through profile updates.
create or replace function public.etx_guard_profile_role_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.platform_role is distinct from old.platform_role
     and auth.uid() is not null
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'platform_role cannot be changed by the account owner';
  end if;
  return new;
end;
$$;
drop trigger if exists etx_profile_role_guard on public.etx_profiles;
create trigger etx_profile_role_guard before update on public.etx_profiles
for each row execute function public.etx_guard_profile_role_change();

create unique index if not exists etx_one_pending_application_per_user
on public.etx_organizer_applications(user_id) where status = 'pending';

-- Admin-only queue. SECURITY DEFINER is safe here because role is checked inside the function.
create or replace function public.etx_admin_list_organizer_applications()
returns table (
  id uuid, user_id uuid, organization_name text, contact_email text,
  description text, status text, created_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin') then
    raise exception 'not authorized';
  end if;
  return query
    select a.id, a.user_id, a.organization_name, a.contact_email,
           a.description, a.status, a.created_at
    from public.etx_organizer_applications a
    where a.status = 'pending'
    order by a.created_at asc;
end;
$$;
revoke all on function public.etx_admin_list_organizer_applications() from public;
grant execute on function public.etx_admin_list_organizer_applications() to authenticated;

-- Approve or reject in one transaction. Approval creates organizer and owner membership atomically.
create or replace function public.etx_admin_review_organizer_application(
  p_application_id uuid,
  p_decision text
)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_app public.etx_organizer_applications%rowtype;
  v_slug text;
  v_organizer_id uuid;
begin
  if not exists (select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin') then
    raise exception 'not authorized';
  end if;
  if p_decision is null or p_decision not in ('approved','rejected') then
    raise exception 'invalid decision';
  end if;
  select * into v_app from public.etx_organizer_applications
  where id = p_application_id and status = 'pending' for update;
  if not found then raise exception 'application not found or already reviewed'; end if;

  if p_decision = 'rejected' then
    update public.etx_organizer_applications
      set status='rejected', reviewed_by=auth.uid(), reviewed_at=now()
      where id=v_app.id;
    return null;
  end if;

  v_slug := trim(both '-' from regexp_replace(lower(v_app.organization_name), '[^a-z0-9]+', '-', 'g'));
  if v_slug = '' then v_slug := 'organizer'; end if;
  v_slug := left(v_slug, 48) || '-' || substr(replace(gen_random_uuid()::text,'-',''),1,6);

  insert into public.etx_organizers(name,slug,description,contact_email,verification_status)
  values(v_app.organization_name,v_slug,v_app.description,v_app.contact_email,'verified')
  returning id into v_organizer_id;

  insert into public.etx_organizer_members(organizer_id,user_id,member_role)
  values(v_organizer_id,v_app.user_id,'owner');

  update public.etx_organizer_applications
    set status='approved', reviewed_by=auth.uid(), reviewed_at=now()
    where id=v_app.id;
  return v_organizer_id;
end;
$$;
revoke all on function public.etx_admin_review_organizer_application(uuid,text) from public;
grant execute on function public.etx_admin_review_organizer_application(uuid,text) to authenticated;
