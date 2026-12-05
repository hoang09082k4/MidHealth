-- Quality reviews record requests and responses without mutating clinical notes,
-- diagnoses, prescriptions, or the completed encounter itself.
create table if not exists public.doctor_medical_record_reviews (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments(id) on delete restrict,
  encounter_id uuid not null references public.clinical_encounters(id) on delete restrict,
  specialty_id uuid not null references public.clinic_specialties(id) on delete restrict,
  clinician_doctor_id uuid not null references public.doctors(id) on delete restrict,
  opened_by uuid not null references public.app_users(id) on delete restrict,
  purpose text not null check (char_length(trim(purpose)) between 10 and 1000),
  findings text not null check (char_length(trim(findings)) between 10 and 4000),
  status text not null default 'open' check (status in ('open','awaiting_correction','resubmitted','resolved','closed')),
  latest_request text,
  doctor_response text,
  responded_by uuid references public.app_users(id) on delete set null,
  responded_at timestamptz,
  resolution_note text,
  resolved_by uuid references public.app_users(id) on delete set null,
  resolved_at timestamptz,
  closed_by uuid references public.app_users(id) on delete set null,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (latest_request is null or char_length(latest_request) <= 4000),
  check (doctor_response is null or char_length(doctor_response) <= 4000),
  check (resolution_note is null or char_length(resolution_note) <= 1000)
);
create index if not exists doctor_medical_record_reviews_doctor_status_idx
  on public.doctor_medical_record_reviews(clinician_doctor_id,status,created_at desc);
create index if not exists doctor_medical_record_reviews_specialty_status_idx
  on public.doctor_medical_record_reviews(specialty_id,status,created_at desc);
alter table public.doctor_medical_record_reviews enable row level security;
revoke all on public.doctor_medical_record_reviews from public,anon,authenticated;
grant all on public.doctor_medical_record_reviews to service_role;

