create table if not exists public.clinic_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references public.app_users(id) on delete cascade,
  event_type text not null,
  event_key text not null unique,
  title text not null check (char_length(trim(title)) between 2 and 180),
  message text not null check (char_length(trim(message)) between 2 and 500),
  appointment_id uuid references public.appointments(id) on delete set null,
  task_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists clinic_notifications_recipient_created_idx
  on public.clinic_notifications(recipient_user_id, created_at desc);
create index if not exists clinic_notifications_unread_idx
  on public.clinic_notifications(recipient_user_id, created_at desc) where read_at is null;
alter table public.clinic_notifications enable row level security;
revoke all on public.clinic_notifications from public, anon, authenticated;
grant all on public.clinic_notifications to service_role;

create or replace function public.try_clinical_json(raw_value text)
returns jsonb language plpgsql immutable set search_path = public as $$
begin
  return raw_value::jsonb;
exception when others then
  return null;
end $$;
revoke execute on function public.try_clinical_json(text) from public, anon, authenticated;
grant execute on function public.try_clinical_json(text) to service_role;

create or replace function public.doctor_patient_clinical_history(
  patient_ids_value uuid[], excluded_appointment_ids_value uuid[] default '{}',
  visit_offset_value integer default 0, visit_limit_value integer default 6
)
returns table (
  id uuid,
  patient_medical_profile_id uuid,
  appointment_date date,
  appointment_time_text text,
  appointment_clinical_notes jsonb,
  prescription_items jsonb,
  clinical_encounters jsonb,
  clinical_material_usage jsonb,
  clinical_note_addenda jsonb
)
language sql security definer set search_path = public as $$
  with requested_patients as (
    select distinct patient_id
    from unnest(coalesce(patient_ids_value, '{}'::uuid[])) as requested(patient_id)
    where patient_id is not null
  ), ranked_visits as (
    select a.id, a.patient_medical_profile_id,
      row_number() over (
        partition by a.patient_medical_profile_id
        order by a.appointment_date desc,
          coalesce(a.appointment_start_time, a.appointment_time) desc nulls last,
          a.created_at desc, a.id desc
      ) as visit_rank
    from public.appointments a
    join requested_patients requested on requested.patient_id = a.patient_medical_profile_id
    where a.status = 'completed'
      and not (a.id = any(coalesce(excluded_appointment_ids_value, '{}'::uuid[])))
  )
  select a.id, a.patient_medical_profile_id, a.appointment_date, a.appointment_time_text,
    case when note.appointment_id is null then null else jsonb_build_object(
      'clinician_name', note.clinician_name, 'summary', note.summary, 'diagnosis', note.diagnosis,
      'care_plan', note.care_plan, 'follow_up', note.follow_up,
      'follow_up_date', note.follow_up_date, 'follow_up_purpose', note.follow_up_purpose,
      'follow_up_instructions', note.follow_up_instructions, 'entered_at', note.entered_at
    ) end as appointment_clinical_notes,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'medicine_name', p.medicine_name, 'active_ingredient', p.active_ingredient,
        'strength', p.strength, 'dosage_form', p.dosage_form, 'reference_code', p.reference_code,
        'dosage', p.dosage, 'frequency', p.frequency, 'duration', p.duration,
        'route', p.route, 'quantity', p.quantity
      ) order by p.id)
      from public.prescription_items p where p.appointment_id = a.id
    ), '[]'::jsonb) as prescription_items,
    coalesce((
      select jsonb_agg(jsonb_build_object('material_name', material.material_name, 'quantity', material.quantity) order by material.id)
      from public.clinical_material_usage material where material.appointment_id = a.id
    ), '[]'::jsonb) as clinical_material_usage,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', encounter.id, 'stage', encounter.stage, 'status', encounter.status,
        'symptoms', encounter.symptoms, 'provisional_diagnosis', encounter.provisional_diagnosis,
        'completed_at', encounter.completed_at, 'doctor_name', doctor.full_name,
        'specialty_name', specialty.name, 'specialty_result', result.details
      ) order by encounter.stage)
      from public.clinical_encounters encounter
      left join public.doctors doctor on doctor.id = encounter.doctor_id
      left join public.clinic_specialties specialty on specialty.id = encounter.specialty_id
      left join lateral (
        select public.try_clinical_json(substring(addendum.content from
          char_length('Kết quả khám chuyên khoa [' || encounter.id::text || ']: ') + 1)) as details
        from public.clinical_note_addenda addendum
        where addendum.appointment_id = a.id
          and addendum.content like ('Kết quả khám chuyên khoa [' || encounter.id::text || ']:%')
        order by addendum.created_at desc, addendum.id desc limit 1
      ) result on true
      where encounter.appointment_id = a.id
    ), '[]'::jsonb) as clinical_encounters,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'author_name', addendum.author_name, 'content', addendum.content, 'created_at', addendum.created_at
      ) order by addendum.created_at)
      from public.clinical_note_addenda addendum
      where addendum.appointment_id = a.id
        and addendum.content not like 'Kết quả khám chuyên khoa [%'
    ), '[]'::jsonb) as clinical_note_addenda
  from ranked_visits ranked
  join public.appointments a on a.id = ranked.id
  left join public.appointment_clinical_notes note on note.appointment_id = a.id
  where ranked.visit_rank > greatest(coalesce(visit_offset_value, 0), 0)
    and ranked.visit_rank <= greatest(coalesce(visit_offset_value, 0), 0)
      + least(greatest(coalesce(visit_limit_value, 6), 1), 6)
  order by a.patient_medical_profile_id, a.appointment_date desc,
    coalesce(a.appointment_start_time, a.appointment_time) desc nulls last, a.created_at desc;
$$;
revoke execute on function public.doctor_patient_clinical_history(uuid[],uuid[],integer,integer) from public, anon, authenticated;
grant execute on function public.doctor_patient_clinical_history(uuid[],uuid[],integer,integer) to service_role;

create or replace function public.notify_new_doctor_encounter()
returns trigger language plpgsql security definer set search_path = public as $$
declare recipient_id uuid; patient_label text; visit_date date;
begin
  select account.id, appointment.patient_name, appointment.appointment_date
    into recipient_id, patient_label, visit_date
  from public.app_users account
  join public.appointments appointment on appointment.id = new.appointment_id
  where account.doctor_id = new.doctor_id and account.status = 'active'
    and account.role in ('doctor', 'head')
  limit 1;
  if recipient_id is not null then
    insert into public.clinic_notifications(
      recipient_user_id, event_type, event_key, title, message, appointment_id, metadata
    ) values (
      recipient_id, 'encounter_assigned', 'encounter_assigned:' || new.id::text,
      'Có lượt khám mới được phân công',
      'Lượt khám của ' || coalesce(patient_label, 'người bệnh') || ' ngày ' || to_char(visit_date, 'DD/MM/YYYY') || ' đã được giao cho bạn.',
      new.appointment_id, jsonb_build_object('encounterId', new.id, 'stage', new.stage)
    ) on conflict (event_key) do nothing;
  end if;
  return new;
end $$;
revoke execute on function public.notify_new_doctor_encounter() from public, anon, authenticated;
grant execute on function public.notify_new_doctor_encounter() to service_role;
drop trigger if exists notify_new_doctor_encounter on public.clinical_encounters;
create trigger notify_new_doctor_encounter after insert on public.clinical_encounters
for each row execute function public.notify_new_doctor_encounter();

notify pgrst, 'reload schema';
