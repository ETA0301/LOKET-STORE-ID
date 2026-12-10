-- ETATIX hardening: reject NULL admin decisions explicitly.
-- Safe to apply after migrations 001-004; preserves the existing function grants.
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

