-- Doctor leave requests. Approval is serialized with slot booking and refuses to
-- silently cancel appointments or referral reservations.
create table if not exists public.doctor_leave_requests (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references public.doctors(id) on delete restrict,
  specialty_id uuid not null references public.clinic_specialties(id) on delete restrict,
  requested_by uuid not null references public.app_users(id) on delete restrict,
  leave_type text not null check (leave_type in ('annual','sick','personal','emergency')),
  start_date date not null,
  end_date date not null,
  reason text not null check (char_length(trim(reason)) between 10 and 1000),
  status text not null default 'pending' check (status in ('pending','approved','rejected','revision_required','withdrawn')),
  decision_note text,
  decided_by uuid references public.app_users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (start_date <= end_date),
  check (decision_note is null or char_length(decision_note) <= 1000)
);
create index if not exists doctor_leave_requests_doctor_dates_idx
  on public.doctor_leave_requests(doctor_id,start_date,end_date);
create index if not exists doctor_leave_requests_specialty_status_idx
  on public.doctor_leave_requests(specialty_id,status,created_at desc);
alter table public.doctor_leave_requests enable row level security;
revoke all on public.doctor_leave_requests from public,anon,authenticated;
grant all on public.doctor_leave_requests to service_role;

create or replace function public.create_doctor_leave_request(
  actor_id_value uuid, leave_type_value text, start_date_value date, end_date_value date, reason_value text
) returns setof public.doctor_leave_requests
language plpgsql security definer set search_path = public as $$
declare actor public.app_users; doctor public.doctors; reason_text text := trim(coalesce(reason_value,''));
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role <> 'doctor' or actor.doctor_id is null then
    raise exception 'Only an active doctor can request leave';
  end if;
  if leave_type_value not in ('annual','sick','personal','emergency') then raise exception 'Invalid leave type'; end if;
  if start_date_value is null or end_date_value is null or end_date_value < start_date_value
    or start_date_value < (now() at time zone 'Asia/Ho_Chi_Minh')::date
    or end_date_value > (now() at time zone 'Asia/Ho_Chi_Minh')::date + 365 then
    raise exception 'Invalid leave dates';
  end if;
  if char_length(reason_text) not between 10 and 1000 then raise exception 'Leave reason must be 10 to 1000 characters'; end if;
  select * into doctor from public.doctors where id=actor.doctor_id and clinic_owned and is_active for update;
  if not found or doctor.specialty_id is null then raise exception 'Active doctor profile and specialty are required'; end if;
  if doctor.unavailable_from is not null and start_date_value <= doctor.unavailable_to and end_date_value >= doctor.unavailable_from then
    raise exception 'Leave conflicts with a doctor unavailability period';
  end if;
  if exists(select 1 from public.doctor_leave_requests r where r.doctor_id=doctor.id
    and r.status in ('pending','approved','revision_required') and daterange(r.start_date,r.end_date,'[]') && daterange(start_date_value,end_date_value,'[]')) then
    raise exception 'Leave overlaps another active leave request';
  end if;
  return query insert into public.doctor_leave_requests(doctor_id,specialty_id,requested_by,leave_type,start_date,end_date,reason)
    values(doctor.id,doctor.specialty_id,actor.id,leave_type_value,start_date_value,end_date_value,reason_text) returning *;
end $$;
revoke execute on function public.create_doctor_leave_request(uuid,text,date,date,text) from public,anon,authenticated;
grant execute on function public.create_doctor_leave_request(uuid,text,date,date,text) to service_role;

