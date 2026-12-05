do $coordination$
declare
  c fixture_context;
  example record;
  scenario text;
  leave_id uuid;
  change_id uuid;
  leave_ids uuid[] := '{}';
  change_ids uuid[] := '{}';
begin
  select * into c from fixture_context;
  if c.batch_id is null or c.manifest ? 'reschedules' then return; end if;

  lock table public.appointment_slots,public.appointments,public.doctor_leave_requests in share row exclusive mode;
  foreach scenario in array array['pending','accepted','declined','cancelled'] loop
    select a.id,a.appointment_date,u.id as doctor_user,h.id as head_user,owner.firebase_uid,s.id as target_slot
    into example
    from public.appointments a
    join public.app_users u on u.doctor_id=a.doctor_id and u.role='doctor' and u.status='active'
    join public.doctors head_doctor on head_doctor.specialty_id=a.specialty_id and head_doctor.id<>a.doctor_id
      and head_doctor.is_active and head_doctor.clinic_owned
    join public.app_users h on h.doctor_id=head_doctor.id and h.role='head' and h.status='active'
    join public.patient_profiles owner on owner.id=a.owner_profile_id
    cross join lateral (
      select s.id from public.appointment_slots s
      where (s.demo_data_batch_id=c.batch_id or c.target_environment='demo' and s.demo_data_batch_id is null)
        and s.doctor_id=a.doctor_id and s.is_active and s.booked_count=0
        and s.slot_date>a.appointment_date and date_trunc('month',s.slot_date)=date_trunc('month',a.appointment_date)
        and not exists(select 1 from public.clinical_encounters e where e.referred_slot_id=s.id)
        and not exists(select 1 from public.doctor_leave_requests l where l.doctor_id=s.doctor_id and l.status in ('approved','pending')
          and s.slot_date between l.start_date and l.end_date)
        and not exists(select 1 from public.appointments p where p.owner_profile_id=a.owner_profile_id
          and p.appointment_date=s.slot_date and p.status not in ('cancelled','no_show')
          and coalesce(p.appointment_start_time,p.appointment_time)<s.end_time
          and coalesce(p.appointment_end_time,p.appointment_time+interval '30 minutes')>s.start_time)
        and not exists(select 1 from public.doctor_appointment_reschedule_proposals p where p.target_slot_id=s.id)
      order by s.slot_date,s.start_time limit 1
    ) s
    where a.demo_data_batch_id=c.batch_id and a.status='confirmed' and a.payment_status='paid'
      and a.checked_in_at is null and a.appointment_date>=c.as_of::date+2
      and not exists(select 1 from public.doctor_leave_requests l where l.doctor_id=a.doctor_id
        and a.appointment_date between l.start_date and l.end_date and l.status in ('pending','approved','revision_required'))
      and not exists(select 1 from public.doctor_appointment_reschedule_proposals p where p.appointment_id=a.id)
    order by pg_temp.fixture_rank(a.id::text||scenario) limit 1;
    if not found then continue; end if;

    select id into strict leave_id from public.create_doctor_leave_request(example.doctor_user,'annual',
      example.appointment_date,example.appointment_date,
      case when c.target_environment='demo' then 'Xin điều phối ca khám do có lịch cá nhân.' else '[QA] Điều phối ca khám do yêu cầu nghỉ mô phỏng.' end);
    select id into strict change_id from public.create_doctor_appointment_reschedule_proposal(example.head_user,leave_id,
      example.id,example.target_slot,
      case when c.target_environment='demo' then 'Đề nghị người bệnh xác nhận khung giờ khám thay thế.'
        else '[QA] Đề nghị đổi ca khám để kiểm thử xác nhận của người bệnh.' end);
    if scenario in ('accepted','declined') then
      perform public.respond_doctor_appointment_reschedule_proposal(example.firebase_uid,change_id,scenario,
        case when c.target_environment='demo' then 'Đã xem đề nghị đổi lịch.' else '[QA] Phản hồi mô phỏng cho đề nghị đổi ca.' end);
    elsif scenario='cancelled' then
      perform public.withdraw_doctor_leave_request(example.doctor_user,leave_id);
    end if;
    leave_ids := array_append(leave_ids,leave_id);
    change_ids := array_append(change_ids,change_id);

    delete from public.appointment_email_outbox where appointment_id=example.id;
    update public.clinic_notifications n set demo_data_batch_id=c.batch_id,
      metadata=n.metadata||jsonb_build_object('fixture',true,'batch',c.batch_key)
    where n.appointment_id=example.id and n.demo_data_batch_id is null;
    update public.admin_events e set demo_data_batch_id=c.batch_id,
      metadata=e.metadata||jsonb_build_object('fixture',true,'batch',c.batch_key)
    where e.demo_data_batch_id is null and (
      e.entity_id in (leave_id,change_id) or e.metadata->>'proposalId'=change_id::text);
  end loop;

  update public.demo_data_batches b set manifest=b.manifest||jsonb_build_object(
    'leaves',(b.manifest->'leaves')||to_jsonb(leave_ids),'reschedules',to_jsonb(change_ids))
  where b.id=c.batch_id returning b.manifest into c.manifest;
  update fixture_context set manifest=c.manifest,
    outcome=case when outcome='already_applied' and cardinality(change_ids)>0 then 'supplemented' else outcome end;
end
$coordination$;
