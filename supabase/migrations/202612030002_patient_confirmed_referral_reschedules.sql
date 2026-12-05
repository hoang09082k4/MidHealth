-- Coordinate a waiting referral away from an approved-leave window only after
-- the patient agrees. The encounter's clinical content and parent appointment
-- stay intact; only its assigned doctor and reserved slot change.
alter table public.doctor_appointment_reschedule_proposals
  add column if not exists encounter_id uuid references public.clinical_encounters(id) on delete restrict;
alter table public.doctor_appointment_reschedule_proposals
  add column if not exists source_slot_id uuid references public.appointment_slots(id) on delete restrict;

create index if not exists doctor_reschedule_proposals_encounter_idx
  on public.doctor_appointment_reschedule_proposals(encounter_id, created_at desc);

create or replace function public.create_doctor_referral_reschedule_proposal(
  actor_id_value uuid, leave_request_id_value uuid, encounter_id_value uuid,
  target_slot_id_value uuid, reason_value text
) returns setof public.doctor_appointment_reschedule_proposals
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; head_doctor public.doctors; leave_row public.doctor_leave_requests;
  encounter_row public.clinical_encounters; appointment_row public.appointments;
  source_slot public.appointment_slots; target_slot public.appointment_slots;
  target_doctor public.doctors; owner_row public.patient_profiles; reason_text text := trim(coalesce(reason_value,''));
  referral_count integer; proposal_row public.doctor_appointment_reschedule_proposals;
begin
  select * into actor from public.app_users where id=actor_id_value and role='head' and status='active';
  if not found or actor.doctor_id is null then raise exception 'Only an active department head can propose a referral reschedule'; end if;
  select * into head_doctor from public.doctors where id=actor.doctor_id and clinic_owned and is_active;
  if not found or head_doctor.specialty_id is null then raise exception 'Department head has no clinic specialty'; end if;
  select * into leave_row from public.doctor_leave_requests where id=leave_request_id_value for update;
  if not found or leave_row.status<>'pending' then raise exception 'Leave request is no longer pending'; end if;
  if leave_row.specialty_id is distinct from head_doctor.specialty_id then raise exception 'Leave request is outside the reviewer specialty'; end if;
  if leave_row.doctor_id=actor.doctor_id then raise exception 'A department head cannot coordinate their own leave'; end if;
  select * into encounter_row from public.clinical_encounters where id=encounter_id_value for update;
  if not found or encounter_row.status<>'waiting' or encounter_row.referral_checked_in_at is not null
      or encounter_row.referred_slot_id is null or encounter_row.doctor_id is distinct from leave_row.doctor_id
      or encounter_row.specialty_id is distinct from leave_row.specialty_id then
    raise exception 'Referral is no longer eligible for leave coordination';
  end if;
  select * into appointment_row from public.appointments where id=encounter_row.appointment_id for update;
  if not found or appointment_row.status<>'confirmed' or appointment_row.checked_in_at is null or appointment_row.clinician_absent then
    raise exception 'The parent appointment is not an active checked-in visit';
  end if;
  select * into source_slot from public.appointment_slots where id=encounter_row.referred_slot_id for update;
  if not found or source_slot.doctor_id is distinct from leave_row.doctor_id
      or source_slot.slot_date not between leave_row.start_date and leave_row.end_date then
    raise exception 'Referral is no longer affected by this leave request';
  end if;
  if char_length(reason_text) not between 10 and 500 then raise exception 'A 10 to 500 character coordination reason is required'; end if;
  select * into owner_row from public.patient_profiles where id=appointment_row.owner_profile_id;
  if not found or not exists(select 1 from public.app_users u where u.firebase_uid=owner_row.firebase_uid
      and u.role='patient' and u.status='active') then raise exception 'Patient account cannot receive a confirmation request'; end if;
  select * into target_slot from public.appointment_slots where id=target_slot_id_value for update;
  if not found or not target_slot.is_active or target_slot.slot_date between leave_row.start_date and leave_row.end_date
      or (target_slot.slot_date+target_slot.start_time) <= (now() at time zone 'Asia/Ho_Chi_Minh') then
    raise exception 'Target slot is unavailable or still falls within leave dates';
  end if;
  select * into target_doctor from public.doctors where id=target_slot.doctor_id and clinic_owned and is_active;
  if not found or target_doctor.specialty_id is distinct from encounter_row.specialty_id
      or (target_slot.specialty_id is not null and target_slot.specialty_id is distinct from encounter_row.specialty_id)
      or (target_doctor.unavailable_from is not null and target_slot.slot_date between target_doctor.unavailable_from and target_doctor.unavailable_to)
      or exists(select 1 from public.doctor_leave_requests lr where lr.doctor_id=target_doctor.id
        and lr.status='approved' and target_slot.slot_date between lr.start_date and lr.end_date) then
    raise exception 'Target doctor is unavailable or outside the referral specialty';
  end if;
  select count(*) into referral_count from public.clinical_encounters where referred_slot_id=target_slot.id;
  if target_slot.booked_count+referral_count>=target_slot.capacity then raise exception 'Target slot is full'; end if;
  insert into public.doctor_appointment_reschedule_proposals(
    leave_request_id,appointment_id,owner_profile_id,source_doctor_id,source_slot_id,encounter_id,
    target_slot_id,proposed_by,reason
  ) values(leave_row.id,appointment_row.id,appointment_row.owner_profile_id,encounter_row.doctor_id,
    source_slot.id,encounter_row.id,target_slot.id,actor.id,reason_text)
  returning * into proposal_row;
  insert into public.clinic_notifications(recipient_user_id,event_type,event_key,title,message,appointment_id,metadata)
    select u.id,'patient_reschedule_proposed','patient_reschedule_proposed:'||proposal_row.id,
      'Có đề xuất đổi lịch chuyển khoa','Trưởng khoa đề xuất một khung giờ khác cho lượt chuyển khoa. Mở phiếu khám để xem và xác nhận.',
      proposal_row.appointment_id,jsonb_build_object('proposalId',proposal_row.id,'encounterId',encounter_row.id,'status','pending')
    from public.app_users u where u.firebase_uid=owner_row.firebase_uid and u.role='patient' and u.status='active'
    on conflict(event_key) do nothing;
  return next proposal_row;
