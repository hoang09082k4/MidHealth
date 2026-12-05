create temporary table fixture_checks(name text primary key, violations bigint not null) on commit drop;
create temporary table fixture_totals(name text primary key, total bigint not null) on commit drop;

do $verify$
declare c fixture_context; item record; n bigint;
begin
  select * into c from fixture_context;
  if c.outcome='missing' then raise exception 'No completed fixture run with this batch key'; end if;
  for item in select table_name from information_schema.columns
    where table_schema='public' and column_name='demo_data_batch_id' order by table_name loop
    execute format('select count(*) from public.%I where demo_data_batch_id=$1',item.table_name) into n using c.batch_id;
    insert into fixture_totals values(item.table_name,n);
  end loop;
  for item in select * from (values ('doctor_schedule_proposals','plans'),('doctor_schedule_proposal_slots','planSlots'),
    ('doctor_leave_requests','leaves'),('doctor_appointment_reschedule_proposals','reschedules'),
    ('patient_guardians','guardians'),('clinical_note_addenda','addenda'),
    ('doctor_prescription_order_revisions','revisions')) as x(table_name,manifest_key) loop
    execute format('select count(*) from public.%I where id in (select value::uuid from jsonb_array_elements_text($1))',item.table_name)
      into n using c.manifest->item.manifest_key;
    insert into fixture_totals values(item.table_name,n);
  end loop;
  if c.outcome in ('rolled_back','rollback_completed') then
    insert into fixture_checks select 'remaining_owned_rows',coalesce(sum(total),0) from fixture_totals;
    return;
  end if;
  c.date_from := (c.manifest->>'from')::date;
  c.date_to := (c.manifest->>'to')::date;
  insert into fixture_checks values
    ('invalid_owner_or_slot',(
      select count(*) from public.appointments a left join public.patient_medical_profiles p on p.id=a.patient_medical_profile_id
      left join public.appointment_slots s on s.id=a.appointment_slot_id
      where a.demo_data_batch_id=c.batch_id and (p.owner_profile_id is distinct from a.owner_profile_id
        or s.doctor_id is distinct from a.doctor_id or s.specialty_id is distinct from a.specialty_id
        or s.slot_date is distinct from a.appointment_date or s.start_time is distinct from a.appointment_time or not s.is_active))),
    ('duplicate_or_missing_ticket',(
      select count(*) from public.appointments a where a.demo_data_batch_id=c.batch_id
      and (select count(*) from public.queue_tickets t where t.appointment_id=a.id
        and t.owner_profile_id=a.owner_profile_id and t.patient_medical_profile_id=a.patient_medical_profile_id)<>1)),
    ('doctor_slot_overlap',(
      select count(*) from public.appointment_slots s join public.appointment_slots other
        on s.doctor_id=other.doctor_id and s.slot_date=other.slot_date and s.id<>other.id
        and s.start_time<coalesce(other.end_time,other.start_time+interval '30 minutes') and s.end_time>other.start_time
      where s.demo_data_batch_id=c.batch_id and other.is_active)),
    ('patient_overlap',(
      select count(*) from public.appointments a join public.appointments other
        on a.owner_profile_id=other.owner_profile_id and a.appointment_date=other.appointment_date and a.id<>other.id
        and a.appointment_time<coalesce(other.appointment_end_time,other.appointment_time+interval '30 minutes')
        and a.appointment_end_time>other.appointment_time
      where a.demo_data_batch_id=c.batch_id and a.status not in ('cancelled','no_show') and other.status not in ('cancelled','no_show'))),
    ('capacity_mismatch',(
      select count(*) from public.appointment_slots s cross join lateral (
        select count(*) as visits from public.appointments a where a.appointment_slot_id=s.id and a.status not in ('cancelled','no_show')
      ) a cross join lateral (
        select count(*) as referrals from public.clinical_encounters e where e.referred_slot_id=s.id and e.status in ('waiting','in_progress')
      ) r where (s.demo_data_batch_id=c.batch_id or c.target_environment='demo' and exists(
        select 1 from public.appointments f where f.appointment_slot_id=s.id and f.demo_data_batch_id=c.batch_id))
        and (s.demo_data_batch_id=c.batch_id and s.booked_count<>a.visits
          or s.booked_count>s.capacity or a.visits+r.referrals>s.capacity))),
    ('outside_hosted_patient_scope',(
      select count(*) from public.appointments a
      join public.patient_profiles p on p.id=a.owner_profile_id
      left join public.app_users u on u.id=p.app_user_id
      left join public.demo_data_batches owner_batch on owner_batch.id=u.demo_data_batch_id
      where c.target_environment='demo' and a.demo_data_batch_id=c.batch_id
        and (owner_batch.environment is distinct from 'demo' or owner_batch.source is distinct from 'synthetic'
          or owner_batch.status is distinct from 'active'))),
    ('hosted_fixture_label_visible',(
      select count(*) from (
        select concat_ws(' ',reason,note,workplace_text) as content from public.appointments where demo_data_batch_id=c.batch_id
        union all select concat_ws(' ',title,message) from public.clinic_notifications where demo_data_batch_id=c.batch_id
        union all select concat_ws(' ',summary,diagnosis,care_plan) from public.appointment_clinical_notes where demo_data_batch_id=c.batch_id
      ) as visible where c.target_environment='demo' and content ~* '\mdemo\M')),
    ('slots_on_approved_leave',(
      select count(*) from public.appointment_slots s join public.doctor_leave_requests l on l.doctor_id=s.doctor_id
        and s.slot_date between l.start_date and l.end_date and l.status='approved' where s.demo_data_batch_id=c.batch_id)),
    ('incorrect_plan_review',(
      select count(*) from public.doctor_schedule_proposals p join public.doctors d on d.id=p.doctor_id
      left join public.app_users u on u.id=p.decided_by left join public.doctors h on h.id=u.doctor_id
      where p.id in (select value::uuid from jsonb_array_elements_text(c.manifest->'plans'))
        and p.status not in ('draft','pending') and
          (u.role is distinct from 'head'::public.app_user_role or h.specialty_id is distinct from d.specialty_id
            or p.requested_by=p.decided_by or p.decided_at<p.submitted_at
            or p.approved_slot_count<>(select count(*) from public.doctor_schedule_proposal_slots s
              where s.proposal_id=p.id and s.status='approved')))),
    ('unapproved_doctor_publication',(
      select count(*) from public.appointment_slots s join public.app_users u on u.doctor_id=s.doctor_id and u.role='doctor'
      where s.demo_data_batch_id=c.batch_id and not exists(
        select 1 from public.doctor_schedule_proposal_slots x join public.doctor_schedule_proposals p on p.id=x.proposal_id
        where x.published_slot_id=s.id and x.status='approved' and p.status in ('approved','partially_approved')
          and p.decided_at<=s.slot_date+s.start_time)
        and not exists(select 1 from public.admin_events e
          where e.entity_id=s.doctor_id and e.demo_data_batch_id=c.batch_id and e.actor_role='admin'
            and e.event_type='fixture.schedule_direct_publication'))),
    ('clinical_chronology',(
      select count(*) from public.appointments a left join public.appointment_clinical_notes n on n.appointment_id=a.id
      where a.demo_data_batch_id=c.batch_id and (
        a.created_at>a.appointment_date+a.appointment_time or a.status='completed' and (
          a.appointment_date+a.appointment_end_time>c.as_of::timestamp or a.checked_in_at is null or n.entered_at is null
          or n.entered_at<a.checked_in_at or not exists (select 1 from public.clinical_encounters e
            where e.appointment_id=a.id and e.status='completed' and e.accepted_at>=a.checked_in_at
              and e.completed_at between e.accepted_at and n.entered_at))))),
    ('invalid_follow_up',(
      select count(*) from public.appointments a join public.appointments previous on previous.id=a.follow_up_from_appointment_id
      left join public.appointment_clinical_notes n on n.appointment_id=previous.id
      where a.demo_data_batch_id=c.batch_id and (previous.status<>'completed' or n.follow_up_date is null
        or a.appointment_date<n.follow_up_date or a.patient_medical_profile_id<>previous.patient_medical_profile_id))),
    ('reschedule_inconsistency',(
      select count(*) from public.doctor_appointment_reschedule_proposals r
      join public.appointments a on a.id=r.appointment_id join public.appointment_slots s on s.id=r.target_slot_id
      join public.doctor_leave_requests l on l.id=r.leave_request_id
      where r.id in (select value::uuid from jsonb_array_elements_text(c.manifest->'reschedules'))
        and (a.owner_profile_id<>r.owner_profile_id or s.specialty_id<>l.specialty_id or l.doctor_id<>r.source_doctor_id
          or (r.status='pending')<>(r.responded_at is null)
          or (r.status='accepted')<>(a.appointment_slot_id=s.id)))),
    ('payment_inconsistency',(
      select count(*) from public.appointments a left join public.payments p on p.appointment_id=a.id
      where a.demo_data_batch_id=c.batch_id and (a.final_amount<>a.original_amount-a.insurance_discount
        or a.deposit_amount>a.final_amount or a.final_amount=0 and p.id is not null
        or p.id is not null and (p.amount<=0 or p.owner_profile_id<>a.owner_profile_id or p.currency<>'VND')))),
    ('outbound_emails',(
      select count(*) from public.appointment_email_outbox j join public.appointments a on a.id=j.appointment_id where a.demo_data_batch_id=c.batch_id)),
    ('booking_guard_disabled',(
      select count(*) from pg_trigger where tgrelid='public.appointments'::regclass and tgname='validate_single_clinic_appointment' and tgenabled<>'O')),
    ('private_access_exposed',(
      select count(*) from pg_class t where t.relnamespace='public'::regnamespace
        and t.relname in ('appointments','patient_profiles','patient_medical_profiles','payments','clinical_encounters','app_users',
          'doctor_schedule_proposal_slots','doctor_leave_requests','clinic_notifications')
        and (not t.relrowsecurity or has_table_privilege('anon',t.oid,'SELECT') or has_table_privilege('authenticated',t.oid,'SELECT')))),
    ('unvalidated_foreign_keys',(
      select count(*) from pg_constraint where connamespace='public'::regnamespace and contype='f' and not convalidated)),
    ('dashboard_sql_mismatch',(
      with periods as (
        select c.date_from as first_day,c.date_to as last_day
        union select day::date,least(day::date+6,c.date_to)
          from generate_series(c.date_from::timestamp,c.date_to::timestamp,interval '7 days') day
        union select day::date,day::date from generate_series(c.date_from::timestamp,c.date_to::timestamp,interval '1 day') day
        union select greatest(c.date_from,day::date),least(c.date_to,(day+interval '1 month - 1 day')::date)
          from generate_series(date_trunc('month',c.date_from::timestamp),c.date_to::timestamp,interval '1 month') day
      ), scopes as (
        select null::uuid as specialty_id,null::uuid as doctor_id
        union select id,null from public.clinic_specialties where is_active
        union select specialty_id,id from public.doctors where is_active and clinic_owned
      )
      select count(*) from periods cross join scopes s cross join lateral (
        select public.clinic_activity_report(first_day,last_day,s.specialty_id,s.doctor_id,'synthetic') as body
      ) report cross join lateral (
        select count(*) as appointments,count(*) filter(where a.status='completed') as completed,coalesce(sum((
          select sum(p.amount) from public.payments p where p.appointment_id=a.id and p.status='paid'
        )),0) as revenue from public.appointments a
        where a.demo_data_batch_id is not null and a.appointment_date between first_day and last_day
          and (s.specialty_id is null or a.specialty_id=s.specialty_id) and (s.doctor_id is null or a.doctor_id=s.doctor_id)
      ) direct where (report.body->>'appointments')::bigint<>direct.appointments
        or (report.body->>'completed')::bigint<>direct.completed or (report.body->>'revenue')::numeric<>direct.revenue));
