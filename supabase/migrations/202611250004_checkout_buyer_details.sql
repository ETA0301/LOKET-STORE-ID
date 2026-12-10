-- ETATIX checkout buyer details.
-- Additive migration: preserves existing orders and does not reset inventory.
alter table public.etx_orders
  add column if not exists buyer_identity_type text,
  add column if not exists buyer_identity_number text,
  add column if not exists buyer_whatsapp text,
  add column if not exists buyer_address text;

-- Keep the original four-argument RPC intact for compatibility. Checkout uses
-- this extended overload so all buyer details and inventory reservation are
-- committed in the same database transaction.
create or replace function public.etx_create_order(
  p_ticket_type_id uuid,
  p_quantity integer,
  p_buyer_name text,
  p_buyer_email text,
  p_buyer_identity_type text,
  p_buyer_identity_number text,
  p_buyer_whatsapp text,
  p_buyer_address text
) returns table(order_id uuid, order_number text, amount numeric, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_type public.etx_ticket_types%rowtype;
  v_event public.etx_events%rowtype;
  v_order public.etx_orders%rowtype;
  v_subtotal numeric(14,2);
begin
  if v_user is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_quantity < 1 or p_quantity > 20 then raise exception 'INVALID_QUANTITY'; end if;
  if length(trim(coalesce(p_buyer_name,''))) < 2
    or position('@' in coalesce(p_buyer_email,'')) < 2
    or coalesce(p_buyer_identity_type,'') not in ('KTP','SIM','PASPOR','KARTU_PELAJAR','LAINNYA')
    or length(trim(coalesce(p_buyer_identity_number,''))) < 4
    or length(regexp_replace(coalesce(p_buyer_whatsapp,''), '[^0-9]', '', 'g')) < 9
    or length(trim(coalesce(p_buyer_address,''))) < 8
  then raise exception 'INVALID_BUYER_DETAILS'; end if;

  select * into v_type from public.etx_ticket_types where id=p_ticket_type_id for update;
  if not found or not v_type.is_active then raise exception 'TICKET_NOT_AVAILABLE'; end if;
  select * into v_event from public.etx_events where id=v_type.event_id;
  if not found or v_event.status <> 'published' then raise exception 'EVENT_NOT_AVAILABLE'; end if;
  if (v_type.sales_start_at is not null and now() < v_type.sales_start_at)
    or (v_type.sales_end_at is not null and now() > v_type.sales_end_at)
  then raise exception 'SALES_CLOSED'; end if;
  if v_type.quantity_total - v_type.quantity_reserved - v_type.quantity_sold < p_quantity
  then raise exception 'INSUFFICIENT_STOCK'; end if;

  v_subtotal := v_type.price * p_quantity;
  update public.etx_ticket_types
    set quantity_reserved=quantity_reserved+p_quantity, updated_at=now()
    where id=v_type.id;
  insert into public.etx_orders(
    buyer_id,event_id,buyer_name,buyer_email,subtotal,platform_fee,total_amount,currency,
    buyer_identity_type,buyer_identity_number,buyer_whatsapp,buyer_address
  ) values (
    v_user,v_event.id,trim(p_buyer_name),lower(trim(p_buyer_email)),v_subtotal,0,v_subtotal,v_type.currency,
    p_buyer_identity_type,trim(p_buyer_identity_number),
    regexp_replace(trim(p_buyer_whatsapp), '[^0-9+]', '', 'g'),trim(p_buyer_address)
  ) returning * into v_order;

  insert into public.etx_order_items(order_id,ticket_type_id,ticket_name,quantity,unit_price,line_total)
  values(v_order.id,v_type.id,v_type.name,p_quantity,v_type.price,v_subtotal);
  return query select v_order.id,v_order.order_number,v_order.total_amount,v_order.expires_at;
end;
$$;

revoke all on function public.etx_create_order(uuid,integer,text,text,text,text,text,text) from public, anon;
grant execute on function public.etx_create_order(uuid,integer,text,text,text,text,text,text) to authenticated;
