create index if not exists appointments_admin_created_page_idx
  on public.appointments(created_at desc, id);
create index if not exists appointments_admin_date_status_page_idx
  on public.appointments(appointment_date, status, id);
create index if not exists payments_appointment_status_method_idx
  on public.payments(appointment_id, status, method, provider);

create or replace function public.admin_transition_appointment(
  actor_id_value uuid,
  appointment_id_value uuid,
  status_value text,
  reason_value text
) returns setof public.appointments
language plpgsql security definer set search_path = public as $$
declare
  actor public.app_users;
  appointment_row public.appointments;
  updated_row public.appointments;
  reason_text text := trim(coalesce(reason_value, ''));
  appointment_time_value time;
begin
  select * into actor from public.app_users
  where id = actor_id_value and status = 'active' and role = 'admin' for update;
  if not found then raise exception 'Admin access required'; end if;
  if status_value is null or status_value not in ('confirmed', 'cancelled', 'no_show') then raise exception 'Invalid appointment status'; end if;
  if char_length(reason_text) < 5 or char_length(reason_text) > 500 then raise exception 'Reason must contain 5 to 500 characters'; end if;

  select * into appointment_row from public.appointments where id = appointment_id_value for update;
  if not found then return; end if;
  if appointment_row.status = status_value then return next appointment_row; return; end if;
  if appointment_row.status not in ('pending', 'confirmed') then raise exception 'Appointment is closed'; end if;

  if status_value = 'confirmed' then
    if appointment_row.status <> 'pending' then raise exception 'Appointment transition is not allowed'; end if;
    if appointment_row.checked_in_at is not null
      or exists(select 1 from public.clinical_encounters e where e.appointment_id = appointment_row.id and e.status in ('in_progress','completed')) then
      raise exception 'Appointment transition is not allowed after check-in';
    end if;
    if appointment_row.payment_status in ('pending','refunded')
      or exists(select 1 from public.payments p where p.appointment_id = appointment_row.id and p.status in ('pending','refunded')) then
      raise exception 'Payment review is required before confirmation';
    end if;
    if appointment_row.deposit_amount > 0 and appointment_row.payment_status <> 'paid' then
      raise exception 'Required payment must be confirmed before appointment confirmation';
    end if;
  elsif status_value = 'cancelled' then
    if appointment_row.checked_in_at is not null
      or exists(select 1 from public.clinical_encounters e where e.appointment_id = appointment_row.id and e.status in ('in_progress','completed')) then
      raise exception 'Appointment transition is not allowed after check-in';
    end if;
    if appointment_row.payment_status in ('paid','pending','refunded')
      or exists(select 1 from public.payments p where p.appointment_id = appointment_row.id and p.status in ('pending','paid','refunded')) then
      raise exception 'Payment review is required before cancellation';
    end if;
  elsif status_value = 'no_show' then
    if appointment_row.status <> 'confirmed' or appointment_row.checked_in_at is not null or appointment_row.clinician_absent
      or exists(select 1 from public.clinical_encounters e where e.appointment_id = appointment_row.id and e.status in ('in_progress','completed')) then
      raise exception 'Appointment transition is not allowed';
    end if;
    appointment_time_value := coalesce(appointment_row.appointment_start_time, appointment_row.appointment_time);
    if appointment_time_value is null then raise exception 'Appointment start time is unavailable'; end if;
    if appointment_row.payment_status in ('pending','refunded')
      or exists(select 1 from public.payments p where p.appointment_id = appointment_row.id and p.status in ('pending','refunded')) then
      raise exception 'Payment review is required before recording no-show';
    end if;
    if appointment_row.appointment_date + appointment_time_value + interval '15 minutes'
      + make_interval(mins => greatest(coalesce(appointment_row.delay_minutes, 0), 0))
      > (now() at time zone 'Asia/Ho_Chi_Minh') then
      raise exception 'Appointment has not started';
    end if;
  end if;

  select * into updated_row from public.transition_clinic_appointment(
    appointment_row.id, null, null, status_value
  );
  if updated_row.id is null then raise exception 'Appointment transition failed'; end if;

  insert into public.admin_events(
    actor_firebase_uid, actor_email, actor_role, event_type, entity_type, entity_id, message, metadata
  ) values (
    actor.firebase_uid, actor.email, actor.role, 'appointment_status_updated', 'appointment', appointment_row.id,
    'Admin changed appointment status to ' || status_value || '.',
    jsonb_build_object('status_before', appointment_row.status, 'status_after', status_value,
      'reason', reason_text, 'changed_at', now())
  );

  return next updated_row;
