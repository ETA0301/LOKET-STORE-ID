-- Guest checkout (additive + backward-compatible): preserve existing buyer IDs and tickets.
-- Existing authenticated orders remain linked to their profiles; only new guest orders use NULL.
alter table public.etx_orders alter column buyer_id drop not null;
alter table public.etx_issued_tickets alter column owner_id drop not null;
alter table public.etx_orders
  add column if not exists guest_access_token_hash text;
create unique index if not exists etx_orders_guest_access_token_hash_uidx
  on public.etx_orders(guest_access_token_hash)
  where guest_access_token_hash is not null;

-- Create a guest order atomically, reserve stock, and persist only a SHA-256 token hash.
create or replace function public.etx_create_guest_order_multi(
  p_items jsonb,
  p_buyer_name text,
  p_buyer_email text,
  p_buyer_identity_type text,
  p_buyer_identity_number text,
  p_buyer_whatsapp text,
  p_buyer_address text,
  p_guest_access_token_hash text
) returns table(order_id uuid, order_number text, amount numeric, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_item record;
  v_type public.etx_ticket_types%rowtype;
  v_event public.etx_events%rowtype;
  v_order public.etx_orders%rowtype;
  v_total numeric(14,2) := 0;
  v_currency char(3);
  v_count integer;
  v_total_qty integer := 0;
  v_first_event uuid;
begin
  if coalesce(p_guest_access_token_hash, '') !~ '^[a-f0-9]{64}$' then raise exception 'INVALID_GUEST_TOKEN'; end if;
  if coalesce(jsonb_typeof(p_items), '') <> 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 20 then
    raise exception 'INVALID_ORDER_ITEMS';
  end if;
  if length(trim(coalesce(p_buyer_name,''))) < 2
    or length(trim(coalesce(p_buyer_name,''))) > 100
    or coalesce(p_buyer_email, '') !~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or length(p_buyer_email) > 254
    or coalesce(p_buyer_identity_type,'') not in ('KTP','SIM','PASPOR','KARTU_PELAJAR','LAINNYA')
    or length(trim(coalesce(p_buyer_identity_number,''))) < 4
    or length(trim(coalesce(p_buyer_identity_number,''))) > 64
    or length(regexp_replace(coalesce(p_buyer_whatsapp,''), '[^0-9]', '', 'g')) < 9
    or length(trim(coalesce(p_buyer_whatsapp,''))) > 24
    or length(trim(coalesce(p_buyer_address,''))) < 8
    or length(trim(coalesce(p_buyer_address,''))) > 500
  then raise exception 'INVALID_BUYER_DETAILS'; end if;

  select count(*), coalesce(sum(x.quantity),0)
    into v_count, v_total_qty
  from jsonb_to_recordset(p_items) as x(ticket_type_id uuid, quantity integer);
  if v_count < 1 or v_count > 20 or v_total_qty < 1 or v_total_qty > 20 then raise exception 'INVALID_ORDER_ITEMS'; end if;
  if exists (select 1 from jsonb_to_recordset(p_items) as x(ticket_type_id uuid, quantity integer)
    where x.ticket_type_id is null or x.quantity is null or x.quantity < 1 or x.quantity > 20)
  then raise exception 'INVALID_ORDER_ITEMS'; end if;
  if (select count(distinct x.ticket_type_id) from jsonb_to_recordset(p_items) as x(ticket_type_id uuid, quantity integer)) <> v_count
  then raise exception 'DUPLICATE_TICKET_TYPE'; end if;

  -- Deterministic row locking prevents overselling and reduces deadlocks.
  for v_item in select x.ticket_type_id, x.quantity
    from jsonb_to_recordset(p_items) as x(ticket_type_id uuid, quantity integer)
    order by x.ticket_type_id
  loop
    select * into v_type from public.etx_ticket_types where id=v_item.ticket_type_id for update;
    if not found or not v_type.is_active then raise exception 'TICKET_NOT_AVAILABLE'; end if;
    select * into v_event from public.etx_events where id=v_type.event_id;
    if not found or v_event.status <> 'published' then raise exception 'EVENT_NOT_AVAILABLE'; end if;
    if (v_type.sales_start_at is not null and now() < v_type.sales_start_at)
      or (v_type.sales_end_at is not null and now() > v_type.sales_end_at) then raise exception 'SALES_CLOSED'; end if;
    if v_type.quantity_total-v_type.quantity_reserved-v_type.quantity_sold < v_item.quantity then raise exception 'INSUFFICIENT_STOCK'; end if;
    if v_first_event is null then v_first_event:=v_event.id; v_currency:=v_type.currency;
    elsif v_event.id <> v_first_event then raise exception 'MIXED_EVENTS_NOT_ALLOWED';
    elsif v_type.currency <> v_currency then raise exception 'MIXED_CURRENCY_NOT_ALLOWED'; end if;
    v_total:=v_total+(v_type.price*v_item.quantity);
  end loop;

  insert into public.etx_orders(
    buyer_id,event_id,buyer_name,buyer_email,subtotal,platform_fee,total_amount,currency,
    buyer_identity_type,buyer_identity_number,buyer_whatsapp,buyer_address,guest_access_token_hash
  ) values (
    null,v_first_event,trim(p_buyer_name),lower(trim(p_buyer_email)),v_total,0,v_total,v_currency,
    p_buyer_identity_type,trim(p_buyer_identity_number),
    regexp_replace(trim(p_buyer_whatsapp),'[^0-9+]','','g'),trim(p_buyer_address),p_guest_access_token_hash
  ) returning * into v_order;

  for v_item in select x.ticket_type_id,x.quantity
    from jsonb_to_recordset(p_items) as x(ticket_type_id uuid,quantity integer)
    order by x.ticket_type_id
  loop
    select * into v_type from public.etx_ticket_types where id=v_item.ticket_type_id;
    update public.etx_ticket_types set quantity_reserved=quantity_reserved+v_item.quantity,updated_at=now() where id=v_type.id;
    insert into public.etx_order_items(order_id,ticket_type_id,ticket_name,quantity,unit_price,line_total)
      values(v_order.id,v_type.id,v_type.name,v_item.quantity,v_type.price,v_type.price*v_item.quantity);
  end loop;
  return query select v_order.id,v_order.order_number,v_order.total_amount,v_order.expires_at;
end;
$$;
revoke all on function public.etx_create_guest_order_multi(jsonb,text,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.etx_create_guest_order_multi(jsonb,text,text,text,text,text,text,text) to service_role;

-- Settlement still issues exactly the purchased quantity. Guest tickets have no account owner;
-- the guest's high-entropy order-access token is the only customer retrieval credential.
create or replace function public.etx_mark_order_paid(
  p_order_id uuid, p_provider text, p_provider_reference text, p_payload jsonb
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_order public.etx_orders%rowtype; v_item record; v_org uuid;
begin
  select * into v_order from public.etx_orders where id=p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if v_order.status='paid' then return true; end if;
  if v_order.status <> 'pending' or v_order.expires_at < now() then raise exception 'ORDER_NOT_PAYABLE'; end if;

  update public.etx_orders set status='paid',paid_at=now(),updated_at=now() where id=p_order_id;
  update public.etx_payments set status='settlement',provider_reference=coalesce(provider_reference,p_provider_reference),
    raw_response=coalesce(p_payload,'{}'::jsonb),paid_at=now(),updated_at=now()
    where order_id=p_order_id and provider=p_provider;
  if not found then
    insert into public.etx_payments(order_id,provider,provider_reference,amount,status,raw_response,paid_at)
    values(p_order_id,p_provider,p_provider_reference,v_order.total_amount,'settlement',coalesce(p_payload,'{}'::jsonb),now());
  end if;

  select organizer_id into v_org from public.etx_events where id=v_order.event_id;
  for v_item in select * from public.etx_order_items where order_id=p_order_id loop
    update public.etx_ticket_types set quantity_reserved=greatest(0,quantity_reserved-v_item.quantity),
      quantity_sold=quantity_sold+v_item.quantity,updated_at=now() where id=v_item.ticket_type_id;
    insert into public.etx_issued_tickets(order_item_id,event_id,ticket_type_id,owner_id)
      select v_item.id,v_order.event_id,v_item.ticket_type_id,v_order.buyer_id
      from generate_series(1,v_item.quantity);
  end loop;
  if v_org is not null and v_order.subtotal > 0 then
    insert into public.etx_organizer_ledger(organizer_id,order_id,entry_type,direction,amount,currency,description)
    values(v_org,p_order_id,'ticket_sale','credit',v_order.subtotal,v_order.currency,'Penjualan tiket '||v_order.order_number)
    on conflict do nothing;
  end if;
  insert into public.etx_audit_logs(actor_id,action,entity_type,entity_id,metadata)
    values(null,'payment.settled','order',p_order_id::text,jsonb_build_object('provider',p_provider,'reference',p_provider_reference,'buyer_type',case when v_order.buyer_id is null then 'guest' else 'account' end));
  return true;
end;
$$;
revoke all on function public.etx_mark_order_paid(uuid,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.etx_mark_order_paid(uuid,text,text,jsonb) to service_role;
