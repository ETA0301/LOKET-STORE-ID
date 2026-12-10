-- ETATIX 009: upload cover event oleh Super Admin dan Organizer.
-- Upload organizer dibatasi ke folder event-covers/<organizer_id>/ dan ke owner/manager.

drop policy if exists etx_event_cover_member_insert on storage.objects;
create policy etx_event_cover_member_insert on storage.objects
for insert to authenticated with check (
  bucket_id = 'etx-site-media'
  and (storage.foldername(name))[1] = 'event-covers'
  and (
    exists (select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin')
    or exists (
      select 1 from public.etx_organizer_members m
      where m.user_id = auth.uid()
        and m.member_role in ('owner','manager')
        and m.organizer_id::text = (storage.foldername(name))[2]
    )
  )
);

drop policy if exists etx_event_cover_member_update on storage.objects;
create policy etx_event_cover_member_update on storage.objects
for update to authenticated using (
  bucket_id = 'etx-site-media'
  and (storage.foldername(name))[1] = 'event-covers'
  and (
    exists (select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin')
    or exists (select 1 from public.etx_organizer_members m where m.user_id = auth.uid() and m.member_role in ('owner','manager') and m.organizer_id::text = (storage.foldername(name))[2])
  )
) with check (
  bucket_id = 'etx-site-media'
  and (storage.foldername(name))[1] = 'event-covers'
  and (
    exists (select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin')
    or exists (select 1 from public.etx_organizer_members m where m.user_id = auth.uid() and m.member_role in ('owner','manager') and m.organizer_id::text = (storage.foldername(name))[2])
  )
);

drop policy if exists etx_event_cover_member_delete on storage.objects;
create policy etx_event_cover_member_delete on storage.objects
for delete to authenticated using (
  bucket_id = 'etx-site-media'
  and (storage.foldername(name))[1] = 'event-covers'
  and (
    exists (select 1 from public.etx_profiles p where p.id = auth.uid() and p.platform_role = 'admin')
    or exists (select 1 from public.etx_organizer_members m where m.user_id = auth.uid() and m.member_role in ('owner','manager') and m.organizer_id::text = (storage.foldername(name))[2])
  )
);