create table if not exists public.doctor_medical_record_review_events (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.doctor_medical_record_reviews(id) on delete restrict,
  actor_user_id uuid not null references public.app_users(id) on delete restrict,
  actor_role text not null check (actor_role in ('doctor','head')),
  event_type text not null check (event_type in ('opened','correction_requested','doctor_responded','resolved','closed')),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists doctor_medical_record_review_events_review_idx
  on public.doctor_medical_record_review_events(review_id,created_at);
alter table public.doctor_medical_record_review_events enable row level security;
revoke all on public.doctor_medical_record_review_events from public,anon,authenticated;
grant all on public.doctor_medical_record_review_events to service_role;

create or replace function public.open_doctor_medical_record_review(
  actor_id_value uuid, appointment_id_value uuid, encounter_id_value uuid, purpose_value text, findings_value text
) returns setof public.doctor_medical_record_reviews
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; head_specialty uuid; appointment_row public.appointments; encounter_row public.clinical_encounters; review_row public.doctor_medical_record_reviews;
  purpose_text text:=trim(coalesce(purpose_value,'')); findings_text text:=trim(coalesce(findings_value,''));
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role<>'head' or actor.doctor_id is null then raise exception 'Only an active department head can open a record review'; end if;
  select specialty_id into head_specialty from public.doctors where id=actor.doctor_id and clinic_owned and is_active;
  if head_specialty is null then raise exception 'Department head specialty is unavailable'; end if;
  select * into appointment_row from public.appointments where id=appointment_id_value and specialty_id=head_specialty and status='completed';
  if not found then raise exception 'Completed appointment is outside the reviewer specialty'; end if;
  select * into encounter_row from public.clinical_encounters where id=encounter_id_value and appointment_id=appointment_row.id
    and specialty_id=head_specialty and status='completed';
  if not found then raise exception 'Completed encounter was not found'; end if;
  if actor.doctor_id=encounter_row.doctor_id then raise exception 'A department head cannot review their own encounter'; end if;
  if not exists(select 1 from public.appointment_clinical_notes where appointment_id=appointment_row.id) then raise exception 'Completed clinical note was not found'; end if;
  if char_length(purpose_text) not between 10 and 1000 or char_length(findings_text) not between 10 and 4000 then raise exception 'Review purpose and findings are invalid'; end if;
  insert into public.doctor_medical_record_reviews(appointment_id,encounter_id,specialty_id,clinician_doctor_id,opened_by,purpose,findings)
    values(appointment_row.id,encounter_row.id,head_specialty,encounter_row.doctor_id,actor.id,purpose_text,findings_text) returning * into review_row;
  insert into public.doctor_medical_record_review_events(review_id,actor_user_id,actor_role,event_type,note)
    values(review_row.id,actor.id,'head','opened',purpose_text);
  return next review_row;
end $$;
revoke execute on function public.open_doctor_medical_record_review(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.open_doctor_medical_record_review(uuid,uuid,uuid,text,text) to service_role;

create or replace function public.request_doctor_medical_record_correction(actor_id_value uuid, review_id_value uuid, note_value text)
returns setof public.doctor_medical_record_reviews
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; review_row public.doctor_medical_record_reviews; head_specialty uuid; note_text text:=trim(coalesce(note_value,''));
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role<>'head' or actor.doctor_id is null then raise exception 'Only an active department head can request correction'; end if;
  select specialty_id into head_specialty from public.doctors where id=actor.doctor_id and clinic_owned and is_active;
  select * into review_row from public.doctor_medical_record_reviews where id=review_id_value for update;
  if not found or review_row.specialty_id is distinct from head_specialty then raise exception 'Record review is outside the reviewer specialty'; end if;
  if review_row.status not in ('open','resubmitted') then raise exception 'Record review is not ready for a correction request'; end if;
  if char_length(note_text) not between 10 and 4000 then raise exception 'Correction request must be 10 to 4000 characters'; end if;
  update public.doctor_medical_record_reviews set status='awaiting_correction',latest_request=note_text,updated_at=now()
    where id=review_row.id returning * into review_row;
  insert into public.doctor_medical_record_review_events(review_id,actor_user_id,actor_role,event_type,note)
    values(review_row.id,actor.id,'head','correction_requested',note_text);
  return next review_row;
end $$;
revoke execute on function public.request_doctor_medical_record_correction(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.request_doctor_medical_record_correction(uuid,uuid,text) to service_role;

create or replace function public.respond_doctor_medical_record_review(actor_id_value uuid, review_id_value uuid, response_value text)
returns setof public.doctor_medical_record_reviews
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; review_row public.doctor_medical_record_reviews; response_text text:=trim(coalesce(response_value,''));
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role not in ('doctor','head') or actor.doctor_id is null then raise exception 'Only the responsible doctor can respond to a record review'; end if;
  select * into review_row from public.doctor_medical_record_reviews where id=review_id_value for update;
  if not found or review_row.clinician_doctor_id is distinct from actor.doctor_id then raise exception 'Record review is outside this doctor scope'; end if;
  if review_row.status<>'awaiting_correction' then raise exception 'Record review is not awaiting a response'; end if;
  if char_length(response_text) not between 10 and 4000 then raise exception 'Doctor response must be 10 to 4000 characters'; end if;
  update public.doctor_medical_record_reviews set status='resubmitted',doctor_response=response_text,responded_by=actor.id,responded_at=now(),updated_at=now()
    where id=review_row.id returning * into review_row;
  insert into public.doctor_medical_record_review_events(review_id,actor_user_id,actor_role,event_type,note)
    values(review_row.id,actor.id,'doctor','doctor_responded',response_text);
  return next review_row;
end $$;
revoke execute on function public.respond_doctor_medical_record_review(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.respond_doctor_medical_record_review(uuid,uuid,text) to service_role;

create or replace function public.resolve_doctor_medical_record_review(actor_id_value uuid, review_id_value uuid, note_value text default '')
returns setof public.doctor_medical_record_reviews
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; review_row public.doctor_medical_record_reviews; head_specialty uuid; note_text text:=trim(coalesce(note_value,''));
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role<>'head' or actor.doctor_id is null then raise exception 'Only an active department head can resolve a record review'; end if;
  select specialty_id into head_specialty from public.doctors where id=actor.doctor_id and clinic_owned and is_active;
  select * into review_row from public.doctor_medical_record_reviews where id=review_id_value for update;
  if not found or review_row.specialty_id is distinct from head_specialty then raise exception 'Record review is outside the reviewer specialty'; end if;
  if review_row.status not in ('open','resubmitted') then raise exception 'Record review is not ready to resolve'; end if;
  if char_length(note_text)>1000 then raise exception 'Resolution note is too long'; end if;
  update public.doctor_medical_record_reviews set status='resolved',resolution_note=nullif(note_text,''),resolved_by=actor.id,resolved_at=now(),updated_at=now()
    where id=review_row.id returning * into review_row;
  insert into public.doctor_medical_record_review_events(review_id,actor_user_id,actor_role,event_type,note)
    values(review_row.id,actor.id,'head','resolved',nullif(note_text,''));
  return next review_row;
end $$;
revoke execute on function public.resolve_doctor_medical_record_review(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.resolve_doctor_medical_record_review(uuid,uuid,text) to service_role;

create or replace function public.close_doctor_medical_record_review(actor_id_value uuid, review_id_value uuid)
returns setof public.doctor_medical_record_reviews
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; review_row public.doctor_medical_record_reviews; head_specialty uuid;
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role<>'head' or actor.doctor_id is null then raise exception 'Only an active department head can close a record review'; end if;
  select specialty_id into head_specialty from public.doctors where id=actor.doctor_id and clinic_owned and is_active;
  select * into review_row from public.doctor_medical_record_reviews where id=review_id_value for update;
  if not found or review_row.specialty_id is distinct from head_specialty then raise exception 'Record review is outside the reviewer specialty'; end if;
  if review_row.status<>'resolved' then raise exception 'Only a resolved record review can be closed'; end if;
  update public.doctor_medical_record_reviews set status='closed',closed_by=actor.id,closed_at=now(),updated_at=now()
    where id=review_row.id returning * into review_row;
  insert into public.doctor_medical_record_review_events(review_id,actor_user_id,actor_role,event_type)
    values(review_row.id,actor.id,'head','closed');
  return next review_row;
end $$;
revoke execute on function public.close_doctor_medical_record_review(uuid,uuid) from public,anon,authenticated;
grant execute on function public.close_doctor_medical_record_review(uuid,uuid) to service_role;
notify pgrst,'reload schema';
