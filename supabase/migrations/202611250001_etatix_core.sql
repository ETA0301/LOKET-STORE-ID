-- ETATIX core schema: multi-organizer ticketing foundation.
-- Run in a NEW Supabase project or after reviewing conflicts with existing tables.
create extension if not exists pgcrypto;

create type public.etx_platform_role as enum ('customer','admin');
create type public.etx_membership_role as enum ('owner','manager','checkin_staff');
create type public.etx_order_status as enum ('pending','paid','expired','cancelled','refunded');
create type public.etx_payment_status as enum ('pending','settlement','failed','expired','refunded');
create type public.etx_ticket_status as enum ('valid','checked_in','cancelled','refunded');

create table public.etx_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  phone text,
  platform_role public.etx_platform_role not null default 'customer',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.etx_handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.etx_profiles(id,display_name)
  values(new.id, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email,'@',1)))
  on conflict(id) do nothing;
  return new;
end; $$;
insert into public.etx_profiles(id,display_name)
select id, coalesce(raw_user_meta_data->>'display_name', split_part(email,'@',1)) from auth.users
on conflict(id) do nothing;
drop trigger if exists etx_on_auth_user_created on auth.users;
create trigger etx_on_auth_user_created after insert on auth.users
for each row execute function public.etx_handle_new_user();

create table public.etx_organizers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  description text,
  logo_url text,
  contact_email text not null,
  verification_status text not null default 'pending' check (verification_status in ('pending','verified','rejected','suspended')),
  payout_bank_name text,
  payout_account_name text,
  payout_account_number text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.etx_organizer_members (
  organizer_id uuid not null references public.etx_organizers(id) on delete cascade,
  user_id uuid not null references public.etx_profiles(id) on delete cascade,
  member_role public.etx_membership_role not null default 'owner',
  created_at timestamptz not null default now(),
  primary key(organizer_id,user_id)
);
create table public.etx_organizer_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.etx_profiles(id) on delete cascade,
  organization_name text not null,
  contact_email text not null,
  description text,
  status text not null default 'pending' check(status in ('pending','approved','rejected')),
  reviewed_by uuid references public.etx_profiles(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.etx_events (
  id uuid primary key default gen_random_uuid(),
  organizer_id uuid not null references public.etx_organizers(id) on delete restrict,
  title text not null,
  slug text not null unique,
  description text,
  category text,
  venue_name text,
  address text,
  city text,
  start_at timestamptz not null,
  end_at timestamptz,
  cover_image_url text,
  status text not null default 'draft' check(status in ('draft','pending_review','published','rejected','cancelled','completed')),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check(end_at is null or end_at >= start_at)
);
create index etx_events_public_idx on public.etx_events(status,start_at);
create index etx_events_organizer_idx on public.etx_events(organizer_id,created_at desc);

create table public.etx_ticket_types (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.etx_events(id) on delete cascade,
  name text not null,
  description text,
  price numeric(14,2) not null check(price >= 0),
  currency char(3) not null default 'IDR',
  quantity_total integer not null check(quantity_total >= 0),
  quantity_reserved integer not null default 0 check(quantity_reserved >= 0),
  quantity_sold integer not null default 0 check(quantity_sold >= 0),
  sales_start_at timestamptz,
  sales_end_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check(quantity_reserved + quantity_sold <= quantity_total),
  check(sales_end_at is null or sales_start_at is null or sales_end_at >= sales_start_at)
);
create index etx_ticket_types_event_idx on public.etx_ticket_types(event_id,is_active);

create table public.etx_orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique default ('ETX-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,12))),
  buyer_id uuid not null references public.etx_profiles(id),
  event_id uuid not null references public.etx_events(id),
  buyer_name text not null,
  buyer_email text not null,
  subtotal numeric(14,2) not null check(subtotal >= 0),
  platform_fee numeric(14,2) not null default 0 check(platform_fee >= 0),
  total_amount numeric(14,2) not null check(total_amount >= 0),
  currency char(3) not null default 'IDR',
  status public.etx_order_status not null default 'pending',
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index etx_orders_buyer_idx on public.etx_orders(buyer_id,created_at desc);
create index etx_orders_event_idx on public.etx_orders(event_id,status);

create table public.etx_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.etx_orders(id) on delete cascade,
  ticket_type_id uuid not null references public.etx_ticket_types(id),
  ticket_name text not null,
  quantity integer not null check(quantity between 1 and 20),
  unit_price numeric(14,2) not null check(unit_price >= 0),
  line_total numeric(14,2) not null check(line_total >= 0),
  created_at timestamptz not null default now()
);

create table public.etx_payments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.etx_orders(id) on delete cascade,
  provider text not null,
  provider_reference text unique,
  payment_method text,
  amount numeric(14,2) not null check(amount >= 0),
  status public.etx_payment_status not null default 'pending',
  raw_response jsonb,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index etx_payments_order_idx on public.etx_payments(order_id);

create table public.etx_issued_tickets (
  id uuid primary key default gen_random_uuid(),
  order_item_id uuid not null references public.etx_order_items(id) on delete cascade,
  event_id uuid not null references public.etx_events(id),
  ticket_type_id uuid not null references public.etx_ticket_types(id),
  owner_id uuid not null references public.etx_profiles(id),
  ticket_code text not null unique default upper(encode(gen_random_bytes(16),'hex')),
  status public.etx_ticket_status not null default 'valid',
  checked_in_at timestamptz,
  checked_in_by uuid references public.etx_profiles(id),
  created_at timestamptz not null default now()
);
create index etx_tickets_owner_idx on public.etx_issued_tickets(owner_id,created_at desc);
create index etx_tickets_event_idx on public.etx_issued_tickets(event_id,status);

create table public.etx_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  provider_event_id text not null,
  payload jsonb not null,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  unique(provider,provider_event_id)
);

