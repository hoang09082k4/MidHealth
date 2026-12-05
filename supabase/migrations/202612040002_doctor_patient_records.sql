create or replace function public.doctor_patient_record_directory(
  doctor_id_value uuid, search_value text, gender_value text, age_group_value text,
  record_status_value text, page_value integer, focus_appointment_value uuid default null
)
returns jsonb language sql stable set search_path = '' as $$
  with assigned_visits as materialized (
    select a.id, a.patient_medical_profile_id, a.appointment_date, a.appointment_date as visit_date,
      coalesce(a.appointment_start_time, a.appointment_time) as visit_time, a.status, a.created_at
    from public.appointments a
    where a.doctor_id = doctor_id_value
      and a.checked_in_at is not null and a.status in ('confirmed', 'completed')
      and a.patient_medical_profile_id is not null
    union
    select a.id, a.patient_medical_profile_id, a.appointment_date, coalesce(slot.slot_date, a.appointment_date),
      coalesce(slot.start_time, a.appointment_start_time, a.appointment_time), a.status, a.created_at
    from public.clinical_encounters encounter
    join public.appointments a on a.id = encounter.appointment_id
    left join public.appointment_slots slot on slot.id = encounter.referred_slot_id
    where encounter.doctor_id = doctor_id_value and encounter.status in ('waiting', 'in_progress', 'completed')
      and a.checked_in_at is not null and a.status in ('confirmed', 'completed')
      and a.patient_medical_profile_id is not null
      and (coalesce(slot.slot_date, a.appointment_date) <= a.appointment_date or encounter.referral_checked_in_at is not null)
  ), latest as (
    select distinct on (visit.patient_medical_profile_id) visit.*
    from assigned_visits visit
    order by visit.patient_medical_profile_id, visit.visit_date desc,
      visit.visit_time desc nulls last, visit.created_at desc, visit.id desc
  ), records as (
    select profile.id as patient_id, profile.full_name as patient_name, profile.date_of_birth, profile.gender,
      ticket.patient_code, latest.id as appointment_id, latest.appointment_date, latest.visit_date, latest.visit_time,
      doctor.full_name as doctor_name,
      coalesce(nullif(trim(note.diagnosis), ''), nullif(trim(encounter.provisional_diagnosis), '')) as diagnosis,
      case when latest.status = 'completed' and note.appointment_id is not null then 'complete'
        when note.appointment_id is not null or encounter.status in ('in_progress', 'completed') then 'updating'
        else 'incomplete' end as record_status,
      extract(year from age((statement_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date, profile.date_of_birth)) as patient_age,
      replace(regexp_replace(lower(normalize(profile.full_name, NFD)), U&'[\0300-\036F]', '', 'g'), 'đ', 'd') as search_name,
      regexp_replace(profile.phone, '[^0-9]', '', 'g') as search_phone,
      exists (select 1 from assigned_visits focused where focused.id = focus_appointment_value
        and focused.patient_medical_profile_id = profile.id) as focused
    from latest
    join public.patient_medical_profiles profile on profile.id = latest.patient_medical_profile_id
    join public.doctors doctor on doctor.id = doctor_id_value and doctor.is_active and doctor.clinic_owned
    left join public.appointment_clinical_notes note on note.appointment_id = latest.id
    left join lateral (
      select e.status, e.provisional_diagnosis from public.clinical_encounters e
      where e.appointment_id = latest.id and e.doctor_id = doctor_id_value
      order by e.stage desc, e.id desc limit 1
    ) encounter on true
    left join lateral (
      select t.patient_code from public.queue_tickets t
      where t.appointment_id = latest.id and t.patient_code is not null
      order by t.created_at desc, t.id desc limit 1
    ) ticket on true
  ), query as (
    select replace(regexp_replace(lower(normalize(trim(coalesce(search_value, '')), NFD)), U&'[\0300-\036F]', '', 'g'), 'đ', 'd') as text,
      case when trim(search_value) ~ '^\+?[0-9][0-9 .()-]*$' then regexp_replace(search_value, '[^0-9]', '', 'g') end as phone
  ), matches as materialized (
    select records.* from records cross join query
    where (query.text = '' or strpos(records.search_name, query.text) > 0
        or strpos(lower(records.patient_code), query.text) > 0
        or (query.phone is not null and strpos(records.search_phone, query.phone) > 0))
      and (gender_value = '' or records.gender = gender_value)
      and (age_group_value = '' or age_group_value = case when patient_age < 18 then 'child'
        when patient_age < 40 then 'young' when patient_age < 60 then 'adult' else 'senior' end)
      and (record_status_value = '' or record_status_value = records.record_status)
  ), paged as (
    select * from matches order by focused desc, visit_date desc, visit_time desc nulls last, patient_id
    limit 8 offset ((greatest(page_value, 1) - 1) * 8)
  )
  select jsonb_build_object('total', (select count(*) from matches), 'pageSize', 8, 'rows',
    coalesce((select jsonb_agg(to_jsonb(paged) - 'search_name' - 'search_phone' - 'focused'
      order by focused desc, visit_date desc, visit_time desc nulls last, patient_id) from paged), '[]'::jsonb));
$$;

revoke all on function public.doctor_patient_record_directory(uuid, text, text, text, text, integer, uuid) from public, anon, authenticated;
grant execute on function public.doctor_patient_record_directory(uuid, text, text, text, text, integer, uuid) to service_role;
