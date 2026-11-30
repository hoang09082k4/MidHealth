-- MidHealth schedule approval and structured follow-up workflow
alter table public.appointments add column if not exists follow_up_from_appointment_id uuid references public.appointments(id);
alter table public.appointment_clinical_notes add column if not exists follow_up_date date, add column if not exists follow_up_purpose text, add column if not exists follow_up_instructions text;

create table if not exists public.doctor_schedule_proposals (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references public.doctors(id),
  requested_by uuid not null references public.app_users(id),
  slot_id uuid references public.appointment_slots(id),
  parent_proposal_id uuid references public.doctor_schedule_proposals(id),
  action text not null check (action in ('create','update')),
  slot_date date not null,
  start_time time not null,
  end_time time not null,
  capacity integer not null check (capacity between 1 and 100),
  status text not null default 'pending' check (status in ('pending','returned','approved','rejected')),
  decision_note text,
  decided_by uuid references public.app_users(id),
  decided_at timestamptz,
  published_slot_id uuid references public.appointment_slots(id),
  submitted_at timestamptz not null default now(),
  check (end_time > start_time),
  check ((action = 'create' and slot_id is null) or (action = 'update' and slot_id is not null)),
  check ((status = 'pending' and decided_by is null and decided_at is null)
    or (status <> 'pending' and decided_by is not null and decided_at is not null))
);
create index if not exists doctor_schedule_proposals_doctor_status_idx
  on public.doctor_schedule_proposals(doctor_id,status,submitted_at desc);
alter table public.doctor_schedule_proposals enable row level security;
revoke all on public.doctor_schedule_proposals from public, anon, authenticated;
grant all on public.doctor_schedule_proposals to service_role;


create or replace function public.prevent_overlapping_active_clinic_slots()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.is_active and new.end_time is not null then
    perform pg_advisory_xact_lock(hashtextextended(new.doctor_id::text || ':' || new.slot_date::text, 0));
  end if;
  if new.is_active and new.end_time is not null and exists (
    select 1 from public.appointment_slots s
    where s.doctor_id = new.doctor_id and s.slot_date = new.slot_date and s.is_active
      and s.end_time is not null and s.id <> new.id
      and s.start_time < new.end_time and s.end_time > new.start_time
  ) then raise exception 'Overlapping active clinic schedule'; end if;
  return new;
end $$;
drop trigger if exists prevent_overlapping_active_clinic_slots on public.appointment_slots;
create trigger prevent_overlapping_active_clinic_slots before insert or update of doctor_id,slot_date,start_time,end_time,is_active
on public.appointment_slots for each row execute function public.prevent_overlapping_active_clinic_slots();