create or replace function public.resubmit_doctor_leave_request(
  actor_id_value uuid, request_id_value uuid, leave_type_value text, start_date_value date, end_date_value date, reason_value text
) returns setof public.doctor_leave_requests
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; doctor public.doctors; request_row public.doctor_leave_requests; reason_text text := trim(coalesce(reason_value,''));
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role <> 'doctor' or actor.doctor_id is null then raise exception 'Only an active doctor can revise leave'; end if;
  select * into doctor from public.doctors where id=actor.doctor_id and clinic_owned and is_active for update;
  if not found or doctor.specialty_id is null then raise exception 'Active doctor profile and specialty are required'; end if;
  select * into request_row from public.doctor_leave_requests where id=request_id_value for update;
  if not found or request_row.doctor_id is distinct from doctor.id or request_row.status <> 'revision_required' then
    raise exception 'Only a returned request belonging to this doctor can be resubmitted';
  end if;
  if leave_type_value not in ('annual','sick','personal','emergency') then raise exception 'Invalid leave type'; end if;
  if start_date_value is null or end_date_value is null or end_date_value < start_date_value
    or start_date_value < (now() at time zone 'Asia/Ho_Chi_Minh')::date
    or end_date_value > (now() at time zone 'Asia/Ho_Chi_Minh')::date + 365 then raise exception 'Invalid leave dates'; end if;
  if char_length(reason_text) not between 10 and 1000 then raise exception 'Leave reason must be 10 to 1000 characters'; end if;
  if doctor.unavailable_from is not null and start_date_value <= doctor.unavailable_to and end_date_value >= doctor.unavailable_from then
    raise exception 'Leave conflicts with a doctor unavailability period';
  end if;
  if exists(select 1 from public.doctor_leave_requests r where r.doctor_id=doctor.id and r.id<>request_row.id
    and r.status in ('pending','approved','revision_required')
    and daterange(r.start_date,r.end_date,'[]') && daterange(start_date_value,end_date_value,'[]')) then
    raise exception 'Leave overlaps another active leave request';
  end if;
  update public.doctor_leave_requests set leave_type=leave_type_value,start_date=start_date_value,end_date=end_date_value,
    reason=reason_text,status='pending',decision_note=null,decided_by=null,decided_at=null,updated_at=now()
    where id=request_row.id returning * into request_row;
  return next request_row;
end $$;
revoke execute on function public.resubmit_doctor_leave_request(uuid,uuid,text,date,date,text) from public,anon,authenticated;
grant execute on function public.resubmit_doctor_leave_request(uuid,uuid,text,date,date,text) to service_role;

create or replace function public.review_doctor_leave_request(
  actor_id_value uuid, request_id_value uuid, decision_value text, note_value text default ''
) returns setof public.doctor_leave_requests
language plpgsql security definer set search_path = public as $$
declare actor public.app_users; request_row public.doctor_leave_requests; head_specialty uuid;
  note_text text := trim(coalesce(note_value,''));
begin
  if decision_value not in ('approved','rejected','revision_required') then raise exception 'Invalid leave decision'; end if;
  if decision_value in ('rejected','revision_required') and char_length(note_text) < 5 then raise exception 'A reason is required for this decision'; end if;
  if char_length(note_text) > 1000 then raise exception 'Decision note is too long'; end if;
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role <> 'head' or actor.doctor_id is null then raise exception 'Only an active department head can review leave'; end if;
  select specialty_id into head_specialty from public.doctors where id=actor.doctor_id and clinic_owned;
  if head_specialty is null then raise exception 'Department head has no active specialty'; end if;
  select * into request_row from public.doctor_leave_requests where id=request_id_value for update;
  if not found or request_row.status <> 'pending' then raise exception 'Leave request is no longer pending'; end if;
  if request_row.specialty_id is distinct from head_specialty then raise exception 'Leave request is outside the reviewer specialty'; end if;
  if request_row.doctor_id=actor.doctor_id then raise exception 'A department head cannot review their own leave request'; end if;
  if decision_value='approved' then
    perform 1 from public.doctors where id=request_row.doctor_id and clinic_owned and is_active for update;
    if not found then raise exception 'Doctor is not active'; end if;
    if request_row.start_date < (now() at time zone 'Asia/Ho_Chi_Minh')::date then raise exception 'Leave period has already started'; end if;
    if exists(select 1 from public.appointments a where a.doctor_id=request_row.doctor_id
      and a.appointment_date between request_row.start_date and request_row.end_date and a.status in ('pending','confirmed')) then
      raise exception 'Leave conflicts with active appointments';
    end if;
    if exists(select 1 from public.appointment_slots s where s.doctor_id=request_row.doctor_id
      and s.slot_date between request_row.start_date and request_row.end_date and s.booked_count > 0)
      or exists(select 1 from public.clinical_encounters e join public.appointment_slots s on s.id=e.referred_slot_id
        where s.doctor_id=request_row.doctor_id and s.slot_date between request_row.start_date and request_row.end_date
          and e.status in ('waiting','in_progress')) then
      raise exception 'Leave conflicts with reserved appointment or referral slots';
    end if;
    update public.appointment_slots set is_active=false where doctor_id=request_row.doctor_id
      and slot_date between request_row.start_date and request_row.end_date and is_active and booked_count=0;
  end if;
  update public.doctor_leave_requests set status=decision_value,
    decision_note=nullif(note_text,''),decided_by=actor.id,decided_at=now(),updated_at=now()
    where id=request_row.id returning * into request_row;
  return next request_row;
