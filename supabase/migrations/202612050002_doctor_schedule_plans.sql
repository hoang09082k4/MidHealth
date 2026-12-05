-- Extend the existing workflow in place. A NULL plan identifies a legacy single-slot request.
begin;

alter table public.doctor_schedule_proposals
  add column if not exists plan jsonb,
  add column if not exists last_slot_date date,
  add column if not exists slot_count integer not null default 1,
  add column if not exists day_count integer not null default 1,
  add column if not exists shift_count integer not null default 1,
  add column if not exists approved_slot_count integer,
  add column if not exists version integer not null default 1,
  add column if not exists updated_at timestamptz not null default now(),
  alter column slot_date drop not null,
  alter column start_time drop not null,
  alter column end_time drop not null,
  alter column capacity drop not null;

alter table public.doctor_schedule_proposals
  drop constraint if exists doctor_schedule_proposals_status_check,
  drop constraint if exists doctor_schedule_proposals_check2,
  drop constraint if exists doctor_schedule_proposals_decision_state_check,
  drop constraint if exists doctor_schedule_proposals_plan_shape_check;
alter table public.doctor_schedule_proposals
  add constraint doctor_schedule_proposals_status_check
    check (status in ('draft','pending','returned','approved','partially_approved','rejected')),
  add constraint doctor_schedule_proposals_decision_state_check check (
    (status in ('draft','pending') and decided_by is null and decided_at is null)
    or (status not in ('draft','pending') and decided_by is not null and decided_at is not null)),
  add constraint doctor_schedule_proposals_plan_shape_check check (
    (plan is null and status not in ('draft','partially_approved') and last_slot_date is null
      and slot_date is not null and start_time is not null and end_time is not null and capacity is not null)
    or (plan is not null and action='create' and jsonb_typeof(plan)='object'
      and (status='draft' or (slot_count between 1 and 4500 and slot_date is not null and last_slot_date is not null and last_slot_date >= slot_date
        and start_time is not null and end_time is not null and capacity is not null))));

create unique index if not exists doctor_schedule_plan_revision_idx
  on public.doctor_schedule_proposals(parent_proposal_id) where plan is not null and parent_proposal_id is not null;
create index if not exists doctor_schedule_pending_dates_idx
  on public.doctor_schedule_proposals(doctor_id,slot_date,last_slot_date) where status='pending';

create table if not exists public.doctor_schedule_proposal_slots (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.doctor_schedule_proposals(id) on delete cascade,
  slot_key text not null,
  shift_key text not null,
  shift_name text not null check (char_length(shift_name) between 1 and 50),
  slot_date date not null,
  start_time time not null,
  end_time time not null,
  capacity integer not null check (capacity between 1 and 100),
  status text not null default 'pending' check (status in ('pending','approved','rejected','returned')),
  published_slot_id uuid unique references public.appointment_slots(id),
  unique (proposal_id,slot_key),
  check (end_time - start_time >= interval '5 minutes'),
  check ((status='approved') = (published_slot_id is not null))
);
create index if not exists doctor_schedule_proposal_slots_date_idx
  on public.doctor_schedule_proposal_slots(proposal_id,slot_date,start_time);
alter table public.doctor_schedule_proposal_slots enable row level security;
revoke all on public.doctor_schedule_proposal_slots from public,anon,authenticated;
grant all on public.doctor_schedule_proposal_slots to service_role;

create or replace function public.guard_doctor_schedule_plan_decision()
returns trigger language plpgsql security definer set search_path=public as $$
declare accepted integer; declined integer; returned_count integer;
begin
  if new.plan is null or new.status=old.status or new.status in ('draft','pending') then return new; end if;
  select count(*) filter (where status='approved'),count(*) filter (where status='rejected'),count(*) filter (where status='returned')
    into accepted,declined,returned_count from public.doctor_schedule_proposal_slots where proposal_id=new.id;
  if old.status<>'pending' or accepted is distinct from new.approved_slot_count or not (
    new.status='approved' and accepted=new.slot_count
    or new.status='partially_approved' and accepted between 1 and new.slot_count-1 and accepted+declined=new.slot_count
    or new.status='rejected' and declined=new.slot_count
    or new.status='returned' and returned_count=new.slot_count
  ) then raise exception using errcode='22023', message='Quyết định đề xuất phải khớp với kết quả của từng khung giờ.'; end if;
  return new;