create or replace function public.create_clinic_booking(booking jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  requested public.appointments;
  saved public.appointments;
  ticket public.queue_tickets;
  slot public.appointment_slots;
  patient public.patient_medical_profiles;
  fee numeric;
  deposit_percent numeric;
  number integer;
begin
  requested := jsonb_populate_record(null::public.appointments, booking);
  select * into patient from public.patient_medical_profiles
    where id = requested.patient_medical_profile_id and owner_profile_id = requested.owner_profile_id for share;
  if not found then raise exception 'Patient profile does not belong to appointment owner'; end if;
  if requested.follow_up_from_appointment_id is not null and not exists (
    select 1 from public.appointments source
      join public.appointment_clinical_notes note on note.appointment_id=source.id
    where source.id=requested.follow_up_from_appointment_id
      and source.owner_profile_id=patient.owner_profile_id and source.status='completed'
      and note.follow_up_date is not null
  ) then raise exception 'Follow-up source is not an eligible visit'; end if;
  select * into slot from public.claim_appointment_slot(requested.appointment_slot_id);
  if not found then raise exception 'Slot is unavailable' using errcode = 'P0001'; end if;
  -- The slot row remains locked until both appointment and ticket are committed.
  if exists (select 1 from public.appointments where appointment_slot_id = slot.id
    and patient_medical_profile_id = patient.id and status in ('pending', 'confirmed')) then
    raise exception 'Patient already booked this slot';
  end if;
  select coalesce(d.consultation_fee, c.consultation_fee) into fee from public.clinic_specialties c
    join public.doctors d on d.specialty_id = c.id
    where d.id = slot.doctor_id and d.is_active and d.clinic_owned and c.is_active and c.clinic_owned
      and requested.doctor_id = d.id and requested.specialty_id = c.id for share of c, d;
  if fee is null or fee < 0 or fee <> trunc(fee) then raise exception 'Consultation fee is not configured'; end if;
  if requested.final_amount is distinct from fee then raise exception 'Consultation fee changed'; end if;
  select case when profile->>'depositPercent' ~ '^[0-9]{1,3}$'
    then (profile->>'depositPercent')::numeric else 30 end into deposit_percent
    from public.clinic_profile where id=true;
  deposit_percent := coalesce(deposit_percent,30);
  if deposit_percent < 1 or deposit_percent > 100 then raise exception 'Deposit percentage is invalid'; end if;
  insert into public.appointments (
    owner_profile_id, patient_medical_profile_id, appointment_slot_id, appointment_type,
    doctor_id, specialty_id, appointment_date, appointment_time, appointment_start_time,
    appointment_end_time, follow_up_from_appointment_id, appointment_time_text, patient_name, patient_phone, reason, note,
    status, insurance_used, insurance_type, insurance_rate, original_amount, insurance_discount,
    final_amount, deposit_amount, payment_status, workplace_text, clinic_snapshot, doctor_name_text, specialty_text
  ) values (
    patient.owner_profile_id, patient.id, slot.id, 'doctor', requested.doctor_id, requested.specialty_id,
    slot.slot_date, slot.start_time, slot.start_time, slot.end_time, requested.follow_up_from_appointment_id, requested.appointment_time_text,
    patient.full_name, patient.phone, requested.reason, requested.note, case when fee=0 then 'confirmed' else 'pending' end,
    coalesce(requested.insurance_used,false), requested.insurance_type, 0, fee, 0, fee, ceil(fee*deposit_percent/100),
    case when fee = 0 then 'paid' else 'unpaid' end, requested.workplace_text, requested.clinic_snapshot,
    (select full_name from public.doctors where id = slot.doctor_id),
    (select name from public.clinic_specialties where id = requested.specialty_id)
  ) returning * into saved;
  number := public.allocate_queue_number();
  if number is null then raise exception 'Queue counter is not initialized'; end if;
  insert into public.queue_tickets (
    appointment_id, owner_profile_id, patient_medical_profile_id, ticket_code,
    appointment_code, patient_code, queue_number, current_number, status
  ) values (
    saved.id, patient.owner_profile_id, patient.id, 'MHQ' || lpad(number::text, greatest(4,length(number::text)), '0'),
    'MHA' || to_char(now() at time zone 'Asia/Ho_Chi_Minh','YYMMDD') || '-' || number::text,
    'MHP-' || upper(substr(replace(patient.id::text,'-',''),1,12)), number, 0, 'waiting'
  ) returning * into ticket;
  return jsonb_build_object('appointment',to_jsonb(saved),'ticket',to_jsonb(ticket));
end $$;
revoke execute on function public.create_clinic_booking(jsonb) from public, anon, authenticated;
grant execute on function public.create_clinic_booking(jsonb) to service_role;
notify pgrst, 'reload schema';
drop function if exists public.finalize_clinic_visit(uuid,uuid,text,text,text,text,boolean,jsonb,jsonb);
create or replace function public.finalize_clinic_visit(appointment_id_value uuid, actor_id_value uuid,
  summary_value text, diagnosis_value text, care_plan_value text, follow_up_value text,
  follow_up_date_value date, follow_up_purpose_value text, follow_up_instructions_value text,
  allergies_reviewed_value boolean, medicines_value jsonb, materials_value jsonb)
returns setof public.appointments language plpgsql security definer set search_path = public as $$
declare a public.appointments; actor public.app_users; medicine jsonb; material jsonb;
begin
  select * into a from public.appointments where id=appointment_id_value for update;
  if not found then return; end if;
  select * into actor from public.app_users where id=actor_id_value;
  if not found or actor.role <> 'head' or actor.status <> 'active' or actor.doctor_id is null
    or not exists(select 1 from public.doctors d where d.id=actor.doctor_id and d.specialty_id=a.specialty_id)
    then raise exception 'Only the department head may finalize this visit'; end if;
  if a.status <> 'confirmed' or a.checked_in_at is null then raise exception 'Visit is not ready'; end if;
  if not exists(select 1 from public.clinical_encounters where appointment_id=a.id and status='completed')
    or exists(select 1 from public.clinical_encounters where appointment_id=a.id and status in ('waiting','in_progress'))
    then raise exception 'All specialist results are required'; end if;
  if char_length(trim(coalesce(summary_value,''))) < 10 or char_length(trim(coalesce(diagnosis_value,''))) < 2
    or char_length(trim(coalesce(care_plan_value,''))) < 10 then raise exception 'Final diagnosis is incomplete'; end if;
  if (follow_up_date_value is null) <> (nullif(trim(coalesce(follow_up_purpose_value,'')),'') is null)
    or (follow_up_date_value is null) <> (nullif(trim(coalesce(follow_up_instructions_value,'')),'') is null)
    then raise exception 'Follow-up date, purpose and instructions must be completed together'; end if;
  if follow_up_date_value is not null and follow_up_date_value < (now() at time zone 'Asia/Ho_Chi_Minh')::date
    then raise exception 'Follow-up date cannot be in the past'; end if;
  if char_length(coalesce(follow_up_purpose_value,'')) > 1000 or char_length(coalesce(follow_up_instructions_value,'')) > 2000
    or char_length(coalesce(follow_up_value,'')) > 2000 then raise exception 'Follow-up details are too long'; end if;
  if jsonb_typeof(coalesce(medicines_value,'[]'::jsonb)) <> 'array' then raise exception 'Prescription is invalid'; end if;
  if jsonb_array_length(coalesce(medicines_value,'[]'::jsonb)) > 30 then raise exception 'Prescription is invalid'; end if;
  if jsonb_typeof(coalesce(materials_value,'[]'::jsonb)) <> 'array' then raise exception 'Material usage is invalid'; end if;
  if jsonb_array_length(coalesce(materials_value,'[]'::jsonb)) > 30 then raise exception 'Material usage is invalid'; end if;
  if jsonb_array_length(coalesce(medicines_value,'[]'::jsonb)) > 0 and allergies_reviewed_value is not true
    then raise exception 'Allergies and medication history must be reviewed before prescribing'; end if;
  for medicine in select value from jsonb_array_elements(coalesce(medicines_value,'[]'::jsonb)) loop
    if char_length(trim(coalesce(medicine->>'name',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'dosage',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'frequency',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'duration',''))) not between 2 and 200 then raise exception 'Prescription is invalid'; end if;
    if coalesce(medicine->>'quantity','') !~ '^[0-9]+$' then raise exception 'Prescription is invalid'; end if;
    if (medicine->>'quantity')::numeric not between 1 and 1000 then raise exception 'Prescription is invalid'; end if;
  end loop;
  for material in select value from jsonb_array_elements(coalesce(materials_value,'[]'::jsonb)) loop
    if char_length(trim(coalesce(material->>'name',''))) not between 2 and 200 then raise exception 'Material usage is invalid'; end if;
    if coalesce(material->>'quantity','') !~ '^[0-9]+$' then raise exception 'Material usage is invalid'; end if;
    if (material->>'quantity')::numeric not between 1 and 10000 then raise exception 'Material usage is invalid'; end if;
  end loop;
  insert into public.appointment_clinical_notes(appointment_id,clinician_name,summary,diagnosis,care_plan,follow_up,follow_up_date,follow_up_purpose,follow_up_instructions,allergies_reviewed,entered_by)
    values(a.id,coalesce(actor.full_name,(select full_name from public.doctors where id=actor.doctor_id)),trim(summary_value),trim(diagnosis_value),trim(care_plan_value),trim(follow_up_value),follow_up_date_value,nullif(trim(coalesce(follow_up_purpose_value,'')),''),nullif(trim(coalesce(follow_up_instructions_value,'')),''),coalesce(allergies_reviewed_value,false),actor_id_value);
  for medicine in select value from jsonb_array_elements(coalesce(medicines_value,'[]'::jsonb)) loop
    insert into public.prescription_items(appointment_id,medicine_name,dosage,frequency,duration,quantity,entered_by)
      values(a.id,medicine->>'name',medicine->>'dosage',medicine->>'frequency',medicine->>'duration',(medicine->>'quantity')::integer,actor_id_value);
  end loop;
  for material in select value from jsonb_array_elements(coalesce(materials_value,'[]'::jsonb)) loop
    insert into public.clinical_material_usage(appointment_id,material_name,quantity,entered_by)
      values(a.id,material->>'name',(material->>'quantity')::integer,actor_id_value);
  end loop;
  return query select * from public.transition_clinic_appointment(a.id,null,null,'completed');
end $$;
revoke execute on function public.finalize_clinic_visit(uuid,uuid,text,text,text,text,date,text,text,boolean,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.finalize_clinic_visit(uuid,uuid,text,text,text,text,date,text,text,boolean,jsonb,jsonb) to service_role;

create or replace function public.finalize_clinic_visit(appointment_id_value uuid, actor_id_value uuid,
  summary_value text, diagnosis_value text, care_plan_value text, follow_up_value text,
  allergies_reviewed_value boolean, medicines_value jsonb, materials_value jsonb)
returns setof public.appointments language sql security definer set search_path = public as $$
  select * from public.finalize_clinic_visit(appointment_id_value, actor_id_value, summary_value,
    diagnosis_value, care_plan_value, follow_up_value, null::date, null::text, null::text,
    allergies_reviewed_value, medicines_value, materials_value)
$$;
revoke execute on function public.finalize_clinic_visit(uuid,uuid,text,text,text,text,boolean,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.finalize_clinic_visit(uuid,uuid,text,text,text,text,boolean,jsonb,jsonb) to service_role;

create or replace function public.review_doctor_schedule_proposal(
  proposal_id_value uuid, actor_id_value uuid, decision_value text, note_value text
) returns setof public.doctor_schedule_proposals
language plpgsql security definer set search_path = public as $$
declare proposal public.doctor_schedule_proposals; actor public.app_users; doctor public.doctors;
  target_slot public.appointment_slots; referral_count integer := 0; used_capacity integer := 0;
begin
  if decision_value not in ('approved','returned','rejected') then raise exception 'Invalid schedule decision'; end if;
  if decision_value in ('returned','rejected') and char_length(trim(coalesce(note_value,''))) < 5 then
    raise exception 'A reason is required when returning or rejecting a proposal';
  end if;
  if char_length(coalesce(note_value,'')) > 1000 then raise exception 'Decision note is too long'; end if;
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role <> 'head' or actor.doctor_id is null then raise exception 'Only an active department head can review a schedule proposal'; end if;
  select * into proposal from public.doctor_schedule_proposals where id=proposal_id_value for update;
  if not found or proposal.status <> 'pending' then raise exception 'Schedule proposal is no longer pending'; end if;
  select * into doctor from public.doctors where id=proposal.doctor_id and clinic_owned;
  if not found or doctor.specialty_id is distinct from (select specialty_id from public.doctors where id=actor.doctor_id and clinic_owned) then
    raise exception 'Schedule proposal is outside the reviewer specialty';
  end if;
  if decision_value = 'approved' then
    if not doctor.is_active then raise exception 'Cannot publish a schedule for an inactive doctor'; end if;
    if proposal.slot_date < (now() at time zone 'Asia/Ho_Chi_Minh')::date
      or (proposal.slot_date = (now() at time zone 'Asia/Ho_Chi_Minh')::date
        and proposal.start_time <= (now() at time zone 'Asia/Ho_Chi_Minh')::time) then raise exception 'Schedule proposal is no longer in the future'; end if;
    if doctor.unavailable_from is not null and proposal.slot_date between doctor.unavailable_from and doctor.unavailable_to then
      raise exception 'Doctor is marked unavailable on the requested date';
    end if;
    if proposal.action = 'update' then
      select * into target_slot from public.appointment_slots where id=proposal.slot_id and doctor_id=proposal.doctor_id for update;
      if not found then raise exception 'Proposed schedule slot no longer exists'; end if;
      select count(*) into referral_count from public.clinical_encounters where referred_slot_id=target_slot.id;
      used_capacity := target_slot.booked_count + referral_count;
      if used_capacity > 0 and (proposal.slot_date <> target_slot.slot_date
        or proposal.start_time <> target_slot.start_time or proposal.end_time <> target_slot.end_time
        or proposal.capacity < used_capacity) then raise exception 'A slot with bookings cannot be moved or reduced below its reserved capacity'; end if;
      update public.appointment_slots set slot_date=proposal.slot_date,start_time=proposal.start_time,
        end_time=proposal.end_time,capacity=proposal.capacity where id=target_slot.id returning * into target_slot;
    else
      insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time,capacity,is_active)
        values(doctor.id,doctor.specialty_id,proposal.slot_date,proposal.start_time,proposal.end_time,proposal.capacity,true)
        returning * into target_slot;
    end if;
  end if;
  update public.doctor_schedule_proposals set status=decision_value,
    decision_note=nullif(trim(coalesce(note_value,'')),''),decided_by=actor.id,decided_at=now(),
    published_slot_id=case when decision_value='approved' then target_slot.id else null end
    where id=proposal.id returning * into proposal;
  return next proposal;
end $$;
revoke execute on function public.review_doctor_schedule_proposal(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.review_doctor_schedule_proposal(uuid,uuid,text,text) to service_role;

notify pgrst, 'reload schema';

