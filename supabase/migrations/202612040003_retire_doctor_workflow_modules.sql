-- Allow the treating doctor to close their assigned visit using existing clinical rules.

create or replace function public.finalize_clinic_visit(appointment_id_value uuid, actor_id_value uuid,
  summary_value text, diagnosis_value text, care_plan_value text, follow_up_value text,
  follow_up_date_value date, follow_up_purpose_value text, follow_up_instructions_value text,
  allergies_reviewed_value boolean, medicines_value jsonb, materials_value jsonb)
returns setof public.appointments language plpgsql security definer set search_path = public as $$
declare a public.appointments; actor public.app_users; medicine jsonb; material jsonb; catalog_item public.doctor_clinical_catalog;
begin
  select * into a from public.appointments where id=appointment_id_value for update;
  if not found then return; end if;
  select * into actor from public.app_users where id=actor_id_value;
  if not found or actor.role not in ('doctor','head') or actor.status <> 'active' or actor.doctor_id is null
    or not exists(select 1 from public.doctors d where d.id=actor.doctor_id and d.specialty_id=a.specialty_id and d.is_active and d.clinic_owned)
    or (actor.role='doctor' and a.doctor_id is distinct from actor.doctor_id)
    then raise exception 'Only the assigned doctor or department head may finalize this visit'; end if;
  if a.status <> 'confirmed' or a.checked_in_at is null then raise exception 'Visit is not ready'; end if;
  if not exists(select 1 from public.clinical_encounters where appointment_id=a.id and status='completed')
    or exists(select 1 from public.clinical_encounters where appointment_id=a.id and status in ('waiting','in_progress'))
    then raise exception 'All specialist results are required'; end if;
  if actor.role='doctor' and not exists(select 1 from public.clinical_encounters e
    where e.appointment_id=a.id and e.doctor_id=actor.doctor_id and e.status='completed')
    then raise exception 'The assigned doctor must record their own completed result'; end if;
  if not exists(select 1 from public.doctor_prescription_orders po where po.appointment_id=a.id
    and po.prescription_status in ('prescribed','not_indicated'))
    then raise exception 'A prescription or explicit no-medicine decision is required before finalizing'; end if;
  if exists(select 1 from public.doctor_prescription_orders po where po.appointment_id=a.id
    and po.prescription_status='prescribed')
    and not exists(select 1 from public.prescription_items pi where pi.appointment_id=a.id)
    then raise exception 'A prescription decision exists but no medicine is saved'; end if;
  if exists(select 1 from public.doctor_prescription_orders po where po.appointment_id=a.id
    and po.prescription_status='not_indicated')
    and exists(select 1 from public.prescription_items pi where pi.appointment_id=a.id)
    then raise exception 'A no-medicine decision conflicts with saved prescription lines'; end if;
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
  if actor.role='doctor' and (jsonb_array_length(coalesce(medicines_value,'[]'::jsonb)) > 0
    or jsonb_array_length(coalesce(materials_value,'[]'::jsonb)) > 0)
    then raise exception 'Prescriptions must be saved separately from the conclusion'; end if;
  if jsonb_array_length(coalesce(medicines_value,'[]'::jsonb)) > 0 and allergies_reviewed_value is not true
    then raise exception 'Allergies and medication history must be reviewed before prescribing'; end if;
  for medicine in select value from jsonb_array_elements(coalesce(medicines_value,'[]'::jsonb)) loop
    if char_length(trim(coalesce(medicine->>'name',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'dosage',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'frequency',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'duration',''))) not between 2 and 200 then raise exception 'Prescription is invalid'; end if;
    if nullif(trim(coalesce(medicine->>'route','')),'') is not null
      and char_length(trim(medicine->>'route')) > 120 then raise exception 'Prescription route is invalid'; end if;
    if char_length(coalesce(medicine->>'activeIngredient','')) > 300
      or char_length(coalesce(medicine->>'strength','')) > 120
      or char_length(coalesce(medicine->>'dosageForm','')) > 120
      or char_length(coalesce(medicine->>'referenceCode','')) > 160 then raise exception 'Prescription medicine details are invalid'; end if;
    if nullif(medicine->>'catalogItemId','') is not null then
      if (medicine->>'catalogItemId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Prescription catalog item is invalid'; end if;
      select * into catalog_item from public.doctor_clinical_catalog where id=(medicine->>'catalogItemId')::uuid
        and item_type='medicine' and is_active
        and ((scope_type='doctor' and doctor_id=actor.doctor_id) or (scope_type='specialty' and specialty_id=a.specialty_id));
      if not found then raise exception 'Prescription catalog item is not available to this department'; end if;
    end if;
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
    insert into public.prescription_items(appointment_id,medicine_catalog_item_id,medicine_name,active_ingredient,strength,dosage_form,reference_code,dosage,frequency,duration,route,quantity,entered_by)
      values(a.id,nullif(medicine->>'catalogItemId','')::uuid,medicine->>'name',nullif(trim(coalesce(medicine->>'activeIngredient','')),''),nullif(trim(coalesce(medicine->>'strength','')),''),nullif(trim(coalesce(medicine->>'dosageForm','')),''),nullif(trim(coalesce(medicine->>'referenceCode','')),''),medicine->>'dosage',medicine->>'frequency',medicine->>'duration',nullif(trim(coalesce(medicine->>'route','')),''),(medicine->>'quantity')::integer,actor_id_value);
  end loop;
  for material in select value from jsonb_array_elements(coalesce(materials_value,'[]'::jsonb)) loop
    insert into public.clinical_material_usage(appointment_id,material_name,quantity,entered_by)
      values(a.id,material->>'name',(material->>'quantity')::integer,actor_id_value);
  end loop;
  return query select * from public.transition_clinic_appointment(a.id,null,null,'completed');
end $$;
revoke execute on function public.finalize_clinic_visit(uuid,uuid,text,text,text,text,date,text,text,boolean,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.finalize_clinic_visit(uuid,uuid,text,text,text,text,date,text,text,boolean,jsonb,jsonb) to service_role;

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
  if a.status not in ('confirmed', 'completed') or a.checked_in_at is null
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

-- Retain consultation and review tables and records. Disable their workflow RPCs.

revoke execute on function public.create_doctor_consultation_request(uuid,uuid,uuid,text,text) from service_role;
revoke execute on function public.review_doctor_consultation_request(uuid,uuid,text,uuid,timestamptz,text) from service_role;
revoke execute on function public.start_doctor_consultation(uuid,uuid) from service_role;
revoke execute on function public.add_doctor_consultation_opinion(uuid,uuid,text) from service_role;
revoke execute on function public.complete_doctor_consultation(uuid,uuid,text) from service_role;
revoke execute on function public.cancel_doctor_consultation_request(uuid,uuid) from service_role;
revoke execute on function public.open_doctor_medical_record_review(uuid,uuid,uuid,text,text) from service_role;
revoke execute on function public.request_doctor_medical_record_correction(uuid,uuid,text) from service_role;
revoke execute on function public.respond_doctor_medical_record_review(uuid,uuid,text) from service_role;
revoke execute on function public.resolve_doctor_medical_record_review(uuid,uuid,text) from service_role;
revoke execute on function public.close_doctor_medical_record_review(uuid,uuid) from service_role;