end
$verify$;

do $assert$
declare errors jsonb;
begin
  select jsonb_object_agg(name,violations) into errors from fixture_checks where violations<>0;
  if errors is not null then raise exception 'Fixture verification failed: %',errors; end if;
end
$assert$;

select jsonb_build_object(
  'outcome',c.outcome,'batch',c.batch_key,'manifest',c.manifest,'verifiedAt',clock_timestamp(),
  'before',c.manifest->'before','after',pg_temp.fixture_counts(),
  'fixture',(select jsonb_object_agg(name,total) from fixture_totals),
  'checks',(select jsonb_object_agg(name,violations) from fixture_checks),
  'statusCounts',jsonb_build_object(
    'appointments',(select jsonb_object_agg(status,n) from (select status,count(*) n from public.appointments where demo_data_batch_id=c.batch_id group by status) x),
    'payments',(select jsonb_object_agg(status,n) from (select status,count(*) n from public.payments where demo_data_batch_id=c.batch_id group by status) x),
    'encounters',(select jsonb_object_agg(status,n) from (select status,count(*) n from public.clinical_encounters where demo_data_batch_id=c.batch_id group by status) x),
    'queue',(select jsonb_object_agg(status,n) from (select status,count(*) n from public.queue_tickets where demo_data_batch_id=c.batch_id group by status) x),
    'plans',(select jsonb_object_agg(status,n) from (select status,count(*) n from public.doctor_schedule_proposals
      where id in (select value::uuid from jsonb_array_elements_text(c.manifest->'plans')) group by status) x),
    'leave',(select jsonb_object_agg(status,n) from (select status,count(*) n from public.doctor_leave_requests
      where id in (select value::uuid from jsonb_array_elements_text(c.manifest->'leaves')) group by status) x),
    'reschedules',(select jsonb_object_agg(status,n) from (select status,count(*) n from public.doctor_appointment_reschedule_proposals
      where id in (select value::uuid from jsonb_array_elements_text(c.manifest->'reschedules')) group by status) x)),
  'coverage',(select jsonb_agg(to_jsonb(x) order by month,specialty,doctor_id) from (
    select date_trunc('month',a.appointment_date)::date as month,s.slug as specialty,d.id as doctor_id,d.full_name as doctor,
     count(*) filter(where a.demo_data_batch_id=c.batch_id) as fixture_appointments,
     count(*) as total_appointments,
     count(*) filter(where a.demo_data_batch_id=c.batch_id and a.status='completed') as fixture_completed
    from public.appointments a join public.clinic_specialties s on s.id=a.specialty_id join public.doctors d on d.id=a.doctor_id
    where a.appointment_date between (c.manifest->>'from')::date and (c.manifest->>'to')::date and d.is_active
    group by 1,2,3,4) x),
  'appointmentGroups',(select jsonb_agg(to_jsonb(x) order by month,specialty,doctor_id,status) from (
    select date_trunc('month',a.appointment_date)::date as month,s.slug as specialty,a.doctor_id,a.status,count(*) as total
    from public.appointments a join public.clinic_specialties s on s.id=a.specialty_id
    where a.demo_data_batch_id=c.batch_id group by 1,2,3,4) x),
  'slotGroups',(select jsonb_agg(to_jsonb(x) order by month,specialty,doctor_id) from (
    select date_trunc('month',a.slot_date)::date as month,s.slug as specialty,a.doctor_id,
      count(*) as slots,sum(a.capacity) as seats,sum(a.booked_count) as booked
    from public.appointment_slots a join public.clinic_specialties s on s.id=a.specialty_id
    where a.demo_data_batch_id=c.batch_id group by 1,2,3) x),
  'appointmentsWithFollowUp',(select count(*) from public.appointments a where a.demo_data_batch_id=c.batch_id and a.follow_up_from_appointment_id is not null),
  'referrals',(select count(*) from public.clinical_encounters where demo_data_batch_id=c.batch_id and stage>1),
  'existingSlotsUsed',(select count(distinct a.appointment_slot_id) from public.appointments a
    join public.appointment_slots s on s.id=a.appointment_slot_id
    where a.demo_data_batch_id=c.batch_id and s.demo_data_batch_id is distinct from c.batch_id),
  'notificationReads',(select jsonb_build_object('read',count(read_at),'unread',count(*)-count(read_at))
    from public.clinic_notifications where demo_data_batch_id=c.batch_id),
  'availability',(select jsonb_object_agg(coalesce(d.slug,d.id::text),coalesce(d.consultation_fee,s.consultation_fee))
    from public.doctors d join public.clinic_specialties s on s.id=d.specialty_id where d.is_active)
) from fixture_context c;