end $$;
revoke execute on function public.create_doctor_referral_reschedule_proposal(uuid,uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.create_doctor_referral_reschedule_proposal(uuid,uuid,uuid,uuid,text) to service_role;

create or replace function public.respond_doctor_appointment_reschedule_proposal(
  actor_firebase_uid_value text, proposal_id_value uuid, decision_value text, note_value text default ''
) returns setof public.doctor_appointment_reschedule_proposals
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; proposal public.doctor_appointment_reschedule_proposals;
  leave_row public.doctor_leave_requests; appointment_row public.appointments; owner_id uuid;
  encounter_row public.clinical_encounters; source_slot public.appointment_slots; target_slot public.appointment_slots;
  target_doctor public.doctors; rescheduled public.appointments; referral_count integer;
  note_text text := trim(coalesce(note_value,'')); recipient uuid;
begin
  if decision_value not in ('accepted','declined') then raise exception 'Invalid reschedule decision'; end if;
  if char_length(note_text)>500 or (decision_value='declined' and char_length(note_text)>0 and char_length(note_text)<5) then
    raise exception 'Patient note must be 5 to 500 characters';
  end if;
  select * into actor from public.app_users where firebase_uid=actor_firebase_uid_value and role='patient' and status='active';
  if not found then raise exception 'Only an active patient can respond'; end if;
  select pp.id into owner_id from public.patient_profiles pp where pp.firebase_uid=actor.firebase_uid;
  if owner_id is null then raise exception 'Patient profile not found'; end if;
  select * into proposal from public.doctor_appointment_reschedule_proposals where id=proposal_id_value for update;
  if not found or proposal.status<>'pending' then raise exception 'Reschedule proposal is no longer pending'; end if;
  if proposal.owner_profile_id is distinct from owner_id then raise exception 'Reschedule proposal is outside this patient account'; end if;
  if decision_value='accepted' then
    select * into leave_row from public.doctor_leave_requests where id=proposal.leave_request_id for update;
    if proposal.encounter_id is not null then
      select * into encounter_row from public.clinical_encounters where id=proposal.encounter_id for update;
      select * into appointment_row from public.appointments where id=proposal.appointment_id for update;
      if not found or encounter_row.appointment_id is distinct from appointment_row.id
          or leave_row.status<>'pending' or encounter_row.doctor_id is distinct from proposal.source_doctor_id
          or encounter_row.referred_slot_id is distinct from proposal.source_slot_id or encounter_row.status<>'waiting'
          or encounter_row.referral_checked_in_at is not null or encounter_row.specialty_id is distinct from leave_row.specialty_id
          or appointment_row.status<>'confirmed' or appointment_row.checked_in_at is null or appointment_row.clinician_absent then
        raise exception 'Referral or leave request changed; ask the clinic to send a new proposal';
      end if;
      select * into source_slot from public.appointment_slots where id=proposal.source_slot_id for update;
      if not found or source_slot.doctor_id is distinct from leave_row.doctor_id
          or source_slot.slot_date not between leave_row.start_date and leave_row.end_date then
        raise exception 'Referral is no longer affected by this leave request';
      end if;
      select * into target_slot from public.appointment_slots where id=proposal.target_slot_id for update;
      if not found or not target_slot.is_active or target_slot.slot_date between leave_row.start_date and leave_row.end_date
          or (target_slot.slot_date+target_slot.start_time) <= (now() at time zone 'Asia/Ho_Chi_Minh') then
        raise exception 'Target slot is unavailable or still falls within leave dates';
      end if;
      select * into target_doctor from public.doctors where id=target_slot.doctor_id and clinic_owned and is_active;
      if not found or target_doctor.specialty_id is distinct from encounter_row.specialty_id
          or (target_slot.specialty_id is not null and target_slot.specialty_id is distinct from encounter_row.specialty_id)
          or (target_doctor.unavailable_from is not null and target_slot.slot_date between target_doctor.unavailable_from and target_doctor.unavailable_to)
          or exists(select 1 from public.doctor_leave_requests lr where lr.doctor_id=target_doctor.id
            and lr.status='approved' and target_slot.slot_date between lr.start_date and lr.end_date) then
        raise exception 'Target doctor is unavailable or outside the referral specialty';
      end if;
      select count(*) into referral_count from public.clinical_encounters where referred_slot_id=target_slot.id;
      if target_slot.booked_count+referral_count>=target_slot.capacity then raise exception 'Target slot is full'; end if;
      update public.doctor_appointment_reschedule_proposals set status='accepted',patient_note=nullif(note_text,''),responded_at=now(),updated_at=now()
        where id=proposal.id returning * into proposal;
      update public.clinical_encounters set doctor_id=target_doctor.id,referred_slot_id=target_slot.id where id=encounter_row.id;
    else
      select * into appointment_row from public.appointments where id=proposal.appointment_id;
      if not found or leave_row.status<>'pending' or appointment_row.doctor_id is distinct from proposal.source_doctor_id
          or appointment_row.appointment_date not between leave_row.start_date and leave_row.end_date
          or appointment_row.status not in ('pending','confirmed') or appointment_row.checked_in_at is not null then
        raise exception 'Appointment or leave request changed; ask the clinic to send a new proposal';
      end if;
      if appointment_row.payment_status='pending' or exists(select 1 from public.payments p where p.appointment_id=appointment_row.id
          and p.provider='paypal' and p.status='pending') then raise exception 'Appointment payment is being reconciled'; end if;
      select * into rescheduled from public.reschedule_clinic_appointment(appointment_row.id,proposal.target_slot_id);
      if not found then raise exception 'Appointment could not be rescheduled'; end if;
      update public.doctor_appointment_reschedule_proposals set status='accepted',patient_note=nullif(note_text,''),responded_at=now(),updated_at=now()
        where id=proposal.id returning * into proposal;
    end if;
    for recipient in
      select u.id from public.app_users u left join public.doctors d on d.id=u.doctor_id
      where u.status='active' and (u.id=proposal.proposed_by or d.id=proposal.source_doctor_id
        or (proposal.encounter_id is not null and d.id=target_doctor.id)
        or (proposal.encounter_id is null and d.id=rescheduled.doctor_id))
    loop
      insert into public.clinic_notifications(recipient_user_id,event_type,event_key,title,message,appointment_id,metadata)
      values(recipient,'doctor_reschedule_patient_accepted','doctor_reschedule_patient_accepted:'||proposal.id||':'||recipient,
        'Bệnh nhân đã xác nhận điều phối','Lượt khám đã được chuyển theo đề xuất của trưởng khoa.',proposal.appointment_id,
        jsonb_build_object('proposalId',proposal.id,'encounterId',proposal.encounter_id,'status','accepted'))
      on conflict(event_key) do nothing;
    end loop;
    insert into public.clinic_notifications(recipient_user_id,event_type,event_key,title,message,appointment_id,metadata)
      select actor.id,'patient_reschedule_completed','patient_reschedule_completed:'||proposal.id,
        'Đã cập nhật lịch khám','Lượt khám đã được cập nhật theo phương án bạn xác nhận.',proposal.appointment_id,
        jsonb_build_object('proposalId',proposal.id,'encounterId',proposal.encounter_id,'status','accepted')
      on conflict(event_key) do nothing;
  else
    update public.doctor_appointment_reschedule_proposals set status='declined',patient_note=nullif(note_text,''),responded_at=now(),updated_at=now()
      where id=proposal.id returning * into proposal;
    for recipient in
      select u.id from public.app_users u join public.doctors d on d.id=u.doctor_id
      where u.status='active' and (u.id=proposal.proposed_by or d.id=proposal.source_doctor_id)
    loop
      insert into public.clinic_notifications(recipient_user_id,event_type,event_key,title,message,appointment_id,metadata)
      values(recipient,'doctor_reschedule_patient_declined','doctor_reschedule_patient_declined:'||proposal.id||':'||recipient,
        'Bệnh nhân chưa đồng ý điều phối','Vui lòng trao đổi với bệnh nhân để thống nhất phương án phù hợp.',proposal.appointment_id,
        jsonb_build_object('proposalId',proposal.id,'encounterId',proposal.encounter_id,'status','declined'))
      on conflict(event_key) do nothing;
    end loop;
  end if;
  return next proposal;
end $$;
revoke execute on function public.respond_doctor_appointment_reschedule_proposal(text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.respond_doctor_appointment_reschedule_proposal(text,uuid,text,text) to service_role;
notify pgrst,'reload schema';
