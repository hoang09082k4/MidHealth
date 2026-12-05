-- Save visit details and referral together, honor availability and preserve closed prescriptions.

begin;

create or replace function public.record_specialty_exam(encounter_id_value uuid, actor_id_value uuid,
  symptoms_value text, diagnosis_value text, next_specialty_id_value uuid default null,
  next_slot_id_value uuid default null, materials_value jsonb default '[]'::jsonb)
returns setof public.clinical_encounters language plpgsql security definer set search_path = public as $$
declare e public.clinical_encounters; a public.appointments; actor public.app_users; material jsonb;
  target_slot public.appointment_slots; referred_slot public.appointment_slots; referral_count integer; visit_date date;
begin
  select * into e from public.clinical_encounters where id=encounter_id_value for update;
  if not found then return; end if;
  select * into a from public.appointments where id=e.appointment_id for update;
  if e.referred_slot_id is not null then
    select * into referred_slot from public.appointment_slots where id=e.referred_slot_id;
    if not found then raise exception 'The referred appointment slot no longer exists'; end if;
    visit_date := referred_slot.slot_date;
  else
    visit_date := a.appointment_date;
  end if;
  select * into actor from public.app_users where id=actor_id_value;
  if not found or actor.role not in ('doctor','head') or actor.status <> 'active' or actor.doctor_id is distinct from e.doctor_id then
    raise exception 'Only the assigned specialist can record this exam';
  end if;
  if e.status <> 'in_progress' or a.status <> 'confirmed' or a.checked_in_at is null then raise exception 'Doctor must accept the patient before recording the examination'; end if;
  if visit_date > (now() at time zone 'Asia/Ho_Chi_Minh')::date then raise exception 'The scheduled visit day has not arrived'; end if;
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
        and (d.unavailable_from is null or s.slot_date not between d.unavailable_from and d.unavailable_to)
        and s.slot_date >= (now() at time zone 'Asia/Ho_Chi_Minh')::date
        and s.slot_date <= (now() at time zone 'Asia/Ho_Chi_Minh')::date + 180 and s.is_active
      for update of s for share of d;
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

create or replace function public.commit_specialty_exam(
  encounter_id_value uuid, actor_id_value uuid, details_value text,
  next_specialty_id_value uuid default null, next_slot_id_value uuid default null,
  referral_reason_value text default null, referral_discussed_value boolean default false
) returns table(exam jsonb, result_at timestamptz, replayed boolean)
language plpgsql security definer set search_path = public as $$
declare
  source_exam public.clinical_encounters;
  destination public.clinical_encounters;
  actor public.app_users;
  saved public.clinical_note_addenda;
  details jsonb;
  reason text := trim(coalesce(referral_reason_value, ''));
  marker text := 'Kết quả khám chuyên khoa [' || encounter_id_value || ']: ';
begin
  if details_value is null or char_length(details_value) > 3800 then raise exception 'Invalid clinical result length'; end if;
  details := details_value::jsonb;
  if jsonb_typeof(details) is distinct from 'object' then raise exception 'Invalid clinical result'; end if;
  if (next_specialty_id_value is null) <> (next_slot_id_value is null)
    or (next_slot_id_value is not null and (reason='' or char_length(reason)>500 or referral_discussed_value is not true))
    then raise exception 'Referral schedule, reason and confirmation are required'; end if;

  select * into source_exam from public.clinical_encounters where id=encounter_id_value for update;
  if not found then return; end if;
  select * into actor from public.app_users where id=actor_id_value;
  if not found or actor.role not in ('doctor','head') or actor.status <> 'active'
    or actor.doctor_id is distinct from source_exam.doctor_id then
    raise exception 'Only the assigned specialist can record this exam';
  end if;

  if source_exam.status='completed' then
    select * into saved from public.clinical_note_addenda
      where appointment_id=source_exam.appointment_id and left(content,char_length(marker))=marker
      order by created_at desc,id desc limit 1;
    if not found or substring(saved.content from char_length(marker)+1)::jsonb is distinct from details then
      raise exception 'The clinical result was already saved or changed';
    end if;
    select * into destination from public.clinical_encounters
      where appointment_id=source_exam.appointment_id and stage=source_exam.stage+1;
    if destination.specialty_id is distinct from next_specialty_id_value
      or destination.referred_slot_id is distinct from next_slot_id_value
      or (next_slot_id_value is not null and destination.referral_reason is distinct from reason) then
      raise exception 'The existing referral differs from this request';
    end if;
    return query select to_jsonb(source_exam),saved.created_at,true;
    return;
  end if;

  if next_slot_id_value is not null then
    select * into source_exam from public.record_specialty_exam_with_referral(encounter_id_value, actor_id_value,
      details->>'symptoms', details->>'diagnosis', next_specialty_id_value, next_slot_id_value, reason, referral_discussed_value);
  else
    select * into source_exam from public.record_specialty_exam(encounter_id_value, actor_id_value,
      details->>'symptoms', details->>'diagnosis');
  end if;
  if source_exam.id is null then raise exception 'The examination could not be recorded'; end if;

  insert into public.clinical_note_addenda(appointment_id, entered_by, author_name, content)
    values(source_exam.appointment_id, actor_id_value,
      coalesce((select full_name from public.doctors where id=actor.doctor_id), actor.full_name, 'Bác sĩ'), marker || details_value)
    returning * into saved;
  return query select to_jsonb(source_exam),saved.created_at,false;