end $$;
drop trigger if exists guard_doctor_schedule_plan_decision on public.doctor_schedule_proposals;
create trigger guard_doctor_schedule_plan_decision before update of status on public.doctor_schedule_proposals
  for each row execute function public.guard_doctor_schedule_plan_decision();

-- Compare half-open intervals. A closed row also reserves its unique start time.
create or replace function public.doctor_schedule_plan_conflicts(doctor_value uuid, slots_value jsonb, exclude_proposal_value uuid)
returns jsonb language sql volatile security definer set search_path=public as $$
  with planned as materialized (
    select * from jsonb_to_recordset(slots_value) as x(slot_key text,slot_date date,start_time time,end_time time)
  ), doctor as (
    select * from public.doctors where id=doctor_value
  ), conflicts as (
    select p.slot_key, case
      when p.slot_date + p.start_time <= (clock_timestamp() at time zone 'Asia/Ho_Chi_Minh') then 'past'
      when p.slot_date > (clock_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date + 180 then 'horizon'
      when p.slot_date between d.unavailable_from and d.unavailable_to or exists (
        select 1 from public.doctor_leave_requests l where l.doctor_id=d.id and l.status in ('pending','approved')
          and p.slot_date between l.start_date and l.end_date
      ) then 'leave'
      when exists (
        select 1 from public.appointment_slots s where s.doctor_id=d.id and s.slot_date=p.slot_date
          and (s.start_time=p.start_time or (
            s.start_time<p.end_time and coalesce(s.slot_date+s.end_time,s.slot_date+s.start_time+interval '30 minutes') > p.slot_date+p.start_time
            and (s.is_active or s.booked_count>0 or exists (
              select 1 from public.clinical_encounters e where e.referred_slot_id=s.id and e.status in ('waiting','in_progress')
            ))
          ))
      ) then 'published'
      when exists (
        select 1 from public.doctor_schedule_proposals r
          where r.doctor_id=d.id and r.status='pending' and r.id is distinct from exclude_proposal_value
            and r.slot_date<=p.slot_date and coalesce(r.last_slot_date,r.slot_date)>=p.slot_date
            and ((r.plan is null and r.start_time<p.end_time and r.end_time>p.start_time)
              or exists (select 1 from public.doctor_schedule_proposal_slots s where s.proposal_id=r.id and s.slot_date=p.slot_date
                and s.start_time<p.end_time and s.end_time>p.start_time))
      ) then 'pending'
      when exists (
        select 1 from planned x where x.slot_key<>p.slot_key and x.slot_date=p.slot_date
          and x.start_time<p.end_time and x.end_time>p.start_time
      ) then 'overlap'
    end as reason
    from planned p cross join doctor d
  )
  select coalesce(jsonb_object_agg(slot_key,reason),'{}'::jsonb) from conflicts where reason is not null;
$$;

-- Share the existing per-day lock with direct slot administration and the doctor
-- row lock with leave operations. Acquire the same day locks in date order.
create or replace function public.lock_doctor_schedule_plan_days(doctor_value uuid, slots_value jsonb)
returns void language plpgsql set search_path=public as $$
declare planned_day date;
begin
  for planned_day in select distinct (s->>'slot_date')::date from jsonb_array_elements(slots_value) s order by 1 loop
    perform pg_advisory_xact_lock(hashtextextended(doctor_value::text || ':' || planned_day::text, 0));
  end loop;
end $$;

create or replace function public.record_doctor_schedule_plan_event(actor public.app_users, proposal public.doctor_schedule_proposals, event_value text)
returns void language plpgsql security definer set search_path=public as $$
declare message_value text; metadata_value jsonb; specialty_value uuid;
begin
  message_value := case event_value
    when 'draft_saved' then 'Bác sĩ lưu nháp đề xuất lịch khám.'
    when 'submitted' then 'Bác sĩ gửi đề xuất lịch khám.'
    when 'approved' then 'Trưởng khoa đã duyệt toàn bộ đề xuất lịch khám.'
    when 'partially_approved' then 'Trưởng khoa đã duyệt một phần đề xuất lịch khám.'
    when 'returned' then 'Trưởng khoa yêu cầu chỉnh sửa đề xuất lịch khám.'
    when 'rejected' then 'Trưởng khoa từ chối đề xuất lịch khám.'
  end;
  metadata_value := jsonb_build_object('proposalId',proposal.id,'doctorId',proposal.doctor_id,
    'parentProposalId',proposal.parent_proposal_id,'slotDate',proposal.slot_date,'lastSlotDate',proposal.last_slot_date,
    'slotCount',proposal.slot_count,'approvedSlotCount',proposal.approved_slot_count,'version',proposal.version,'action',proposal.action);
  insert into public.admin_events(actor_firebase_uid,actor_email,actor_role,event_type,entity_type,entity_id,message,metadata)
    values(actor.firebase_uid,actor.email,actor.role::text,'schedule.proposal_'||event_value,'doctor_schedule_proposal',proposal.id,message_value,metadata_value);
  if event_value='draft_saved' then return; end if;
  if event_value='submitted' then
    select specialty_id into specialty_value from public.doctors where id=proposal.doctor_id;
    insert into public.clinic_notifications(recipient_user_id,event_type,event_key,title,message,metadata)
      select u.id,'doctor_schedule_requested','schedule:'||proposal.id||':submitted:'||u.id,
        'Đề xuất lịch khám chờ duyệt',message_value,metadata_value
      from public.app_users u join public.doctors d on d.id=u.doctor_id
      where u.status='active' and u.role='head' and d.clinic_owned and d.is_active
        and d.specialty_id=specialty_value and d.id<>proposal.doctor_id
      on conflict (event_key) do nothing;
  else
    insert into public.clinic_notifications(recipient_user_id,event_type,event_key,title,message,metadata)
      values(proposal.requested_by,'doctor_schedule_reviewed','schedule:'||proposal.id||':'||event_value,
        'Kết quả duyệt đề xuất lịch khám',message_value,metadata_value)
      on conflict (event_key) do nothing;
  end if;
end $$;

create or replace function public.save_doctor_schedule_plan(
  actor_id_value uuid, proposal_id_value uuid, version_value integer, submit_value boolean,
  plan_value jsonb, slots_value jsonb, note_value text, parent_value uuid
) returns jsonb language plpgsql security definer set search_path=public as $$
declare actor public.app_users; doctor public.doctors; proposal public.doctor_schedule_proposals;
  first_slot record; conflicts jsonb; day_total integer; shift_total integer; date_end date; slot_total integer;
begin
  select * into actor from public.app_users where id=actor_id_value and status='active' and role='doctor';
  if not found then raise exception using errcode='42501', message='Chỉ bác sĩ đang hoạt động được gửi đề xuất.'; end if;
  select * into doctor from public.doctors where id=actor.doctor_id and clinic_owned and is_active and specialty_id is not null for no key update;
  if not found then raise exception using errcode='42501', message='Hồ sơ bác sĩ hoặc chuyên khoa chưa hoạt động.'; end if;
  if proposal_id_value is null or submit_value is null or version_value is null or version_value<0
    or jsonb_typeof(plan_value) is distinct from 'object' or octet_length(plan_value::text)>524288
    or jsonb_typeof(slots_value) is distinct from 'array' or char_length(coalesce(note_value,''))>200 then
    raise exception using errcode='22023', message='Dữ liệu đề xuất không hợp lệ.';
  end if;
  select * into proposal from public.doctor_schedule_proposals where id=proposal_id_value for update;
  if found then
    if proposal.requested_by<>actor.id or proposal.doctor_id<>doctor.id or proposal.plan is null
      or proposal.parent_proposal_id is distinct from parent_value then
      raise exception using errcode='42501', message='Không thể cập nhật đề xuất này.';
    end if;
    -- A retry after a committed save/submit returns the same record.
    if proposal.plan=plan_value and proposal.request_note is not distinct from nullif(note_value,'')
      and (proposal.version>=version_value and ((submit_value and proposal.status<>'draft') or (not submit_value and proposal.status='draft'))) then
      return to_jsonb(proposal);
    end if;
    if proposal.status<>'draft' or proposal.version<>version_value then
      raise exception using errcode='40001', message='Đề xuất đã thay đổi. Vui lòng tải lại lịch sử trước khi tiếp tục.';
    end if;
  elsif version_value<>0 then
    raise exception using errcode='40001', message='Không tìm thấy bản nháp. Vui lòng tải lại lịch sử.';
  end if;
  if parent_value is not null and not exists (
    select 1 from public.doctor_schedule_proposals r where r.id=parent_value and r.doctor_id=doctor.id
      and r.action='create' and r.status='returned'
  ) then raise exception using errcode='22023', message='Chỉ có thể gửi lại đề xuất của bạn được trưởng khoa trả sửa.'; end if;
  slot_total := jsonb_array_length(slots_value);
  if slot_total>4500 or (submit_value and slot_total=0) then
    raise exception using errcode='22023', message='Đề xuất gửi duyệt phải có từ 1 đến 4.500 khung giờ.';
  end if;
  select * into first_slot from jsonb_to_recordset(slots_value) as s(slot_date date,start_time time,end_time time,capacity integer)
    order by slot_date,start_time limit 1;
  select count(distinct s.slot_date),count(distinct (s.slot_date,s.shift_key)),max(s.slot_date)
    into day_total,shift_total,date_end from jsonb_to_recordset(slots_value) as s(slot_date date,shift_key text);
  if submit_value then
    perform public.lock_doctor_schedule_plan_days(doctor.id,slots_value);
    conflicts := public.doctor_schedule_plan_conflicts(doctor.id,slots_value,null);
    if conflicts<>'{}'::jsonb then
      raise exception using errcode='23P01', message='Một số khung giờ có xung đột. Hãy kiểm tra lại bản xem trước.', detail=conflicts::text;
    end if;
  end if;
  insert into public.doctor_schedule_proposals(id,doctor_id,requested_by,parent_proposal_id,action,plan,slot_date,last_slot_date,
    start_time,end_time,capacity,status,request_note,slot_count,day_count,shift_count)
  values(proposal_id_value,doctor.id,actor.id,parent_value,'create',plan_value,first_slot.slot_date,date_end,
    first_slot.start_time,first_slot.end_time,first_slot.capacity,case when submit_value then 'pending' else 'draft' end,
    nullif(note_value,''),slot_total,day_total,shift_total)
  on conflict (id) do update set plan=excluded.plan,slot_date=excluded.slot_date,last_slot_date=excluded.last_slot_date,
    start_time=excluded.start_time,end_time=excluded.end_time,capacity=excluded.capacity,status=excluded.status,
    request_note=excluded.request_note,slot_count=excluded.slot_count,day_count=excluded.day_count,shift_count=excluded.shift_count,
    updated_at=now(),submitted_at=case when submit_value then now() else doctor_schedule_proposals.submitted_at end,
    version=doctor_schedule_proposals.version+1
    where doctor_schedule_proposals.requested_by=actor.id and doctor_schedule_proposals.doctor_id=doctor.id
      and doctor_schedule_proposals.status='draft' and doctor_schedule_proposals.version=version_value
  returning * into proposal;
  if not found then raise exception using errcode='40001', message='Đề xuất đã thay đổi. Vui lòng tải lại lịch sử.'; end if;
  if submit_value then
    insert into public.doctor_schedule_proposal_slots(proposal_id,slot_key,shift_key,shift_name,slot_date,start_time,end_time,capacity)
      select proposal.id,s.slot_key,s.shift_key,s.shift_name,s.slot_date,s.start_time,s.end_time,s.capacity
      from jsonb_to_recordset(slots_value) as s(slot_key text,shift_key text,shift_name text,slot_date date,start_time time,end_time time,capacity integer);
  end if;
  perform public.record_doctor_schedule_plan_event(actor,proposal,case when submit_value then 'submitted' else 'draft_saved' end);
  return to_jsonb(proposal);
end $$;

create or replace function public.review_doctor_schedule_plan(
  actor_id_value uuid, proposal_id_value uuid, decision_value text, note_value text, selected_value uuid[]
) returns jsonb language plpgsql security definer set search_path=public as $$
declare actor public.app_users; doctor public.doctors; head_specialty uuid; proposal public.doctor_schedule_proposals;
  proposed jsonb; conflicts jsonb; approved_total integer := 0;
  note_text text := trim(coalesce(note_value,''));
begin
  select * into actor from public.app_users where id=actor_id_value and status='active' and role='head';
  if not found then raise exception using errcode='42501', message='Chỉ trưởng khoa được duyệt đề xuất lịch.'; end if;
  select specialty_id into head_specialty from public.doctors where id=actor.doctor_id and clinic_owned and is_active;
  select * into proposal from public.doctor_schedule_proposals where id=proposal_id_value and plan is not null;
  if not found or proposal.status='draft' then raise exception using errcode='P0002', message='Không tìm thấy đề xuất lịch.'; end if;
  select * into doctor from public.doctors where id=proposal.doctor_id and clinic_owned for no key update;
  if head_specialty is null or head_specialty is distinct from doctor.specialty_id or doctor.id=actor.doctor_id then
    raise exception using errcode='42501', message='Trưởng khoa chỉ được duyệt đề xuất của bác sĩ khác trong khoa.';
  end if;
  select * into proposal from public.doctor_schedule_proposals where id=proposal_id_value for update;
  if decision_value is null or decision_value not in ('approved','partially_approved','returned','rejected')
    or char_length(note_text)>1000 or (decision_value<>'approved' and char_length(note_text)<5) then
    raise exception using errcode='22023', message='Quyết định hoặc lý do xử lý không hợp lệ.';
  end if;
  if proposal.status<>'pending' then
    if proposal.status=decision_value and proposal.decided_by=actor.id and coalesce(proposal.decision_note,'')=note_text
      and (decision_value<>'partially_approved' or selected_value @> array(
        select id from public.doctor_schedule_proposal_slots where proposal_id=proposal.id and status='approved'
      ) and cardinality(selected_value)=proposal.approved_slot_count) then return to_jsonb(proposal); end if;
    raise exception using errcode='40001', message='Đề xuất đã được xử lý. Hãy tải lại danh sách.';
  end if;
  if decision_value in ('approved','partially_approved') then
    if not doctor.is_active then raise exception using errcode='23P01', message='Hồ sơ bác sĩ không hoạt động.'; end if;
    if decision_value='partially_approved' and (coalesce(cardinality(selected_value),0) not between 1 and proposal.slot_count-1
      or cardinality(selected_value)<>(select count(*) from public.doctor_schedule_proposal_slots where proposal_id=proposal.id and id=any(selected_value))) then
      raise exception using errcode='22023', message='Chọn ít nhất một khung giờ thuộc đề xuất và giữ lại ít nhất một khung giờ chưa duyệt.';
    end if;
    select jsonb_agg(to_jsonb(s)) into proposed from public.doctor_schedule_proposal_slots s
      where s.proposal_id=proposal.id and (decision_value='approved' or s.id=any(selected_value));
    if proposed is null then raise exception using errcode='22023', message='Đề xuất không có khung giờ để công bố.'; end if;
    perform public.lock_doctor_schedule_plan_days(doctor.id,proposed);
    conflicts := public.doctor_schedule_plan_conflicts(doctor.id,proposed,proposal.id);
    if conflicts<>'{}'::jsonb then
      raise exception using errcode='23P01', message='Lịch đã thay đổi hoặc khung giờ bị xung đột. Hãy tải lại chi tiết và chọn các khung giờ hợp lệ.', detail=conflicts::text;
    end if;
    with published as (
      insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time,capacity)
        select doctor.id,doctor.specialty_id,s.slot_date,s.start_time,s.end_time,s.capacity
        from public.doctor_schedule_proposal_slots s where s.proposal_id=proposal.id
          and (decision_value='approved' or s.id=any(selected_value)) order by s.slot_date,s.start_time
        returning id,slot_date,start_time
    )
    update public.doctor_schedule_proposal_slots s set status='approved',published_slot_id=published.id
      from published where s.proposal_id=proposal.id and s.slot_date=published.slot_date and s.start_time=published.start_time;
    get diagnostics approved_total=row_count;
  end if;
  update public.doctor_schedule_proposal_slots set status=case when decision_value='returned' then 'returned' else 'rejected' end
    where proposal_id=proposal.id and status='pending';
  update public.doctor_schedule_proposals set status=decision_value,decided_by=actor.id,decided_at=now(),
    decision_note=nullif(note_text,''),approved_slot_count=approved_total,updated_at=now(),version=version+1,
    published_slot_id=case when slot_count=1 then (
      select s.published_slot_id from public.doctor_schedule_proposal_slots s where s.proposal_id=proposal.id
    ) end
    where id=proposal.id returning * into proposal;
  perform public.record_doctor_schedule_plan_event(actor,proposal,decision_value);
  return to_jsonb(proposal);
