-- Local test fixture. Run only with docker exec against supabase_db_MidHealth.
-- Visit timestamps are simulated. created_at remains the actual insertion time.
begin;
set local lock_timeout = '4s';
set local statement_timeout = '20s';
select set_config('midhealth.synthetic_batch', :'batch_key', true);

-- A retrospective fixture cannot pass the live booking clock. This named
-- insert trigger is paused only inside this locked local transaction.
alter table public.appointments disable trigger validate_single_clinic_appointment;

do $fixture$
declare
  batch public.demo_data_batches;
  clinician public.app_users;
  staff public.app_users;
  doctor public.doctors;
  patient record;
  example record;
  new_slot uuid;
  visit uuid;
  encounter uuid;
  starts_at timestamptz;
  code text;
  marker text;
  queue_position integer;
begin
  select * into strict batch from public.demo_data_batches
    where batch_key = current_setting('midhealth.synthetic_batch') and source = 'synthetic'
      and environment = 'local' and status = 'active';
  perform pg_advisory_xact_lock(hashtext('midhealth-history-' || batch.id::text));
  select * into strict doctor from public.doctors where slug = 'midhealth-local-demo-noi-tong-quat'
    and is_demo and is_active and clinic_owned and consultation_fee = 0;
  select * into strict clinician from public.app_users
    where doctor_id = doctor.id and role = 'doctor' and status = 'active' and email = 'doctor@demo.midhealth.local';
  select * into strict staff from public.app_users
    where role = 'staff' and status = 'active' and email = 'staff@demo.midhealth.local';

  for example in
    select * from (values
      (1, date '2026-11-10', time '08:30', 'completed',
        'Hỏi về tình trạng mệt khi thay đổi lịch sinh hoạt',
        'Mệt thoáng qua theo tình huống mô phỏng; chưa ghi nhận bất thường trong kịch bản.',
        'Đã ghi nhận thông tin và thống nhất kế hoạch theo dõi trong buổi khám mô phỏng.'),
      (2, date '2026-11-17', time '10:00', 'completed',
        'Tái khám định kỳ và so sánh thông tin sức khỏe',
        'Lượt theo dõi sức khỏe định kỳ; kết quả tổng hợp của bộ dữ liệu mẫu.',
        'Bác sĩ demo đã xem lại hồ sơ trước đó và ghi lịch theo dõi dự kiến.'),
      (3, date '2026-11-24', time '14:00', 'completed',
        'Đánh giá triệu chứng khó chịu tiêu hóa thỉnh thoảng',
        'Triệu chứng tiêu hóa thoáng qua trong tình huống tổng hợp.',
        'Tổng kết diễn biến được mô phỏng và ghi nhận quyết định theo dõi.'),
      (4, date '2026-11-25', time '09:00', 'cancelled',
        'Khám định kỳ; người bệnh demo hủy trước giờ khám', null, null),
      (5, date '2026-11-27', time '13:30', 'no_show',
        'Khám tổng quát; không có sự kiện tiếp nhận trong kịch bản', null, null),
      (6, date '2026-12-04', time '17:00', 'arrival',
        'Kiểm tra sức khỏe định kỳ. Kịch bản tiếp nhận trong ngày ở môi trường demo.', null, null)
    ) as p(sequence, day, begins, state, reason, diagnosis, care_plan)
  loop
    marker := format('[%s] historical-%s', batch.batch_key, example.sequence);
    if exists(select 1 from public.appointments where demo_data_batch_id = batch.id and note = marker) then
      continue;
    end if;
    starts_at := (example.day + example.begins) at time zone 'Asia/Ho_Chi_Minh';
    if starts_at > now() or (example.state <> 'arrival' and example.day = (now() at time zone 'Asia/Ho_Chi_Minh')::date) then
      raise exception 'Historical fixture must be before clinic today';
    end if;
    if exists(
      select 1 from public.appointment_slots s where s.doctor_id = doctor.id and s.slot_date = example.day
        and s.start_time < example.begins + interval '30 minutes'
        and coalesce(s.end_time,s.start_time + interval '30 minutes') > example.begins
    ) then
      if example.state = 'arrival' then
        raise notice 'No free slot for the same-day arrival fixture at % %', example.day, example.begins;
        continue;
      end if;
      raise exception 'Synthetic historical fixture overlaps an existing slot on %', example.day;
    end if;
    select m.id,m.owner_profile_id,m.full_name,m.phone into strict patient
      from public.patient_medical_profiles m join public.patient_profiles p on p.id = m.owner_profile_id
      join public.app_users a on a.id = p.app_user_id and a.firebase_uid = p.firebase_uid
      where m.demo_data_batch_id = batch.id and p.demo_data_batch_id = batch.id and a.demo_data_batch_id = batch.id
        and a.role = 'patient' and m.is_primary
      order by a.email offset (example.sequence - 1) limit 1;
    select coalesce(max(q.queue_number),0) + 1 into queue_position from public.queue_tickets q
      join public.appointments a on a.id=q.appointment_id where a.appointment_date=example.day;
    code := 'MHA' || to_char(example.day, 'YYMMDD') || '-' || to_char(queue_position, 'FM000');
    insert into public.appointment_slots(
      doctor_id,specialty_id,slot_date,start_time,end_time,capacity,booked_count,demo_data_batch_id
    ) values (doctor.id,doctor.specialty_id,example.day,example.begins,example.begins + interval '30 minutes',
      1,case when example.state = 'cancelled' then 0 else 1 end,batch.id) returning id into new_slot;
    insert into public.appointments(
      owner_profile_id,patient_medical_profile_id,appointment_slot_id,doctor_id,specialty_id,
      appointment_date,appointment_time,appointment_start_time,appointment_end_time,appointment_time_text,
      patient_name,patient_phone,reason,note,doctor_name_text,specialty_text,workplace_text,
      status,payment_status,checked_in_at,checked_in_by,full_payment_confirmed_at,full_payment_confirmed_by,demo_data_batch_id
    ) values (
      patient.owner_profile_id,patient.id,new_slot,doctor.id,doctor.specialty_id,
      example.day,example.begins,example.begins,example.begins + interval '30 minutes',
      to_char(example.begins,'HH24:MI') || '-' || to_char(example.begins + interval '30 minutes','HH24:MI'),
      patient.full_name,patient.phone,example.reason,marker,doctor.full_name,
      (select name from public.clinic_specialties where id=doctor.specialty_id),'MidHealth demo',
      case when example.state='arrival' then 'confirmed' else example.state end,
      case when example.state in ('completed','arrival') then 'paid' else 'unpaid' end,
      case when example.state='completed' then starts_at - interval '5 minutes' end,
      case when example.state='completed' then staff.id end,
      case when example.state='completed' then starts_at - interval '5 minutes' end,
      case when example.state='completed' then staff.id end,batch.id
    ) returning id into visit;
    insert into public.queue_tickets(
      appointment_id, owner_profile_id, patient_medical_profile_id, ticket_code, appointment_code,
      patient_code, queue_number, status, demo_data_batch_id
    ) values (
      visit,patient.owner_profile_id,patient.id,code,code,'MHP-' || upper(substr(replace(patient.id::text,'-',''),1,12)),
      queue_position,case example.state when 'completed' then 'done' when 'arrival' then 'waiting' else 'cancelled' end,batch.id
    );
    if example.state = 'completed' then
      insert into public.clinical_encounters(
        appointment_id,stage,specialty_id,doctor_id,status,accepted_by,accepted_at,
        symptoms,provisional_diagnosis,completed_by,completed_at,demo_data_batch_id
      ) values (
        visit,1,doctor.specialty_id,doctor.id,'completed',clinician.id,starts_at,
        example.reason,example.diagnosis,clinician.id,starts_at + interval '20 minutes',batch.id
      ) returning id into encounter;
      insert into public.appointment_clinical_notes(
        appointment_id,clinician_name,summary,diagnosis,care_plan,follow_up_date,follow_up_purpose,follow_up_instructions,
        entered_by,entered_at,demo_data_batch_id
      ) values (
        visit,doctor.full_name,example.reason,example.diagnosis,example.care_plan,
        case when example.sequence=1 then date '2026-12-15' end,
        case when example.sequence=1 then 'Đánh giá lại các ghi nhận của lượt khám tổng hợp.' end,
        case when example.sequence=1 then 'Dữ liệu hẹn mẫu phục vụ kiểm thử liên kết hồ sơ.' end,
        clinician.id,starts_at + interval '25 minutes',batch.id
      );
      insert into public.clinical_note_addenda(appointment_id,entered_by,author_name,content)
        values (visit,clinician.id,doctor.full_name,'Kết quả khám chuyên khoa [' || encounter || ']: ' ||
          jsonb_build_object('chiefComplaint',example.reason,'symptoms',example.reason,
            'diagnosis',example.diagnosis,'carePlan',example.care_plan,'investigations','[]'::jsonb)::text);
      insert into public.doctor_prescription_orders(
        appointment_id,created_by,updated_by,prescription_status,decision_note,demo_data_batch_id
      ) values (visit,clinician.id,clinician.id,'not_indicated',
        'Theo kịch bản lịch sử demo, lượt khám này không có chỉ định kê thuốc.',batch.id);
    end if;
  end loop;
end;
$fixture$;
alter table public.appointments enable trigger validate_single_clinic_appointment;
commit;
