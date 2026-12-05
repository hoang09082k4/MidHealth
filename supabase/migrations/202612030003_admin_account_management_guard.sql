-- Preserve a final active administrator and record each account access change atomically.
create or replace function public.admin_update_user(
  actor_id_value uuid, target_user_id_value uuid, role_value text default null,
  status_value text default null, reason_value text default ''
) returns setof public.app_users
language plpgsql security definer set search_path=public as $$
declare
  actor_row public.app_users;
  target_row public.app_users;
  reason_text text := trim(coalesce(reason_value, ''));
  active_admin_count integer;
  change_metadata jsonb;
begin
  select * into actor_row from public.app_users
    where id=actor_id_value and role='admin' and status='active';
  if not found then raise exception 'Only an active administrator can change accounts'; end if;
  if role_value is null and status_value is null then raise exception 'No account changes were supplied'; end if;
  if role_value is not null and role_value not in ('patient','staff','doctor','head','admin') then raise exception 'Invalid account role'; end if;
  if status_value is not null and status_value not in ('active','disabled','pending') then raise exception 'Invalid account status'; end if;
  if char_length(reason_text) not between 5 and 500 then raise exception 'Reason must be 5 to 500 characters'; end if;

  perform id from public.app_users where role='admin' and status='active' order by id for update;
  select * into actor_row from public.app_users
    where id=actor_id_value and role='admin' and status='active' for update;
  if not found then raise exception 'Only an active administrator can change accounts'; end if;
  select * into target_row from public.app_users where id=target_user_id_value for update;
  if not found then raise exception 'Target account is not available'; end if;
  if target_row.id=actor_row.id then raise exception 'Cannot change the signed-in administrator'; end if;
  if target_row.auth_provider='catalog' then raise exception 'Catalog-managed profiles cannot be changed as login accounts'; end if;
  if target_row.role in ('doctor','head') and role_value is not null and role_value not in ('doctor','head') then
    raise exception 'Doctor accounts must remain linked to a doctor role';
  end if;
  if role_value in ('doctor','head') and target_row.role not in ('doctor','head') then
    raise exception 'Doctor accounts require a linked doctor profile';
  end if;

  if target_row.role='admin' and target_row.status='active'
    and ((role_value is not null and role_value<>'admin') or (status_value is not null and status_value<>'active')) then
    select count(*) into active_admin_count from public.app_users where role='admin' and status='active';
    if active_admin_count<=1 then raise exception 'Cannot remove the last active administrator'; end if;
  end if;

  change_metadata := jsonb_strip_nulls(jsonb_build_object(
    'role', role_value, 'status', status_value, 'reason', reason_text,
    'previousRole', target_row.role, 'previousStatus', target_row.status
  ));
  update public.app_users set
    role=coalesce(role_value::public.app_user_role, role),
    status=coalesce(status_value::public.app_user_status, status)
    where id=target_row.id returning * into target_row;
  insert into public.admin_events(
    actor_firebase_uid,actor_email,actor_role,event_type,entity_type,entity_id,message,metadata
  ) values (
    actor_row.firebase_uid,actor_row.email,'admin','user_updated','app_user',target_row.id,
    'Administrator updated an account.',change_metadata
  );
  return next target_row;
end $$;
revoke execute on function public.admin_update_user(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.admin_update_user(uuid,uuid,text,text,text) to service_role;