end $$;

create or replace function public.get_doctor_schedule_plan_detail(actor_id_value uuid, proposal_id_value uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare actor public.app_users; proposal public.doctor_schedule_proposals; slots jsonb; revision_id uuid;
begin
  select * into actor from public.app_users where id=actor_id_value and status='active' and role in ('doctor','head');
  if not found then return null; end if;
  select p.* into proposal from public.doctor_schedule_proposals p
    join public.doctors d on d.id=p.doctor_id and d.clinic_owned
    join public.doctors own on own.id=actor.doctor_id and own.clinic_owned
    where p.id=proposal_id_value and (
      p.doctor_id=own.id and (p.status<>'draft' or p.requested_by=actor.id)
      or actor.role='head' and own.specialty_id=d.specialty_id and p.status<>'draft'
    );
  if not found then return null; end if;
  select coalesce(jsonb_agg(to_jsonb(s) order by s.slot_date,s.start_time,s.id),'[]'::jsonb) into slots
    from public.doctor_schedule_proposal_slots s where s.proposal_id=proposal.id;
  select id into revision_id from public.doctor_schedule_proposals where parent_proposal_id=proposal.id
    and (status<>'draft' or requested_by=actor.id) order by submitted_at desc limit 1;
  return to_jsonb(proposal) || jsonb_build_object('slots',slots,'revision_id',revision_id,'conflicts',
    case when proposal.status='pending' and proposal.plan is not null
      then public.doctor_schedule_plan_conflicts(proposal.doctor_id,slots,proposal.id) else '{}'::jsonb end);
end $$;

create or replace function public.get_doctor_schedule_plan_calendar(doctor_value uuid, from_value date, to_value date)
returns jsonb language sql stable security definer set search_path=public as $$
  select jsonb_build_object(
    'published',coalesce((select jsonb_agg(to_jsonb(s) order by slot_date,start_time) from (
      select id,slot_date,start_time,end_time,capacity,booked_count from public.appointment_slots
      where doctor_id=doctor_value and is_active and slot_date between from_value and to_value
    ) s),'[]'::jsonb),
    'pending',coalesce((select jsonb_agg(to_jsonb(s) order by slot_date,start_time) from (
      select r.id as proposal_id,r.slot_date,r.start_time,r.end_time,r.capacity,r.action,null::text as shift_name
        from public.doctor_schedule_proposals r
        where r.doctor_id=doctor_value and r.status='pending' and r.plan is null and r.slot_date between from_value and to_value
      union all
      select r.id,s.slot_date,s.start_time,s.end_time,s.capacity,r.action,s.shift_name
        from public.doctor_schedule_proposals r join public.doctor_schedule_proposal_slots s on s.proposal_id=r.id
        where r.doctor_id=doctor_value and r.status='pending' and s.slot_date between from_value and to_value
    ) s),'[]'::jsonb),
    'leaves',coalesce((select jsonb_agg(to_jsonb(l) order by start_date) from (
      select start_date,end_date,status,leave_type from public.doctor_leave_requests
        where doctor_id=doctor_value and status in ('pending','approved') and start_date<=to_value and end_date>=from_value
      union all
      select unavailable_from,unavailable_to,'approved',null::text from public.doctors
        where id=doctor_value and unavailable_from<=to_value and unavailable_to>=from_value
    ) l),'[]'::jsonb)
  );
$$;

-- Keep legacy proposal writes in the same serialization domain. Old change
-- requests retain the booked-slot guards in their existing approval RPC.
create or replace function public.guard_legacy_schedule_proposal()
returns trigger language plpgsql security definer set search_path=public as $$
declare conflicts jsonb; proposed jsonb;
begin
  if new.plan is not null or new.status<>'pending' then return new; end if;
  perform 1 from public.doctors where id=new.doctor_id for no key update;
  proposed := jsonb_build_array(jsonb_build_object('slot_key','legacy','slot_date',new.slot_date,'start_time',new.start_time,'end_time',new.end_time));
  perform public.lock_doctor_schedule_plan_days(new.doctor_id,proposed);
  if new.action='create' then
    conflicts := public.doctor_schedule_plan_conflicts(new.doctor_id,proposed,null);
    if conflicts<>'{}'::jsonb then raise exception using errcode='23P01', message='Khung giờ đề xuất trùng lịch, ngày nghỉ hoặc ngoài thời gian cho phép.'; end if;
  elsif exists (
    select 1 from public.doctor_schedule_proposals r where r.doctor_id=new.doctor_id and r.status='pending' and
      (r.slot_id=new.slot_id or exists (select 1 from public.doctor_schedule_proposal_slots s where s.proposal_id=r.id
        and s.slot_date=new.slot_date and s.start_time<new.end_time and s.end_time>new.start_time))
  ) then raise exception using errcode='23P01', message='Đã có đề xuất chờ duyệt cho khung giờ này.'; end if;
  return new;
end $$;
drop trigger if exists guard_legacy_schedule_proposal on public.doctor_schedule_proposals;
create trigger guard_legacy_schedule_proposal before insert on public.doctor_schedule_proposals
  for each row execute function public.guard_legacy_schedule_proposal();

revoke all on function public.guard_doctor_schedule_plan_decision(),public.doctor_schedule_plan_conflicts(uuid,jsonb,uuid),
  public.lock_doctor_schedule_plan_days(uuid,jsonb),public.record_doctor_schedule_plan_event(public.app_users,public.doctor_schedule_proposals,text),
  public.save_doctor_schedule_plan(uuid,uuid,integer,boolean,jsonb,jsonb,text,uuid),
  public.review_doctor_schedule_plan(uuid,uuid,text,text,uuid[]),public.get_doctor_schedule_plan_detail(uuid,uuid),
  public.get_doctor_schedule_plan_calendar(uuid,date,date),public.guard_legacy_schedule_proposal() from public,anon,authenticated;
grant execute on function public.doctor_schedule_plan_conflicts(uuid,jsonb,uuid),
  public.save_doctor_schedule_plan(uuid,uuid,integer,boolean,jsonb,jsonb,text,uuid),public.review_doctor_schedule_plan(uuid,uuid,text,text,uuid[]),
  public.get_doctor_schedule_plan_detail(uuid,uuid),public.get_doctor_schedule_plan_calendar(uuid,date,date) to service_role;

notify pgrst,'reload schema';
commit;
