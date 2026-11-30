-- Restore doctor check-in and absence operations expected by the backend.
alter table public.clinical_encounters drop constraint if exists clinical_encounters_status_check;
alter table public.clinical_encounters add constraint clinical_encounters_status_check
  check (status in ('waiting','in_progress','completed'));

create or replace function public.set_clinic_doctor_absence(
  doctor_id_value uuid,
  enabled_value boolean,
  start_date_value date,
  end_date_value date,
  reason_value text
)
returns setof public.doctors
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.doctors;
begin
  select * into d from public.doctors where id=doctor_id_value and clinic_owned for update;
  if not found then return; end if;
  if enabled_value and (start_date_value is null or end_date_value is null or end_date_value<start_date_value) then
    raise exception 'Invalid absence dates';
  end if;
  if d.unavailable_from is not null then
    update public.appointments set clinician_absent=false,absence_source=null where doctor_id=d.id
      and appointment_date between d.unavailable_from and d.unavailable_to and status in ('pending','confirmed')
      and absence_source='schedule' and (not enabled_value or appointment_date not between start_date_value and end_date_value);
  end if;
  update public.doctors set unavailable_from=case when enabled_value then start_date_value else null end,
    unavailable_to=case when enabled_value then end_date_value else null end,
    unavailable_note=case when enabled_value then coalesce(reason_value,'') else '' end
    where id=d.id returning * into d;
  if enabled_value then
    update public.appointments set clinician_absent=true,absence_source='schedule',delay_minutes=0,
      delay_note='Bác sĩ vắng mặt; phòng khám sẽ liên hệ để đổi lịch hoặc hủy.'
      where doctor_id=d.id and appointment_date between start_date_value and end_date_value
        and status in ('pending','confirmed') and not clinician_absent;
  end if;
  return next d;
end $$;
revoke execute on function public.set_clinic_doctor_absence(uuid,boolean,date,date,text) from public, anon, authenticated;
grant execute on function public.set_clinic_doctor_absence(uuid,boolean,date,date,text) to service_role;

create or replace function public.accept_clinic_encounter(encounter_id_value uuid, actor_id_value uuid)
returns setof public.clinical_encounters
language plpgsql
security definer
set search_path = public
as $$
declare
  e public.clinical_encounters;
  a public.appointments;
  actor public.app_users;
begin
  select * into e from public.clinical_encounters where id=encounter_id_value for update;
  if not found then return; end if;
  select * into a from public.appointments where id=e.appointment_id for update;
  select * into actor from public.app_users where id=actor_id_value;
  if not found or actor.role not in ('doctor','head') or actor.status <> 'active' or actor.doctor_id is distinct from e.doctor_id then
    raise exception 'Only the assigned specialist can accept this patient';
  end if;
  if e.status='in_progress' then return next e; return; end if;
  if e.status <> 'waiting' or a.status <> 'confirmed' or a.checked_in_at is null
    or a.appointment_date <> (now() at time zone 'Asia/Ho_Chi_Minh')::date then
    raise exception 'Patient is not ready for examination';
  end if;
  update public.clinical_encounters set status='in_progress',accepted_by=actor_id_value,accepted_at=now()
    where id=e.id returning * into e;
  return next e;
end $$;
revoke execute on function public.accept_clinic_encounter(uuid,uuid) from public, anon, authenticated;
grant execute on function public.accept_clinic_encounter(uuid,uuid) to service_role;

create or replace function public.record_specialty_exam(encounter_id_value uuid, actor_id_value uuid,
  symptoms_value text, diagnosis_value text, next_specialty_id_value uuid default null,
  next_slot_id_value uuid default null, materials_value jsonb default '[]'::jsonb)
returns setof public.clinical_encounters language plpgsql security definer set search_path = public as $$
declare e public.clinical_encounters; a public.appointments; actor public.app_users; material jsonb;
  target_slot public.appointment_slots; referral_count integer;