end $$;
revoke execute on function public.commit_specialty_exam(uuid,uuid,text,uuid,uuid,text,boolean) from public, anon, authenticated;
grant execute on function public.commit_specialty_exam(uuid,uuid,text,uuid,uuid,text,boolean) to service_role;

create or replace function public.record_doctor_no_prescription(
  appointment_id_value uuid,
  actor_id_value uuid,
  decision_note_value text,
  confirm_withdrawal_value boolean default false
) returns setof public.doctor_prescription_orders
language plpgsql security definer set search_path = public as $$
declare
  a public.appointments;
  actor public.app_users;
  order_row public.doctor_prescription_orders;
begin
  select * into a from public.appointments where id = appointment_id_value for update;
  if not found then raise exception 'Patient visit was not found'; end if;
  select * into actor from public.app_users where id = actor_id_value;
  if not found or actor.role not in ('doctor','head') or actor.status <> 'active' or actor.doctor_id is null
    or not exists (select 1 from public.doctors d where d.id = actor.doctor_id and d.specialty_id = a.specialty_id and d.is_active and d.clinic_owned)
    or (actor.role='doctor' and a.doctor_id is distinct from actor.doctor_id)
    then raise exception 'This doctor cannot record a prescription decision for the selected department'; end if;
  if a.status <> 'confirmed' or a.checked_in_at is null
    then raise exception 'The patient must be checked in before closing the prescription decision'; end if;
  if char_length(trim(coalesce(decision_note_value, ''))) not between 5 and 1000
    then raise exception 'A reason is required when no medicine is prescribed'; end if;
  if not exists (select 1 from public.clinical_encounters e where e.appointment_id = a.id and e.status = 'completed')
    or exists (select 1 from public.clinical_encounters e where e.appointment_id = a.id and e.status <> 'completed')
    then raise exception 'All clinical results must be completed before recording a prescription decision'; end if;
  if actor.role='doctor' and not exists (select 1 from public.clinical_encounters e
    where e.appointment_id=a.id and e.doctor_id=actor.doctor_id and e.status='completed')
    then raise exception 'The assigned doctor must record their own completed result'; end if;

  select * into order_row from public.doctor_prescription_orders where appointment_id = a.id for update;
  if found then
    if actor.role = 'doctor' and order_row.created_by is distinct from actor_id_value
      then raise exception 'Only the doctor who created this prescription decision or the department head may update it'; end if;
    if order_row.prescription_status = 'prescribed' and actor.role <> 'head'
      then raise exception 'Only the department head may withdraw a saved prescription'; end if;
    if order_row.prescription_status = 'prescribed' and confirm_withdrawal_value is not true
      then raise exception 'Explicit confirmation is required to withdraw the saved prescription'; end if;
    if exists (select 1 from public.prescription_items pi where pi.appointment_id = a.id)
      and (order_row.prescription_status <> 'prescribed' or actor.role <> 'head')
      then raise exception 'Prescription lines must be reviewed before recording a no-medicine decision'; end if;
    insert into public.doctor_prescription_order_revisions(
      prescription_order_id, changed_by, allergies_reviewed, medicines, prescription_status, decision_note
    )
    select order_row.id, actor_id_value, order_row.allergies_reviewed,
      coalesce(jsonb_agg(to_jsonb(pi) - 'id' - 'appointment_id' - 'prescription_order_id' order by pi.created_at), '[]'::jsonb),
      order_row.prescription_status, order_row.decision_note
    from public.prescription_items pi where pi.appointment_id = a.id;
    delete from public.prescription_items where appointment_id = a.id;
    update public.doctor_prescription_orders
      set updated_by = actor_id_value, prescription_status = 'not_indicated', decision_note = trim(decision_note_value), allergies_reviewed = false
      where id = order_row.id returning * into order_row;
  else
    if exists (select 1 from public.prescription_items pi where pi.appointment_id = a.id)
      then raise exception 'A prescription already exists; update the prescription instead of replacing it with a no-medicine decision'; end if;
    insert into public.doctor_prescription_orders(
      appointment_id, created_by, updated_by, allergies_reviewed, prescription_status, decision_note
    ) values (a.id, actor_id_value, actor_id_value, false, 'not_indicated', trim(decision_note_value))
    returning * into order_row;
  end if;
  return next order_row;
