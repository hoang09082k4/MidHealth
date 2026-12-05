-- Prevent a department head from approving, returning, or rejecting a schedule proposal
-- submitted for their own doctor profile. Keep this guard inside the transaction that
-- changes proposal state or publishes the slot.
create or replace function public.review_doctor_schedule_proposal(
  proposal_id_value uuid, actor_id_value uuid, decision_value text, note_value text
) returns setof public.doctor_schedule_proposals
language plpgsql security definer set search_path = public as $$
declare proposal public.doctor_schedule_proposals; actor public.app_users; doctor public.doctors;
  target_slot public.appointment_slots; referral_count integer := 0; used_capacity integer := 0;
begin
  if decision_value not in ('approved','returned','rejected') then raise exception 'Invalid schedule decision'; end if;
  if decision_value in ('returned','rejected') and char_length(trim(coalesce(note_value,''))) < 5 then
    raise exception 'A reason is required when returning or rejecting a proposal';
  end if;
  if char_length(coalesce(note_value,'')) > 1000 then raise exception 'Decision note is too long'; end if;
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role <> 'head' or actor.doctor_id is null then raise exception 'Only an active department head can review a schedule proposal'; end if;
  select * into proposal from public.doctor_schedule_proposals where id=proposal_id_value for update;
  if not found or proposal.status <> 'pending' then raise exception 'Schedule proposal is no longer pending'; end if;
  select * into doctor from public.doctors where id=proposal.doctor_id and clinic_owned;
  if not found or doctor.specialty_id is distinct from (select specialty_id from public.doctors where id=actor.doctor_id and clinic_owned) then
    raise exception 'Schedule proposal is outside the reviewer specialty';
  end if;
  if proposal.doctor_id = actor.doctor_id then raise exception 'A department head cannot review their own schedule proposal'; end if;
  if decision_value = 'approved' then
    if not doctor.is_active then raise exception 'Cannot publish a schedule for an inactive doctor'; end if;
    if proposal.slot_date < (now() at time zone 'Asia/Ho_Chi_Minh')::date
      or (proposal.slot_date = (now() at time zone 'Asia/Ho_Chi_Minh')::date
        and proposal.start_time <= (now() at time zone 'Asia/Ho_Chi_Minh')::time) then raise exception 'Schedule proposal is no longer in the future'; end if;
    if doctor.unavailable_from is not null and proposal.slot_date between doctor.unavailable_from and doctor.unavailable_to then
      raise exception 'Doctor is marked unavailable on the requested date';
    end if;
    if proposal.action = 'update' then
      select * into target_slot from public.appointment_slots where id=proposal.slot_id and doctor_id=proposal.doctor_id for update;
      if not found then raise exception 'Proposed schedule slot no longer exists'; end if;
      select count(*) into referral_count from public.clinical_encounters where referred_slot_id=target_slot.id;
      used_capacity := target_slot.booked_count + referral_count;
      if used_capacity > 0 and (proposal.slot_date <> target_slot.slot_date
        or proposal.start_time <> target_slot.start_time or proposal.end_time <> target_slot.end_time
        or proposal.capacity < used_capacity) then raise exception 'A slot with bookings cannot be moved or reduced below its reserved capacity'; end if;
      update public.appointment_slots set slot_date=proposal.slot_date,start_time=proposal.start_time,
        end_time=proposal.end_time,capacity=proposal.capacity where id=target_slot.id returning * into target_slot;
    else
      insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time,capacity,is_active)
        values(doctor.id,doctor.specialty_id,proposal.slot_date,proposal.start_time,proposal.end_time,proposal.capacity,true)
        returning * into target_slot;
    end if;
  end if;
  update public.doctor_schedule_proposals set status=decision_value,
    decision_note=nullif(trim(coalesce(note_value,'')),''),decided_by=actor.id,decided_at=now(),
    published_slot_id=case when decision_value='approved' then target_slot.id else null end
    where id=proposal.id returning * into proposal;
  return next proposal;
end $$;
revoke execute on function public.review_doctor_schedule_proposal(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.review_doctor_schedule_proposal(uuid,uuid,text,text) to service_role;
