-- Consultation requests are attached to an existing encounter. Opinions are
-- append-only and attributed to their author; only the assigned clinician closes.
create table if not exists public.doctor_consultation_requests (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments(id) on delete restrict,
  encounter_id uuid not null references public.clinical_encounters(id) on delete restrict,
  requested_by uuid not null references public.app_users(id) on delete restrict,
  requesting_doctor_id uuid not null references public.doctors(id) on delete restrict,
  from_specialty_id uuid not null references public.clinic_specialties(id) on delete restrict,
  target_specialty_id uuid not null references public.clinic_specialties(id) on delete restrict,
  assigned_doctor_id uuid references public.doctors(id) on delete set null,
  status text not null default 'pending' check (status in ('pending','accepted','in_progress','completed','rejected','cancelled')),
  reason text not null check (char_length(trim(reason)) between 5 and 1000),
  clinical_question text not null check (char_length(trim(clinical_question)) between 10 and 4000),
  scheduled_at timestamptz,
  decision_note text,
  conclusion text,
  concluded_by uuid references public.app_users(id) on delete set null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (from_specialty_id <> target_specialty_id),
  check ((status <> 'completed') or (conclusion is not null and concluded_by is not null and completed_at is not null))
);
create index if not exists doctor_consultation_requests_target_status_idx
  on public.doctor_consultation_requests(target_specialty_id,status,created_at desc);
create index if not exists doctor_consultation_requests_assigned_status_idx
  on public.doctor_consultation_requests(assigned_doctor_id,status,created_at desc);
create unique index if not exists doctor_consultation_requests_active_encounter_target_idx
  on public.doctor_consultation_requests(encounter_id,target_specialty_id)
  where status in ('pending','accepted','in_progress');
alter table public.doctor_consultation_requests enable row level security;
revoke all on public.doctor_consultation_requests from public,anon,authenticated;
grant all on public.doctor_consultation_requests to service_role;