-- Order creation and inventory reservation happen atomically in Postgres.
create or replace function public.etx_create_order(
  p_ticket_type_id uuid,
  p_quantity integer,
  p_buyer_name text,
  p_buyer_email text
) returns table(order_id uuid, order_number text, amount numeric, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_type public.etx_ticket_types%rowtype; v_event public.etx_events%rowtype; v_order public.etx_orders%rowtype; v_subtotal numeric(14,2);
begin
  if v_user is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_quantity < 1 or p_quantity > 20 then raise exception 'INVALID_QUANTITY'; end if;
  if length(trim(coalesce(p_buyer_name,''))) < 2 or position('@' in coalesce(p_buyer_email,'')) < 2 then raise exception 'INVALID_BUYER'; end if;
  select * into v_type from public.etx_ticket_types where id=p_ticket_type_id for update;
  if not found or not v_type.is_active then raise exception 'TICKET_NOT_AVAILABLE'; end if;
  select * into v_event from public.etx_events where id=v_type.event_id;
  if not found or v_event.status <> 'published' then raise exception 'EVENT_NOT_AVAILABLE'; end if;
  if (v_type.sales_start_at is not null and now() < v_type.sales_start_at) or (v_type.sales_end_at is not null and now() > v_type.sales_end_at) then raise exception 'SALES_CLOSED'; end if;
  if v_type.quantity_total - v_type.quantity_reserved - v_type.quantity_sold < p_quantity then raise exception 'INSUFFICIENT_STOCK'; end if;
  v_subtotal := v_type.price * p_quantity;
  update public.etx_ticket_types set quantity_reserved=quantity_reserved+p_quantity, updated_at=now() where id=v_type.id;
  insert into public.etx_orders(buyer_id,event_id,buyer_name,buyer_email,subtotal,platform_fee,total_amount,currency)
  values(v_user,v_event.id,trim(p_buyer_name),lower(trim(p_buyer_email)),v_subtotal,0,v_subtotal,v_type.currency)
  returning * into v_order;
  insert into public.etx_order_items(order_id,ticket_type_id,ticket_name,quantity,unit_price,line_total)
  values(v_order.id,v_type.id,v_type.name,p_quantity,v_type.price,v_subtotal);
  return query select v_order.id,v_order.order_number,v_order.total_amount,v_order.expires_at;
end; $$;
revoke all on function public.etx_create_order(uuid,integer,text,text) from public, anon;
grant execute on function public.etx_create_order(uuid,integer,text,text) to authenticated;

-- Called only by trusted server-side payment webhook after provider signature verification.
create or replace function public.etx_mark_order_paid(p_order_id uuid,p_provider text,p_provider_reference text,p_payload jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_order public.etx_orders%rowtype; v_item record;
begin
  select * into v_order from public.etx_orders where id=p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if v_order.status='paid' then return true; end if;
  if v_order.status <> 'pending' or v_order.expires_at < now() then raise exception 'ORDER_NOT_PAYABLE'; end if;
  update public.etx_orders set status='paid',paid_at=now(),updated_at=now() where id=p_order_id;
  insert into public.etx_payments(order_id,provider,provider_reference,amount,status,raw_response,paid_at)
  values(p_order_id,p_provider,p_provider_reference,v_order.total_amount,'settlement',p_payload,now())
  on conflict(provider_reference) do nothing;
  for v_item in select * from public.etx_order_items where order_id=p_order_id loop
    update public.etx_ticket_types set quantity_reserved=greatest(0,quantity_reserved-v_item.quantity),quantity_sold=quantity_sold+v_item.quantity where id=v_item.ticket_type_id;
    insert into public.etx_issued_tickets(order_item_id,event_id,ticket_type_id,owner_id)
    select v_item.id,v_order.event_id,v_item.ticket_type_id,v_order.buyer_id
    from generate_series(1,v_item.quantity);
  end loop;
  return true;
end; $$;
revoke all on function public.etx_mark_order_paid(uuid,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.etx_mark_order_paid(uuid,text,text,jsonb) to service_role;

-- Release expired pending stock reservations. Invoke from a scheduled server/cron task.
create or replace function public.etx_expire_pending_orders()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_order record; v_count integer := 0; v_item record;
begin
  for v_order in select id from public.etx_orders where status='pending' and expires_at < now() for update skip locked loop
    update public.etx_orders set status='expired',updated_at=now() where id=v_order.id;
    for v_item in select ticket_type_id,quantity from public.etx_order_items where order_id=v_order.id loop
      update public.etx_ticket_types set quantity_reserved=greatest(0,quantity_reserved-v_item.quantity) where id=v_item.ticket_type_id;
    end loop;
    v_count := v_count + 1;
  end loop;
  return v_count;
end; $$;
revoke all on function public.etx_expire_pending_orders() from public, anon, authenticated;
grant execute on function public.etx_expire_pending_orders() to service_role;

-- Check-in endpoint must authenticate staff and verify organizer membership.
create or replace function public.etx_checkin_ticket(p_ticket_code text)
returns table(success boolean,message text,ticket_id uuid,event_id uuid)
language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_ticket public.etx_issued_tickets%rowtype;
begin
  if v_user is null then raise exception 'AUTH_REQUIRED'; end if;
  select t.* into v_ticket from public.etx_issued_tickets t where t.ticket_code=upper(trim(p_ticket_code)) for update;
  if not found then return query select false,'TICKET_NOT_FOUND',null::uuid,null::uuid; return; end if;
  if not exists(select 1 from public.etx_organizer_members m join public.etx_events e on e.organizer_id=m.organizer_id where e.id=v_ticket.event_id and m.user_id=v_user and m.member_role in ('owner','manager','checkin_staff')) then raise exception 'NOT_EVENT_STAFF'; end if;
  if v_ticket.status <> 'valid' then return query select false,'TICKET_ALREADY_USED_OR_INVALID',v_ticket.id,v_ticket.event_id; return; end if;
  update public.etx_issued_tickets set status='checked_in',checked_in_at=now(),checked_in_by=v_user where id=v_ticket.id;
  return query select true,'CHECK_IN_SUCCESS',v_ticket.id,v_ticket.event_id;
end; $$;
revoke all on function public.etx_checkin_ticket(text) from public, anon;
grant execute on function public.etx_checkin_ticket(text) to authenticated;

-- Enable RLS on every user-facing table.
alter table public.etx_profiles enable row level security;
alter table public.etx_organizers enable row level security;
alter table public.etx_organizer_members enable row level security;
alter table public.etx_organizer_applications enable row level security;
alter table public.etx_events enable row level security;
alter table public.etx_ticket_types enable row level security;
alter table public.etx_orders enable row level security;
alter table public.etx_order_items enable row level security;
alter table public.etx_payments enable row level security;
alter table public.etx_issued_tickets enable row level security;
alter table public.etx_webhook_events enable row level security;

create policy profile_read_self on public.etx_profiles for select to authenticated using(id=auth.uid());
create policy profile_update_self on public.etx_profiles for update to authenticated using(id=auth.uid()) with check(id=auth.uid());
create policy organizer_public_read_verified on public.etx_organizers for select to anon,authenticated using(verification_status='verified');
create policy organizer_member_read on public.etx_organizers for select to authenticated using(exists(select 1 from public.etx_organizer_members m where m.organizer_id=id and m.user_id=auth.uid()));
create policy organizer_member_list_self on public.etx_organizer_members for select to authenticated using(user_id=auth.uid());
create policy application_insert_self on public.etx_organizer_applications for insert to authenticated with check(user_id=auth.uid() and status='pending');
create policy application_read_self on public.etx_organizer_applications for select to authenticated using(user_id=auth.uid());
create policy event_public_read on public.etx_events for select to anon,authenticated using(status='published');
create policy event_member_read on public.etx_events for select to authenticated using(exists(select 1 from public.etx_organizer_members m where m.organizer_id=etx_events.organizer_id and m.user_id=auth.uid()));
create policy event_member_insert on public.etx_events for insert to authenticated with check(status in ('draft','pending_review') and exists(select 1 from public.etx_organizer_members m where m.organizer_id=etx_events.organizer_id and m.user_id=auth.uid() and m.member_role in ('owner','manager')));
create policy event_member_update on public.etx_events for update to authenticated using(exists(select 1 from public.etx_organizer_members m where m.organizer_id=etx_events.organizer_id and m.user_id=auth.uid() and m.member_role in ('owner','manager'))) with check(status in ('draft','pending_review','cancelled','completed') and exists(select 1 from public.etx_organizer_members m where m.organizer_id=etx_events.organizer_id and m.user_id=auth.uid() and m.member_role in ('owner','manager')));
create policy ticket_type_public_read on public.etx_ticket_types for select to anon,authenticated using(is_active=true and exists(select 1 from public.etx_events e where e.id=event_id and e.status='published'));
create policy ticket_type_member_read on public.etx_ticket_types for select to authenticated using(exists(select 1 from public.etx_events e join public.etx_organizer_members m on m.organizer_id=e.organizer_id where e.id=event_id and m.user_id=auth.uid()));
create policy ticket_type_member_write on public.etx_ticket_types for all to authenticated using(exists(select 1 from public.etx_events e join public.etx_organizer_members m on m.organizer_id=e.organizer_id where e.id=event_id and m.user_id=auth.uid() and m.member_role in ('owner','manager'))) with check(exists(select 1 from public.etx_events e join public.etx_organizer_members m on m.organizer_id=e.organizer_id where e.id=event_id and m.user_id=auth.uid() and m.member_role in ('owner','manager')));
create policy order_read_buyer on public.etx_orders for select to authenticated using(buyer_id=auth.uid());
create policy order_item_read_buyer on public.etx_order_items for select to authenticated using(exists(select 1 from public.etx_orders o where o.id=order_id and o.buyer_id=auth.uid()));
create policy payment_read_buyer on public.etx_payments for select to authenticated using(exists(select 1 from public.etx_orders o where o.id=order_id and o.buyer_id=auth.uid()));
create policy ticket_read_owner on public.etx_issued_tickets for select to authenticated using(owner_id=auth.uid());
create policy ticket_read_event_staff on public.etx_issued_tickets for select to authenticated using(exists(select 1 from public.etx_events e join public.etx_organizer_members m on m.organizer_id=e.organizer_id where e.id=event_id and m.user_id=auth.uid()));
-- No client policies for webhook events. No direct client writes to orders/payments/tickets.

grant select on public.etx_profiles,public.etx_organizers,public.etx_organizer_members,public.etx_organizer_applications,public.etx_events,public.etx_ticket_types,public.etx_orders,public.etx_order_items,public.etx_payments,public.etx_issued_tickets to authenticated;
grant select on public.etx_events,public.etx_ticket_types,public.etx_organizers to anon;
grant insert on public.etx_organizer_applications to authenticated;
grant update(display_name,phone,updated_at) on public.etx_profiles to authenticated;
