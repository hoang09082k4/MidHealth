-- Apply the public website's booking settings in the same transaction as the reservation.
create or replace function public.check_clinic_online_booking(slot_id_value uuid, excluded_appointment_id uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  slot public.appointment_slots;
  settings jsonb;
  lead_minutes integer;
  max_days integer;
  gap_minutes integer;
  daily_limit integer;
begin
  select * into slot from public.appointment_slots where id = slot_id_value;
  if not found then raise exception 'Slot is unavailable'; end if;

  perform pg_advisory_xact_lock(7253881, slot.slot_date - date '2000-01-01');
  select profile->'onlineBooking' into settings from public.clinic_profile where id = true;
  if settings->'enabled' = 'false'::jsonb then raise exception 'Online booking is paused'; end if;

  lead_minutes := case when settings->>'minLeadMinutes' ~ '^\d{1,5}$' then (settings->>'minLeadMinutes')::integer else 0 end;
  max_days := case when settings->>'maxAdvanceDays' ~ '^\d{1,3}$' then (settings->>'maxAdvanceDays')::integer end;
  gap_minutes := case when settings->>'gapMinutes' ~ '^\d{1,3}$' then (settings->>'gapMinutes')::integer else 0 end;
  daily_limit := case when settings->>'dailyLimit' ~ '^[1-9]\d{0,4}$' then (settings->>'dailyLimit')::integer end;

  if (slot.slot_date + slot.start_time) at time zone 'Asia/Ho_Chi_Minh' < clock_timestamp() + make_interval(mins => lead_minutes) then
    raise exception 'Booking lead time not met';
  end if;
  if max_days is not null and slot.slot_date > (clock_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date + max_days then
    raise exception 'Outside booking horizon';
  end if;
  if daily_limit is not null and (
    select count(*) from public.appointments a
    where a.appointment_date = slot.slot_date and a.status in ('pending','confirmed','completed')
      and a.id is distinct from excluded_appointment_id
  ) >= daily_limit then
    raise exception 'Clinic daily booking limit reached';
  end if;
  if gap_minutes > 0 and exists (
    select 1 from public.appointments a
    where a.appointment_date = slot.slot_date and a.doctor_id = slot.doctor_id
      and a.status in ('pending','confirmed','completed') and a.appointment_slot_id is distinct from slot.id
      and a.id is distinct from excluded_appointment_id
      and abs(extract(epoch from (coalesce(a.appointment_start_time, a.appointment_time) - slot.start_time))) < gap_minutes * 60
  ) then
    raise exception 'Doctor booking interval not met';
  end if;
end $$;
revoke execute on function public.check_clinic_online_booking(uuid,uuid) from public, anon, authenticated;
grant execute on function public.check_clinic_online_booking(uuid,uuid) to service_role;

create or replace function public.create_clinic_web_booking(booking jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.check_clinic_online_booking((booking->>'appointment_slot_id')::uuid);
  return public.create_clinic_booking(booking);
end $$;
revoke execute on function public.create_clinic_web_booking(jsonb) from public, anon, authenticated;
grant execute on function public.create_clinic_web_booking(jsonb) to service_role;

create or replace function public.reschedule_clinic_web_appointment(appointment_id_value uuid, new_slot_id_value uuid)
returns setof public.appointments language plpgsql security definer set search_path = public as $$
begin
  perform public.check_clinic_online_booking(new_slot_id_value, appointment_id_value);
  return query select * from public.reschedule_clinic_appointment(appointment_id_value, new_slot_id_value);
end $$;
revoke execute on function public.reschedule_clinic_web_appointment(uuid,uuid) from public, anon, authenticated;
grant execute on function public.reschedule_clinic_web_appointment(uuid,uuid) to service_role;
notify pgrst, 'reload schema';
