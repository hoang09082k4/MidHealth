-- Shared, idempotent counter settlement for receptionist check-in and the cashier view.
alter table public.payments add column if not exists idempotency_key text;
create unique index if not exists payments_idempotency_key_uidx
  on public.payments(idempotency_key) where idempotency_key is not null;
alter table public.clinical_encounters add column if not exists urgent_handoff boolean not null default false;
alter table public.clinical_encounters add column if not exists urgent_handoff_reason text;
alter table public.clinical_encounters add column if not exists urgent_handoff_by uuid references public.app_users(id);
alter table public.clinical_encounters add column if not exists urgent_handoff_at timestamptz;

drop function if exists public.check_in_clinic_referral(uuid,text,text,uuid,numeric,boolean);
drop function if exists public.check_in_clinic_appointment(uuid,text,text,uuid,numeric,boolean);
drop function if exists public.settle_clinic_appointment_at_counter(uuid,uuid,numeric,boolean);
drop function if exists public.clinic_counter_payment_summary(uuid[]);

create or replace function public.clinic_counter_payment_summary_v2(appointment_ids_value uuid[])
returns table(
  appointment_id uuid,
  deposit_paid numeric,
  amount_paid numeric,
  amount_due numeric,
  pending_amount numeric,
  refunded_amount numeric,
  payment_review_required boolean
)
language sql stable security definer set search_path = public as $$
  select a.id,
    least(a.deposit_amount, greatest(coalesce(payments.amount_paid,0),
      case when a.payment_status='paid' and payments.payment_count=0 then least(a.deposit_amount,a.final_amount) else 0 end))::numeric(12,2),
    greatest(coalesce(payments.amount_paid,0),
      case when a.payment_status='paid' and payments.payment_count=0 then least(a.deposit_amount,a.final_amount) else 0 end)::numeric(12,2),
    greatest(a.final_amount-greatest(coalesce(payments.amount_paid,0),
      case when a.payment_status='paid' and payments.payment_count=0 then least(a.deposit_amount,a.final_amount) else 0 end),0)::numeric(12,2),
    coalesce(payments.pending_amount,0)::numeric(12,2),
    coalesce(payments.refunded_amount,0)::numeric(12,2),
    (a.payment_status in ('pending','refunded') or coalesce(payments.has_review_payment,false))
  from public.appointments a
  left join lateral (
    select
      coalesce(sum(p.amount) filter (where p.status='paid'),0) as amount_paid,
      coalesce(sum(p.amount) filter (where p.status='pending'),0) as pending_amount,
      coalesce(sum(p.amount) filter (where p.status='refunded'),0) as refunded_amount,
      coalesce(bool_or(p.status in ('pending','refunded')),false) as has_review_payment,
      count(p.id) as payment_count
    from public.payments p where p.appointment_id=a.id
  ) payments on true
  where a.id=any(coalesce(appointment_ids_value,'{}'::uuid[]));
$$;
revoke execute on function public.clinic_counter_payment_summary_v2(uuid[]) from public, anon, authenticated;
grant execute on function public.clinic_counter_payment_summary_v2(uuid[]) to service_role;