end $$;
revoke execute on function public.review_doctor_leave_request(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.review_doctor_leave_request(uuid,uuid,text,text) to service_role;

create or replace function public.withdraw_doctor_leave_request(actor_id_value uuid, request_id_value uuid)
returns setof public.doctor_leave_requests
language plpgsql security definer set search_path = public as $$
declare actor public.app_users; request_row public.doctor_leave_requests;
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role <> 'doctor' or actor.doctor_id is null then raise exception 'Only an active doctor can withdraw leave'; end if;
  select * into request_row from public.doctor_leave_requests where id=request_id_value for update;
  if not found or request_row.doctor_id is distinct from actor.doctor_id then raise exception 'Leave request is outside this doctor account'; end if;
  if request_row.status <> 'pending' then raise exception 'Only a pending leave request can be withdrawn'; end if;
  update public.doctor_leave_requests set status='withdrawn',updated_at=now() where id=request_row.id returning * into request_row;
  return next request_row;
end $$;
revoke execute on function public.withdraw_doctor_leave_request(uuid,uuid) from public,anon,authenticated;
grant execute on function public.withdraw_doctor_leave_request(uuid,uuid) to service_role;

create or replace function public.prevent_slot_during_approved_leave()
returns trigger language plpgsql set search_path=public as $$
begin
  if new.is_active and exists(select 1 from public.doctor_leave_requests r where r.doctor_id=new.doctor_id
    and r.status='approved' and new.slot_date between r.start_date and r.end_date) then
    raise exception 'Doctor has approved leave on this date';
  end if;
  return new;
end $$;
drop trigger if exists prevent_slot_during_approved_leave on public.appointment_slots;
create trigger prevent_slot_during_approved_leave before insert or update of is_active,slot_date,doctor_id
on public.appointment_slots for each row execute function public.prevent_slot_during_approved_leave();

-- Hold a shared doctor lock for the slot claim. Leave approval takes the matching
-- exclusive lock, so a booking cannot race between conflict checking and closure.
create or replace function public.claim_appointment_slot(slot_id uuid)
returns setof public.appointment_slots language plpgsql security definer set search_path=public as $$
begin
  perform 1 from public.doctors d join public.appointment_slots s on s.doctor_id=d.id
    where s.id=slot_id and d.is_active and d.clinic_owned
      and (d.unavailable_from is null or s.slot_date not between d.unavailable_from and d.unavailable_to)
      and not exists(select 1 from public.doctor_leave_requests r where r.doctor_id=d.id and r.status='approved'
        and s.slot_date between r.start_date and r.end_date)
    for share of d;
  if not found then return; end if;
  return query update public.appointment_slots s set booked_count=s.booked_count+1
    where s.id=slot_id and s.is_active and s.booked_count<s.capacity
      and (s.slot_date+s.start_time)>(now() at time zone 'Asia/Ho_Chi_Minh')
    returning s.*;
end $$;
revoke execute on function public.claim_appointment_slot(uuid) from public,anon,authenticated;
grant execute on function public.claim_appointment_slot(uuid) to service_role;
notify pgrst,'reload schema';