end $$;
revoke execute on function public.record_doctor_no_prescription(uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.record_doctor_no_prescription(uuid, uuid, text, boolean) to service_role;

create or replace function public.save_doctor_prescription(
  appointment_id_value uuid,
  actor_id_value uuid,
  allergies_reviewed_value boolean,
  medicines_value jsonb
) returns setof public.doctor_prescription_orders
language plpgsql security definer set search_path = public as $$
declare
  a public.appointments;
  actor public.app_users;
  order_row public.doctor_prescription_orders;
  medicine jsonb;
  catalog_item public.doctor_clinical_catalog;
  medicine_name_value text;
  ingredient_value text;
  strength_value text;
  dosage_form_value text;
  reference_code_value text;
begin
  select * into a from public.appointments where id = appointment_id_value for update;
  if not found then raise exception 'Patient visit was not found'; end if;
  select * into actor from public.app_users where id = actor_id_value;
  if not found or actor.role not in ('doctor','head') or actor.status <> 'active' or actor.doctor_id is null
    or not exists(select 1 from public.doctors d where d.id = actor.doctor_id and d.specialty_id = a.specialty_id)
    then raise exception 'This doctor cannot prescribe for the selected department'; end if;
  if a.status <> 'confirmed' or a.checked_in_at is null
    then raise exception 'The patient must be checked in before prescribing'; end if;
  if actor.role = 'doctor' then
    if not exists(select 1 from public.clinical_encounters e where e.appointment_id = a.id
      and e.doctor_id = actor.doctor_id and e.status = 'completed')
      then raise exception 'Complete your clinical result before prescribing'; end if;
  else
    if not exists(select 1 from public.clinical_encounters e where e.appointment_id = a.id and e.status = 'completed')
      or exists(select 1 from public.clinical_encounters e where e.appointment_id = a.id and e.status <> 'completed')
      then raise exception 'All clinical results must be completed before prescribing'; end if;
  end if;

  if jsonb_typeof(coalesce(medicines_value, '[]'::jsonb)) <> 'array'
    then raise exception 'Prescription medicines must be a list'; end if;
  if jsonb_array_length(coalesce(medicines_value, '[]'::jsonb)) not between 1 and 30
    then raise exception 'Add between 1 and 30 medicines to the prescription'; end if;
  if allergies_reviewed_value is not true then raise exception 'Review allergies and medication history before prescribing'; end if;

  select * into order_row from public.doctor_prescription_orders where appointment_id = a.id for update;
  if found then
    if actor.role = 'doctor' and order_row.created_by <> actor_id_value
      then raise exception 'Only the doctor who created this prescription or the department head may update it'; end if;
    insert into public.doctor_prescription_order_revisions(
      prescription_order_id, changed_by, allergies_reviewed, medicines, prescription_status, decision_note
    )
      select order_row.id, actor_id_value, order_row.allergies_reviewed,
        coalesce(jsonb_agg(to_jsonb(pi) - 'id' - 'appointment_id' - 'prescription_order_id' order by pi.created_at), '[]'::jsonb),
        order_row.prescription_status, order_row.decision_note
      from public.prescription_items pi where pi.prescription_order_id = order_row.id;
    update public.doctor_prescription_orders set updated_by = actor_id_value, allergies_reviewed = true,
      prescription_status = 'prescribed', decision_note = null
      where id = order_row.id returning * into order_row;
    delete from public.prescription_items where prescription_order_id = order_row.id;
  else
    insert into public.doctor_prescription_orders(appointment_id, created_by, updated_by, allergies_reviewed, prescription_status)
      values(a.id, actor_id_value, actor_id_value, true, 'prescribed') returning * into order_row;
  end if;

  for medicine in select value from jsonb_array_elements(medicines_value) loop
    if char_length(trim(coalesce(medicine->>'name',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'dosage',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'frequency',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'duration',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'route',''))) not between 2 and 120
      or coalesce(medicine->>'quantity','') !~ '^[0-9]+$'
      or (medicine->>'quantity')::numeric not between 1 and 1000
      then raise exception 'Prescription medicine details are invalid'; end if;
    if nullif(medicine->>'catalogItemId','') is not null then
      if (medicine->>'catalogItemId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then raise exception 'Prescription catalog item is invalid'; end if;
      select * into catalog_item from public.doctor_clinical_catalog c
        where c.id = (medicine->>'catalogItemId')::uuid and c.item_type = 'medicine' and c.is_active
          and ((c.scope_type = 'doctor' and c.doctor_id = actor.doctor_id)
            or (c.scope_type = 'specialty' and c.specialty_id = a.specialty_id));
      if not found then raise exception 'This medicine is not available to the selected department'; end if;
    else
      catalog_item := null;
    end if;
    if char_length(coalesce(medicine->>'activeIngredient','')) > 300
      or char_length(coalesce(medicine->>'strength','')) > 120
      or char_length(coalesce(medicine->>'dosageForm','')) > 120
      or char_length(coalesce(medicine->>'referenceCode','')) > 160
      then raise exception 'Prescription medicine details are invalid'; end if;
    medicine_name_value := coalesce(nullif(catalog_item.name,''), medicine->>'name');
    strength_value := coalesce(nullif(catalog_item.strength,''), nullif(trim(coalesce(medicine->>'strength','')),''));
    ingredient_value := coalesce(nullif(catalog_item.active_ingredient,''), nullif(trim(coalesce(medicine->>'activeIngredient','')),''));
    dosage_form_value := coalesce(nullif(catalog_item.dosage_form,''), nullif(trim(coalesce(medicine->>'dosageForm','')),''));
    reference_code_value := coalesce(nullif(catalog_item.reference_code,''), nullif(trim(coalesce(medicine->>'referenceCode','')),''));
    if strength_value is not null and catalog_item.id is not null then
      medicine_name_value := medicine_name_value || ' ' || strength_value;
    end if;
    insert into public.prescription_items(
      appointment_id, prescription_order_id, medicine_catalog_item_id, medicine_name, active_ingredient,
      strength, dosage_form, reference_code, dosage, frequency, duration, route, quantity, entered_by
    ) values (
      a.id, order_row.id, nullif(medicine->>'catalogItemId','')::uuid, medicine_name_value, ingredient_value,
      strength_value, dosage_form_value, reference_code_value, trim(medicine->>'dosage'),
      trim(medicine->>'frequency'), trim(medicine->>'duration'), trim(medicine->>'route'),
      (medicine->>'quantity')::integer, actor_id_value
    );
  end loop;
  return next order_row;
end $$;

revoke execute on function public.save_doctor_prescription(uuid,uuid,boolean,jsonb) from public, anon, authenticated;
grant execute on function public.save_doctor_prescription(uuid,uuid,boolean,jsonb) to service_role;

notify pgrst, 'reload schema';

commit;
