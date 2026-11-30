-- Route every checked-in appointment to the active head of its booked specialty.
-- This makes the head's initial assessment the first clinical encounter; specialist
-- referrals are created later by record_specialty_exam.
update public.clinical_encounters e
set doctor_id=head.id
from public.appointments a
cross join lateral (
  select d.id
  from public.doctors d
  join public.app_users u on u.doctor_id=d.id
  where d.specialty_id=a.specialty_id and d.is_active and d.clinic_owned
    and u.role='head' and u.status='active'
  order by u.created_at,d.id
  limit 1
) head
where a.id=e.appointment_id
  and e.stage=1 and e.status='waiting'
  and e.accepted_at is null and e.completed_at is null
  and a.status='confirmed' and a.checked_in_at is not null;

create or replace function public.check_in_clinic_appointment(
  appointment_id_value uuid,
  patient_name_value text,
  birth_date_value date,
  actor_id_value uuid
)
returns setof public.appointments
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.appointments;
  p public.patient_medical_profiles;
  head_doctor_id uuid;
begin
  select * into a from public.appointments where id=appointment_id_value for update;
  if not found then return; end if;
  if a.status <> 'confirmed' or a.clinician_absent then
    raise exception 'Appointment is not open for check-in';
  end if;
  if a.final_amount > 0 and a.payment_status <> 'paid' then
    raise exception 'Deposit must be paid before check-in';
  end if;
  if a.appointment_date <> (now() at time zone 'Asia/Ho_Chi_Minh')::date then
    raise exception 'Check-in is only available on appointment day';
  end if;
  select * into p from public.patient_medical_profiles where id=a.patient_medical_profile_id;
  if not found or lower(trim(p.full_name))<>lower(trim(patient_name_value))
    or p.date_of_birth is distinct from birth_date_value then
    raise exception 'Patient identity does not match';
  end if;
  if a.checked_in_at is not null then return next a; return; end if;

  select d.id into head_doctor_id
  from public.doctors d
  join public.app_users u on u.doctor_id=d.id
  where d.specialty_id=a.specialty_id
    and d.is_active and d.clinic_owned
    and u.role='head' and u.status='active'
  order by u.created_at,d.id
  limit 1;
  if head_doctor_id is null then
    raise exception 'No active department head is configured for this specialty';
  end if;

  update public.appointments
    set checked_in_at=now(),checked_in_by=actor_id_value
    where id=a.id returning * into a;
  insert into public.clinical_encounters(appointment_id,stage,specialty_id,doctor_id)
    values(a.id,1,a.specialty_id,head_doctor_id)
    on conflict (appointment_id,stage) do nothing;
  return next a;
end
$$;

revoke execute on function public.check_in_clinic_appointment(uuid,text,date,uuid)
  from public, anon, authenticated;
grant execute on function public.check_in_clinic_appointment(uuid,text,date,uuid)
  to service_role;

notify pgrst, 'reload schema';
