-- LOKET STORE migration 012: safe Super Admin event removal / archive.
-- Events with orders or issued tickets are archived instead of physically deleted.
create or replace function public.etx_admin_remove_event(p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.etx_events%rowtype;
  v_has_history boolean;
begin
  if auth.uid() is null or not exists (
    select 1 from public.etx_profiles p
    where p.id = auth.uid() and p.platform_role = 'admin'
  ) then
    raise exception 'not authorized';
  end if;

  select * into v_event
  from public.etx_events
  where id = p_event_id
  for update;
  if not found then raise exception 'event not found'; end if;

  select (
    exists (select 1 from public.etx_orders o where o.event_id = p_event_id)
    or exists (select 1 from public.etx_issued_tickets t where t.event_id = p_event_id)
  ) into v_has_history;

  if v_has_history then
    update public.etx_events
    set status = 'cancelled', updated_at = now()
    where id = p_event_id;
    -- NOTE: migration 013 introduces an explicit 'archived' status and rewrites
    -- this function to use it. We keep 'cancelled' here so the migration remains
    -- backward-compatible for projects that have not yet applied 013.

    update public.etx_ticket_types
    set is_active = false, updated_at = now()
    where event_id = p_event_id;

    insert into public.etx_audit_logs(actor_id, action, entity_type, entity_id, metadata)
    values (auth.uid(), 'event.archived', 'event', p_event_id::text,
            jsonb_build_object('previous_status', v_event.status, 'reason', 'transaction_history'));
    return jsonb_build_object('action', 'archived');
  end if;

  delete from public.etx_events where id = p_event_id;
  insert into public.etx_audit_logs(actor_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'event.deleted', 'event', p_event_id::text,
          jsonb_build_object('previous_status', v_event.status));
  return jsonb_build_object('action', 'deleted');
end;
$$;

revoke all on function public.etx_admin_remove_event(uuid) from public, anon;
grant execute on function public.etx_admin_remove_event(uuid) to authenticated;
