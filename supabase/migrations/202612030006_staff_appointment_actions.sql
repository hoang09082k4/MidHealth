-- Reception staff can confirm, reschedule, or cancel an appointment after recording patient contact.
create or replace function public.staff_manage_appointment(
  actor_id_value uuid,
  appointment_id_value uuid,
  action_value text,
  reason_value text,
  new_slot_id_value uuid default null,
  patient_confirmed_value boolean default false
) returns setof public.appointments
language plpgsql security definer set search_path = public as $$
declare
  actor public.app_users;
  appointment_row public.appointments;
  updated_row public.appointments;
  slot_row public.appointment_slots;
  doctor_row public.doctors;
  reason_text text := trim(coalesce(reason_value, ''));
  previous_slot_id uuid;
  recommended_follow_up_date date;
begin
  select * into actor from public.app_users
  where id = actor_id_value and status = 'active' and role = 'staff' for update;
  if not found then raise exception 'Staff access required'; end if;
  if action_value is null or action_value not in ('confirm', 'cancel', 'reschedule') then raise exception 'Invalid staff appointment action'; end if;
  if char_length(reason_text) < 5 or char_length(reason_text) > 500 then raise exception 'Reason must contain 5 to 500 characters'; end if;
  if action_value in ('cancel', 'reschedule') and patient_confirmed_value is not true then
    raise exception 'Patient confirmation is required';
  end if;

  if action_value = 'reschedule' then
    select * into appointment_row from public.appointments where id = appointment_id_value;
    if not found then return; end if;
    if appointment_row.status not in ('pending', 'confirmed') or appointment_row.checked_in_at is not null
      or exists(select 1 from public.clinical_encounters e where e.appointment_id = appointment_row.id and e.status in ('in_progress','completed')) then
      raise exception 'Appointment cannot be rescheduled';
    end if;
    if new_slot_id_value is null then raise exception 'A new appointment slot is required'; end if;
    if appointment_row.appointment_slot_id = new_slot_id_value then raise exception 'Choose a different appointment slot'; end if;

    -- Claim the target doctor's capacity before locking the appointment, matching the clinic reschedule lock order.
    select * into slot_row from public.claim_appointment_slot(new_slot_id_value);
    if not found then raise exception 'New slot is unavailable'; end if;
    select * into appointment_row from public.appointments where id = appointment_id_value for update;
    if not found then raise exception 'Appointment cannot be rescheduled'; end if;
    if appointment_row.status not in ('pending', 'confirmed') or appointment_row.checked_in_at is not null
      or exists(select 1 from public.clinical_encounters e where e.appointment_id = appointment_row.id and e.status in ('in_progress','completed')) then
      raise exception 'Appointment cannot be rescheduled';
    end if;
    if appointment_row.payment_status in ('pending','refunded') or exists(
      select 1 from public.payments p where p.appointment_id = appointment_row.id and p.status in ('pending','refunded')
    ) then raise exception 'Payment review is required before rescheduling'; end if;
    select * into doctor_row from public.doctors where id = slot_row.doctor_id and is_active = true;
    if not found or doctor_row.specialty_id <> appointment_row.specialty_id
      or (slot_row.specialty_id is not null and slot_row.specialty_id <> appointment_row.specialty_id) then
      raise exception 'New doctor must have the same specialty';
    end if;
    if appointment_row.follow_up_from_appointment_id is not null then
      select follow_up_date into recommended_follow_up_date from public.appointment_clinical_notes
        where appointment_id = appointment_row.follow_up_from_appointment_id;
      if recommended_follow_up_date is null or slot_row.slot_date < recommended_follow_up_date then
        raise exception 'Follow-up appointment must be on or after the recommended date';
      end if;
    end if;
    previous_slot_id := appointment_row.appointment_slot_id;
    update public.appointments set appointment_slot_id = slot_row.id, doctor_id = doctor_row.id,
      appointment_date = slot_row.slot_date, appointment_time = slot_row.start_time,
      appointment_start_time = slot_row.start_time, appointment_end_time = slot_row.end_time,
      appointment_time_text = left(slot_row.start_time::text,5) || '-' || left(slot_row.end_time::text,5),
      doctor_name_text = doctor_row.full_name, clinician_absent = false, absence_source = null,
      delay_minutes = 0, delay_note = null, rescheduled_at = now()
    where id = appointment_row.id returning * into updated_row;
    if previous_slot_id is not null then perform public.release_appointment_slot(previous_slot_id); end if;
  else
    select * into appointment_row from public.appointments where id = appointment_id_value for update;
    if not found then return; end if;
    if appointment_row.status not in ('pending', 'confirmed') then raise exception 'Appointment is closed'; end if;
    if appointment_row.checked_in_at is not null
      or exists(select 1 from public.clinical_encounters e where e.appointment_id = appointment_row.id and e.status in ('in_progress','completed')) then
      raise exception 'Appointment transition is not allowed after check-in';
    end if;
    if action_value = 'confirm' then
      if appointment_row.status <> 'pending' then raise exception 'Appointment transition is not allowed'; end if;
      if appointment_row.payment_status in ('pending','refunded') or exists(
        select 1 from public.payments p where p.appointment_id = appointment_row.id and p.status in ('pending','refunded')
      ) then raise exception 'Payment review is required before confirmation'; end if;
      if appointment_row.deposit_amount > 0 and appointment_row.payment_status <> 'paid' then
        raise exception 'Required payment must be confirmed before appointment confirmation';
      end if;
      select * into updated_row from public.transition_clinic_appointment(appointment_row.id, null, null, 'confirmed');
    else
      if appointment_row.payment_status in ('paid','pending','refunded') or exists(
        select 1 from public.payments p where p.appointment_id = appointment_row.id and p.status in ('pending','paid','refunded')
      ) then raise exception 'Payment review is required before cancellation'; end if;
      select * into updated_row from public.transition_clinic_appointment(appointment_row.id, null, null, 'cancelled');
    end if;
  end if;

  if updated_row.id is null then raise exception 'Appointment action failed'; end if;
  insert into public.admin_events(
    actor_firebase_uid, actor_email, actor_role, event_type, entity_type, entity_id, message, metadata
  ) values (
    actor.firebase_uid, actor.email, actor.role, 'staff_appointment_' || action_value, 'appointment', updated_row.id,
    'Reception staff performed appointment action: ' || action_value || '.',
    jsonb_build_object('action', action_value, 'reason', reason_text, 'patient_confirmed', patient_confirmed_value,
      'previous_status', appointment_row.status, 'current_status', updated_row.status,
      'previous_slot_id', appointment_row.appointment_slot_id, 'current_slot_id', updated_row.appointment_slot_id,
      'changed_at', now())
  );
  return next updated_row;
end;
$$;

revoke all on function public.staff_manage_appointment(uuid, uuid, text, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.staff_manage_appointment(uuid, uuid, text, text, uuid, boolean) to service_role;
notify pgrst, 'reload schema';
