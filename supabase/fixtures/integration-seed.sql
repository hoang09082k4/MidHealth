do $seed$
declare
  config fixture_context;
  batch uuid;
  before_counts jsonb;
  staff uuid;
  admin uuid;
  r record;
  chosen_patient record;
  referral_slot record;
  selected_ids uuid[];
  plan_id_value uuid;
  plan jsonb;
  slot_payload jsonb;
  amount_percent integer;
  visit_id uuid;
  leave_id uuid;
  booking jsonb;
  ticket_number integer;
  live_bookings integer := 0;
  hosted boolean;
begin
  select * into config from fixture_context;
  hosted := config.target_environment='demo';
  if config.outcome = 'active' then
    if (config.manifest->>'from')::date <> config.date_from or (config.manifest->>'to')::date <> config.date_to
      or (config.manifest->>'seed')::integer <> config.random_seed then
      raise exception 'Existing batch has different dates or seed';
    end if;
    update fixture_context set outcome='already_applied';
    return;
  end if;
  if config.outcome <> 'missing' or exists (select 1 from public.demo_data_batches where batch_key=config.batch_key) then
    raise exception 'Use a new batch key after rollback or when the key belongs to another generator';
  end if;
  if to_regclass('public.doctor_schedule_proposal_slots') is null then
    raise exception 'Apply the existing doctor schedule plans migration to Supabase local before seeding';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid='public.appointments'::regclass
    and tgname='validate_single_clinic_appointment' and tgenabled='O') then
    raise exception 'Expected the original active appointment validation trigger';
  end if;
  if config.date_to > config.as_of::date + 180 then raise exception 'Range exceeds the schedule horizon'; end if;

  lock table public.appointment_slots, public.appointments, public.doctor_schedule_proposals,
    public.doctor_leave_requests, public.patient_medical_profiles in share row exclusive mode;
  before_counts := pg_temp.fixture_counts();
  batch := pg_temp.fixture_id('batch','1');
  insert into public.demo_data_batches(id,batch_key,source,environment,purpose)
  values(batch,config.batch_key,'synthetic',config.target_environment,'MidHealth integration fixtures. All clinical and financial events are simulated.');
  select id into strict admin from public.app_users where role='admin' and status='active'
    order by (email='mid@admin.midhealth.local') desc,id limit 1;
  select id into strict staff from public.app_users where role='staff' and status='active' order by id limit 1;
  select coalesce((profile->>'depositPercent')::integer,30) into strict amount_percent from public.clinic_profile where id;

  create temporary table fixture_doctors on commit drop as
  select d.id, d.full_name, d.specialty_id, s.slug, s.name as specialty_name, d.workplace_text,
    d.unavailable_from,d.unavailable_to,coalesce(d.consultation_fee,s.consultation_fee) as fee,
    u.id as user_id,u.role::text as role,
    (select h.id from public.app_users h join public.doctors hd on hd.id=h.doctor_id
      where h.role='head' and h.status='active' and hd.is_active and hd.clinic_owned
        and hd.specialty_id=d.specialty_id and hd.id<>d.id order by h.id limit 1) as reviewer,
    row_number() over (order by s.slug,u.role,d.id)::integer as ordinal
  from public.doctors d join public.clinic_specialties s on s.id=d.specialty_id
  left join public.app_users u on u.doctor_id=d.id and u.status='active'
  where d.is_active and d.clinic_owned and s.is_active and s.clinic_owned;
  if not exists (select 1 from fixture_doctors) or exists (
    select 1 from fixture_doctors where user_id is null or fee is null or fee<0 or fee<>trunc(fee)
      or (not hosted and role='doctor' and reviewer is null)
  ) then raise exception 'Each active clinician needs a valid clinic, fee, linked account, and reviewer in the local test stack'; end if;

  create temporary table fixture_adults on commit drop as
  select m.id,m.owner_profile_id,m.full_name,m.phone,m.date_of_birth,m.gender,m.medical_history,m.allergies,
    a.id as user_id,a.email
  from public.patient_medical_profiles m join public.patient_profiles pp on pp.id=m.owner_profile_id
  join public.app_users a on a.id=pp.app_user_id and a.firebase_uid=pp.firebase_uid
  join public.demo_data_batches source on source.id=m.demo_data_batch_id
  where source.source='synthetic' and source.environment=config.target_environment and source.status='active'
    and m.is_primary and a.role='patient' and a.status='active' and pp.status='active'
    and a.demo_data_batch_id is not null and m.date_of_birth <= config.date_from - interval '18 years';
  if hosted and (select count(*) from fixture_adults) <> 20 then
    raise exception 'The hosted seed expects the 20 existing synthetic patient owners with primary profiles';
  elsif not hosted and (select count(*) from fixture_adults) < 40 then
    raise exception 'Provision 40–60 verified synthetic patient accounts with the existing local demo seed first';
  end if;

  -- Child medical profiles use existing synthetic adult guardians and require no new login.
  with owners as (
    select *, row_number() over (order by pg_temp.fixture_rank(id::text)) as rn from fixture_adults
  )
  insert into public.patient_medical_profiles(id,owner_profile_id,relationship,full_name,phone,date_of_birth,gender,
    address,province,district,ward,ethnicity,occupation,is_primary,medical_history,allergies,blood_group,demo_data_batch_id)
  select pg_temp.fixture_id('child',id::text),owner_profile_id,'child',
    case when hosted then split_part(full_name,' ',1)||' '||
      (array['An Nhiên','Hoài Anh','Gia Linh','Bảo Ngọc','Anh Thư','Gia Khánh','Minh An','Đức Minh','Đăng Khoa','Khánh Nam'])[rn]
      else 'Bệnh nhi QA '||lpad(rn::text,2,'0') end,phone,
    (config.date_from - interval '5 years' - rn*interval '5 months')::date,
    case when rn%2=0 then 'female' else 'male' end,
    case when hosted then null else 'Địa chỉ mô phỏng' end,case when hosted then null else 'Tỉnh kiểm thử' end,
    case when hosted then null else 'Quận kiểm thử' end,case when hosted then null else 'Phường kiểm thử' end,
    'Không khai báo','Học sinh',false,
    case when hosted then 'Người giám hộ chưa ghi nhận bệnh mạn tính.' else 'Bệnh sử nhi tổng hợp phục vụ kiểm thử.' end,
    case when hosted then 'Chưa ghi nhận dị ứng.' else 'Không ghi nhận trong bộ dữ liệu tổng hợp.' end,'O+',batch
  from owners where rn<=case when hosted then 10 else 20 end;
  insert into public.patient_guardians(id,patient_medical_profile_id,relationship,full_name,phone,email)
  select pg_temp.fixture_id('guardian',c.id::text),c.id,'parent',o.full_name,o.phone,o.email
  from public.patient_medical_profiles c join fixture_adults o on o.owner_profile_id=c.owner_profile_id
  where c.demo_data_batch_id=batch;

  create temporary table fixture_people on commit drop as
  select adult.*, false as child from fixture_adults adult
  union all
  select c.id,c.owner_profile_id,c.full_name,c.phone,c.date_of_birth,c.gender,c.medical_history,c.allergies,o.user_id,o.email,true
  from public.patient_medical_profiles c join fixture_adults o on o.owner_profile_id=c.owner_profile_id
  where c.demo_data_batch_id=batch;

  -- Direct snapshots preserve the historic decision date and never modify an existing absence.
  create temporary table fixture_leaves on commit drop as
  select pg_temp.fixture_id('leave',d.id::text) as id,d.id as doctor_id,d.specialty_id,d.user_id,d.reviewer,candidate.day,
    (array['annual','sick','personal','emergency'])[1+d.ordinal%4] as leave_type,
    case when d.reviewer is null then 'withdrawn'
      else (array['approved','pending','rejected','revision_required','withdrawn'])[1+(d.ordinal/2)%5] end as status
  from fixture_doctors d cross join lateral (
    select day::date as day
    from generate_series(config.date_from::timestamp,config.date_to::timestamp,interval '1 day') day
    where day::date >= greatest(config.date_from,config.as_of::date)
      and day::date not between coalesce(d.unavailable_from,'infinity'::date) and coalesce(d.unavailable_to,'infinity'::date)
      and not exists(select 1 from public.appointment_slots s where s.doctor_id=d.id and s.slot_date=day::date)
      and not exists(select 1 from public.doctor_leave_requests l where l.doctor_id=d.id and day::date between l.start_date and l.end_date)
      and not exists(select 1 from public.doctor_schedule_proposals q where q.doctor_id=d.id and q.status='pending'
        and day::date between q.slot_date and coalesce(q.last_slot_date,q.slot_date))
    order by pg_temp.fixture_rank(d.id::text||day::date) limit 1
  ) candidate;
  insert into public.doctor_leave_requests(id,doctor_id,specialty_id,requested_by,leave_type,start_date,end_date,reason,status,
    decided_by,decided_at,decision_note,created_at,updated_at)
  select id,doctor_id,specialty_id,user_id,leave_type,day,day,
    case when hosted then 'Xin nghỉ theo kế hoạch cá nhân.' else '[QA] Xin nghỉ theo tình huống mô phỏng.' end,status,
    case when status not in ('pending','withdrawn') then reviewer end,
    case when status not in ('pending','withdrawn') then config.as_of-interval '1 hour' end,
    case when status not in ('pending','withdrawn') then
      (case when hosted then 'Vui lòng đối chiếu lại ngày nghỉ với lịch phân công.' else '[QA] Phản hồi điều phối lịch theo tình huống kiểm thử.' end) end,
    config.as_of-interval '2 hours',config.as_of-interval '1 hour' from fixture_leaves;

  if hosted then
    for r in
      select d.*,candidate.day,
        case when row_number() over (order by d.id)%2=1 then 'approved' else 'rejected' end as decision
      from fixture_doctors d cross join lateral (
        select day::date as day from generate_series(
          greatest(config.date_from,config.as_of::date+1)::timestamp,config.date_to::timestamp,interval '1 day'
        ) day
        where day::date not between coalesce(d.unavailable_from,'infinity'::date) and coalesce(d.unavailable_to,'infinity'::date)
          and not exists(select 1 from public.appointment_slots s where s.doctor_id=d.id and s.slot_date=day::date)
          and not exists(select 1 from public.doctor_leave_requests l where l.doctor_id=d.id and day::date between l.start_date and l.end_date)
        order by pg_temp.fixture_rank(d.id::text||'/leave/'||day::date) limit 1
      ) candidate where d.role='doctor' and d.reviewer is not null
    loop
      select id into strict leave_id from public.create_doctor_leave_request(
        r.user_id,'personal',r.day,r.day,'Xin nghỉ theo kế hoạch công việc cá nhân.'
      );
      perform public.review_doctor_leave_request(r.reviewer,leave_id,r.decision,
        case when r.decision='approved' then 'Đã thống nhất lịch nghỉ.' else 'Vui lòng chọn ngày khác phù hợp lịch của khoa.' end);
      insert into fixture_leaves values(leave_id,r.id,r.specialty_id,r.user_id,r.reviewer,r.day,'personal',r.decision);
    end loop;
  end if;

  -- Spread bookings across working days and sessions, leaving a mix of empty and occupied slots.
  create temporary table fixture_windows on commit drop as
  select d.id as doctor_id,day::date as day,h.starts,h.starts+interval '30 minutes' as ends,
    case when h.ordinal%3=0 then 2 else 1 end as capacity,h.ordinal,
    date_trunc('month',day)::date as month
  from fixture_doctors d cross join generate_series(config.date_from::timestamp,config.date_to::timestamp,interval '1 day') day
  cross join (values (1,time '08:00'),(2,time '09:00'),(3,time '10:00'),(4,time '13:30'),(5,time '14:30'),(6,time '15:30')) h(ordinal,starts)
  where (extract(isodow from day)<6 or (extract(isodow from day)=6 and d.ordinal%3=0))
    and (extract(day from day)::integer+d.ordinal)%7<>0
    and (h.ordinal+d.ordinal+extract(day from day)::integer)%4<>0
    and (h.ordinal<=3 or (extract(day from day)::integer+d.ordinal)%3<>0)
    and (not hosted or not exists (
      select 1 from public.appointment_slots existing where existing.doctor_id=d.id and existing.is_active
        and existing.slot_date>=date_trunc('month',day) and existing.slot_date<date_trunc('month',day)+interval '1 month'
      offset 39
    ))
    and day::date not between coalesce(d.unavailable_from,'infinity'::date) and coalesce(d.unavailable_to,'infinity'::date)
    and not exists(select 1 from public.doctor_leave_requests l where l.doctor_id=d.id and l.status in ('approved','pending')
      and day::date between l.start_date and l.end_date)
    and not exists(select 1 from public.appointment_slots s where s.doctor_id=d.id and s.slot_date=day::date
      and s.start_time<h.starts+interval '30 minutes' and coalesce(s.end_time,s.start_time+interval '30 minutes')>h.starts)
    and not exists(select 1 from public.doctor_schedule_proposals q where q.doctor_id=d.id and q.status='pending'
      and day::date between q.slot_date and coalesce(q.last_slot_date,q.slot_date)
      and (q.plan is null and q.start_time<h.starts+interval '30 minutes' and q.end_time>h.starts
        or exists(select 1 from public.doctor_schedule_proposal_slots k where k.proposal_id=q.id and k.slot_date=day::date
          and k.start_time<h.starts+interval '30 minutes' and k.end_time>h.starts)));

  create temporary table fixture_plans(proposal_id uuid primary key,doctor_id uuid,status text) on commit drop;
  create temporary table fixture_proposed(shift_key text,shift_name text,slot_date date,start_time time,end_time time,
    capacity integer,slot_key text,chosen boolean) on commit drop;
  for r in
    select d.*,m.period,m.target
    from fixture_doctors d cross join lateral (
      select distinct month as period,'approved' as target from fixture_windows w
        where w.doctor_id=d.id and d.role='doctor' and d.reviewer is not null
      union all select null::date,state from unnest(array['draft','pending','returned','rejected','partially_approved']) as state
        where d.role='doctor' and d.reviewer is not null
      union all select null::date,'approved'
        where hosted and d.role='doctor' and d.reviewer is not null
          and not exists(select 1 from fixture_windows w where w.doctor_id=d.id)
    ) m order by d.id,m.period nulls last,m.target
  loop
    truncate fixture_proposed;
    plan_id_value := pg_temp.fixture_id('plan',r.id::text||'/'||coalesce(r.period::text,r.target));
    if r.period is not null then
      insert into fixture_proposed
      select 'ca-'||ordinal, case when ordinal<=3 then 'Ca sáng' else 'Ca chiều' end,
        day,starts,ends,capacity,day||'/ca-'||ordinal||'/0',true
      from fixture_windows where doctor_id=r.id and month=r.period;
    else
      insert into fixture_proposed
      select 'ca-them','Ca bổ sung',day::date,available.starts+extra.shift,available.starts+extra.shift+interval '30 minutes',1,
        day::date||'/ca-them/'||extra.ordinal,extra.ordinal=0
      from (
        select day,block.starts from generate_series(greatest(config.date_from,config.as_of::date+1)::timestamp,config.date_to::timestamp,interval '1 day') day
        cross join (values (time '16:00'),(time '12:00'),(time '17:00')) block(starts)
        where extract(isodow from day)<=5
          and (hosted or block.starts=time '16:00')
          and day::date not between coalesce(r.unavailable_from,'infinity'::date) and coalesce(r.unavailable_to,'infinity'::date)
          and not exists(select 1 from public.doctor_leave_requests l where l.doctor_id=r.id and l.status in ('approved','pending')
            and day::date between l.start_date and l.end_date)
          and not exists(select 1 from public.appointment_slots s where s.doctor_id=r.id and s.slot_date=day::date
            and s.start_time<block.starts+interval '1 hour' and coalesce(s.end_time,s.start_time+interval '30 minutes')>block.starts)
          and not exists(select 1 from fixture_plans t join public.doctor_schedule_proposal_slots s on s.proposal_id=t.proposal_id
            where t.doctor_id=r.id and s.slot_date=day::date and s.shift_key='ca-them')
          and coalesce(public.doctor_schedule_plan_conflicts(r.id,jsonb_build_array(
            jsonb_build_object('slot_key','candidate','slot_date',day::date,'start_time',block.starts,
              'end_time',block.starts+interval '1 hour')),null),'{}')='{}'
        order by pg_temp.fixture_rank(r.id::text||r.target||day::date||case when hosted then block.starts::text else '' end) limit 1
      ) available
      cross join (values (0,interval '0 minutes'),(1,interval '30 minutes')) extra(ordinal,shift);
    end if;
    if not exists (select 1 from fixture_proposed) then continue; end if;
    select jsonb_agg(to_jsonb(s)-'chosen' order by slot_date,start_time) into slot_payload from fixture_proposed s;
    select jsonb_build_object('mode',case when min(slot_date)=max(slot_date) then 'single' else 'range' end,
      'startDate',min(slot_date),'endDate',max(slot_date),'weekdays',jsonb_build_array(1,2,3,4,5,6),
      'shifts',(select jsonb_agg(jsonb_build_object('id',shift_key,'name',shift_name,
          'startTime',to_char(start_time,'HH24:MI'),'endTime',to_char(end_time,'HH24:MI'),
          'duration',30,'capacity',capacity) order by start_time)
        from (select shift_key,min(shift_name) as shift_name,min(start_time) as start_time,max(end_time) as end_time,
          min(capacity) as capacity from fixture_proposed group by shift_key) template),
      'overrides',(select jsonb_object_agg(cal.day::date,jsonb_build_object('shifts',
          (select jsonb_object_agg(keys.shift_key,jsonb_build_object('excluded',not exists (
            select 1 from fixture_proposed s where s.slot_date=cal.day::date and s.shift_key=keys.shift_key)))
            from (select distinct shift_key from fixture_proposed) keys)))
        from generate_series(min(slot_date)::timestamp,max(slot_date)::timestamp,interval '1 day') cal(day)))
    into plan from fixture_proposed;

    if (select min(slot_date+start_time) from fixture_proposed)>config.as_of::timestamp then
      perform public.save_doctor_schedule_plan(r.user_id,plan_id_value,0,r.target<>'draft',plan,slot_payload,
        case when hosted then 'Bổ sung lịch tiếp nhận theo ca.' else '[QA] Kế hoạch khám mô phỏng.' end,null);
      if r.target not in ('draft','pending') then
        select array_agg(s.id order by s.start_time) filter(where p.chosen) into selected_ids
        from public.doctor_schedule_proposal_slots s join fixture_proposed p using(slot_key)
        where s.proposal_id=plan_id_value;
        perform public.review_doctor_schedule_plan(r.reviewer,plan_id_value,r.target,
          case when not hosted then '[QA] Kết quả xét duyệt theo tình huống kiểm thử.'
            when r.target='returned' then 'Vui lòng cập nhật khung giờ theo phân công của khoa.'
            when r.target='rejected' then 'Khoa chưa bố trí được nhân sự hỗ trợ cho ca đề xuất.'
            when r.target='partially_approved' then 'Duyệt khung đầu ca, tiếp tục rà soát khung còn lại.'
            else 'Đã thống nhất lịch tiếp nhận.' end,selected_ids);
      end if;
    else
      -- A retrospective proposal is already approved before its first simulated shift.
      insert into public.doctor_schedule_proposals(id,doctor_id,requested_by,action,plan,slot_date,last_slot_date,start_time,
        end_time,capacity,status,request_note,slot_count,day_count,shift_count,submitted_at,updated_at)
      select plan_id_value,r.id,r.user_id,'create',plan,min(slot_date),max(slot_date),
        (array_agg(start_time order by slot_date,start_time))[1],(array_agg(end_time order by slot_date,start_time))[1],
        (array_agg(capacity order by slot_date,start_time))[1],'pending',
        case when hosted then 'Kế hoạch tiếp nhận theo tháng.' else '[QA] Lịch lịch sử mô phỏng.' end,
        count(*),count(distinct slot_date),count(distinct (slot_date,shift_key)),
        min(slot_date)::timestamptz-interval '12 days',min(slot_date)::timestamptz-interval '11 days'
      from fixture_proposed;
      insert into public.appointment_slots(id,doctor_id,specialty_id,slot_date,start_time,end_time,capacity,demo_data_batch_id)
      select pg_temp.fixture_id('slot',r.id::text||'/'||slot_key),r.id,r.specialty_id,slot_date,start_time,end_time,capacity,batch
      from fixture_proposed;
      insert into public.doctor_schedule_proposal_slots(proposal_id,slot_key,shift_key,shift_name,slot_date,start_time,end_time,
        capacity,status,published_slot_id)
      select plan_id_value,slot_key,shift_key,shift_name,slot_date,start_time,end_time,capacity,'approved',
        pg_temp.fixture_id('slot',r.id::text||'/'||slot_key) from fixture_proposed;
      update public.doctor_schedule_proposals q set status='approved',decided_by=r.reviewer,
        decided_at=q.submitted_at+interval '1 day',
        decision_note=case when hosted then 'Đã thống nhất kế hoạch tiếp nhận.' else '[QA] Đã duyệt lịch tổng hợp.' end,
        approved_slot_count=q.slot_count where q.id=plan_id_value;
    end if;
    insert into fixture_plans values(plan_id_value,r.id,r.target);
    update public.appointment_slots s set demo_data_batch_id=batch
    from public.doctor_schedule_proposal_slots k where k.proposal_id=plan_id_value and k.published_slot_id=s.id;
  end loop;

  -- The administrator can publish calendars for department heads and departments without a head.
  insert into public.appointment_slots(id,doctor_id,specialty_id,slot_date,start_time,end_time,capacity,demo_data_batch_id)
  select pg_temp.fixture_id('head-slot',d.id::text||'/'||w.day||'/'||w.starts),d.id,d.specialty_id,
    w.day,w.starts,w.ends,w.capacity,batch
  from fixture_windows w join fixture_doctors d on d.id=w.doctor_id and (d.role='head' or d.reviewer is null);

  if hosted then
    insert into public.admin_events(actor_firebase_uid,actor_email,actor_role,event_type,entity_type,entity_id,message,metadata,demo_data_batch_id)
    select a.firebase_uid,a.email,a.role::text,'fixture.schedule_direct_publication','doctor',s.doctor_id,
      'Đã công bố khung giờ tiếp nhận theo kế hoạch phòng khám.',
      jsonb_build_object('fixture',true,'batch',config.batch_key,'slotCount',count(*)),batch
    from public.appointment_slots s join fixture_doctors d on d.id=s.doctor_id
    join public.app_users a on a.id=admin
    where s.demo_data_batch_id=batch and (d.role='head' or d.reviewer is null)
    group by a.id,s.doctor_id;
  end if;

  create temporary table fixture_visits on commit drop as
  with candidates as (
    select s.*, d.ordinal,d.slug,d.role,d.fee,d.user_id,d.reviewer,d.full_name,d.specialty_name,d.workplace_text,
      s.slot_date+s.start_time as starts,
      row_number() over (partition by s.doctor_id,date_trunc('month',s.slot_date)
        order by pg_temp.fixture_rank(s.doctor_id::text||'/'||s.slot_date||'/'||s.start_time)) as rn,
      (select count(*) from public.appointments a where a.doctor_id=s.doctor_id
        and a.appointment_date >= date_trunc('month',s.slot_date)
        and a.appointment_date < date_trunc('month',s.slot_date)+interval '1 month') as existing
    from public.appointment_slots s join fixture_doctors d on d.id=s.doctor_id
    where s.is_active and (s.demo_data_batch_id=batch or (
      hosted and s.demo_data_batch_id is null and s.slot_date between config.date_from and config.date_to
      and s.end_time is not null and s.booked_count < s.capacity
      and not exists(select 1 from public.appointments a where a.appointment_slot_id=s.id)
      and not exists(select 1 from public.clinical_encounters e where e.referred_slot_id=s.id)
      and s.slot_date not between coalesce(d.unavailable_from,'infinity'::date) and coalesce(d.unavailable_to,'infinity'::date)
      and not exists(select 1 from public.doctor_leave_requests l where l.doctor_id=s.doctor_id
        and l.status in ('pending','approved') and s.slot_date between l.start_date and l.end_date)
    ))
  )
  select candidates.*,
    case when starts+interval '30 minutes'<=config.as_of::timestamp then
      case when starts>=config.as_of::timestamp-interval '6 days' and rn%9=0 then 'in_progress'
        when starts>=config.as_of::timestamp-interval '6 days' and rn%8=0 then 'waiting'
        when rn%11=0 then 'no_show' when rn%7=0 then 'cancelled' else 'completed' end
    when rn%12=0 then 'cancelled' when rn%7=0 then 'pending' else 'confirmed' end as state,
    case when hosted then case slug
      when 'da-lieu' then (array['Theo dõi tình trạng da khô','Khám vùng da đỏ kéo dài','Kiểm tra lại sau đợt kích ứng'])[1+rn%3]
      when 'dinh-duong' then (array['Đánh giá thói quen ăn uống','Tư vấn theo dõi cân nặng','Rà soát khẩu phần hằng ngày'])[1+rn%3]
      when 'nhi-khoa' then (array['Theo dõi chiều cao và cân nặng','Khám định kỳ cho trẻ','Đánh giá lại tình trạng ăn ngủ'])[1+rn%3]
      when 'san-phu-khoa' then (array['Khám phụ khoa định kỳ','Tư vấn sức khỏe phụ khoa','Tái khám theo lịch theo dõi'])[1+rn%3]
      when 'tai-mui-hong' then (array['Khám nghẹt mũi tái diễn','Kiểm tra khó chịu ở họng','Tái khám tai mũi họng'])[1+rn%3]
      when 'noi-tong-quat' then (array['Theo dõi sức khỏe nội khoa','Khám do mệt mỏi gần đây','Rà soát bệnh sử và chỉ số theo dõi'])[1+rn%3]
      else (array['Kiểm tra sức khỏe định kỳ','Đánh giá chỉ số sức khỏe','Tái khám tổng quát'])[1+rn%3] end
    else case slug when 'da-lieu' then 'Theo dõi thay đổi da trong tình huống mô phỏng'
      when 'dinh-duong' then 'Đánh giá thói quen ăn uống trong hồ sơ tổng hợp'
      when 'nhi-khoa' then 'Theo dõi tăng trưởng trong hồ sơ nhi tổng hợp'
      when 'san-phu-khoa' then 'Khám phụ khoa định kỳ trong tình huống mô phỏng'
      when 'tai-mui-hong' then 'Đánh giá triệu chứng vùng tai mũi họng trong kịch bản'
      when 'noi-tong-quat' then 'Đánh giá triệu chứng nội khoa và bệnh sử mô phỏng'
      else 'Kiểm tra sức khỏe tổng quát trong tình huống mô phỏng' end end as reason,
    null::uuid as appointment_id
  from candidates where rn<=greatest(0,case when hosted then 25+((ordinal*7+extract(month from slot_date)::integer)%8)
    else 30+((ordinal*7+extract(month from slot_date)::integer)%12) end-existing)
    and (starts>config.as_of::timestamp or starts+interval '30 minutes'<=config.as_of::timestamp);

  -- Only the live-clock INSERT trigger is suspended for retrospective rows.
  -- Other triggers, constraints and RLS remain enabled; the verifier checks historical slot and owner relationships before commit.
  for r in select x.* from fixture_visits x order by (x.starts>=config.as_of::timestamp),x.starts,x.doctor_id loop
    if r.starts<config.as_of::timestamp and not exists (
      select 1 from pg_trigger where tgrelid='public.appointments'::regclass and tgname='validate_single_clinic_appointment' and tgenabled='D'
    ) then
      alter table public.appointments disable trigger validate_single_clinic_appointment;
    elsif r.starts>=config.as_of::timestamp and exists (
      select 1 from pg_trigger where tgrelid='public.appointments'::regclass and tgname='validate_single_clinic_appointment' and tgenabled='D'
    ) then
      alter table public.appointments enable trigger validate_single_clinic_appointment;
    end if;
    select person.* into chosen_patient
    from fixture_people person
    where person.child=(r.slug='nhi-khoa') and (r.slug<>'san-phu-khoa' or person.gender='female')
      and not exists(select 1 from public.appointments a where a.owner_profile_id=person.owner_profile_id
        and a.appointment_date=r.slot_date and a.status not in ('cancelled','no_show')
        and coalesce(a.appointment_start_time,a.appointment_time)<r.end_time
        and coalesce(a.appointment_end_time,a.appointment_time+interval '30 minutes')>r.start_time)
    order by pg_temp.fixture_rank(r.doctor_id::text||r.slot_date||r.start_time||person.id) limit 1;
    if not found then continue; end if;
    if r.starts>config.as_of::timestamp and r.state='confirmed' and r.fee=0 then
      booking := public.create_clinic_booking(jsonb_build_object(
        'appointment_slot_id',r.id,'owner_profile_id',chosen_patient.owner_profile_id,'patient_medical_profile_id',chosen_patient.id,
        'doctor_id',r.doctor_id,'specialty_id',r.specialty_id,'final_amount',r.fee,
        'demo_data_batch_id',batch,
        'appointment_time_text',to_char(r.start_time,'HH24:MI')||'–'||to_char(r.end_time,'HH24:MI'),
        'workplace_text',coalesce(r.workplace_text,'MidHealth'),'reason',r.reason,
        'note',case when hosted then null else '[QA] Đặt lịch mô phỏng.' end));
      visit_id := (booking->'appointment'->>'id')::uuid;
      live_bookings := live_bookings+1;
    else
      if r.starts>=config.as_of::timestamp then
        update public.appointment_slots set booked_count=booked_count+1 where id=r.id;
      end if;
      visit_id := pg_temp.fixture_id('appointment',r.id::text);
      insert into public.appointments(id,owner_profile_id,patient_medical_profile_id,appointment_slot_id,doctor_id,specialty_id,
        appointment_date,appointment_time,appointment_start_time,appointment_end_time,appointment_time_text,
        patient_name,patient_phone,reason,note,doctor_name_text,specialty_text,workplace_text,
        original_amount,final_amount,deposit_amount,status,payment_status,checked_in_at,checked_in_by,
        full_payment_confirmed_at,full_payment_confirmed_by,created_at,updated_at,demo_data_batch_id)
      values(visit_id,chosen_patient.owner_profile_id,chosen_patient.id,r.id,r.doctor_id,r.specialty_id,r.slot_date,r.start_time,r.start_time,r.end_time,
        to_char(r.start_time,'HH24:MI')||'–'||to_char(r.end_time,'HH24:MI'),chosen_patient.full_name,chosen_patient.phone,r.reason,
        case when hosted then null else '[QA] Lịch hẹn mô phỏng.' end,
        r.full_name,r.specialty_name,coalesce(r.workplace_text,'MidHealth'),r.fee,r.fee,ceil(r.fee*amount_percent/100),
        case when r.state in ('waiting','in_progress') then 'confirmed' else r.state end,
        case when r.state='pending' then (case when r.fee>0 and r.rn%2=0 then 'pending' else 'unpaid' end)
          when r.state='cancelled' then (case when r.fee>0 and r.rn%3=0 then 'refunded' when r.fee>0 and r.rn%3=1 then 'failed' else 'unpaid' end)
          else 'paid' end,
        case when r.state in ('waiting','in_progress','completed') then r.starts::timestamptz-interval '5 minutes' end,
        case when r.state in ('waiting','in_progress','completed') then staff end,
        case when r.state in ('waiting','in_progress','completed') then r.starts::timestamptz-interval '6 minutes' end,
        case when r.state in ('waiting','in_progress','completed') then staff end,
        case when hosted and r.state='pending' and r.starts>config.as_of::timestamp then config.as_of
          else least(config.as_of,r.starts::timestamptz-interval '2 days') end,
        least(config.as_of,r.starts::timestamptz+interval '30 minutes'),batch);
      ticket_number := public.allocate_queue_number();
      insert into public.queue_tickets(appointment_id,owner_profile_id,patient_medical_profile_id,ticket_code,appointment_code,
        patient_code,queue_number,status,created_at,updated_at,demo_data_batch_id)
      values(visit_id,chosen_patient.owner_profile_id,chosen_patient.id,'MHQ'||lpad(ticket_number::text,greatest(length(ticket_number::text),4),'0'),
        'MHA'||to_char(r.slot_date,'YYMMDD')||'-'||ticket_number,'MHP-'||upper(substr(replace(chosen_patient.id::text,'-',''),1,12)),
        ticket_number,case r.state when 'completed' then 'done' when 'cancelled' then 'cancelled' when 'no_show' then 'cancelled'
          when 'in_progress' then 'serving' when 'waiting' then 'called' else 'waiting' end,
        least(config.as_of,r.starts::timestamptz-interval '2 days'),least(config.as_of,r.starts::timestamptz+interval '30 minutes'),batch);
      if r.starts>=config.as_of::timestamp and r.state='cancelled' then
        perform public.release_appointment_slot(r.id);
      elsif r.starts<config.as_of::timestamp and r.state not in ('cancelled','no_show') then
        update public.appointment_slots set booked_count=booked_count+1 where id=r.id;
      end if;
    end if;
    update fixture_visits set appointment_id=visit_id where id=r.id;
  end loop;
  alter table public.appointments enable trigger validate_single_clinic_appointment;

  insert into public.payments(appointment_id,owner_profile_id,amount,currency,method,provider,status,transaction_code,
    receipt_number,raw_payload,paid_at,created_at,demo_data_batch_id)
  select a.id,a.owner_profile_id,charge.amount,'VND',charge.method,
    case when charge.method='cash' then 'counter' else 'sandbox_fixture' end,
    charge.state,(case when hosted then 'MH-' else 'QA-' end)||charge.kind||'-'||a.id,
    case when charge.state='paid' then (case when hosted then 'MH-' else 'QA-' end)||charge.kind||'-'||a.id end,
    jsonb_build_object('source','integration_fixture','batch',config.batch_key,'payment_type',charge.kind),
    case when charge.state in ('paid','refunded') then charge.happened_at end,charge.happened_at,batch
  from public.appointments a cross join lateral(
    select a.deposit_amount,a.payment_status,'qa_card','deposit',a.created_at+interval '1 second'
    union all select a.final_amount-a.deposit_amount,'paid','cash','remaining_cash',a.full_payment_confirmed_at
      where a.full_payment_confirmed_at is not null
  ) charge(amount,state,method,kind,happened_at)
  where a.demo_data_batch_id=batch and charge.amount>0;

  insert into public.clinical_encounters(id,appointment_id,stage,specialty_id,doctor_id,status,accepted_by,accepted_at,
    symptoms,provisional_diagnosis,completed_by,completed_at,created_at,demo_data_batch_id)
  select pg_temp.fixture_id('encounter',v.appointment_id::text),v.appointment_id,1,v.specialty_id,v.doctor_id,v.state,
    case when v.state<>'waiting' then v.user_id end,case when v.state<>'waiting' then v.starts::timestamptz end,
    case when v.state<>'waiting' then v.reason end,
    case when v.state<>'waiting' then
      (case when hosted then 'Đánh giá tại chuyên khoa · ' else '[QA] Đánh giá mô phỏng · ' end)||v.specialty_name end,
    case when v.state='completed' then v.user_id end,
    case when v.state='completed' then
      v.starts::timestamptz+least(interval '25 minutes',v.end_time-v.start_time-interval '2 minutes') end,
    v.starts::timestamptz-interval '5 minutes',batch
  from fixture_visits v where v.appointment_id is not null and v.state in ('waiting','in_progress','completed');

  -- Waiting cross-specialty referrals use a separate, unoccupied future slot.
  for r in
    select distinct on (v.specialty_id) v.*
    from fixture_visits v where v.state='in_progress' and v.appointment_id is not null
    order by v.specialty_id,v.starts desc
  loop
    select s.* into referral_slot from public.appointment_slots s
      where (s.demo_data_batch_id=batch or hosted and s.demo_data_batch_id is null)
        and s.is_active and s.specialty_id<>r.specialty_id and s.booked_count=0
        and s.slot_date+s.start_time>config.as_of::timestamp and s.slot_date<=config.as_of::date+14
        and not exists(select 1 from public.clinical_encounters e where e.referred_slot_id=s.id)
      order by pg_temp.fixture_rank(r.appointment_id::text||s.id) limit 1;
    if not found then continue; end if;
    update public.clinical_encounters set status='completed',completed_by=r.user_id,
      completed_at=r.starts::timestamptz+least(interval '25 minutes',r.end_time-r.start_time-interval '2 minutes')
      where appointment_id=r.appointment_id and stage=1;
    insert into public.clinical_encounters(id,appointment_id,stage,specialty_id,doctor_id,referred_slot_id,status,
      referral_discussed_at,referral_reason,created_at,demo_data_batch_id)
    values(pg_temp.fixture_id('referral',r.appointment_id::text),r.appointment_id,2,referral_slot.specialty_id,referral_slot.doctor_id,referral_slot.id,'waiting',
      r.starts::timestamptz+least(interval '20 minutes',r.end_time-r.start_time-interval '3 minutes'),
      case when hosted then 'Đề nghị đánh giá thêm tại chuyên khoa tiếp nhận.'
        else '[QA] Chuyển chuyên khoa để kiểm tra luồng tiếp nhận và bàn giao.' end,
      r.starts::timestamptz+least(interval '25 minutes',r.end_time-r.start_time-interval '2 minutes'),batch);
  end loop;

  insert into public.appointment_clinical_notes(appointment_id,clinician_name,summary,diagnosis,care_plan,
    follow_up,follow_up_date,follow_up_purpose,follow_up_instructions,allergies_reviewed,entered_by,entered_at,demo_data_batch_id)
  select v.appointment_id,v.full_name,v.reason,
    (case when hosted then 'Theo dõi tại chuyên khoa · ' else '[QA] Kết luận mô phỏng · ' end)||v.specialty_name,
    case when hosted then 'Đã ghi nhận nội dung thăm khám và hẹn đánh giá lại khi cần.'
      else 'Ghi nhận hồ sơ tổng hợp và kế hoạch theo dõi phục vụ kiểm thử.' end,
    case when v.rn%3<>0 then (case when hosted then 'Hẹn đánh giá lại.' else 'Theo dõi lại hồ sơ mô phỏng.' end) end,
    case when v.rn%3<>0 then v.slot_date+14 end,
    case when v.rn%3<>0 then 'Đối chiếu kết quả ghi nhận trong lần khám trước.' end,
    case when v.rn%3<>0 then (case when hosted then 'Mang mã hồ sơ ở lần tái khám.' else 'Mang mã hồ sơ khi thực hiện kịch bản tái khám.' end) end,
    true,v.user_id,v.starts::timestamptz+least(interval '27 minutes',v.end_time-v.start_time-interval '1 minute'),batch
  from fixture_visits v where v.appointment_id is not null and v.state='completed';

  with returning_patients as (
    select a.id,
      (select previous.id from public.appointments previous
        join public.appointment_clinical_notes n on n.appointment_id=previous.id
        where previous.demo_data_batch_id=batch and previous.patient_medical_profile_id=a.patient_medical_profile_id
          and previous.doctor_id=a.doctor_id and previous.status='completed'
          and previous.appointment_date<a.appointment_date and n.follow_up_date<=a.appointment_date
        order by previous.appointment_date desc,previous.appointment_time desc limit 1) as source,
      a.appointment_date,a.appointment_time
    from public.appointments a where a.demo_data_batch_id=batch and a.status in ('confirmed','completed')
  ), links as (
    select distinct on (source) id,source from returning_patients where source is not null order by source,appointment_date,appointment_time,id
  )
  update public.appointments a set follow_up_from_appointment_id=links.source from links where a.id=links.id;

  insert into public.clinical_note_addenda(id,appointment_id,entered_by,author_name,content,created_at)
  select pg_temp.fixture_id('details',e.id::text),a.id,v.user_id,v.full_name,
    'Kết quả khám chuyên khoa ['||e.id||']: '||jsonb_build_object(
      'chiefComplaint',v.reason,'symptoms',v.reason,'history',coalesce(person.medical_history,'Chưa khai thêm tiền sử.'),
      'bloodPressure',case when not person.child then (110+v.rn%15)||'/'||(68+v.rn%12) end,
      'pulse',(case when person.child then 88 else 64 end)+v.rn%13,'temperature',36.4+(v.rn%7)/10.0,
      'respiratoryRate',(case when person.child then 20 else 15 end)+v.rn%4,'oxygenSaturation',97+v.rn%3,
      'heightCm',(case when person.child then 92 else 151 end)+v.rn%20,
      'weightKg',(case when person.child then 13 else 49 end)+v.rn%14,
      'examination',case when hosted then 'Đã rà soát triệu chứng và các chỉ số ghi nhận.' else 'Các nhận xét chỉ phục vụ kiểm thử phần mềm.' end,
      'diagnosis',(case when hosted then 'Theo dõi tại chuyên khoa · ' else '[QA] Kết luận mô phỏng · ' end)||v.specialty_name,
      'assessment',case when hosted then 'Theo dõi diễn biến ở lần khám tiếp theo.' else 'Đã đánh giá hồ sơ dùng trong kịch bản.' end,
      'carePlan',case when hosted then 'Hẹn đánh giá lại theo lịch.' else 'Kế hoạch theo dõi minh họa, không dùng để điều trị.' end,
      'patientInstructions',case when hosted then 'Đối chiếu mã hồ sơ khi tiếp nhận lại.' else 'Thông tin dành cho kịch bản kiểm thử.' end,
      'investigations',case when v.rn%3=0 or v.state='in_progress' then jsonb_build_array(jsonb_build_object(
        'name',case v.slug when 'tai-mui-hong' then 'Kết quả đo thính lực mô phỏng'
          when 'nhi-khoa' then 'Đánh giá tăng trưởng mô phỏng'
          when 'da-lieu' then 'Hình ảnh da mô phỏng' else 'Phiếu xét nghiệm mô phỏng' end,
        'indication',case when hosted then 'Đối chiếu kết quả theo dõi.' else 'Đối chiếu kết quả trong kịch bản kiểm thử.' end,
        'status',case when e.status='in_progress' then 'pending' when v.rn%2=0 then 'result_reviewed' else 'cancelled' end,
        'result',case when e.status='completed' and v.rn%2=0 then 'Kết quả tổng hợp đã được xem.' else '' end))
        else '[]'::jsonb end)::text,
    v.starts::timestamptz+least(interval '20 minutes',v.end_time-v.start_time-interval '3 minutes')
  from fixture_visits v join public.appointments a on a.id=v.appointment_id
  join public.clinical_encounters e on e.appointment_id=a.id and e.stage=1
  join fixture_people person on person.id=a.patient_medical_profile_id
  where e.status in ('completed','in_progress');

  insert into public.doctor_prescription_orders(id,appointment_id,created_by,updated_by,prescription_status,
    decision_note,allergies_reviewed,created_at,updated_at,demo_data_batch_id)
  select pg_temp.fixture_id('prescription',v.appointment_id::text),v.appointment_id,v.user_id,v.user_id,
    case when v.state='in_progress' then 'pending' when v.rn%5=0 then 'prescribed' else 'not_indicated' end,
    case when v.state='completed' and v.rn%5<>0 then
      (case when hosted then 'Chưa ghi nhận chỉ định dùng thuốc.' else '[QA] Không cần kê thuốc trong tình huống tổng hợp.' end) end,
    v.state='completed', v.starts::timestamptz+least(interval '24 minutes',v.end_time-v.start_time-interval '2 minutes'),
    v.starts::timestamptz+least(interval '24 minutes',v.end_time-v.start_time-interval '2 minutes'),batch
  from fixture_visits v where v.appointment_id is not null and v.state in ('completed','in_progress');
  insert into public.prescription_items(id,appointment_id,prescription_order_id,medicine_name,dosage,frequency,duration,
    quantity,entered_by,created_at,route,demo_data_batch_id)
  select pg_temp.fixture_id('prescription-item',o.id::text),o.appointment_id,o.id,'[QA] Mục thuốc giả lập',
    'Liều mô phỏng','Tần suất mô phỏng','Thời lượng mô phỏng',1,o.created_by,o.created_at,'Mô phỏng',batch
  from public.doctor_prescription_orders o where o.demo_data_batch_id=batch and o.prescription_status='prescribed';
  insert into public.doctor_prescription_order_revisions(id,prescription_order_id,changed_by,allergies_reviewed,
    medicines,prescription_status,decision_note,saved_at)
  select pg_temp.fixture_id('prescription-revision',o.id::text),o.id,o.created_by,o.allergies_reviewed,
    case when i.id is not null then jsonb_build_array(jsonb_build_object('medicineName',i.medicine_name,'dosage',i.dosage,
      'frequency',i.frequency,'duration',i.duration,'quantity',i.quantity,'route',i.route)) else '[]'::jsonb end,
    o.prescription_status,o.decision_note,o.created_at
  from public.doctor_prescription_orders o left join public.prescription_items i on i.prescription_order_id=o.id
  where o.demo_data_batch_id=batch and o.prescription_status<>'pending';

  insert into public.clinic_notifications(recipient_user_id,event_type,event_key,title,message,appointment_id,metadata,created_at,read_at,demo_data_batch_id)
  select distinct recipient.user_id,event.kind,config.batch_key||'/'||a.id||'/'||recipient.user_id||'/'||event.kind,
    case when hosted then replace(event.title,' kiểm thử','') else event.title end,
    (case when hosted then '' else '[QA] ' end)||v.reason,a.id,jsonb_build_object('fixture',true,'batch',config.batch_key),
    event.happened_at,case when (v.rn+recipient.offset_value)%3=0 then greatest(event.happened_at,least(config.as_of,event.happened_at+interval '1 hour')) end,batch
  from fixture_visits v join public.appointments a on a.id=v.appointment_id
  join fixture_people person on person.id=a.patient_medical_profile_id join fixture_doctors d on d.id=v.doctor_id
  cross join lateral (values (person.user_id,0),(v.user_id,1),(d.reviewer,2),(staff,3),(admin,4)) recipient(user_id,offset_value)
  cross join lateral (
    values ('appointment_created','Lịch hẹn kiểm thử đã được tạo',a.created_at,true),
      ('appointment_confirmed','Lịch hẹn kiểm thử đã được xác nhận',a.created_at,a.status in ('confirmed','completed','no_show')),
      ('appointment_cancelled','Lịch hẹn kiểm thử đã được hủy',a.created_at,a.status='cancelled'),
      ('appointment_reminder','Nhắc lịch khám kiểm thử',greatest(a.created_at,(v.starts-interval '1 day')::timestamptz),
        (v.starts-interval '1 day')::timestamptz<=config.as_of and v.starts>config.as_of::timestamp and a.status='confirmed'),
      ('appointment_completed','Lượt khám kiểm thử đã hoàn tất',
        (v.starts+least(interval '27 minutes',v.end_time-v.start_time-interval '1 minute'))::timestamptz,a.status='completed')
  ) event(kind,title,happened_at,include)
  where recipient.user_id is not null and event.include and (recipient.offset_value=0 or v.rn%8=0);

  insert into public.clinic_notifications(recipient_user_id,event_type,event_key,title,message,metadata,created_at,read_at,demo_data_batch_id)
  select recipient,'doctor_leave_'||l.status,config.batch_key||'/leave/'||l.id||'/'||recipient,
    case when hosted then 'Yêu cầu nghỉ phép' else 'Yêu cầu nghỉ phép kiểm thử' end,
    case when hosted then 'Yêu cầu nghỉ phép đã được cập nhật.' else '[QA] Tình huống điều phối nghỉ phép.' end,
    jsonb_build_object('fixture',true,'batch',config.batch_key,'leaveRequestId',l.id),config.as_of,
    case when l.status in ('approved','withdrawn') then config.as_of end,batch
  from fixture_leaves l cross join lateral (select distinct recipient from unnest(array[l.user_id,l.reviewer]) as recipient) recipients
  where recipient is not null;

  -- Tag automatically produced RPC events and encounter notifications by their explicit parent.
  update public.admin_events e set demo_data_batch_id=batch,
    metadata=e.metadata||jsonb_build_object('fixture',true,'batch',config.batch_key)
  from fixture_plans q where e.entity_type='doctor_schedule_proposal' and e.entity_id=q.proposal_id;
  update public.clinic_notifications n set demo_data_batch_id=batch,
    metadata=n.metadata||jsonb_build_object('fixture',true,'batch',config.batch_key)
  where n.demo_data_batch_id is null and (exists(select 1 from fixture_plans q where n.metadata->>'proposalId'=q.proposal_id::text)
    or exists(select 1 from fixture_visits v where v.appointment_id=n.appointment_id));
  insert into public.admin_events(actor_firebase_uid,actor_email,actor_role,event_type,entity_type,entity_id,message,metadata,demo_data_batch_id)
  select a.firebase_uid,a.email,a.role::text,'fixture.integration_seed','demo_data_batch',batch,
    case when hosted then 'Đã nạp lô dữ liệu tích hợp theo phân công phòng khám.'
      else '[QA] Đã nạp giao dịch kiểm thử tích hợp trên Supabase local.' end,
    jsonb_build_object('fixture',true,'batch',config.batch_key,'appointments',(select count(appointment_id) from fixture_visits),
      'bookingRpcCalls',live_bookings),batch from public.app_users a where a.id=admin;

  -- Suppress delivery of every generated appointment email on the same transaction.
  delete from public.appointment_email_outbox o using fixture_visits v where o.appointment_id=v.appointment_id;
  update public.demo_data_batches b set manifest=jsonb_build_object(
    'generator','midhealth-integration-v1','from',config.date_from,'to',config.date_to,'seed',config.random_seed,'asOf',config.as_of,
    'environment',config.target_environment,
    'before',before_counts,'reuseSyntheticAccounts',(select count(*) from fixture_adults),'bookingRpcCalls',live_bookings,
    'plans',coalesce((select jsonb_agg(proposal_id order by proposal_id) from fixture_plans),'[]'::jsonb),
    'leaves',coalesce((select jsonb_agg(id order by id) from fixture_leaves),'[]'::jsonb),
    'planSlots',coalesce((select jsonb_agg(s.id order by s.id) from public.doctor_schedule_proposal_slots s
      join fixture_plans q on q.proposal_id=s.proposal_id),'[]'::jsonb),
    'guardians',coalesce((select jsonb_agg(g.id order by g.id) from public.patient_guardians g
      join public.patient_medical_profiles c on c.id=g.patient_medical_profile_id where c.demo_data_batch_id=batch),'[]'::jsonb),
    'addenda',coalesce((select jsonb_agg(n.id order by n.id) from public.clinical_note_addenda n
      join fixture_visits v on v.appointment_id=n.appointment_id),'[]'::jsonb),
    'revisions',coalesce((select jsonb_agg(x.id order by x.id) from public.doctor_prescription_order_revisions x
      join public.doctor_prescription_orders o on o.id=x.prescription_order_id where o.demo_data_batch_id=batch),'[]'::jsonb))
  where b.id=batch returning b.manifest into config.manifest;
  update fixture_context set batch_id=batch,manifest=config.manifest,outcome='seeded';
end
$seed$;