end;
$$;

revoke all on function public.admin_transition_appointment(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_transition_appointment(uuid, uuid, text, text) to service_role;

create or replace function public.admin_update_appointment_disruption(
  actor_id_value uuid,
  appointment_id_value uuid,
  kind_value text,
  minutes_value integer,
  reason_value text
) returns setof public.appointments
language plpgsql security definer set search_path = public as $$
declare
  actor public.app_users;
  appointment_row public.appointments;
  updated_row public.appointments;
  recipient_id uuid;
  reason_text text := trim(coalesce(reason_value, ''));
  event_type_value text;
begin
  select * into actor from public.app_users
  where id = actor_id_value and status = 'active' and role = 'admin' for update;
  if not found then raise exception 'Admin access required'; end if;
  if kind_value is null or kind_value not in ('delay', 'absent') then raise exception 'Invalid disruption kind'; end if;
  if char_length(reason_text) < 5 or char_length(reason_text) > 500 then raise exception 'Reason must contain 5 to 500 characters'; end if;
  if kind_value = 'delay' and (minutes_value is null or minutes_value < 1 or minutes_value > 240) then
    raise exception 'Delay minutes must be between 1 and 240';
  end if;

  select * into appointment_row from public.appointments where id = appointment_id_value for update;
  if not found then return; end if;
  if appointment_row.status not in ('pending', 'confirmed') or appointment_row.clinician_absent or appointment_row.checked_in_at is not null
    or exists(select 1 from public.clinical_encounters e where e.appointment_id = appointment_row.id and e.status in ('in_progress','completed')) then
    raise exception 'Appointment is not open for disruption handling';
  end if;

  if kind_value = 'absent' then
    event_type_value := 'clinician_marked_absent';
    update public.appointments set clinician_absent = true, absence_source = 'manual', delay_minutes = 0,
      delay_note = reason_text, updated_at = now() where id = appointment_row.id returning * into updated_row;
  else
    event_type_value := 'clinician_delay_updated';
    update public.appointments set clinician_absent = false, absence_source = null, delay_minutes = minutes_value,
      delay_note = reason_text, updated_at = now() where id = appointment_row.id returning * into updated_row;
  end if;

  insert into public.admin_events(
    actor_firebase_uid, actor_email, actor_role, event_type, entity_type, entity_id, message, metadata
  ) values (
    actor.firebase_uid, actor.email, actor.role, event_type_value, 'appointment', appointment_row.id,
    case when kind_value = 'absent' then 'Admin recorded a clinician absence.' else 'Admin recorded a clinician delay.' end,
    jsonb_build_object('reason', reason_text, 'minutes', case when kind_value = 'delay' then minutes_value else null end,
      'changed_at', now())
  );

  select p.app_user_id into recipient_id from public.patient_profiles p
  where p.id = appointment_row.owner_profile_id and p.app_user_id is not null;
  if recipient_id is not null then
    insert into public.clinic_notifications(recipient_user_id, event_type, event_key, title, message, appointment_id, metadata)
    values (
      recipient_id, case when kind_value = 'absent' then 'doctor_absent' else 'doctor_delay' end,
      'admin-disruption:' || appointment_row.id::text || ':' || gen_random_uuid()::text,
      case when kind_value = 'absent' then 'Thay đổi lịch khám' else 'Bác sĩ có thể đến trễ' end,
      case when kind_value = 'absent' then 'Phòng khám đang xử lý lịch khám của bạn và sẽ liên hệ để thống nhất phương án.'
        else 'Giờ khám dự kiến có thể thay đổi. Vui lòng mở MidHealth hoặc liên hệ phòng khám để được cập nhật.' end,
      appointment_row.id, jsonb_build_object('delayMinutes', case when kind_value = 'delay' then minutes_value else null end)
    );
  end if;

  return next updated_row;
end;
$$;

revoke all on function public.admin_update_appointment_disruption(uuid, uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.admin_update_appointment_disruption(uuid, uuid, text, integer, text) to service_role;
notify pgrst, 'reload schema';