create or replace function public.settle_clinic_appointment_at_counter_v2(
  appointment_id_value uuid,
  actor_id_value uuid,
  cash_tendered_value numeric,
  confirm_full_payment_value boolean,
  idempotency_key_value text
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a public.appointments;
  actor public.app_users;
  existing_payment public.payments;
  summary record;
  due_amount numeric(12,2);
  tendered_amount numeric(12,2) := round(coalesce(cash_tendered_value,0),2);
  change_amount numeric(12,2);
  payment_id uuid;
begin
  select * into a from public.appointments where id=appointment_id_value for update;
  if not found then raise exception 'Appointment not found'; end if;
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role not in ('staff','admin') then raise exception 'Only reception staff can confirm payment'; end if;
  if confirm_full_payment_value is not true then raise exception 'Counter must explicitly confirm full payment'; end if;
  if idempotency_key_value is null or idempotency_key_value !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    raise exception 'A valid idempotency key is required';
  end if;
  if a.status not in ('pending','confirmed') then raise exception 'Appointment is not open for counter settlement'; end if;
  select * into summary from public.clinic_counter_payment_summary_v2(array[a.id]);
  if summary.payment_review_required then raise exception 'Payment review is required before counter settlement'; end if;
  if summary.amount_paid > a.final_amount then raise exception 'Recorded payments exceed consultation fee'; end if;

  select * into existing_payment from public.payments where idempotency_key=idempotency_key_value for update;
  if found then
    if existing_payment.appointment_id is distinct from a.id
      or existing_payment.provider <> 'counter'
      or existing_payment.status <> 'paid'
      or existing_payment.raw_payload->>'received_by' is distinct from actor_id_value::text then
      raise exception 'Idempotency key does not match this counter payment';
    end if;
    update public.appointments set payment_status='paid',
      full_payment_confirmed_at=coalesce(full_payment_confirmed_at,existing_payment.paid_at,now()),
      full_payment_confirmed_by=coalesce(full_payment_confirmed_by,actor_id_value),
      status=case when status='pending' then 'confirmed' else status end,
      updated_at=now()
      where id=a.id returning * into a;
    return jsonb_build_object(
      'appointment',to_jsonb(a),'amount_paid',summary.amount_paid,'amount_due',summary.amount_due,
      'amount_collected',existing_payment.amount,'cash_received',coalesce((existing_payment.raw_payload->>'cash_received')::numeric,existing_payment.amount),
      'change_due',coalesce((existing_payment.raw_payload->>'change_due')::numeric,0),
      'payment_recorded',true,'idempotent',true,'payment_id',existing_payment.id,
      'receipt_number',existing_payment.receipt_number
    );
  end if;

  due_amount := summary.amount_due;
  if due_amount > 0 then
    if tendered_amount < due_amount then raise exception 'Cash tendered is less than the outstanding amount'; end if;
    if tendered_amount <> trunc(tendered_amount) then raise exception 'Cash tendered must be a whole VND amount'; end if;
    change_amount := tendered_amount-due_amount;
    insert into public.payments(
      appointment_id,owner_profile_id,amount,currency,method,provider,status,
      transaction_code,receipt_number,raw_payload,paid_at,idempotency_key
    ) values (
      a.id,a.owner_profile_id,due_amount,'VND','cash','counter','paid',
      'COUNTER-' || upper(replace(idempotency_key_value,'-','')),
      'MH-COUNTER-' || upper(substr(replace(idempotency_key_value,'-',''),1,16)),
      jsonb_build_object('purpose','full_visit_balance','full_amount',a.final_amount,
        'amount_collected',due_amount,'cash_received',tendered_amount,'change_due',change_amount,
        'payment_status_before',a.payment_status,'received_by',actor_id_value,
        'idempotency_key',idempotency_key_value),now(),idempotency_key_value
    ) returning id into payment_id;
  else
    if tendered_amount <> 0 then raise exception 'No counter payment is due'; end if;
    change_amount := 0;
  end if;

  update public.appointments set payment_status='paid',
    full_payment_confirmed_at=coalesce(full_payment_confirmed_at,now()),
    full_payment_confirmed_by=coalesce(full_payment_confirmed_by,actor_id_value),
    status=case when status='pending' then 'confirmed' else status end,
    updated_at=now()
    where id=a.id returning * into a;
  return jsonb_build_object(
    'appointment',to_jsonb(a),'amount_paid',summary.amount_paid+due_amount,'amount_due',0,
    'amount_collected',due_amount,'cash_received',tendered_amount,'change_due',change_amount,
    'payment_recorded',due_amount>0,'idempotent',false,'payment_id',payment_id,
    'receipt_number',case when payment_id is null then null else 'MH-COUNTER-' || upper(substr(replace(idempotency_key_value,'-',''),1,16)) end
  );
end $$;
revoke execute on function public.settle_clinic_appointment_at_counter_v2(uuid,uuid,numeric,boolean,text) from public, anon, authenticated;
grant execute on function public.settle_clinic_appointment_at_counter_v2(uuid,uuid,numeric,boolean,text) to service_role;

create or replace function public.check_in_clinic_appointment_v2(
  appointment_id_value uuid, patient_name_value text, phone_value text, actor_id_value uuid,
  cash_tendered_value numeric, confirm_full_payment_value boolean, idempotency_key_value text
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a public.appointments;
  p public.patient_medical_profiles;
  doctor public.doctors;
  actor public.app_users;
  settlement jsonb;
begin
  select * into a from public.appointments where id=appointment_id_value for update;
  if not found then return null; end if;
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role not in ('staff','admin') then raise exception 'Only reception staff can check in an appointment'; end if;
  select * into p from public.patient_medical_profiles where id=a.patient_medical_profile_id;
  if not found or lower(trim(p.full_name))<>lower(trim(patient_name_value))
    or public.normalize_clinic_phone(p.phone) is distinct from public.normalize_clinic_phone(phone_value) then
    raise exception 'Patient identity does not match';
  end if;
  if a.checked_in_at is not null and a.full_payment_confirmed_at is not null then
    return jsonb_build_object('appointment',to_jsonb(a),'payment',jsonb_build_object(
      'amount_collected',0,'cash_received',0,'change_due',0,'payment_recorded',false,'idempotent',true));
  end if;
  if a.status not in ('pending','confirmed') or a.clinician_absent then raise exception 'Appointment is not open for counter check-in'; end if;
  if a.appointment_date <> (now() at time zone 'Asia/Ho_Chi_Minh')::date then raise exception 'Check-in is only available on appointment day'; end if;
  select * into doctor from public.doctors where id=a.doctor_id and is_active and clinic_owned and specialty_id=a.specialty_id;
  if not found then raise exception 'Assigned doctor is not available for check-in'; end if;

  settlement := public.settle_clinic_appointment_at_counter_v2(
    a.id,actor_id_value,cash_tendered_value,confirm_full_payment_value,idempotency_key_value);
  a := jsonb_populate_record(null::public.appointments,settlement->'appointment');
  if a.checked_in_at is null then
    update public.appointments set checked_in_at=now(),checked_in_by=actor_id_value where id=a.id returning * into a;
    insert into public.clinical_encounters(appointment_id,stage,specialty_id,doctor_id,demo_data_batch_id)
      values(a.id,1,a.specialty_id,a.doctor_id,a.demo_data_batch_id) on conflict (appointment_id,stage) do nothing;
  end if;
  return jsonb_build_object('appointment',to_jsonb(a),'payment',settlement-'appointment');
end $$;
revoke execute on function public.check_in_clinic_appointment_v2(uuid,text,text,uuid,numeric,boolean,text) from public, anon, authenticated;
grant execute on function public.check_in_clinic_appointment_v2(uuid,text,text,uuid,numeric,boolean,text) to service_role;

create or replace function public.check_in_clinic_referral_v2(
  encounter_id_value uuid, patient_name_value text, phone_value text, actor_id_value uuid,
  cash_tendered_value numeric, confirm_full_payment_value boolean, idempotency_key_value text
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  e public.clinical_encounters;
  a public.appointments;
  p public.patient_medical_profiles;
  slot_row public.appointment_slots;
  actor public.app_users;
  settlement jsonb;
begin
  select * into e from public.clinical_encounters where id=encounter_id_value for update;
  if not found or e.referred_slot_id is null or e.status<>'waiting' then raise exception 'A waiting referred examination was not found'; end if;
  select * into a from public.appointments where id=e.appointment_id for update;
  select * into slot_row from public.appointment_slots where id=e.referred_slot_id;
  if not found or not slot_row.is_active or slot_row.doctor_id<>e.doctor_id or slot_row.specialty_id<>e.specialty_id then
    raise exception 'The referred appointment is no longer available';
  end if;
  if slot_row.slot_date<=a.appointment_date then raise exception 'Same-day referrals use the existing appointment check-in'; end if;
  if slot_row.slot_date<>(now() at time zone 'Asia/Ho_Chi_Minh')::date then raise exception 'Referral check-in is only available on the scheduled day'; end if;
  if a.status<>'confirmed' or a.checked_in_at is null or a.clinician_absent then raise exception 'The original visit must be checked in and active'; end if;
  select * into p from public.patient_medical_profiles where id=a.patient_medical_profile_id;
  if not found or lower(trim(p.full_name))<>lower(trim(patient_name_value))
    or public.normalize_clinic_phone(p.phone) is distinct from public.normalize_clinic_phone(phone_value) then raise exception 'Patient identity does not match'; end if;
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role not in ('staff','admin') then raise exception 'Only clinic staff can check in a referred visit'; end if;
  settlement := public.settle_clinic_appointment_at_counter_v2(
    a.id,actor_id_value,cash_tendered_value,confirm_full_payment_value,idempotency_key_value);
  if e.referral_checked_in_at is null then
    update public.clinical_encounters set referral_checked_in_at=now(),referral_checked_in_by=actor_id_value where id=e.id returning * into e;
  end if;
  return jsonb_build_object('encounter',to_jsonb(e),'payment',settlement-'appointment');
end $$;
revoke execute on function public.check_in_clinic_referral_v2(uuid,text,text,uuid,numeric,boolean,text) from public, anon, authenticated;
grant execute on function public.check_in_clinic_referral_v2(uuid,text,text,uuid,numeric,boolean,text) to service_role;

create or replace function public.check_in_clinic_emergency_v2(
  appointment_id_value uuid,
  patient_name_value text,
  phone_value text,
  actor_id_value uuid,
  handoff_reason_value text
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a public.appointments;
  p public.patient_medical_profiles;
  doctor public.doctors;
  actor public.app_users;
  encounter public.clinical_encounters;
  summary record;
  reason_text text := trim(coalesce(handoff_reason_value,''));
begin
  select * into a from public.appointments where id=appointment_id_value for update;
  if not found then raise exception 'Appointment not found'; end if;
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role not in ('staff','admin') then raise exception 'Only reception staff can check in an appointment'; end if;
  if char_length(reason_text) not between 10 and 500 then raise exception 'Emergency handoff reason must contain 10 to 500 characters'; end if;
  select * into p from public.patient_medical_profiles where id=a.patient_medical_profile_id;
  if not found or lower(trim(p.full_name))<>lower(trim(patient_name_value))
    or public.normalize_clinic_phone(p.phone) is distinct from public.normalize_clinic_phone(phone_value) then
    raise exception 'Patient identity does not match';
  end if;
  if a.status not in ('pending','confirmed') or a.clinician_absent then raise exception 'Appointment is not open for emergency handoff'; end if;
  if a.appointment_date <> (now() at time zone 'Asia/Ho_Chi_Minh')::date then raise exception 'Check-in is only available on appointment day'; end if;
  select * into doctor from public.doctors where id=a.doctor_id and is_active and clinic_owned and specialty_id=a.specialty_id;
  if not found then raise exception 'Assigned doctor is not available for check-in'; end if;
  select * into encounter from public.clinical_encounters where appointment_id=a.id and stage=1 for update;
  if found and encounter.status<>'waiting' then raise exception 'Emergency handoff is unavailable after the doctor starts the examination'; end if;
  if found and encounter.urgent_handoff then
    update public.appointments set status='confirmed',checked_in_at=coalesce(checked_in_at,now()),
      checked_in_by=coalesce(checked_in_by,actor_id_value),updated_at=now()
      where id=a.id returning * into a;
    select * into summary from public.clinic_counter_payment_summary_v2(array[a.id]);
    return jsonb_build_object('appointment',to_jsonb(a),'encounter',to_jsonb(encounter),
      'payment',jsonb_build_object('amount_paid',summary.amount_paid,'amount_due',summary.amount_due,
        'amount_collected',0,'cash_received',0,'change_due',0,'payment_recorded',false,
        'payment_review_required',summary.payment_review_required,'emergency_transfer',true,'idempotent',true));
  end if;
  if encounter.id is null then
    insert into public.clinical_encounters(appointment_id,stage,specialty_id,doctor_id,demo_data_batch_id,
      urgent_handoff,urgent_handoff_reason,urgent_handoff_by,urgent_handoff_at)
      values(a.id,1,a.specialty_id,a.doctor_id,a.demo_data_batch_id,true,reason_text,actor_id_value,now())
      on conflict (appointment_id,stage) do update set urgent_handoff=true,
        urgent_handoff_reason=excluded.urgent_handoff_reason,urgent_handoff_by=excluded.urgent_handoff_by,
        urgent_handoff_at=excluded.urgent_handoff_at
      where public.clinical_encounters.status='waiting'
      returning * into encounter;
  else
    update public.clinical_encounters set urgent_handoff=true,urgent_handoff_reason=reason_text,
      urgent_handoff_by=actor_id_value,urgent_handoff_at=now()
      where id=encounter.id and status='waiting' returning * into encounter;
  end if;
  if encounter.id is null then raise exception 'Emergency handoff is unavailable after the doctor starts the examination'; end if;
  update public.appointments set status='confirmed',checked_in_at=coalesce(checked_in_at,now()),
    checked_in_by=coalesce(checked_in_by,actor_id_value),updated_at=now()
    where id=a.id returning * into a;
  select * into summary from public.clinic_counter_payment_summary_v2(array[a.id]);
  insert into public.admin_events(actor_firebase_uid,actor_email,actor_role,event_type,entity_type,entity_id,message,metadata)
    values(actor.firebase_uid,actor.email,actor.role,'appointment_emergency_handoff','appointment',a.id,
      'Reception handed an urgent patient to the assigned doctor without delaying for payment.',
      jsonb_build_object('reason',reason_text,'amount_due',summary.amount_due,
        'payment_review_required',summary.payment_review_required,'encounter_id',encounter.id));
  return jsonb_build_object('appointment',to_jsonb(a),'encounter',to_jsonb(encounter),
    'payment',jsonb_build_object('amount_paid',summary.amount_paid,'amount_due',summary.amount_due,
      'amount_collected',0,'cash_received',0,'change_due',0,'payment_recorded',false,
      'payment_review_required',summary.payment_review_required,'emergency_transfer',true));
end $$;
revoke execute on function public.check_in_clinic_emergency_v2(uuid,text,text,uuid,text) from public, anon, authenticated;
grant execute on function public.check_in_clinic_emergency_v2(uuid,text,text,uuid,text) to service_role;

notify pgrst, 'reload schema';
