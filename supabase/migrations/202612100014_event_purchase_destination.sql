-- Per-event purchase destination for Super Admin.
-- Existing events remain on the current internal checkout by default.
alter table public.etx_events
  add column if not exists purchase_mode text not null default 'internal',
  add column if not exists purchase_url text,
  add column if not exists purchase_button_label text not null default 'Beli Tiket Sekarang',
  add column if not exists purchase_button_enabled boolean not null default true;

alter table public.etx_events
  drop constraint if exists etx_events_purchase_mode_check,
  add constraint etx_events_purchase_mode_check
    check (purchase_mode in ('internal', 'external')),
  drop constraint if exists etx_events_purchase_url_check,
  add constraint etx_events_purchase_url_check
    check (purchase_url is null or purchase_url ~* '^https?://');

-- Preserve the existing column-level permission model; only Super Admin can
-- change purchase routing fields through the authenticated dashboard policy.
grant update (purchase_mode, purchase_url, purchase_button_label, purchase_button_enabled)
  on public.etx_events to authenticated;

comment on column public.etx_events.purchase_mode is 'internal = LOKET STORE checkout; external = redirect to purchase_url';
comment on column public.etx_events.purchase_url is 'Per-event external ticket purchase URL; only used when purchase_mode=external';

create or replace function public.etx_guard_event_purchase_settings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (new.purchase_mode is distinct from old.purchase_mode
      or new.purchase_url is distinct from old.purchase_url
      or new.purchase_button_label is distinct from old.purchase_button_label
      or new.purchase_button_enabled is distinct from old.purchase_button_enabled)
     and not exists (
       select 1 from public.etx_profiles p
       where p.id = auth.uid() and p.platform_role = 'admin'
     ) then
    raise exception 'only super admin can change event purchase settings';
  end if;
  return new;
end;
$$;
revoke all on function public.etx_guard_event_purchase_settings() from public, anon, authenticated;
drop trigger if exists etx_guard_event_purchase_settings on public.etx_events;
create trigger etx_guard_event_purchase_settings
before update on public.etx_events
for each row execute function public.etx_guard_event_purchase_settings();