create table if not exists public.doctor_consultation_opinions (
  id uuid primary key default gen_random_uuid(),
  consultation_request_id uuid not null references public.doctor_consultation_requests(id) on delete restrict,
  author_user_id uuid not null references public.app_users(id) on delete restrict,
  author_doctor_id uuid not null references public.doctors(id) on delete restrict,
  opinion text not null check (char_length(trim(opinion)) between 10 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists doctor_consultation_opinions_request_idx
  on public.doctor_consultation_opinions(consultation_request_id,created_at);
alter table public.doctor_consultation_opinions enable row level security;
revoke all on public.doctor_consultation_opinions from public,anon,authenticated;
grant all on public.doctor_consultation_opinions to service_role;

create or replace function public.create_doctor_consultation_request(
  actor_id_value uuid, encounter_id_value uuid, target_specialty_id_value uuid,
  reason_value text, question_value text
) returns setof public.doctor_consultation_requests
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; encounter_row public.clinical_encounters; appointment_row public.appointments;
  source_doctor public.doctors; target_specialty public.clinic_specialties;
  reason_text text := trim(coalesce(reason_value,'')); question_text text := trim(coalesce(question_value,''));
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role <> 'doctor' or actor.doctor_id is null then raise exception 'Only an active doctor can request consultation'; end if;
  select * into encounter_row from public.clinical_encounters where id=encounter_id_value;
  if not found or encounter_row.doctor_id is distinct from actor.doctor_id or encounter_row.status not in ('in_progress','completed') then
    raise exception 'Encounter is outside this doctor scope or not ready for consultation';
  end if;
  select * into appointment_row from public.appointments where id=encounter_row.appointment_id;
  if not found or appointment_row.status not in ('confirmed','completed') or appointment_row.checked_in_at is null then raise exception 'Consultation requires a checked-in encounter'; end if;
  select * into source_doctor from public.doctors where id=actor.doctor_id and clinic_owned and is_active;
  if not found or source_doctor.specialty_id is distinct from encounter_row.specialty_id then raise exception 'Encounter specialty does not match the doctor'; end if;
  select * into target_specialty from public.clinic_specialties where id=target_specialty_id_value and clinic_owned and is_active;
  if not found or target_specialty.id=source_doctor.specialty_id then raise exception 'Choose a different active clinic specialty'; end if;
  if char_length(reason_text) not between 5 and 1000 or char_length(question_text) not between 10 and 4000 then raise exception 'Consultation content is invalid'; end if;
  return query insert into public.doctor_consultation_requests(
    appointment_id,encounter_id,requested_by,requesting_doctor_id,from_specialty_id,target_specialty_id,reason,clinical_question)
    values(appointment_row.id,encounter_row.id,actor.id,source_doctor.id,source_doctor.specialty_id,target_specialty.id,reason_text,question_text)
    returning *;
end $$;
revoke execute on function public.create_doctor_consultation_request(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.create_doctor_consultation_request(uuid,uuid,uuid,text,text) to service_role;

create or replace function public.review_doctor_consultation_request(
  actor_id_value uuid, request_id_value uuid, decision_value text,
  assigned_doctor_id_value uuid default null, scheduled_at_value timestamptz default null, note_value text default ''
) returns setof public.doctor_consultation_requests
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; request_row public.doctor_consultation_requests; head_specialty uuid;
  assignee public.doctors; note_text text := trim(coalesce(note_value,''));
begin
  if decision_value not in ('accepted','rejected') then raise exception 'Invalid consultation decision'; end if;
  if decision_value='rejected' and char_length(note_text)<5 then raise exception 'A reason is required when rejecting consultation'; end if;
  if char_length(note_text)>1000 then raise exception 'Decision note is too long'; end if;
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role <> 'head' or actor.doctor_id is null then raise exception 'Only an active department head can route consultation'; end if;
  select specialty_id into head_specialty from public.doctors where id=actor.doctor_id and clinic_owned and is_active;
  if head_specialty is null then raise exception 'Department head specialty is unavailable'; end if;
  select * into request_row from public.doctor_consultation_requests where id=request_id_value for update;
  if not found or request_row.status<>'pending' then raise exception 'Consultation request is no longer pending'; end if;
  if request_row.target_specialty_id is distinct from head_specialty then raise exception 'Consultation is outside the reviewer specialty'; end if;
  if decision_value='accepted' then
    if assigned_doctor_id_value is null then raise exception 'Assign an active doctor before accepting consultation'; end if;
    select * into assignee from public.doctors where id=assigned_doctor_id_value and clinic_owned and is_active
      and specialty_id=request_row.target_specialty_id;
    if not found then raise exception 'Assigned doctor is not active in the receiving specialty'; end if;
    if scheduled_at_value is not null and scheduled_at_value < now() then raise exception 'Consultation time must be in the future'; end if;
  end if;
  update public.doctor_consultation_requests set status=decision_value,assigned_doctor_id=case when decision_value='accepted' then assignee.id else null end,
    scheduled_at=case when decision_value='accepted' then scheduled_at_value else null end,
    decision_note=nullif(note_text,''),updated_at=now()
    where id=request_row.id returning * into request_row;
  return next request_row;
end $$;
revoke execute on function public.review_doctor_consultation_request(uuid,uuid,text,uuid,timestamptz,text) from public,anon,authenticated;
grant execute on function public.review_doctor_consultation_request(uuid,uuid,text,uuid,timestamptz,text) to service_role;

create or replace function public.start_doctor_consultation(actor_id_value uuid, request_id_value uuid)
returns setof public.doctor_consultation_requests
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; request_row public.doctor_consultation_requests;
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role not in ('doctor','head') or actor.doctor_id is null then raise exception 'Only an active assigned doctor can start consultation'; end if;
  select * into request_row from public.doctor_consultation_requests where id=request_id_value for update;
  if not found or request_row.assigned_doctor_id is distinct from actor.doctor_id then raise exception 'Consultation is outside this doctor assignment'; end if;
  if request_row.status='in_progress' then return next request_row; return; end if;
  if request_row.status<>'accepted' then raise exception 'Consultation is not accepted'; end if;
  update public.doctor_consultation_requests set status='in_progress',updated_at=now() where id=request_row.id returning * into request_row;
  return next request_row;
end $$;
revoke execute on function public.start_doctor_consultation(uuid,uuid) from public,anon,authenticated;
grant execute on function public.start_doctor_consultation(uuid,uuid) to service_role;

create or replace function public.add_doctor_consultation_opinion(actor_id_value uuid, request_id_value uuid, opinion_value text)
returns setof public.doctor_consultation_opinions
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; request_row public.doctor_consultation_requests; opinion_row public.doctor_consultation_opinions;
  opinion_text text := trim(coalesce(opinion_value,''));
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role not in ('doctor','head') or actor.doctor_id is null then raise exception 'Only an active clinician can add a consultation opinion'; end if;
  select * into request_row from public.doctor_consultation_requests where id=request_id_value for update;
  if not found or request_row.assigned_doctor_id is distinct from actor.doctor_id then raise exception 'Consultation is outside this doctor assignment'; end if;
  if request_row.status not in ('accepted','in_progress') then raise exception 'Consultation is not open for opinions'; end if;
  if char_length(opinion_text) not between 10 and 4000 then raise exception 'Opinion must be 10 to 4000 characters'; end if;
  insert into public.doctor_consultation_opinions(consultation_request_id,author_user_id,author_doctor_id,opinion)
    values(request_row.id,actor.id,actor.doctor_id,opinion_text) returning * into opinion_row;
  update public.doctor_consultation_requests set status='in_progress',updated_at=now() where id=request_row.id;
  return next opinion_row;
end $$;
revoke execute on function public.add_doctor_consultation_opinion(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.add_doctor_consultation_opinion(uuid,uuid,text) to service_role;

create or replace function public.complete_doctor_consultation(actor_id_value uuid, request_id_value uuid, conclusion_value text)
returns setof public.doctor_consultation_requests
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; request_row public.doctor_consultation_requests; conclusion_text text := trim(coalesce(conclusion_value,''));
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role not in ('doctor','head') or actor.doctor_id is null then raise exception 'Only an active assigned doctor can conclude consultation'; end if;
  select * into request_row from public.doctor_consultation_requests where id=request_id_value for update;
  if not found or request_row.assigned_doctor_id is distinct from actor.doctor_id then raise exception 'Consultation is outside this doctor assignment'; end if;
  if request_row.status<>'in_progress' then raise exception 'Consultation is not in progress'; end if;
  if char_length(conclusion_text) not between 10 and 4000 then raise exception 'Conclusion must be 10 to 4000 characters'; end if;
  update public.doctor_consultation_requests set status='completed',conclusion=conclusion_text,concluded_by=actor.id,completed_at=now(),updated_at=now()
    where id=request_row.id returning * into request_row;
  return next request_row;
end $$;
revoke execute on function public.complete_doctor_consultation(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.complete_doctor_consultation(uuid,uuid,text) to service_role;

create or replace function public.cancel_doctor_consultation_request(actor_id_value uuid, request_id_value uuid)
returns setof public.doctor_consultation_requests
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; request_row public.doctor_consultation_requests;
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role <> 'doctor' or actor.doctor_id is null then raise exception 'Only the requesting doctor can cancel consultation'; end if;
  select * into request_row from public.doctor_consultation_requests where id=request_id_value for update;
  if not found or request_row.requesting_doctor_id is distinct from actor.doctor_id then raise exception 'Consultation is outside this doctor scope'; end if;
  if request_row.status<>'pending' then raise exception 'Only a pending consultation can be cancelled'; end if;
  update public.doctor_consultation_requests set status='cancelled',updated_at=now() where id=request_row.id returning * into request_row;
  return next request_row;
end $$;
revoke execute on function public.cancel_doctor_consultation_request(uuid,uuid) from public,anon,authenticated;
grant execute on function public.cancel_doctor_consultation_request(uuid,uuid) to service_role;
notify pgrst,'reload schema';