begin
  select * into e from public.clinical_encounters where id=encounter_id_value for update;
  if not found then return; end if;
  select * into a from public.appointments where id=e.appointment_id for update;
  select * into actor from public.app_users where id=actor_id_value;
  if not found or actor.role not in ('doctor','head') or actor.status <> 'active' or actor.doctor_id is distinct from e.doctor_id then
    raise exception 'Only the assigned specialist can record this exam';
  end if;
  if e.status <> 'in_progress' or a.status <> 'confirmed' or a.checked_in_at is null then
    raise exception 'Doctor must accept the patient before recording the examination';
  end if;
  if a.appointment_date <> (now() at time zone 'Asia/Ho_Chi_Minh')::date then raise exception 'Exam must occur on appointment day'; end if;
  if char_length(trim(coalesce(symptoms_value,''))) < 5 or char_length(trim(coalesce(diagnosis_value,''))) < 2
    or char_length(symptoms_value) > 4000 or char_length(diagnosis_value) > 2000 then raise exception 'Exam details are incomplete'; end if;
  if jsonb_typeof(coalesce(materials_value,'[]'::jsonb)) <> 'array' then raise exception 'Material usage is invalid'; end if;
  if jsonb_array_length(coalesce(materials_value,'[]'::jsonb)) > 30 then raise exception 'Material usage is invalid'; end if;
  for material in select value from jsonb_array_elements(coalesce(materials_value,'[]'::jsonb)) loop
    if char_length(trim(coalesce(material->>'name',''))) not between 2 and 200 then raise exception 'Material usage is invalid'; end if;
    if coalesce(material->>'quantity','') !~ '^[0-9]+$' then raise exception 'Material usage is invalid'; end if;
    if (material->>'quantity')::numeric not between 1 and 10000 then raise exception 'Material usage is invalid'; end if;
  end loop;
  if next_specialty_id_value is not null then
    if e.stage >= 6 or next_specialty_id_value=e.specialty_id or next_slot_id_value is null then
      raise exception 'Referral limit, destination, and available time are required';
    end if;
    if exists(select 1 from public.clinical_encounters where appointment_id=a.id and specialty_id=next_specialty_id_value) then
      raise exception 'Patient already has an encounter in the destination department';
    end if;
    select s.* into target_slot from public.appointment_slots s
      join public.doctors d on d.id=s.doctor_id
      where s.id=next_slot_id_value and s.specialty_id=next_specialty_id_value
        and d.specialty_id=next_specialty_id_value and d.is_active and d.clinic_owned
        and s.slot_date=a.appointment_date and s.is_active
      for update of s;
    if target_slot.id is null then raise exception 'The selected referral time is no longer available'; end if;
    if (target_slot.slot_date + target_slot.start_time) at time zone 'Asia/Ho_Chi_Minh' < now() then
      raise exception 'The selected referral time has already started';
    end if;
    select count(*) into referral_count from public.clinical_encounters where referred_slot_id=target_slot.id;
    if target_slot.booked_count + referral_count >= target_slot.capacity then
      raise exception 'The selected referral time is full';
    end if;
  elsif next_slot_id_value is not null then
    raise exception 'Referral time requires a destination department';
  end if;
  update public.clinical_encounters set symptoms=trim(symptoms_value),provisional_diagnosis=trim(diagnosis_value),
    status='completed',completed_by=actor_id_value,completed_at=now() where id=e.id returning * into e;
  for material in select value from jsonb_array_elements(coalesce(materials_value,'[]'::jsonb)) loop
    insert into public.clinical_material_usage(appointment_id,material_name,quantity,entered_by)
      values(a.id,trim(material->>'name'),(material->>'quantity')::integer,actor_id_value);
  end loop;
  if next_specialty_id_value is not null then
    insert into public.clinical_encounters(appointment_id,stage,specialty_id,doctor_id,referred_slot_id)
      values(a.id,e.stage+1,next_specialty_id_value,target_slot.doctor_id,target_slot.id);
  end if;
  return next e;
end $$;
revoke execute on function public.record_specialty_exam(uuid,uuid,text,text,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.record_specialty_exam(uuid,uuid,text,text,uuid,uuid,jsonb) to service_role;

notify pgrst, 'reload schema';
