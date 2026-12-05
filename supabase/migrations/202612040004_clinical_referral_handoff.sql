begin;
set local lock_timeout = '5s';

alter table public.clinical_encounters add column if not exists referral_discussed_at timestamptz;
alter table public.clinical_encounters add column if not exists referral_reason text
  check (referral_reason is null or (char_length(trim(referral_reason)) between 1 and 500 and referral_discussed_at is not null));

-- Save the handoff on the receiving encounter in the same transaction as its reservation.
create or replace function public.record_specialty_exam_with_referral(
  encounter_id_value uuid,
  actor_id_value uuid,
  symptoms_value text,
  diagnosis_value text,
  next_specialty_id_value uuid,
  next_slot_id_value uuid,
  referral_reason_value text,
  referral_discussed_value boolean
) returns setof public.clinical_encounters
language plpgsql security definer set search_path = public as $$
declare
  source_exam public.clinical_encounters;
  reason text := trim(coalesce(referral_reason_value, ''));
begin
  if next_specialty_id_value is null or next_slot_id_value is null
    or char_length(reason) not between 1 and 500 or referral_discussed_value is not true then
    raise exception 'A referral reason and confirmation of discussing the schedule are required';
  end if;

  select * into source_exam from public.record_specialty_exam(encounter_id_value, actor_id_value,
    symptoms_value, diagnosis_value, next_specialty_id_value, next_slot_id_value);
  if not found then return; end if;

  update public.clinical_encounters
     set referral_reason = reason, referral_discussed_at = now()
   where appointment_id = source_exam.appointment_id and stage = source_exam.stage + 1
     and specialty_id = next_specialty_id_value and referred_slot_id = next_slot_id_value;
  if not found then raise exception 'The receiving encounter could not be recorded'; end if;
  return next source_exam;
end $$;
revoke execute on function public.record_specialty_exam_with_referral(uuid,uuid,text,text,uuid,uuid,text,boolean) from public, anon, authenticated;
grant execute on function public.record_specialty_exam_with_referral(uuid,uuid,text,text,uuid,uuid,text,boolean) to service_role;

commit;
