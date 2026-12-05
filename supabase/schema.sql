begin;
-- Canonical complete schema and additive in-place update for the MidHealth database.
-- Contains doctor notifications, patient history, medicine catalog, and prescription orders.
-- Safe to re-run for a compatible MidHealth database; this script does not drop application data.
create extension if not exists pgcrypto;
do $$ begin create type public.app_user_role as enum ('patient', 'staff', 'doctor', 'head', 'admin'); exception when duplicate_object then null; end $$;
do $$ begin create type public.app_user_status as enum ('active', 'disabled', 'pending'); exception when duplicate_object then null; end $$;
create or replace function public.set_updated_at() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at = now(); return new; end $$;
create table if not exists public.demo_data_batches (
  id uuid primary key default gen_random_uuid(),
  batch_key text not null unique check (char_length(trim(batch_key)) between 3 and 120),
  source text not null default 'synthetic' check (source = 'synthetic'),
  environment text not null check (environment in ('local','development','testing','staging','demo')),
  purpose text not null check (char_length(trim(purpose)) between 10 and 1000),
  status text not null default 'active' check (status in ('active','rolled_back')),
  manifest jsonb not null default '{}'::jsonb check (jsonb_typeof(manifest) = 'object'),
  created_at timestamptz not null default now(),
  rolled_back_at timestamptz,
  check ((status = 'active' and rolled_back_at is null) or (status = 'rolled_back' and rolled_back_at is not null))
);
alter table public.demo_data_batches enable row level security;
revoke all on public.demo_data_batches from public, anon, authenticated;
grant all on public.demo_data_batches to service_role;

create table if not exists public.app_users (
  id uuid primary key default gen_random_uuid(),
  firebase_uid text not null unique,
  email text not null unique,
  full_name text,
  avatar_url text,
  role public.app_user_role not null default 'patient',
  status public.app_user_status not null default 'active',
  auth_provider text not null default 'password',
  email_verified boolean not null default false,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.patient_profiles (
  id uuid primary key default gen_random_uuid(),
  firebase_uid text not null unique,
  app_user_id uuid references public.app_users(id) on delete cascade,
  email text not null,
  full_name text not null,
  phone text not null,
  date_of_birth date not null,
  gender text not null check (gender in ('male', 'female', 'other')),
  citizen_id text,
  health_insurance_number text,
  province text,
  district text,
  ward text,
  address text,
  ethnicity text default 'Kinh',
  occupation text,
  referral_code text,
  role public.app_user_role not null default 'patient',
  status public.app_user_status not null default 'active',
  email_verified boolean not null default true,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.patient_medical_profiles (
  id uuid primary key default gen_random_uuid(),
  owner_profile_id uuid not null references public.patient_profiles(id) on delete cascade,
  relationship text not null default 'Tôi',
  full_name text not null,
  phone text not null,
  date_of_birth date not null,
  gender text not null check (gender in ('male', 'female', 'other')),
  citizen_id text,
  health_insurance_number text,
  email text,
  province text,
  district text,
  ward text,
  address text,
  ethnicity text default 'Kinh',
  occupation text,
  is_primary boolean not null default false,
  medical_history text,
  blood_group text check (blood_group in ('A+','A-','B+','B-','AB+','AB-','O+','O-') or blood_group is null),
  allergies text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.patient_guardians (
  id uuid primary key default gen_random_uuid(),
  patient_medical_profile_id uuid not null references public.patient_medical_profiles(id) on delete cascade,
  relationship text not null,
  full_name text not null,
  phone text not null,
  citizen_id text,
  email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.clinic_specialties (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null unique,
  image_url text,
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  clinic_owned boolean not null default true,
  consultation_fee numeric(12, 2) not null default 180000 check (consultation_fee >= 0)
);

create table if not exists public.doctors (
  id uuid primary key default gen_random_uuid(),
  slug text unique,
  full_name text not null,
  initials text,
  title text,
  specialty_id uuid references public.clinic_specialties(id) on delete set null,
  workplace_text text,
  avatar_url text,
  years_experience integer check (years_experience >= 0),
  consultation_fee numeric(12, 2) check (consultation_fee >= 0),
  intro text,
  is_active boolean not null default true,
  homepage_featured boolean not null default true,
  homepage_order integer not null default 100 check (homepage_order >= 0),
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  clinic_owned boolean not null default true,
  notice text,
  clinical_workflow_notes text not null default '',
  unavailable_note text,
  unavailable_from date,
  unavailable_to date,
  check ((unavailable_from is null and unavailable_to is null) or (unavailable_from is not null and unavailable_to is not null and unavailable_from <= unavailable_to))
);
alter table public.doctors add column if not exists clinical_workflow_notes text not null default '';

create table if not exists public.appointment_slots (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references public.doctors(id) on delete cascade,
  specialty_id uuid references public.clinic_specialties(id) on delete set null,
  slot_date date not null,
  start_time time not null,
  end_time time,
  capacity integer not null default 1 check (capacity > 0),
  booked_count integer not null default 0 check (booked_count >= 0 and booked_count <= capacity),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_time is null or end_time > start_time)
);

create table if not exists public.doctor_schedule_proposals (
  id uuid primary key default gen_random_uuid(),
  doctor_id uuid not null references public.doctors(id),
  requested_by uuid not null references public.app_users(id),
  slot_id uuid references public.appointment_slots(id),
  parent_proposal_id uuid references public.doctor_schedule_proposals(id),
  action text not null check (action in ('create','update')),
  slot_date date not null,
  start_time time not null,
  end_time time not null,
  capacity integer not null check (capacity between 1 and 100),
  status text not null default 'pending' check (status in ('pending','returned','approved','rejected')),
  decision_note text,
  decided_by uuid references public.app_users(id),
  decided_at timestamptz,
  published_slot_id uuid references public.appointment_slots(id),
  submitted_at timestamptz not null default now(),
  check (end_time > start_time),
  check ((action = 'create' and slot_id is null) or (action = 'update' and slot_id is not null)),
  check ((status = 'pending' and decided_by is null and decided_at is null)
    or (status <> 'pending' and decided_by is not null and decided_at is not null))
);
alter table public.doctor_schedule_proposals
  add column if not exists request_note text check (char_length(request_note) <= 200);
create index if not exists doctor_schedule_proposals_doctor_status_idx
  on public.doctor_schedule_proposals(doctor_id,status,submitted_at desc);
alter table public.doctor_schedule_proposals enable row level security;
revoke all on public.doctor_schedule_proposals from public, anon, authenticated;
grant all on public.doctor_schedule_proposals to service_role;

create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  owner_profile_id uuid references public.patient_profiles(id) on delete cascade,
  patient_medical_profile_id uuid references public.patient_medical_profiles(id) on delete set null,
  appointment_slot_id uuid references public.appointment_slots(id) on delete set null,
  appointment_type text not null default 'doctor' check (appointment_type = 'doctor'),
  doctor_id uuid references public.doctors(id) on delete set null,
  specialty_id uuid references public.clinic_specialties(id) on delete set null,
  appointment_date date not null,
  appointment_time time,
  appointment_time_text text,
  patient_name text not null,
  patient_phone text,
  reason text,
  note text,
  insurance_used boolean not null default false,
  insurance_type text,
  insurance_rate numeric(5, 4) not null default 0,
  original_amount numeric(12, 2) not null default 0,
  insurance_discount numeric(12, 2) not null default 0,
  final_amount numeric(12, 2) not null default 0,
  deposit_amount numeric(12, 2) not null default 0 check (deposit_amount >= 0),
  payment_status text not null default 'unpaid',
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'cancelled', 'completed', 'no_show')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  appointment_start_time time,
  appointment_end_time time,
  follow_up_from_appointment_id uuid references public.appointments(id),
  doctor_name_text text,
  specialty_text text,
  workplace_text text,
  clinic_snapshot jsonb
);
alter table public.appointments add column if not exists follow_up_from_appointment_id uuid references public.appointments(id);
alter table public.appointments add column if not exists demo_data_batch_id uuid references public.demo_data_batches(id) on delete restrict;

create table if not exists public.appointment_attachments (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  file_name text not null,
  file_url text,
  mime_type text,
  file_size integer,
  created_at timestamptz not null default now()
);

create table if not exists public.queue_tickets (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid references public.appointments(id) on delete set null,
  owner_profile_id uuid references public.patient_profiles(id) on delete cascade,
  patient_medical_profile_id uuid references public.patient_medical_profiles(id) on delete set null,
  ticket_code text not null unique,
  appointment_code text unique,
  patient_code text,
  queue_number integer not null,
  current_number integer not null default 0,
  room text,
  status text not null default 'waiting'
    check (status in ('waiting', 'called', 'serving', 'done', 'cancelled')),
  estimated_minutes integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid references public.appointments(id) on delete set null,
  owner_profile_id uuid references public.patient_profiles(id) on delete cascade,
  amount numeric(12, 2) not null default 0,
  currency text not null default 'VND',
  method text,
  provider text,
  status text not null default 'unpaid'
    check (status in ('unpaid', 'pending', 'paid', 'failed', 'refunded')),
  transaction_code text unique,
  paypal_order_id text,
  paypal_capture_id text,
  receipt_number text,
  raw_payload jsonb,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.reference_data (
  key text primary key,
  value jsonb not null,
  description text,
  updated_at timestamptz not null default now()
);

create table if not exists public.clinic_profile (
  id boolean primary key default true check (id),
  profile jsonb not null default '{}'::jsonb check (jsonb_typeof(profile) = 'object'),
  updated_at timestamptz not null default now()
);

create table if not exists public.queue_number_counter (
  id boolean primary key default true check (id),
  last_number integer not null check (last_number >= 0)
);

create table if not exists public.admin_events (
  id uuid primary key default gen_random_uuid(),
  actor_firebase_uid text, actor_email text, actor_role text,
  event_type text not null, entity_type text, entity_id uuid,
  message text not null, metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

drop trigger if exists set_app_users_updated_at on public.app_users;
create trigger set_app_users_updated_at before update on public.app_users for each row execute function public.set_updated_at();
drop trigger if exists set_patient_profiles_updated_at on public.patient_profiles;
create trigger set_patient_profiles_updated_at before update on public.patient_profiles for each row execute function public.set_updated_at();
drop trigger if exists set_patient_medical_profiles_updated_at on public.patient_medical_profiles;
create trigger set_patient_medical_profiles_updated_at before update on public.patient_medical_profiles for each row execute function public.set_updated_at();
drop trigger if exists set_clinic_specialties_updated_at on public.clinic_specialties;
create trigger set_clinic_specialties_updated_at before update on public.clinic_specialties for each row execute function public.set_updated_at();
drop trigger if exists set_doctors_updated_at on public.doctors;
create trigger set_doctors_updated_at before update on public.doctors for each row execute function public.set_updated_at();
drop trigger if exists set_appointment_slots_updated_at on public.appointment_slots;
create trigger set_appointment_slots_updated_at before update on public.appointment_slots for each row execute function public.set_updated_at();
drop trigger if exists set_appointments_updated_at on public.appointments;
create trigger set_appointments_updated_at before update on public.appointments for each row execute function public.set_updated_at();
drop trigger if exists set_queue_tickets_updated_at on public.queue_tickets;
create trigger set_queue_tickets_updated_at before update on public.queue_tickets for each row execute function public.set_updated_at();
drop trigger if exists set_payments_updated_at on public.payments;
create trigger set_payments_updated_at before update on public.payments for each row execute function public.set_updated_at();
drop trigger if exists set_reference_data_updated_at on public.reference_data;
create trigger set_reference_data_updated_at before update on public.reference_data for each row execute function public.set_updated_at();
drop trigger if exists set_patient_guardians_updated_at on public.patient_guardians;
create trigger set_patient_guardians_updated_at before update on public.patient_guardians for each row execute function public.set_updated_at();
drop trigger if exists set_clinic_profile_updated_at on public.clinic_profile;
create trigger set_clinic_profile_updated_at before update on public.clinic_profile for each row execute function public.set_updated_at();

create unique index if not exists app_users_email_lower_unique_idx on public.app_users(lower(email));
create unique index if not exists patient_profiles_email_lower_unique_idx on public.patient_profiles(lower(email));
create unique index if not exists patient_profiles_app_user_id_idx on public.patient_profiles(app_user_id) where app_user_id is not null;
create index if not exists patient_medical_profiles_owner_idx on public.patient_medical_profiles(owner_profile_id);
create index if not exists patient_guardians_profile_idx on public.patient_guardians(patient_medical_profile_id);
create index if not exists doctors_specialty_idx on public.doctors(specialty_id);
create index if not exists doctors_homepage_idx on public.doctors(homepage_featured, homepage_order, full_name) where clinic_owned and is_active;
create index if not exists clinic_specialties_active_idx on public.clinic_specialties(name) where clinic_owned and is_active;
create unique index if not exists appointment_slots_doctor_date_time_unique_idx on public.appointment_slots(doctor_id, slot_date, start_time);
create index if not exists appointments_owner_profile_id_idx on public.appointments(owner_profile_id);
create index if not exists appointments_patient_medical_profile_id_idx on public.appointments(patient_medical_profile_id);
create index if not exists appointments_slot_idx on public.appointments(appointment_slot_id);
create index if not exists appointments_date_status_idx on public.appointments(appointment_date, status);
create index if not exists appointments_doctor_date_idx on public.appointments(doctor_id, appointment_date);
create index if not exists appointment_attachments_appointment_idx on public.appointment_attachments(appointment_id);
create index if not exists queue_tickets_owner_idx on public.queue_tickets(owner_profile_id);
create index if not exists queue_tickets_appointment_idx on public.queue_tickets(appointment_id);
create index if not exists payments_owner_idx on public.payments(owner_profile_id);
create index if not exists payments_appointment_idx on public.payments(appointment_id);
create unique index if not exists payments_paypal_order_id_unique_idx on public.payments(paypal_order_id) where paypal_order_id is not null;
create unique index if not exists payments_receipt_number_unique_idx on public.payments(receipt_number) where receipt_number is not null;
create index if not exists admin_events_created_idx on public.admin_events(created_at desc);

-- Account role/status changes are serialized, audited atomically, and preserve the final active administrator.
create or replace function public.admin_update_user(
  actor_id_value uuid, target_user_id_value uuid, role_value text default null,
  status_value text default null, reason_value text default ''
) returns setof public.app_users
language plpgsql security definer set search_path=public as $$
declare
  actor_row public.app_users;
  target_row public.app_users;
  reason_text text := trim(coalesce(reason_value, ''));
  active_admin_count integer;
  change_metadata jsonb;
begin
  select * into actor_row from public.app_users
    where id=actor_id_value and role='admin' and status='active';
  if not found then raise exception 'Only an active administrator can change accounts'; end if;
  if role_value is null and status_value is null then raise exception 'No account changes were supplied'; end if;
  if role_value is not null and role_value not in ('patient','staff','doctor','head','admin') then raise exception 'Invalid account role'; end if;
  if status_value is not null and status_value not in ('active','disabled','pending') then raise exception 'Invalid account status'; end if;
  if char_length(reason_text) not between 5 and 500 then raise exception 'Reason must be 5 to 500 characters'; end if;

  -- Lock all currently active administrator rows in a stable order so concurrent requests cannot
  -- both remove the final active administrator based on the same stale count.
  perform id from public.app_users where role='admin' and status='active' order by id for update;
  select * into actor_row from public.app_users
    where id=actor_id_value and role='admin' and status='active' for update;
  if not found then raise exception 'Only an active administrator can change accounts'; end if;
  select * into target_row from public.app_users where id=target_user_id_value for update;
  if not found then raise exception 'Target account is not available'; end if;
  if target_row.id=actor_row.id then raise exception 'Cannot change the signed-in administrator'; end if;
  if target_row.auth_provider='catalog' then raise exception 'Catalog-managed profiles cannot be changed as login accounts'; end if;
  if target_row.role in ('doctor','head') and role_value is not null and role_value not in ('doctor','head') then
    raise exception 'Doctor accounts must remain linked to a doctor role';
  end if;
  if role_value in ('doctor','head') and target_row.role not in ('doctor','head') then
    raise exception 'Doctor accounts require a linked doctor profile';
  end if;

  if target_row.role='admin' and target_row.status='active'
    and ((role_value is not null and role_value<>'admin') or (status_value is not null and status_value<>'active')) then
    select count(*) into active_admin_count from public.app_users where role='admin' and status='active';
    if active_admin_count<=1 then raise exception 'Cannot remove the last active administrator'; end if;
  end if;

  change_metadata := jsonb_strip_nulls(jsonb_build_object(
    'role', role_value, 'status', status_value, 'reason', reason_text,
    'previousRole', target_row.role, 'previousStatus', target_row.status
  ));
  update public.app_users set
    role=coalesce(role_value::public.app_user_role, role),
    status=coalesce(status_value::public.app_user_status, status)
    where id=target_row.id returning * into target_row;

  insert into public.admin_events(
    actor_firebase_uid,actor_email,actor_role,event_type,entity_type,entity_id,message,metadata
  ) values (
    actor_row.firebase_uid,actor_row.email,'admin','user_updated','app_user',target_row.id,
    'Administrator updated an account.',change_metadata
  );
  return next target_row;
end $$;
revoke execute on function public.admin_update_user(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.admin_update_user(uuid,uuid,text,text,text) to service_role;

insert into public.clinic_profile(id, profile) values (true, '{"name":"MidHealth","address":"","phone":"","email":"","hours":[],"socialLinks":[],"timezone":"Asia/Ho_Chi_Minh"}'::jsonb) on conflict (id) do nothing;
insert into public.queue_number_counter(id, last_number) values (true, 0) on conflict (id) do nothing;
create or replace function public.allocate_queue_number()
returns integer language sql security definer set search_path = public as $$
  update public.queue_number_counter set last_number = last_number + 1
  where id = true returning last_number;
$$;
-- Booking integrity and permissions. The consultation fee is declared on clinic_specialties above.

-- Firebase authorization runs in the backend. Browser clients never write tables directly.
do $$
declare table_name text;
begin
  foreach table_name in array array[
    'app_users', 'patient_profiles', 'patient_medical_profiles', 'patient_guardians',
    'clinic_profile', 'clinic_specialties', 'doctors', 'appointment_slots', 'appointments',
    'appointment_attachments', 'queue_tickets', 'queue_number_counter', 'payments',
    'reference_data',
    'admin_events'
  ] loop
    if to_regclass('public.' || table_name) is not null then
      execute format('alter table public.%I enable row level security', table_name);
      execute format('revoke all on public.%I from public, anon, authenticated', table_name);
      execute format('grant all on public.%I to service_role', table_name);
    end if;
  end loop;
end $$;

-- Deleting an account/profile cannot cascade away medical and financial history.
alter table public.patient_profiles drop constraint if exists patient_profiles_app_user_id_fkey;
alter table public.patient_profiles add constraint patient_profiles_app_user_id_fkey
  foreign key (app_user_id) references public.app_users(id) on delete restrict;
alter table public.appointments drop constraint if exists appointments_owner_profile_id_fkey;
alter table public.appointments add constraint appointments_owner_profile_id_fkey
  foreign key (owner_profile_id) references public.patient_profiles(id) on delete restrict;
alter table public.payments drop constraint if exists payments_owner_profile_id_fkey;
alter table public.payments add constraint payments_owner_profile_id_fkey
  foreign key (owner_profile_id) references public.patient_profiles(id) on delete restrict;
alter table public.queue_tickets drop constraint if exists queue_tickets_owner_profile_id_fkey;
alter table public.queue_tickets add constraint queue_tickets_owner_profile_id_fkey
  foreign key (owner_profile_id) references public.patient_profiles(id) on delete restrict;

create or replace function public.validate_clinic_staff_role()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.role = old.role then return new; end if;
  if new.role::text not in ('patient', 'staff', 'doctor', 'head', 'admin') then raise exception 'Unsupported account role'; end if;
  return new;
end $$;
drop trigger if exists validate_clinic_staff_role on public.app_users;
create trigger validate_clinic_staff_role before insert or update of role on public.app_users
for each row execute function public.validate_clinic_staff_role();

create or replace function public.validate_single_clinic_appointment()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.appointment_type <> 'doctor' or new.doctor_id is null then
    raise exception 'New appointments must use a doctor at the single clinic';
  end if;
  if new.owner_profile_id is null or new.patient_medical_profile_id is null or not exists (
    select 1 from public.patient_medical_profiles p where p.id = new.patient_medical_profile_id
      and p.owner_profile_id = new.owner_profile_id
  ) then raise exception 'Patient profile does not belong to appointment owner'; end if;
  if not exists (
    select 1 from public.appointment_slots s join public.doctors d on d.id = s.doctor_id
    join public.clinic_specialties c on c.id = d.specialty_id
    where s.id = new.appointment_slot_id and s.doctor_id = new.doctor_id
      and s.is_active and s.booked_count > 0
      and d.clinic_owned and d.is_active and c.clinic_owned and c.is_active
      and new.specialty_id = d.specialty_id
      and s.slot_date = new.appointment_date and s.start_time = new.appointment_time
      and (d.unavailable_from is null or d.unavailable_to is null or s.slot_date not between d.unavailable_from and d.unavailable_to)
  ) then raise exception 'Appointment requires a reserved, matching active clinic slot'; end if;
  if (new.appointment_date + new.appointment_time) <= (now() at time zone 'Asia/Ho_Chi_Minh') then
    raise exception 'Appointment time is in the past';
  end if;
  return new;
end $$;
drop trigger if exists validate_single_clinic_appointment on public.appointments;
create trigger validate_single_clinic_appointment before insert on public.appointments
for each row execute function public.validate_single_clinic_appointment();

create or replace function public.claim_appointment_slot(slot_id uuid)
returns setof public.appointment_slots language sql security definer set search_path = public as $$
  update public.appointment_slots s set booked_count = s.booked_count + 1
  where s.id = slot_id and s.is_active and s.booked_count < s.capacity
    and (s.slot_date + s.start_time) > (now() at time zone 'Asia/Ho_Chi_Minh')
    and exists (select 1 from public.doctors d join public.clinic_specialties c on c.id = d.specialty_id
      where d.id = s.doctor_id and d.clinic_owned and d.is_active and c.clinic_owned and c.is_active
      and (d.unavailable_from is null or d.unavailable_to is null or s.slot_date not between d.unavailable_from and d.unavailable_to))
  returning s.*;
$$;

create or replace function public.release_appointment_slot(slot_id uuid)
returns void language sql security definer set search_path = public as $$
  update public.appointment_slots set booked_count = greatest(booked_count - 1, 0) where id = slot_id;
$$;

create or replace function public.transition_clinic_appointment(
  appointment_id_value uuid, doctor_id_value uuid, owner_id_value uuid, status_value text
) returns setof public.appointments language plpgsql security definer set search_path = public as $$
declare a public.appointments;
begin
  if status_value is null or status_value not in ('confirmed', 'cancelled', 'completed', 'no_show') then
    raise exception 'Invalid appointment status';
  end if;
  select * into a from public.appointments where id = appointment_id_value
    and (doctor_id_value is null or doctor_id = doctor_id_value)
    and (owner_id_value is null or owner_profile_id = owner_id_value) for update;
  if not found then return; end if;
  if a.status = status_value then return next a; return; end if;
  if a.status in ('cancelled', 'completed', 'no_show') then raise exception 'Appointment is already closed'; end if;
  if status_value in ('completed', 'no_show') and (a.appointment_date + coalesce(a.appointment_time, '00:00'::time)) > (now() at time zone 'Asia/Ho_Chi_Minh') then
    raise exception 'Appointment has not started';
  end if;
  update public.appointments set status = status_value where id = a.id returning * into a;
  if status_value in ('cancelled', 'completed', 'no_show') then
    update public.queue_tickets set status = case when status_value = 'completed' then 'done' else 'cancelled' end where appointment_id = a.id;
  end if;
  if status_value = 'cancelled' and a.appointment_slot_id is not null then
    perform public.release_appointment_slot(a.appointment_slot_id);
  end if;
  return next a;
end $$;

create or replace function public.cancel_clinic_unpaid_appointment(appointment_id_value uuid, payment_status_value text)
returns setof public.appointments language plpgsql security definer set search_path = public as $$
declare a public.appointments;
begin
  if payment_status_value is null or payment_status_value not in ('failed', 'unpaid') then raise exception 'Invalid payment status'; end if;
  select * into a from public.appointments where id = appointment_id_value for update;
  if not found or a.payment_status = 'paid' or a.status in ('completed', 'no_show') then return; end if;
  if a.status = 'cancelled' then return next a; return; end if;
  perform public.transition_clinic_appointment(a.id, null, null, 'cancelled');
  update public.appointments set payment_status = payment_status_value where id = a.id returning * into a;
  return next a;
end $$;

create or replace function public.guard_booked_clinic_slot()
returns trigger language plpgsql security definer set search_path = public as $$
declare referral_count integer := 0;
begin
  if tg_op = 'DELETE' then
    if old.booked_count > 0 or exists (select 1 from public.appointments where appointment_slot_id = old.id) then
      raise exception 'Cannot delete a slot with appointment history; deactivate it instead';
    end if;
    return old;
  end if;
  select count(*) into referral_count from public.clinical_encounters where referred_slot_id = old.id;
  if new.capacity < new.booked_count + referral_count then raise exception 'Capacity is below booked and referred count'; end if;
  if (old.booked_count > 0 or referral_count > 0 or exists (select 1 from public.appointments where appointment_slot_id = old.id))
    and (new.slot_date, new.start_time, new.end_time, new.doctor_id) is distinct from (old.slot_date, old.start_time, old.end_time, old.doctor_id) then
    raise exception 'Cannot move a slot with appointment history';
  end if;
  return new;
end $$;
drop trigger if exists guard_booked_clinic_slot on public.appointment_slots;
create trigger guard_booked_clinic_slot before update or delete on public.appointment_slots
for each row execute function public.guard_booked_clinic_slot();

create or replace function public.prevent_overlapping_active_clinic_slots()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.is_active and new.end_time is not null then
    perform pg_advisory_xact_lock(hashtextextended(new.doctor_id::text || ':' || new.slot_date::text, 0));
  end if;
  if new.is_active and new.end_time is not null and exists (
    select 1 from public.appointment_slots s
    where s.doctor_id = new.doctor_id and s.slot_date = new.slot_date and s.is_active
      and s.end_time is not null and s.id <> new.id
      and s.start_time < new.end_time and s.end_time > new.start_time
  ) then raise exception 'Overlapping active clinic schedule'; end if;
  return new;
end $$;
drop trigger if exists prevent_overlapping_active_clinic_slots on public.appointment_slots;
create trigger prevent_overlapping_active_clinic_slots before insert or update of doctor_id,slot_date,start_time,end_time,is_active
on public.appointment_slots for each row execute function public.prevent_overlapping_active_clinic_slots();

revoke execute on function public.claim_appointment_slot(uuid), public.release_appointment_slot(uuid),
  public.transition_clinic_appointment(uuid, uuid, uuid, text), public.cancel_clinic_unpaid_appointment(uuid, text),
  public.allocate_queue_number() from public, anon, authenticated;
grant execute on function public.claim_appointment_slot(uuid), public.release_appointment_slot(uuid),
  public.transition_clinic_appointment(uuid, uuid, uuid, text), public.cancel_clinic_unpaid_appointment(uuid, text),
  public.allocate_queue_number() to service_role;
notify pgrst, 'reload schema';

-- Shared OTP state for serverless instances. Only the backend service key can use it.
create table if not exists public.email_otp_challenges (
  email text primary key check (email = lower(trim(email))),
  otp_hash text not null,
  expires_at timestamptz not null,
  attempts integer not null default 0 check (attempts between 0 and 5),
  last_sent_at timestamptz not null default now(),
  verification_id uuid,
  verification_expires_at timestamptz,
  consumed_at timestamptz
);
alter table public.email_otp_challenges enable row level security;
revoke all on public.email_otp_challenges from public, anon, authenticated;
grant all on public.email_otp_challenges to service_role;

create or replace function public.request_email_otp(p_email text, p_hash text, p_expires_at timestamptz)
returns text language plpgsql security definer set search_path = public as $$
begin
  if p_email is null or p_email <> lower(trim(p_email)) or p_hash is null or p_expires_at <= now() then
    raise exception 'Invalid OTP challenge';
  end if;
  insert into public.email_otp_challenges(email, otp_hash, expires_at)
  values (p_email, p_hash, p_expires_at)
  on conflict (email) do update set otp_hash = excluded.otp_hash,
    expires_at = excluded.expires_at, attempts = 0, last_sent_at = now(),
    verification_id = null, verification_expires_at = null, consumed_at = null
  where public.email_otp_challenges.last_sent_at <= now() - interval '60 seconds';
  if found then return 'created'; end if;
  return 'cooldown';
end $$;

create or replace function public.verify_email_otp(p_email text, p_hash text, p_verification_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare challenge public.email_otp_challenges;
begin
  select * into challenge from public.email_otp_challenges where email = p_email for update;
  if not found then return 'missing'; end if;
  if challenge.attempts >= 5 then return 'locked'; end if;
  if challenge.expires_at <= now() or challenge.verification_id is not null or challenge.consumed_at is not null then return 'expired'; end if;
  if p_hash is null or p_hash <> challenge.otp_hash then
    update public.email_otp_challenges set attempts = attempts + 1 where email = p_email;
    if challenge.attempts >= 4 then return 'locked'; end if;
    return 'invalid';
  end if;
  if p_verification_id is null then return 'invalid'; end if;
  update public.email_otp_challenges set verification_id = p_verification_id,
    verification_expires_at = now() + interval '10 minutes' where email = p_email;
  return 'verified';
end $$;

create or replace function public.validate_email_otp(p_email text, p_verification_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.email_otp_challenges where email = p_email
    and verification_id = p_verification_id and verification_expires_at > now() and consumed_at is null);
$$;

create or replace function public.consume_email_otp(p_email text, p_verification_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update public.email_otp_challenges set consumed_at = now() where email = p_email
    and verification_id = p_verification_id and verification_expires_at > now() and consumed_at is null;
  return found;
end $$;

create or replace function public.release_failed_email_otp(p_email text, p_hash text)
returns void language sql security definer set search_path = public as $$
  delete from public.email_otp_challenges where email = p_email and otp_hash = p_hash and verification_id is null;
$$;

revoke execute on function public.request_email_otp(text, text, timestamptz),
  public.verify_email_otp(text, text, uuid), public.validate_email_otp(text, uuid),
  public.consume_email_otp(text, uuid), public.release_failed_email_otp(text, text) from public, anon, authenticated;
grant execute on function public.request_email_otp(text, text, timestamptz),
  public.verify_email_otp(text, text, uuid), public.validate_email_otp(text, uuid),
  public.consume_email_otp(text, uuid), public.release_failed_email_otp(text, text) to service_role;
notify pgrst, 'reload schema';
-- Claim capacity, save the appointment and issue its ticket in one transaction.
create or replace function public.create_clinic_booking(booking jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  requested public.appointments;
  saved public.appointments;
  ticket public.queue_tickets;
  slot public.appointment_slots;
  patient public.patient_medical_profiles;
  source_appointment public.appointments;
  recommended_follow_up_date date;
  fee numeric;
  deposit_percent numeric;
  number integer;
begin
  requested := jsonb_populate_record(null::public.appointments, booking);
  select * into patient from public.patient_medical_profiles
    where id = requested.patient_medical_profile_id and owner_profile_id = requested.owner_profile_id for share;
  if not found then raise exception 'Patient profile does not belong to appointment owner'; end if;
  if requested.follow_up_from_appointment_id is not null then
    select * into source_appointment from public.appointments
      where id=requested.follow_up_from_appointment_id for update;
    if not found or source_appointment.owner_profile_id <> patient.owner_profile_id
      or source_appointment.patient_medical_profile_id <> patient.id or source_appointment.status <> 'completed' then
      raise exception 'Follow-up source is not an eligible visit';
    end if;
    select follow_up_date into recommended_follow_up_date from public.appointment_clinical_notes
      where appointment_id=source_appointment.id;
    if recommended_follow_up_date is null then raise exception 'Follow-up source is not an eligible visit'; end if;
    if exists (select 1 from public.appointments follow_up
      where follow_up.follow_up_from_appointment_id=source_appointment.id and follow_up.status in ('pending','confirmed','completed')) then
      raise exception 'A follow-up appointment is already linked';
    end if;
  end if;
  select * into slot from public.claim_appointment_slot(requested.appointment_slot_id);
  if not found then raise exception 'Slot is unavailable' using errcode = 'P0001'; end if;
  if recommended_follow_up_date is not null and slot.slot_date < recommended_follow_up_date then
    raise exception 'Follow-up appointment must be on or after the recommended date';
  end if;
  -- The slot row remains locked until both appointment and ticket are committed.
  if exists (select 1 from public.appointments where appointment_slot_id = slot.id
    and patient_medical_profile_id = patient.id and status in ('pending', 'confirmed')) then
    raise exception 'Patient already booked this slot';
  end if;
  select coalesce(d.consultation_fee, c.consultation_fee) into fee from public.clinic_specialties c
    join public.doctors d on d.specialty_id = c.id
    where d.id = slot.doctor_id and d.is_active and d.clinic_owned and c.is_active and c.clinic_owned
      and requested.doctor_id = d.id and requested.specialty_id = c.id for share of c, d;
  if fee is null or fee < 0 or fee <> trunc(fee) then raise exception 'Consultation fee is not configured'; end if;
  if requested.final_amount is distinct from fee then raise exception 'Consultation fee changed'; end if;
  select case when profile->>'depositPercent' ~ '^[0-9]{1,3}$'
    then (profile->>'depositPercent')::numeric else 30 end into deposit_percent
    from public.clinic_profile where id=true;
  deposit_percent := coalesce(deposit_percent,30);
  if deposit_percent < 1 or deposit_percent > 100 then raise exception 'Deposit percentage is invalid'; end if;
  insert into public.appointments (
    owner_profile_id, patient_medical_profile_id, appointment_slot_id, appointment_type,
    doctor_id, specialty_id, appointment_date, appointment_time, appointment_start_time,
    appointment_end_time, follow_up_from_appointment_id, appointment_time_text, patient_name, patient_phone, reason, note,
    status, insurance_used, insurance_type, insurance_rate, original_amount, insurance_discount,
    final_amount, deposit_amount, payment_status, workplace_text, clinic_snapshot, doctor_name_text,
    specialty_text, demo_data_batch_id
  ) values (
    patient.owner_profile_id, patient.id, slot.id, 'doctor', requested.doctor_id, requested.specialty_id,
    slot.slot_date, slot.start_time, slot.start_time, slot.end_time, requested.follow_up_from_appointment_id, requested.appointment_time_text,
    patient.full_name, patient.phone, requested.reason, requested.note, case when fee=0 then 'confirmed' else 'pending' end,
    coalesce(requested.insurance_used,false), requested.insurance_type, 0, fee, 0, fee, ceil(fee*deposit_percent/100),
    case when fee = 0 then 'paid' else 'unpaid' end, requested.workplace_text, requested.clinic_snapshot,
    (select full_name from public.doctors where id = slot.doctor_id),
    (select name from public.clinic_specialties where id = requested.specialty_id), requested.demo_data_batch_id
  ) returning * into saved;
  number := public.allocate_queue_number();
  if number is null then raise exception 'Queue counter is not initialized'; end if;
  insert into public.queue_tickets (
    appointment_id, owner_profile_id, patient_medical_profile_id, ticket_code,
    appointment_code, patient_code, queue_number, current_number, status, demo_data_batch_id
  ) values (
    saved.id, patient.owner_profile_id, patient.id, 'MHQ' || lpad(number::text, greatest(4,length(number::text)), '0'),
    'MHA' || to_char(now() at time zone 'Asia/Ho_Chi_Minh','YYMMDD') || '-' || number::text,
    'MHP-' || upper(substr(replace(patient.id::text,'-',''),1,12)), number, 0, 'waiting', saved.demo_data_batch_id
  ) returning * into ticket;
  return jsonb_build_object('appointment',to_jsonb(saved),'ticket',to_jsonb(ticket));
end $$;
revoke execute on function public.create_clinic_booking(jsonb) from public, anon, authenticated;
grant execute on function public.create_clinic_booking(jsonb) to service_role;
notify pgrst, 'reload schema';
-- Clinic visit workflow (mirrors 202610010001_clinic_visit_workflow.sql).
alter table public.appointments
  add column if not exists checked_in_at timestamptz,
  add column if not exists checked_in_by uuid references public.app_users(id),
  add column if not exists full_payment_confirmed_at timestamptz,
  add column if not exists full_payment_confirmed_by uuid references public.app_users(id),
  add column if not exists delay_minutes integer not null default 0 check (delay_minutes between 0 and 240),
  add column if not exists delay_note text,
  add column if not exists clinician_absent boolean not null default false,
  add column if not exists absence_source text check (absence_source in ('manual','schedule'));

create table if not exists public.appointment_clinical_notes (
  appointment_id uuid primary key references public.appointments(id) on delete cascade,
  clinician_name text not null check (char_length(trim(clinician_name)) between 2 and 120),
  summary text not null check (char_length(trim(summary)) between 10 and 4000),
  diagnosis text not null check (char_length(trim(diagnosis)) between 2 and 2000),
  care_plan text not null check (char_length(trim(care_plan)) between 10 and 4000),
  follow_up text,
  follow_up_date date,
  follow_up_purpose text,
  follow_up_instructions text,
  allergies_reviewed boolean not null default false,
  entered_by uuid not null references public.app_users(id),
  entered_at timestamptz not null default now()
);
alter table public.appointment_clinical_notes
  add column if not exists follow_up_date date,
  add column if not exists follow_up_purpose text,
  add column if not exists follow_up_instructions text;
alter table public.appointment_clinical_notes enable row level security;
revoke all on public.appointment_clinical_notes from public, anon, authenticated;
grant all on public.appointment_clinical_notes to service_role;

create table if not exists public.clinical_note_addenda (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  entered_by uuid not null references public.app_users(id),
  author_name text not null check (char_length(trim(author_name)) between 2 and 120),
  content text not null check (char_length(trim(content)) between 10 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists clinical_note_addenda_appointment_created_idx on public.clinical_note_addenda(appointment_id,created_at);
alter table public.clinical_note_addenda enable row level security;
revoke all on public.clinical_note_addenda from public, anon, authenticated;
grant all on public.clinical_note_addenda to service_role;

create table if not exists public.clinical_encounters (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  stage integer not null check (stage between 1 and 6),
  specialty_id uuid not null references public.clinic_specialties(id),
  doctor_id uuid not null references public.doctors(id),
  referred_slot_id uuid references public.appointment_slots(id) on delete set null,
  referral_checked_in_at timestamptz,
  referral_checked_in_by uuid references public.app_users(id),
  status text not null default 'waiting' check (status in ('waiting','in_progress','completed')),
  accepted_by uuid references public.app_users(id),
  accepted_at timestamptz,
  symptoms text,
  provisional_diagnosis text,
  completed_by uuid references public.app_users(id),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (appointment_id, stage)
);
alter table public.clinical_encounters add column if not exists accepted_by uuid references public.app_users(id);
alter table public.clinical_encounters add column if not exists accepted_at timestamptz;
alter table public.clinical_encounters add column if not exists referral_checked_in_at timestamptz;
alter table public.clinical_encounters add column if not exists referral_checked_in_by uuid references public.app_users(id);
alter table public.clinical_encounters add column if not exists referral_discussed_at timestamptz;
alter table public.clinical_encounters add column if not exists referral_reason text
  check (referral_reason is null or (char_length(trim(referral_reason)) between 1 and 500 and referral_discussed_at is not null));
alter table public.clinical_encounters drop constraint if exists clinical_encounters_referral_checkin_pair_check;
alter table public.clinical_encounters add constraint clinical_encounters_referral_checkin_pair_check
  check ((referral_checked_in_at is null) = (referral_checked_in_by is null));
alter table public.clinical_encounters drop constraint if exists clinical_encounters_status_check;
alter table public.clinical_encounters add constraint clinical_encounters_status_check check (status in ('waiting','in_progress','completed'));
create index if not exists clinical_encounters_doctor_waiting_idx on public.clinical_encounters(doctor_id,status);
create index if not exists clinical_encounters_referral_slot_idx on public.clinical_encounters(referred_slot_id) where referred_slot_id is not null;
alter table public.clinical_encounters enable row level security;
revoke all on public.clinical_encounters from public, anon, authenticated;
grant all on public.clinical_encounters to service_role;

create table if not exists public.prescription_items (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  medicine_name text not null check (char_length(trim(medicine_name)) between 2 and 200),
  dosage text not null check (char_length(trim(dosage)) between 2 and 200),
  frequency text not null check (char_length(trim(frequency)) between 2 and 200),
  duration text not null check (char_length(trim(duration)) between 2 and 200),
  route text check (route is null or char_length(trim(route)) between 2 and 120),
  quantity integer not null check (quantity between 1 and 1000),
  entered_by uuid not null references public.app_users(id),
  created_at timestamptz not null default now()
);
alter table public.prescription_items enable row level security;
revoke all on public.prescription_items from public, anon, authenticated;
grant all on public.prescription_items to service_role;

create table if not exists public.clinical_material_usage (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  material_name text not null check (char_length(trim(material_name)) between 2 and 200),
  quantity integer not null check (quantity between 1 and 10000),
  entered_by uuid not null references public.app_users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.doctor_clinical_catalog (
  id uuid primary key default gen_random_uuid(),
  item_type text not null check (item_type in ('medicine','material')),
  scope_type text not null check (scope_type in ('doctor','specialty')),
  doctor_id uuid references public.doctors(id) on delete cascade,
  specialty_id uuid references public.clinic_specialties(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 2 and 200),
  active_ingredient text check (active_ingredient is null or char_length(active_ingredient) <= 300),
  strength text check (strength is null or char_length(strength) <= 120),
  dosage_form text check (dosage_form is null or char_length(dosage_form) <= 120),
  route text check (route is null or char_length(route) <= 120),
  reference_code text check (reference_code is null or char_length(reference_code) <= 160),
  reference_source text check (reference_source is null or char_length(reference_source) <= 300),
  is_active boolean not null default true,
  created_by uuid not null references public.app_users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((scope_type = 'doctor' and doctor_id is not null and specialty_id is null)
      or (scope_type = 'specialty' and doctor_id is null and specialty_id is not null))
);
create unique index if not exists doctor_clinical_catalog_doctor_unique_idx
  on public.doctor_clinical_catalog(doctor_id,item_type,lower(name),lower(coalesce(strength,''))) where doctor_id is not null;
create unique index if not exists doctor_clinical_catalog_specialty_unique_idx
  on public.doctor_clinical_catalog(specialty_id,item_type,lower(name),lower(coalesce(strength,''))) where specialty_id is not null;
create index if not exists doctor_clinical_catalog_scope_idx
  on public.doctor_clinical_catalog(item_type,specialty_id,doctor_id,is_active,name);
drop trigger if exists set_doctor_clinical_catalog_updated_at on public.doctor_clinical_catalog;
create trigger set_doctor_clinical_catalog_updated_at before update on public.doctor_clinical_catalog
  for each row execute function public.set_updated_at();
alter table public.doctor_clinical_catalog enable row level security;
revoke all on public.doctor_clinical_catalog from public, anon, authenticated;
grant all on public.doctor_clinical_catalog to service_role;
alter table public.prescription_items
  add column if not exists medicine_catalog_item_id uuid references public.doctor_clinical_catalog(id) on delete set null,
  add column if not exists active_ingredient text,
  add column if not exists strength text,
  add column if not exists dosage_form text,
  add column if not exists reference_code text;
alter table public.prescription_items drop constraint if exists prescription_items_catalog_details_check;
alter table public.prescription_items add constraint prescription_items_catalog_details_check
  check ((active_ingredient is null or char_length(active_ingredient) <= 300)
    and (strength is null or char_length(strength) <= 120)
    and (dosage_form is null or char_length(dosage_form) <= 120)
    and (reference_code is null or char_length(reference_code) <= 160));
alter table public.clinical_material_usage enable row level security;
revoke all on public.clinical_material_usage from public, anon, authenticated;
grant all on public.clinical_material_usage to service_role;

create table if not exists public.appointment_email_outbox (
  id bigint generated always as identity primary key,
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  kind text not null check (kind in ('confirmed','reminder','cancelled','no_show','doctor_delay','doctor_absent','doctor_available','rescheduled','completed')),
  due_at timestamptz not null default now(),
  claimed_until timestamptz,
  sent_at timestamptz,
  attempts integer not null default 0,
  last_error text,
  unique (appointment_id,kind)
);
create index if not exists appointment_email_outbox_due_idx on public.appointment_email_outbox(due_at) where sent_at is null;
alter table public.appointment_email_outbox enable row level security;
revoke all on public.appointment_email_outbox from public, anon, authenticated;
grant all on public.appointment_email_outbox to service_role;

create or replace function public.enqueue_appointment_email()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'confirmed' and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    insert into public.appointment_email_outbox(appointment_id,kind) values (new.id,'confirmed') on conflict do nothing;
    insert into public.appointment_email_outbox(appointment_id,kind,due_at)
      values (new.id,'reminder',greatest(now(), (new.appointment_date + coalesce(new.appointment_time,'00:00'::time)) at time zone 'Asia/Ho_Chi_Minh' - interval '24 hours')) on conflict do nothing;
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status in ('cancelled','no_show','completed') then
      update public.appointment_email_outbox set sent_at=now(),claimed_until=null,last_error='skipped: appointment closed'
        where appointment_id=new.id and kind='reminder' and sent_at is null;
      insert into public.appointment_email_outbox(appointment_id,kind) values (new.id,new.status) on conflict do nothing;
    end if;
  end if;
  if tg_op = 'UPDATE' and new.delay_minutes is distinct from old.delay_minutes and new.delay_minutes > 0 then
    insert into public.appointment_email_outbox(appointment_id,kind) values (new.id,'doctor_delay')
      on conflict (appointment_id,kind) do update set due_at=now(), sent_at=null, claimed_until=null;
  end if;
  if tg_op = 'UPDATE' and new.clinician_absent and not old.clinician_absent then
    insert into public.appointment_email_outbox(appointment_id,kind) values (new.id,'doctor_absent') on conflict do nothing;
  end if;
  return new;
end $$;
drop trigger if exists enqueue_appointment_email on public.appointments;
create trigger enqueue_appointment_email after insert or update of status,delay_minutes,clinician_absent on public.appointments
for each row execute function public.enqueue_appointment_email();

insert into public.appointment_email_outbox(appointment_id,kind,due_at)
select id,'reminder',greatest(now(), (appointment_date + coalesce(appointment_time,'00:00'::time)) at time zone 'Asia/Ho_Chi_Minh' - interval '24 hours')
from public.appointments where status in ('pending','confirmed') and appointment_date >= (now() at time zone 'Asia/Ho_Chi_Minh')::date
on conflict do nothing;

create or replace function public.claim_appointment_emails(batch_size integer default 10)
returns setof public.appointment_email_outbox language sql security definer set search_path = public as $$
  update public.appointment_email_outbox o set claimed_until=now()+interval '5 minutes', attempts=o.attempts+1
  where o.id in (
    select e.id from public.appointment_email_outbox e join public.appointments a on a.id=e.appointment_id
    where e.sent_at is null and e.due_at<=now() and (e.claimed_until is null or e.claimed_until<now())
      and e.attempts<6 and (e.kind<>'reminder' or (a.status='confirmed' and not a.clinician_absent
        and (a.appointment_date+coalesce(a.appointment_time,'00:00'::time)) at time zone 'Asia/Ho_Chi_Minh'>now()))
    order by e.due_at limit least(greatest(batch_size,1),20) for update of e skip locked
  ) returning o.*;
$$;
revoke execute on function public.claim_appointment_emails(integer) from public, anon, authenticated;
grant execute on function public.claim_appointment_emails(integer) to service_role;

alter table public.appointments drop constraint if exists appointments_full_payment_confirmation_pair_check;
alter table public.appointments add constraint appointments_full_payment_confirmation_pair_check
  check ((full_payment_confirmed_at is null) = (full_payment_confirmed_by is null));

create or replace function public.normalize_clinic_phone(phone_value text)
returns text language plpgsql immutable parallel safe set search_path = public as $$
declare digits text := regexp_replace(coalesce(phone_value,''), '[^0-9]', '', 'g');
begin
  if length(digits) = 11 and left(digits,2) = '84' then digits := '0' || substr(digits,3); end if;
  return digits;
end $$;
revoke execute on function public.normalize_clinic_phone(text) from public, anon, authenticated;
grant execute on function public.normalize_clinic_phone(text) to service_role;

create or replace function public.clinic_counter_payment_summary(appointment_ids_value uuid[])
returns table(appointment_id uuid, amount_paid numeric, amount_due numeric)
language sql stable security definer set search_path = public as $$
  select a.id,
    greatest(coalesce(paid.amount_paid,0),
      case when a.payment_status = 'paid' then least(a.deposit_amount,a.final_amount) else 0 end)::numeric(12,2),
    greatest(a.final_amount - greatest(coalesce(paid.amount_paid,0),
      case when a.payment_status = 'paid' then least(a.deposit_amount,a.final_amount) else 0 end),0)::numeric(12,2)
  from public.appointments a
  left join lateral (
    select coalesce(sum(p.amount),0) as amount_paid from public.payments p
    where p.appointment_id = a.id and p.status = 'paid'
  ) paid on true
  where a.id = any(coalesce(appointment_ids_value,'{}'::uuid[]));
$$;
revoke execute on function public.clinic_counter_payment_summary(uuid[]) from public, anon, authenticated;
grant execute on function public.clinic_counter_payment_summary(uuid[]) to service_role;

create or replace function public.settle_clinic_appointment_at_counter(
  appointment_id_value uuid, actor_id_value uuid, amount_received_value numeric, confirm_full_payment_value boolean
) returns setof public.appointments language plpgsql security definer set search_path = public as $$
declare a public.appointments; actor public.app_users; paid_amount numeric; amount_due numeric; pending_payment_exists boolean;
begin
  select * into a from public.appointments where id=appointment_id_value for update;
  if not found then return; end if;
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role not in ('staff','admin') then raise exception 'Only reception staff can confirm payment'; end if;
  if confirm_full_payment_value is not true then raise exception 'Counter must explicitly confirm full payment'; end if;
  if a.status not in ('pending','confirmed') or a.clinician_absent then raise exception 'Appointment is not open for counter check-in'; end if;
  if a.payment_status in ('pending','refunded') then raise exception 'Payment review is required before counter settlement'; end if;
  select exists(select 1 from public.payments p where p.appointment_id=a.id and p.status in ('pending','refunded')) into pending_payment_exists;
  if pending_payment_exists then raise exception 'Payment review is required before counter settlement'; end if;
  select coalesce(sum(p.amount),0) into paid_amount from public.payments p
    where p.appointment_id=a.id and p.status='paid';
  if a.payment_status='paid' then paid_amount := greatest(paid_amount,least(a.deposit_amount,a.final_amount)); end if;
  if paid_amount > a.final_amount then raise exception 'Recorded payments exceed consultation fee'; end if;
  amount_due := round(a.final_amount-paid_amount,2);
  if amount_received_value is null or round(amount_received_value,2) <> amount_due then
    raise exception 'Outstanding amount does not match the consultation balance';
  end if;
  if amount_due > 0 then
    insert into public.payments(appointment_id,owner_profile_id,amount,currency,method,provider,status,transaction_code,receipt_number,raw_payload,paid_at)
      values(a.id,a.owner_profile_id,amount_due,'VND','cash','counter','paid',
        'COUNTER-FULL-' || replace(gen_random_uuid()::text,'-',''),
        'MH-COUNTER-' || replace(gen_random_uuid()::text,'-',''),
        jsonb_build_object('purpose','full_visit_balance','full_amount',a.final_amount,'amount_received',amount_due,
          'payment_status_before',a.payment_status,'received_by',actor_id_value),now());
  end if;
  update public.appointments set payment_status='paid',
    full_payment_confirmed_at=coalesce(full_payment_confirmed_at,now()),
    full_payment_confirmed_by=coalesce(full_payment_confirmed_by,actor_id_value),
    status=case when status='pending' then 'confirmed' else status end, updated_at=now()
    where id=a.id returning * into a;
  return next a;
end $$;
revoke execute on function public.settle_clinic_appointment_at_counter(uuid,uuid,numeric,boolean) from public, anon, authenticated;
revoke execute on function public.settle_clinic_appointment_at_counter(uuid,uuid,numeric,boolean) from service_role;

drop function if exists public.check_in_clinic_appointment(uuid,text,date,uuid);
create or replace function public.check_in_clinic_appointment(
  appointment_id_value uuid, patient_name_value text, phone_value text, actor_id_value uuid,
  amount_received_value numeric, confirm_full_payment_value boolean
) returns setof public.appointments language plpgsql security definer set search_path = public as $$
declare a public.appointments; p public.patient_medical_profiles; head_doctor_id uuid; actor public.app_users;
begin
  select * into a from public.appointments where id=appointment_id_value for update;
  if not found then return; end if;
  if a.status not in ('pending','confirmed') or a.clinician_absent then raise exception 'Appointment is not open for counter check-in'; end if;
  if a.appointment_date <> (now() at time zone 'Asia/Ho_Chi_Minh')::date then raise exception 'Check-in is only available on appointment day'; end if;
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role not in ('staff','admin') then raise exception 'Only reception staff can check in an appointment'; end if;
  select * into p from public.patient_medical_profiles where id=a.patient_medical_profile_id;
  if not found or lower(trim(p.full_name))<>lower(trim(patient_name_value))
    or public.normalize_clinic_phone(p.phone) is distinct from public.normalize_clinic_phone(phone_value) then
    raise exception 'Patient identity does not match';
  end if;
  if a.checked_in_at is not null and a.full_payment_confirmed_at is not null then return next a; return; end if;
  if a.checked_in_at is null then
    select d.id into head_doctor_id
      from public.doctors d join public.app_users u on u.doctor_id=d.id
      where d.specialty_id=a.specialty_id and d.is_active and d.clinic_owned
        and u.role='head' and u.status='active'
      order by u.created_at,d.id limit 1;
    if head_doctor_id is null then raise exception 'No active department head is configured for this specialty'; end if;
  end if;
  select * into a from public.settle_clinic_appointment_at_counter(
    appointment_id_value,actor_id_value,amount_received_value,confirm_full_payment_value);
  if a.id is null then return; end if;
  if a.checked_in_at is null then
    update public.appointments set checked_in_at=now(),checked_in_by=actor_id_value where id=a.id returning * into a;
    insert into public.clinical_encounters(appointment_id,stage,specialty_id,doctor_id,demo_data_batch_id)
      values(a.id,1,a.specialty_id,head_doctor_id,a.demo_data_batch_id) on conflict (appointment_id,stage) do nothing;
  end if;
  return next a;
end $$;
revoke execute on function public.check_in_clinic_appointment(uuid,text,text,uuid,numeric,boolean) from public, anon, authenticated;
grant execute on function public.check_in_clinic_appointment(uuid,text,text,uuid,numeric,boolean) to service_role;

drop function if exists public.check_in_clinic_referral(uuid,text,date,uuid);
create or replace function public.check_in_clinic_referral(
  encounter_id_value uuid, patient_name_value text, phone_value text, actor_id_value uuid,
  amount_received_value numeric, confirm_full_payment_value boolean
) returns setof public.clinical_encounters
language plpgsql security definer set search_path = public as $$
declare e public.clinical_encounters; a public.appointments; p public.patient_medical_profiles;
  slot_row public.appointment_slots; actor public.app_users;
begin
  select * into e from public.clinical_encounters where id=encounter_id_value for update;
  if not found or e.referred_slot_id is null or e.status<>'waiting' then raise exception 'A waiting referred examination was not found'; end if;
  select * into a from public.appointments where id=e.appointment_id for update;
  select * into slot_row from public.appointment_slots where id=e.referred_slot_id;
  if not found or not slot_row.is_active or slot_row.doctor_id<>e.doctor_id or slot_row.specialty_id<>e.specialty_id
    then raise exception 'The referred appointment is no longer available'; end if;
  if slot_row.slot_date<=a.appointment_date then raise exception 'Same-day referrals use the existing appointment check-in'; end if;
  if slot_row.slot_date<>(now() at time zone 'Asia/Ho_Chi_Minh')::date
    then raise exception 'Referral check-in is only available on the scheduled day'; end if;
  if a.status<>'confirmed' or a.checked_in_at is null or a.clinician_absent
    then raise exception 'The original visit must be checked in and active'; end if;
  select * into p from public.patient_medical_profiles where id=a.patient_medical_profile_id;
  if not found or lower(trim(p.full_name))<>lower(trim(patient_name_value))
    or public.normalize_clinic_phone(p.phone) is distinct from public.normalize_clinic_phone(phone_value)
    then raise exception 'Patient identity does not match'; end if;
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role not in ('staff','admin') then raise exception 'Only clinic staff can check in a referred visit'; end if;
  select * into a from public.settle_clinic_appointment_at_counter(
    a.id,actor_id_value,amount_received_value,confirm_full_payment_value);
  if e.referral_checked_in_at is not null then return next e; return; end if;
  update public.clinical_encounters set referral_checked_in_at=now(),referral_checked_in_by=actor_id_value
    where id=e.id returning * into e;
  return next e;
end $$;
revoke execute on function public.check_in_clinic_referral(uuid,text,text,uuid,numeric,boolean) from public, anon, authenticated;
grant execute on function public.check_in_clinic_referral(uuid,text,text,uuid,numeric,boolean) to service_role;

notify pgrst, 'reload schema';

-- Clinic visit actions (mirrors 202610010002_visit_actions.sql).
create or replace function public.transition_clinic_appointment(
  appointment_id_value uuid, doctor_id_value uuid, owner_id_value uuid, status_value text
) returns setof public.appointments language plpgsql security definer set search_path = public as $$
declare a public.appointments;
begin
  if status_value is null or status_value not in ('confirmed','cancelled','completed','no_show') then raise exception 'Invalid appointment status'; end if;
  select * into a from public.appointments where id=appointment_id_value
    and (doctor_id_value is null or doctor_id=doctor_id_value)
    and (owner_id_value is null or owner_profile_id=owner_id_value) for update;
  if not found then return; end if;
  if a.status=status_value then return next a; return; end if;
  if a.status in ('cancelled','completed','no_show') then raise exception 'Appointment is already closed'; end if;
  if status_value='confirmed' and a.deposit_amount>0 and a.payment_status<>'paid' then
    raise exception 'Deposit must be paid before confirmation';
  end if;
  if status_value='completed' then
    if a.checked_in_at is null then raise exception 'Patient must check in first'; end if;
    if not exists(select 1 from public.appointment_clinical_notes where appointment_id=a.id) then raise exception 'Visit result is required'; end if;
    if ((a.appointment_date+coalesce(a.appointment_time,'00:00'::time)) at time zone 'Asia/Ho_Chi_Minh')>now() then
      raise exception 'Appointment has not started';
    end if;
  end if;
  if status_value='no_show' then
    if a.checked_in_at is not null then raise exception 'Checked-in patient cannot be marked absent'; end if;
    if a.clinician_absent then raise exception 'Doctor absence must be resolved first'; end if;
    if ((a.appointment_date+coalesce(a.appointment_time,'00:00'::time)) at time zone 'Asia/Ho_Chi_Minh') + make_interval(mins => 15 + a.delay_minutes) > now() then
      raise exception 'Wait 15 minutes after the scheduled time';
    end if;
  end if;
  update public.appointments set status=status_value where id=a.id returning * into a;
  update public.queue_tickets set status=case status_value when 'completed' then 'done' when 'cancelled' then 'cancelled' when 'no_show' then 'cancelled' else 'waiting' end where appointment_id=a.id;
  if status_value='cancelled' and a.appointment_slot_id is not null then perform public.release_appointment_slot(a.appointment_slot_id); end if;
  return next a;
end $$;
revoke execute on function public.transition_clinic_appointment(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.transition_clinic_appointment(uuid,uuid,uuid,text) to service_role;

-- Patient self-cancellation must not release a paid, in-flight, checked-in, or started visit.
create or replace function public.cancel_clinic_patient_appointment(appointment_id_value uuid, owner_id_value uuid)
returns setof public.appointments language plpgsql security definer set search_path = public as $$
declare a public.appointments;
begin
  select * into a from public.appointments
    where id = appointment_id_value and owner_profile_id = owner_id_value for update;
  if not found then return; end if;
  if a.status in ('cancelled','completed','no_show') then raise exception 'Appointment is already closed'; end if;
  if a.checked_in_at is not null then raise exception 'Checked-in appointment cannot be cancelled'; end if;
  if a.payment_status in ('paid','refunded') then raise exception 'Paid appointment requires clinic cancellation'; end if;
  if a.payment_status = 'pending' then raise exception 'Payment is being processed'; end if;
  if ((a.appointment_date + coalesce(a.appointment_time, '00:00'::time)) at time zone 'Asia/Ho_Chi_Minh') <= now() then
    raise exception 'Appointment has started';
  end if;
  return query select * from public.transition_clinic_appointment(a.id, null, a.owner_profile_id, 'cancelled');
end $$;
revoke execute on function public.cancel_clinic_patient_appointment(uuid,uuid) from public, anon, authenticated;
grant execute on function public.cancel_clinic_patient_appointment(uuid,uuid) to service_role;

create or replace function public.complete_clinic_visit(appointment_id_value uuid, clinician_name_value text,
  summary_value text, diagnosis_value text, care_plan_value text, follow_up_value text, actor_id_value uuid)
returns setof public.appointments language plpgsql security definer set search_path = public as $$
declare a public.appointments;
begin
  select * into a from public.appointments where id=appointment_id_value for update;
  if not found then return; end if;
  if a.status not in ('pending','confirmed') or a.checked_in_at is null or a.clinician_absent then
    raise exception 'Appointment is not ready for completion';
  end if;
  if a.appointment_date <> (now() at time zone 'Asia/Ho_Chi_Minh')::date then raise exception 'Visit must be completed on appointment day'; end if;
  if not exists(select 1 from public.doctors d where d.id=a.doctor_id and lower(trim(d.full_name))=lower(trim(clinician_name_value))) then
    raise exception 'Clinician must match the assigned doctor';
  end if;
  insert into public.appointment_clinical_notes(appointment_id,clinician_name,summary,diagnosis,care_plan,follow_up,entered_by)
    values(a.id,clinician_name_value,summary_value,diagnosis_value,care_plan_value,follow_up_value,actor_id_value);
  return query select * from public.transition_clinic_appointment(a.id,null,null,'completed');
end $$;
revoke execute on function public.complete_clinic_visit(uuid,text,text,text,text,text,uuid) from public, anon, authenticated;
grant execute on function public.complete_clinic_visit(uuid,text,text,text,text,text,uuid) to service_role;

notify pgrst, 'reload schema';

-- Doctor absence handling.
alter table public.appointment_email_outbox drop constraint if exists appointment_email_outbox_kind_check;
alter table public.appointment_email_outbox add constraint appointment_email_outbox_kind_check
  check (kind in ('confirmed','reminder','cancelled','no_show','doctor_delay','doctor_absent','doctor_available','rescheduled','completed'));

create or replace function public.enqueue_appointment_email()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'confirmed' and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    insert into public.appointment_email_outbox(appointment_id,kind) values (new.id,'confirmed') on conflict do nothing;
    insert into public.appointment_email_outbox(appointment_id,kind,due_at)
      values (new.id,'reminder',greatest(now(), (new.appointment_date + coalesce(new.appointment_time,'00:00'::time)) at time zone 'Asia/Ho_Chi_Minh' - interval '24 hours')) on conflict do nothing;
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status in ('cancelled','no_show','completed') then
      update public.appointment_email_outbox set sent_at=now(),claimed_until=null,last_error='skipped: appointment closed'
        where appointment_id=new.id and kind='reminder' and sent_at is null;
      insert into public.appointment_email_outbox(appointment_id,kind) values (new.id,new.status) on conflict do nothing;
    end if;
  end if;
  if tg_op = 'UPDATE' and new.delay_minutes is distinct from old.delay_minutes and new.delay_minutes > 0 then
    insert into public.appointment_email_outbox(appointment_id,kind) values (new.id,'doctor_delay')
      on conflict (appointment_id,kind) do update set due_at=now(), sent_at=null, claimed_until=null;
  end if;
  if tg_op = 'UPDATE' and new.clinician_absent is distinct from old.clinician_absent
    and new.appointment_slot_id is not distinct from old.appointment_slot_id then
    insert into public.appointment_email_outbox(appointment_id,kind)
      values (new.id,case when new.clinician_absent then 'doctor_absent' else 'doctor_available' end)
      on conflict (appointment_id,kind) do update set due_at=now(), sent_at=null, claimed_until=null;
  end if;
  return new;
end $$;

create or replace function public.set_clinic_doctor_absence(doctor_id_value uuid, enabled_value boolean,
  start_date_value date, end_date_value date, reason_value text)
returns setof public.doctors language plpgsql security definer set search_path = public as $$
declare d public.doctors;
begin
  select * into d from public.doctors where id=doctor_id_value and clinic_owned for update;
  if not found then return; end if;
  if enabled_value and (start_date_value is null or end_date_value is null or end_date_value<start_date_value) then
    raise exception 'Invalid absence dates';
  end if;
  if d.unavailable_from is not null then
    update public.appointments set clinician_absent=false,absence_source=null where doctor_id=d.id
      and appointment_date between d.unavailable_from and d.unavailable_to and status in ('pending','confirmed')
      and absence_source='schedule' and (not enabled_value or appointment_date not between start_date_value and end_date_value);
  end if;
  update public.doctors set unavailable_from=case when enabled_value then start_date_value else null end,
    unavailable_to=case when enabled_value then end_date_value else null end,
    unavailable_note=case when enabled_value then coalesce(reason_value,'') else '' end
    where id=d.id returning * into d;
  if enabled_value then
    update public.appointments set clinician_absent=true,absence_source='schedule',delay_minutes=0,
      delay_note='Bác sĩ vắng mặt; phòng khám sẽ liên hệ để đổi lịch hoặc hủy.'
      where doctor_id=d.id and appointment_date between start_date_value and end_date_value
        and status in ('pending','confirmed') and not clinician_absent;
  end if;
  return next d;
end $$;
revoke execute on function public.set_clinic_doctor_absence(uuid,boolean,date,date,text) from public, anon, authenticated;
grant execute on function public.set_clinic_doctor_absence(uuid,boolean,date,date,text) to service_role;

notify pgrst, 'reload schema';

-- Booking/absence lock (mirrors 202610010004_absence_booking_lock.sql).
-- Serialize doctor absence changes with booking before claiming a slot.
create or replace function public.claim_appointment_slot(slot_id uuid)
returns setof public.appointment_slots language plpgsql security definer set search_path = public as $$
begin
  perform 1 from public.doctors d join public.appointment_slots s on s.doctor_id=d.id
    where s.id=slot_id and d.is_active and d.clinic_owned
      and (d.unavailable_from is null or s.slot_date not between d.unavailable_from and d.unavailable_to)
    for share of d;
  if not found then return; end if;
  return query update public.appointment_slots s set booked_count=s.booked_count+1
    where s.id=slot_id and s.is_active and s.booked_count<s.capacity
      and (s.slot_date+s.start_time)>(now() at time zone 'Asia/Ho_Chi_Minh')
    returning s.*;
end $$;
revoke execute on function public.claim_appointment_slot(uuid) from public, anon, authenticated;
grant execute on function public.claim_appointment_slot(uuid) to service_role;
notify pgrst, 'reload schema';

-- Appointment rescheduling (mirrors 202610010005_reschedule.sql).
alter table public.appointments add column if not exists rescheduled_at timestamptz;
alter table public.appointment_email_outbox drop constraint if exists appointment_email_outbox_kind_check;
alter table public.appointment_email_outbox add constraint appointment_email_outbox_kind_check
  check (kind in ('confirmed','reminder','cancelled','no_show','doctor_delay','doctor_absent','doctor_available','rescheduled','completed'));

create or replace function public.enqueue_appointment_reschedule_email()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.appointment_email_outbox(appointment_id,kind) values(new.id,'rescheduled')
    on conflict (appointment_id,kind) do update set due_at=now(),sent_at=null,claimed_until=null;
  update public.appointment_email_outbox set due_at=greatest(now(),
    (new.appointment_date+coalesce(new.appointment_time,'00:00'::time)) at time zone 'Asia/Ho_Chi_Minh' - interval '24 hours'),
    sent_at=null,claimed_until=null,last_error=null
    where appointment_id=new.id and kind='reminder';
  return new;
end $$;
drop trigger if exists enqueue_appointment_reschedule_email on public.appointments;
create trigger enqueue_appointment_reschedule_email after update of appointment_slot_id on public.appointments
for each row when (old.appointment_slot_id is distinct from new.appointment_slot_id)
execute function public.enqueue_appointment_reschedule_email();

create or replace function public.reschedule_clinic_appointment(appointment_id_value uuid, new_slot_id_value uuid)
returns setof public.appointments language plpgsql security definer set search_path = public as $$
declare a public.appointments; slot public.appointment_slots; d public.doctors; old_slot_id uuid; recommended_follow_up_date date;
begin
  select * into a from public.appointments where id=appointment_id_value;
  if not found then return; end if;
  if a.status not in ('pending','confirmed') or a.checked_in_at is not null then raise exception 'Appointment cannot be rescheduled'; end if;
  if a.appointment_slot_id=new_slot_id_value then return next a; return; end if;
  -- Claim first: the doctor row is locked before the appointment row, matching absence updates.
  select * into slot from public.claim_appointment_slot(new_slot_id_value);
  if not found then raise exception 'New slot is unavailable'; end if;
  select * into a from public.appointments where id=appointment_id_value for update;
  if a.status not in ('pending','confirmed') or a.checked_in_at is not null then raise exception 'Appointment cannot be rescheduled'; end if;
  select * into d from public.doctors where id=slot.doctor_id;
  if not found or d.specialty_id<>a.specialty_id or (slot.specialty_id is not null and slot.specialty_id<>a.specialty_id) then
    raise exception 'New doctor must have the same specialty';
  end if;
  if a.follow_up_from_appointment_id is not null then
    select follow_up_date into recommended_follow_up_date from public.appointment_clinical_notes
      where appointment_id=a.follow_up_from_appointment_id;
    if recommended_follow_up_date is null or slot.slot_date < recommended_follow_up_date then
      raise exception 'Follow-up appointment must be on or after the recommended date';
    end if;
  end if;
  old_slot_id := a.appointment_slot_id;
  update public.appointments set appointment_slot_id=slot.id,doctor_id=d.id,
    appointment_date=slot.slot_date,appointment_time=slot.start_time,
    appointment_start_time=slot.start_time,appointment_end_time=slot.end_time,
    appointment_time_text=left(slot.start_time::text,5)||'-'||left(slot.end_time::text,5),
    doctor_name_text=d.full_name,clinician_absent=false,absence_source=null,delay_minutes=0,delay_note=null,rescheduled_at=now()
    where id=a.id returning * into a;
  if old_slot_id is not null then perform public.release_appointment_slot(old_slot_id); end if;
  return next a;
end $$;
revoke execute on function public.reschedule_clinic_appointment(uuid,uuid) from public, anon, authenticated;
grant execute on function public.reschedule_clinic_appointment(uuid,uuid) to service_role;

notify pgrst, 'reload schema';

-- Doctor accounts are part of the canonical schema.
-- The seed adds doctor profiles only. Firebase UIDs and passwords are provisioned
-- separately by backend/scripts/provision_virtual_doctors.js after this schema and seed.
alter table public.app_users add column if not exists doctor_id uuid unique references public.doctors(id) on delete restrict;
alter table public.app_users drop constraint if exists app_users_doctor_role_check;
alter table public.app_users add constraint app_users_doctor_role_check
  check ((role in ('doctor','head')) = (doctor_id is not null));

create or replace function public.validate_clinic_staff_role()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.role = old.role then return new; end if;
  if new.role::text not in ('patient', 'staff', 'doctor', 'head', 'admin') then raise exception 'Unsupported account role'; end if;
  return new;
end $$;

create or replace function public.complete_clinic_visit(appointment_id_value uuid, clinician_name_value text,
  summary_value text, diagnosis_value text, care_plan_value text, follow_up_value text, actor_id_value uuid)
returns setof public.appointments language plpgsql security definer set search_path = public as $$
declare a public.appointments; actor public.app_users;
begin
  select * into a from public.appointments where id=appointment_id_value for update;
  if not found then return; end if;
  select * into actor from public.app_users where id=actor_id_value;
  if not found or actor.role not in ('doctor','head') or actor.status <> 'active' or actor.doctor_id is distinct from a.doctor_id then
    raise exception 'Only the assigned doctor can complete this visit';
  end if;
  if a.status not in ('pending','confirmed') or a.checked_in_at is null or a.clinician_absent then
    raise exception 'Appointment is not ready for completion';
  end if;
  if a.appointment_date <> (now() at time zone 'Asia/Ho_Chi_Minh')::date then raise exception 'Visit must be completed on appointment day'; end if;
  if not exists(select 1 from public.doctors d where d.id=a.doctor_id and lower(trim(d.full_name))=lower(trim(clinician_name_value))) then
    raise exception 'Clinician must match the assigned doctor';
  end if;
  insert into public.appointment_clinical_notes(appointment_id,clinician_name,summary,diagnosis,care_plan,follow_up,entered_by)
    values(a.id,clinician_name_value,summary_value,diagnosis_value,care_plan_value,follow_up_value,actor_id_value);
  return query select * from public.transition_clinic_appointment(a.id,null,null,'completed');
end $$;
revoke execute on function public.complete_clinic_visit(uuid,text,text,text,text,text,uuid) from public, anon, authenticated;
grant execute on function public.complete_clinic_visit(uuid,text,text,text,text,text,uuid) to service_role;
create or replace function public.confirm_clinic_deposit(payment_id_value uuid)
returns setof public.appointments language plpgsql security definer set search_path = public as $$
declare p public.payments; a public.appointments;
begin
  select * into p from public.payments where id=payment_id_value for update;
  if not found or p.status <> 'paid' then raise exception 'Deposit payment is not verified'; end if;
  select * into a from public.appointments where id=p.appointment_id for update;
  if not found or a.status='cancelled' then raise exception 'Appointment is no longer payable'; end if;
  if a.status in ('completed','no_show') and a.payment_status='paid' then return next a; return; end if;
  if a.status in ('completed','no_show') then raise exception 'Appointment is no longer payable'; end if;
  if p.amount < a.deposit_amount or a.deposit_amount <= 0 then raise exception 'Deposit amount is insufficient'; end if;
  if a.status='pending' then
    update public.appointments set payment_status='paid',status='confirmed' where id=a.id returning * into a;
  elsif a.payment_status <> 'paid' then
    update public.appointments set payment_status='paid' where id=a.id returning * into a;
  end if;
  return next a;
end $$;
revoke execute on function public.confirm_clinic_deposit(uuid) from public, anon, authenticated;
grant execute on function public.confirm_clinic_deposit(uuid) to service_role;

create or replace function public.create_clinic_walkin_booking(patient_id_value uuid, slot_id_value uuid,
  actor_id_value uuid, cash_deposit_received boolean, reason_value text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare actor public.app_users; patient public.patient_medical_profiles; slot public.appointment_slots;
  fee numeric; saved jsonb; saved_id uuid; payment_id uuid;
begin
  select * into actor from public.app_users where id=actor_id_value;
  if not found or actor.role not in ('staff','admin') or actor.status <> 'active' then raise exception 'Only reception staff can create counter bookings'; end if;
  select * into patient from public.patient_medical_profiles where id=patient_id_value;
  if not found then raise exception 'Patient profile not found'; end if;
  select * into slot from public.appointment_slots where id=slot_id_value;
  if not found then raise exception 'Slot not found'; end if;
   select coalesce(d.consultation_fee, c.consultation_fee) into fee
     from public.clinic_specialties c join public.doctors d on d.specialty_id=c.id
     where c.id=slot.specialty_id and d.id=slot.doctor_id and c.is_active and c.clinic_owned and d.is_active and d.clinic_owned;
  if fee is null then raise exception 'Consultation fee is not available'; end if;
  if fee > 0 and cash_deposit_received is distinct from true then raise exception 'Counter deposit must be received'; end if;
  saved := public.create_clinic_booking(jsonb_build_object(
    'owner_profile_id',patient.owner_profile_id,'patient_medical_profile_id',patient.id,
    'appointment_slot_id',slot.id,'doctor_id',slot.doctor_id,'specialty_id',slot.specialty_id,
    'final_amount',fee,'reason',left(coalesce(reason_value,'Đăng ký tại quầy'),2000)));
  saved_id := (saved->'appointment'->>'id')::uuid;
  if fee > 0 then
    insert into public.payments(appointment_id,owner_profile_id,amount,method,provider,status,paid_at,raw_payload)
      values(saved_id,patient.owner_profile_id,(saved->'appointment'->>'deposit_amount')::numeric,'cash','counter','paid',now(),
        jsonb_build_object('received_by',actor.id)) returning id into payment_id;
    perform public.confirm_clinic_deposit(payment_id);
  end if;
  return jsonb_build_object('appointment_id',saved_id,'appointment_code',saved->'ticket'->>'appointment_code');
end $$;
revoke execute on function public.create_clinic_walkin_booking(uuid,uuid,uuid,boolean,text) from public, anon, authenticated;
grant execute on function public.create_clinic_walkin_booking(uuid,uuid,uuid,boolean,text) to service_role;

create or replace function public.create_counter_patient(actor_id_value uuid, firebase_uid_value text,
  email_value text, name_value text, phone_value text, birth_date_value date, gender_value text,
  history_value text default null, blood_group_value text default null, allergies_value text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare actor public.app_users; account_id uuid; owner_id uuid; medical_id uuid;
begin
  select * into actor from public.app_users where id=actor_id_value;
  if not found or actor.role not in ('staff','admin') or actor.status <> 'active' then raise exception 'Only reception staff can create patients'; end if;
  if char_length(trim(coalesce(firebase_uid_value,''))) < 5 or char_length(trim(coalesce(name_value,''))) < 2
    or char_length(trim(coalesce(email_value,''))) < 5 or char_length(trim(coalesce(phone_value,''))) < 9
    or birth_date_value is null or birth_date_value > current_date or gender_value not in ('male','female','other')
    then raise exception 'Patient data is incomplete'; end if;
  insert into public.app_users(firebase_uid,email,full_name,role,status,auth_provider)
    values(firebase_uid_value,lower(trim(email_value)),trim(name_value),'patient','active','password') returning id into account_id;
  insert into public.patient_profiles(firebase_uid,app_user_id,email,full_name,phone,date_of_birth,gender)
    values(firebase_uid_value,account_id,lower(trim(email_value)),trim(name_value),trim(phone_value),birth_date_value,gender_value) returning id into owner_id;
  insert into public.patient_medical_profiles(owner_profile_id,relationship,full_name,phone,date_of_birth,gender,email,is_primary,medical_history,blood_group,allergies)
    values(owner_id,'Tôi',trim(name_value),trim(phone_value),birth_date_value,gender_value,lower(trim(email_value)),true,
      nullif(trim(coalesce(history_value,'')),''),nullif(trim(coalesce(blood_group_value,'')),''),nullif(trim(coalesce(allergies_value,'')),''))
    returning id into medical_id;
  return jsonb_build_object('patientId',medical_id,'accountId',account_id);
end $$;
revoke execute on function public.create_counter_patient(uuid,text,text,text,text,date,text,text,text,text) from public, anon, authenticated;
grant execute on function public.create_counter_patient(uuid,text,text,text,text,date,text,text,text,text) to service_role;

create or replace function public.accept_clinic_encounter(encounter_id_value uuid, actor_id_value uuid)
returns setof public.clinical_encounters language plpgsql security definer set search_path = public as $$
declare e public.clinical_encounters; a public.appointments; actor public.app_users;
  referred_slot public.appointment_slots; visit_date date;
begin
  select * into e from public.clinical_encounters where id=encounter_id_value for update;
  if not found then return; end if;
  select * into a from public.appointments where id=e.appointment_id for update;
  if e.referred_slot_id is not null then
    select * into referred_slot from public.appointment_slots where id=e.referred_slot_id;
    if not found or not referred_slot.is_active then raise exception 'The referred appointment slot is no longer active'; end if;
    visit_date := referred_slot.slot_date;
  else
    visit_date := a.appointment_date;
  end if;
  select * into actor from public.app_users where id=actor_id_value;
  if not found or actor.role not in ('doctor','head') or actor.status <> 'active' or actor.doctor_id is distinct from e.doctor_id then
    raise exception 'Only the assigned specialist can accept this patient';
  end if;
  if e.status='in_progress' then return next e; return; end if;
  if e.status <> 'waiting' or a.status <> 'confirmed' or a.checked_in_at is null
    or visit_date <> (now() at time zone 'Asia/Ho_Chi_Minh')::date then
    raise exception 'Patient is not ready for examination';
  end if;
  if e.referred_slot_id is not null and visit_date > a.appointment_date and e.referral_checked_in_at is null then
    raise exception 'Referred patient must check in with the clinic staff first';
  end if;
  update public.clinical_encounters set status='in_progress',accepted_by=actor_id_value,accepted_at=now()
    where id=e.id returning * into e;
  return next e;
end $$;
revoke execute on function public.accept_clinic_encounter(uuid,uuid) from public, anon, authenticated;
grant execute on function public.accept_clinic_encounter(uuid,uuid) to service_role;

create or replace function public.record_specialty_exam(encounter_id_value uuid, actor_id_value uuid,
  symptoms_value text, diagnosis_value text, next_specialty_id_value uuid default null,
  next_slot_id_value uuid default null, materials_value jsonb default '[]'::jsonb)
returns setof public.clinical_encounters language plpgsql security definer set search_path = public as $$
declare e public.clinical_encounters; a public.appointments; actor public.app_users; material jsonb;
  target_slot public.appointment_slots; referred_slot public.appointment_slots; referral_count integer; visit_date date;
begin
  select * into e from public.clinical_encounters where id=encounter_id_value for update;
  if not found then return; end if;
  select * into a from public.appointments where id=e.appointment_id for update;
  if e.referred_slot_id is not null then
    select * into referred_slot from public.appointment_slots where id=e.referred_slot_id;
    if not found or not referred_slot.is_active then raise exception 'The referred appointment slot is no longer active'; end if;
    visit_date := referred_slot.slot_date;
  else
    visit_date := a.appointment_date;
  end if;
  select * into actor from public.app_users where id=actor_id_value;
  if not found or actor.role not in ('doctor','head') or actor.status <> 'active' or actor.doctor_id is distinct from e.doctor_id then
    raise exception 'Only the assigned specialist can record this exam';
  end if;
  if e.status <> 'in_progress' or a.status <> 'confirmed' or a.checked_in_at is null then raise exception 'Doctor must accept the patient before recording the examination'; end if;
  if visit_date <> (now() at time zone 'Asia/Ho_Chi_Minh')::date then raise exception 'Exam must occur on the scheduled visit day'; end if;
  if char_length(trim(coalesce(symptoms_value,''))) < 5 or char_length(trim(coalesce(diagnosis_value,''))) < 2
    or char_length(symptoms_value) > 4000 or char_length(diagnosis_value) > 2000 then raise exception 'Exam details are incomplete'; end if;
  if jsonb_typeof(coalesce(materials_value,'[]'::jsonb)) <> 'array' then raise exception 'Material usage is invalid'; end if;
  if jsonb_array_length(coalesce(materials_value,'[]'::jsonb)) > 30 then raise exception 'Material usage is invalid'; end if;
  for material in select value from jsonb_array_elements(coalesce(materials_value,'[]'::jsonb)) loop
    if char_length(trim(coalesce(material->>'name',''))) not between 2 and 200 then raise exception 'Material usage is invalid'; end if;
    if coalesce(material->>'quantity','') !~ '^[0-9]+$' then raise exception 'Material usage is invalid'; end if;
    if (material->>'quantity')::numeric not between 1 and 10000 then raise exception 'Material usage is invalid'; end if;
  end loop;
  if next_specialty_id_value is not null then
    if e.stage >= 6 or next_specialty_id_value=e.specialty_id or next_slot_id_value is null then
      raise exception 'Referral limit, destination, and available time are required';
    end if;
    if exists(select 1 from public.clinical_encounters where appointment_id=a.id and specialty_id=next_specialty_id_value) then
      raise exception 'Patient already has an encounter in the destination department';
    end if;
    select s.* into target_slot from public.appointment_slots s
      join public.doctors d on d.id=s.doctor_id
      where s.id=next_slot_id_value and s.specialty_id=next_specialty_id_value
        and d.specialty_id=next_specialty_id_value and d.is_active and d.clinic_owned
        and s.slot_date >= (now() at time zone 'Asia/Ho_Chi_Minh')::date
        and s.slot_date <= (now() at time zone 'Asia/Ho_Chi_Minh')::date + 180 and s.is_active
      for update of s;
    if target_slot.id is null then raise exception 'The selected referral time is no longer available'; end if;
    if (target_slot.slot_date + target_slot.start_time) at time zone 'Asia/Ho_Chi_Minh' < now() then
      raise exception 'The selected referral time has already started';
    end if;
    select count(*) into referral_count from public.clinical_encounters where referred_slot_id=target_slot.id;
    if target_slot.booked_count + referral_count >= target_slot.capacity then
      raise exception 'The selected referral time is full';
    end if;
  elsif next_slot_id_value is not null then
    raise exception 'Referral time requires a destination department';
  end if;
  update public.clinical_encounters set symptoms=trim(symptoms_value),provisional_diagnosis=trim(diagnosis_value),
    status='completed',completed_by=actor_id_value,completed_at=now() where id=e.id returning * into e;
  for material in select value from jsonb_array_elements(coalesce(materials_value,'[]'::jsonb)) loop
    insert into public.clinical_material_usage(appointment_id,material_name,quantity,entered_by)
      values(a.id,trim(material->>'name'),(material->>'quantity')::integer,actor_id_value);
  end loop;
  if next_specialty_id_value is not null then
    insert into public.clinical_encounters(appointment_id,stage,specialty_id,doctor_id,referred_slot_id)
      values(a.id,e.stage+1,next_specialty_id_value,target_slot.doctor_id,target_slot.id);
  end if;
  return next e;
end $$;
revoke execute on function public.record_specialty_exam(uuid,uuid,text,text,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.record_specialty_exam(uuid,uuid,text,text,uuid,uuid,jsonb) to service_role;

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

create or replace function public.finalize_clinic_visit(appointment_id_value uuid, actor_id_value uuid,
  summary_value text, diagnosis_value text, care_plan_value text, follow_up_value text,
  follow_up_date_value date, follow_up_purpose_value text, follow_up_instructions_value text,
  allergies_reviewed_value boolean, medicines_value jsonb, materials_value jsonb)
returns setof public.appointments language plpgsql security definer set search_path = public as $$
declare a public.appointments; actor public.app_users; medicine jsonb; material jsonb; catalog_item public.doctor_clinical_catalog;
begin
  select * into a from public.appointments where id=appointment_id_value for update;
  if not found then return; end if;
  select * into actor from public.app_users where id=actor_id_value;
  if not found or actor.role not in ('doctor','head') or actor.status <> 'active' or actor.doctor_id is null
    or not exists(select 1 from public.doctors d where d.id=actor.doctor_id and d.specialty_id=a.specialty_id and d.is_active and d.clinic_owned)
    or (actor.role='doctor' and a.doctor_id is distinct from actor.doctor_id)
    then raise exception 'Only the assigned doctor or department head may finalize this visit'; end if;
  if a.status <> 'confirmed' or a.checked_in_at is null then raise exception 'Visit is not ready'; end if;
  if not exists(select 1 from public.clinical_encounters where appointment_id=a.id and status='completed')
    or exists(select 1 from public.clinical_encounters where appointment_id=a.id and status in ('waiting','in_progress'))
    then raise exception 'All specialist results are required'; end if;
  if actor.role='doctor' and not exists(select 1 from public.clinical_encounters e
    where e.appointment_id=a.id and e.doctor_id=actor.doctor_id and e.status='completed')
    then raise exception 'The assigned doctor must record their own completed result'; end if;
  if not exists(select 1 from public.doctor_prescription_orders po where po.appointment_id=a.id
    and po.prescription_status in ('prescribed','not_indicated'))
    then raise exception 'A prescription or explicit no-medicine decision is required before finalizing'; end if;
  if exists(select 1 from public.doctor_prescription_orders po where po.appointment_id=a.id
    and po.prescription_status='prescribed')
    and not exists(select 1 from public.prescription_items pi where pi.appointment_id=a.id)
    then raise exception 'A prescription decision exists but no medicine is saved'; end if;
  if exists(select 1 from public.doctor_prescription_orders po where po.appointment_id=a.id
    and po.prescription_status='not_indicated')
    and exists(select 1 from public.prescription_items pi where pi.appointment_id=a.id)
    then raise exception 'A no-medicine decision conflicts with saved prescription lines'; end if;
  if char_length(trim(coalesce(summary_value,''))) < 10 or char_length(trim(coalesce(diagnosis_value,''))) < 2
    or char_length(trim(coalesce(care_plan_value,''))) < 10 then raise exception 'Final diagnosis is incomplete'; end if;
  if (follow_up_date_value is null) <> (nullif(trim(coalesce(follow_up_purpose_value,'')),'') is null)
    or (follow_up_date_value is null) <> (nullif(trim(coalesce(follow_up_instructions_value,'')),'') is null)
    then raise exception 'Follow-up date, purpose and instructions must be completed together'; end if;
  if follow_up_date_value is not null and follow_up_date_value < (now() at time zone 'Asia/Ho_Chi_Minh')::date
    then raise exception 'Follow-up date cannot be in the past'; end if;
  if char_length(coalesce(follow_up_purpose_value,'')) > 1000 or char_length(coalesce(follow_up_instructions_value,'')) > 2000
    or char_length(coalesce(follow_up_value,'')) > 2000 then raise exception 'Follow-up details are too long'; end if;
  if jsonb_typeof(coalesce(medicines_value,'[]'::jsonb)) <> 'array' then raise exception 'Prescription is invalid'; end if;
  if jsonb_array_length(coalesce(medicines_value,'[]'::jsonb)) > 30 then raise exception 'Prescription is invalid'; end if;
  if jsonb_typeof(coalesce(materials_value,'[]'::jsonb)) <> 'array' then raise exception 'Material usage is invalid'; end if;
  if jsonb_array_length(coalesce(materials_value,'[]'::jsonb)) > 30 then raise exception 'Material usage is invalid'; end if;
  if actor.role='doctor' and (jsonb_array_length(coalesce(medicines_value,'[]'::jsonb)) > 0
    or jsonb_array_length(coalesce(materials_value,'[]'::jsonb)) > 0)
    then raise exception 'Prescriptions must be saved separately from the conclusion'; end if;
  if jsonb_array_length(coalesce(medicines_value,'[]'::jsonb)) > 0 and allergies_reviewed_value is not true
    then raise exception 'Allergies and medication history must be reviewed before prescribing'; end if;
  for medicine in select value from jsonb_array_elements(coalesce(medicines_value,'[]'::jsonb)) loop
    if char_length(trim(coalesce(medicine->>'name',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'dosage',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'frequency',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'duration',''))) not between 2 and 200 then raise exception 'Prescription is invalid'; end if;
    if nullif(trim(coalesce(medicine->>'route','')),'') is not null
      and char_length(trim(medicine->>'route')) > 120 then raise exception 'Prescription route is invalid'; end if;
    if char_length(coalesce(medicine->>'activeIngredient','')) > 300
      or char_length(coalesce(medicine->>'strength','')) > 120
      or char_length(coalesce(medicine->>'dosageForm','')) > 120
      or char_length(coalesce(medicine->>'referenceCode','')) > 160 then raise exception 'Prescription medicine details are invalid'; end if;
    if nullif(medicine->>'catalogItemId','') is not null then
      if (medicine->>'catalogItemId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Prescription catalog item is invalid'; end if;
      select * into catalog_item from public.doctor_clinical_catalog where id=(medicine->>'catalogItemId')::uuid
        and item_type='medicine' and is_active
        and ((scope_type='doctor' and doctor_id=actor.doctor_id) or (scope_type='specialty' and specialty_id=a.specialty_id));
      if not found then raise exception 'Prescription catalog item is not available to this department'; end if;
    end if;
    if coalesce(medicine->>'quantity','') !~ '^[0-9]+$' then raise exception 'Prescription is invalid'; end if;
    if (medicine->>'quantity')::numeric not between 1 and 1000 then raise exception 'Prescription is invalid'; end if;
  end loop;
  for material in select value from jsonb_array_elements(coalesce(materials_value,'[]'::jsonb)) loop
    if char_length(trim(coalesce(material->>'name',''))) not between 2 and 200 then raise exception 'Material usage is invalid'; end if;
    if coalesce(material->>'quantity','') !~ '^[0-9]+$' then raise exception 'Material usage is invalid'; end if;
    if (material->>'quantity')::numeric not between 1 and 10000 then raise exception 'Material usage is invalid'; end if;
  end loop;
  insert into public.appointment_clinical_notes(appointment_id,clinician_name,summary,diagnosis,care_plan,follow_up,follow_up_date,follow_up_purpose,follow_up_instructions,allergies_reviewed,entered_by)
    values(a.id,coalesce(actor.full_name,(select full_name from public.doctors where id=actor.doctor_id)),trim(summary_value),trim(diagnosis_value),trim(care_plan_value),trim(follow_up_value),follow_up_date_value,nullif(trim(coalesce(follow_up_purpose_value,'')),''),nullif(trim(coalesce(follow_up_instructions_value,'')),''),coalesce(allergies_reviewed_value,false),actor_id_value);
  for medicine in select value from jsonb_array_elements(coalesce(medicines_value,'[]'::jsonb)) loop
    insert into public.prescription_items(appointment_id,medicine_catalog_item_id,medicine_name,active_ingredient,strength,dosage_form,reference_code,dosage,frequency,duration,route,quantity,entered_by)
      values(a.id,nullif(medicine->>'catalogItemId','')::uuid,medicine->>'name',nullif(trim(coalesce(medicine->>'activeIngredient','')),''),nullif(trim(coalesce(medicine->>'strength','')),''),nullif(trim(coalesce(medicine->>'dosageForm','')),''),nullif(trim(coalesce(medicine->>'referenceCode','')),''),medicine->>'dosage',medicine->>'frequency',medicine->>'duration',nullif(trim(coalesce(medicine->>'route','')),''),(medicine->>'quantity')::integer,actor_id_value);
  end loop;
  for material in select value from jsonb_array_elements(coalesce(materials_value,'[]'::jsonb)) loop
    insert into public.clinical_material_usage(appointment_id,material_name,quantity,entered_by)
      values(a.id,material->>'name',(material->>'quantity')::integer,actor_id_value);
  end loop;
  return query select * from public.transition_clinic_appointment(a.id,null,null,'completed');
end $$;
revoke execute on function public.finalize_clinic_visit(uuid,uuid,text,text,text,text,date,text,text,boolean,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.finalize_clinic_visit(uuid,uuid,text,text,text,text,date,text,text,boolean,jsonb,jsonb) to service_role;

create or replace function public.finalize_clinic_visit(appointment_id_value uuid, actor_id_value uuid,
  summary_value text, diagnosis_value text, care_plan_value text, follow_up_value text,
  allergies_reviewed_value boolean, medicines_value jsonb, materials_value jsonb)
returns setof public.appointments language sql security definer set search_path = public as $$
  select * from public.finalize_clinic_visit(appointment_id_value, actor_id_value, summary_value,
    diagnosis_value, care_plan_value, follow_up_value, null::date, null::text, null::text,
    allergies_reviewed_value, medicines_value, materials_value)
$$;
revoke execute on function public.finalize_clinic_visit(uuid,uuid,text,text,text,text,boolean,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.finalize_clinic_visit(uuid,uuid,text,text,text,text,boolean,jsonb,jsonb) to service_role;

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

create or replace function public.complete_clinic_visit(appointment_id_value uuid, clinician_name_value text,
  summary_value text, diagnosis_value text, care_plan_value text, follow_up_value text, actor_id_value uuid)
returns setof public.appointments language plpgsql security definer set search_path = public as $$
begin raise exception 'Use department head finalization'; end $$;

create or replace function public.append_clinical_note_addendum(appointment_id_value uuid, actor_id_value uuid, content_value text)
returns setof public.clinical_note_addenda language plpgsql security definer set search_path = public as $$
declare actor public.app_users; a public.appointments; addendum public.clinical_note_addenda;
begin
  select * into a from public.appointments where id=appointment_id_value for update;
  if not found or a.status <> 'completed' then raise exception 'Only a completed visit can receive an addendum'; end if;
  select * into actor from public.app_users where id=actor_id_value;
  if not found or actor.role <> 'head' or actor.status <> 'active' or actor.doctor_id is null
    or not exists(select 1 from public.doctors d where d.id=actor.doctor_id and d.specialty_id=a.specialty_id)
    then raise exception 'Only the assigned department head can add a note'; end if;
  if char_length(trim(coalesce(content_value,''))) not between 10 and 4000 then raise exception 'Addendum must be 10 to 4000 characters'; end if;
  if not exists(select 1 from public.appointment_clinical_notes where appointment_id=a.id) then raise exception 'Visit note was not found'; end if;
  insert into public.clinical_note_addenda(appointment_id,entered_by,author_name,content)
    values(a.id,actor_id_value,coalesce(actor.full_name,(select full_name from public.doctors where id=actor.doctor_id)),trim(content_value))
    returning * into addendum;
  return next addendum;
end $$;
revoke execute on function public.append_clinical_note_addendum(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.append_clinical_note_addendum(uuid,uuid,text) to service_role;

drop function if exists public.clinic_activity_report(date,date,uuid,uuid);
create or replace function public.clinic_activity_report(from_date_value date, to_date_value date,
  specialty_id_value uuid default null, doctor_id_value uuid default null, data_source_value text default 'all')
returns jsonb language sql security definer set search_path = public as $$
  with scope as (
    select id,appointment_date,patient_medical_profile_id,specialty_id,doctor_id,status from public.appointments
    where appointment_date between from_date_value and to_date_value
      and (specialty_id_value is null or specialty_id=specialty_id_value)
      and (doctor_id_value is null or doctor_id=doctor_id_value)
      and (data_source_value='all'
        or (data_source_value='synthetic' and demo_data_batch_id is not null)
        or (data_source_value='regular' and demo_data_batch_id is null))
  ), totals as (
    select count(*) as appointments,count(distinct patient_medical_profile_id) as patients,
      count(*) filter(where status='completed') as completed,
      count(*) filter(where status='pending') as pending,
      count(*) filter(where status='confirmed') as confirmed,
      count(*) filter(where status='cancelled') as cancelled,
      count(*) filter(where status='no_show') as no_show from scope
  ), rx as (
    select count(*) as items,coalesce(sum(p.quantity),0) as quantity
    from public.prescription_items p join scope s on s.id=p.appointment_id where s.status='completed'
  ), material as (
    select count(*) as items,coalesce(sum(m.quantity),0) as quantity
    from public.clinical_material_usage m join scope s on s.id=m.appointment_id where s.status='completed'
  ), money as (
    select coalesce(sum(p.amount),0) as revenue from public.payments p
    join scope s on s.id=p.appointment_id where p.status='paid'
  )
  select jsonb_build_object(
    'appointments',(select appointments from totals),'patients',(select patients from totals),
    'completed',(select completed from totals),'prescriptionItems',(select items from rx),
    'appointmentStatuses',jsonb_build_object('pending',(select pending from totals),
      'confirmed',(select confirmed from totals),'completed',(select completed from totals),
      'cancelled',(select cancelled from totals),'no_show',(select no_show from totals)),
    'medicineQuantity',(select quantity from rx),'materialItems',(select items from material),
    'materialQuantity',(select quantity from material),'revenue',(select revenue from money),
    'bySpecialty',coalesce((select jsonb_agg(jsonb_build_object('specialtyId',g.specialty_id,
      'name',c.name,'appointments',g.appointments,'completed',g.completed) order by c.name)
      from (select specialty_id,count(*) as appointments,count(*) filter(where status='completed') as completed
        from scope group by specialty_id) g join public.clinic_specialties c on c.id=g.specialty_id),'[]'::jsonb),
    'byDoctor',coalesce((select jsonb_agg(jsonb_build_object('doctorId',g.doctor_id,
      'name',d.full_name,'encounters',g.encounters,'completed',g.completed,'avgMinutes',g.avg_minutes) order by d.full_name)
      from (select e.doctor_id,count(*) as encounters,count(*) filter(where e.status='completed') as completed,
          round(avg(extract(epoch from (e.completed_at-e.created_at))/60) filter(where e.completed_at is not null),1) as avg_minutes
        from public.clinical_encounters e join scope s on s.id=e.appointment_id
        where specialty_id_value is null or e.specialty_id=specialty_id_value group by e.doctor_id) g
        join public.doctors d on d.id=g.doctor_id),'[]'::jsonb),
    'byDate',coalesce((select jsonb_agg(jsonb_build_object('date',g.appointment_date,
      'appointments',g.appointments,'completed',g.completed) order by g.appointment_date)
      from (select appointment_date,count(*) as appointments,count(*) filter(where status='completed') as completed
        from scope group by appointment_date) g),'[]'::jsonb),
    'medicineBySpecialty',coalesce((select jsonb_agg(jsonb_build_object('name',c.name,'items',g.items,'quantity',g.quantity) order by c.name)
      from (select s.specialty_id,count(*) as items,sum(p.quantity) as quantity from public.prescription_items p
        join scope s on s.id=p.appointment_id where s.status='completed' group by s.specialty_id) g
        join public.clinic_specialties c on c.id=g.specialty_id),'[]'::jsonb),
    'medicineByDoctor',coalesce((select jsonb_agg(jsonb_build_object('name',d.full_name,'items',g.items,'quantity',g.quantity) order by d.full_name)
      from (select u.doctor_id,count(*) as items,sum(p.quantity) as quantity from public.prescription_items p
        join scope s on s.id=p.appointment_id join public.app_users u on u.id=p.entered_by
        where s.status='completed' and u.doctor_id is not null group by u.doctor_id) g
        join public.doctors d on d.id=g.doctor_id),'[]'::jsonb),
    'materialBySpecialty',coalesce((select jsonb_agg(jsonb_build_object('name',c.name,'items',g.items,'quantity',g.quantity) order by c.name)
      from (select s.specialty_id,count(*) as items,sum(m.quantity) as quantity from public.clinical_material_usage m
        join scope s on s.id=m.appointment_id where s.status='completed' group by s.specialty_id) g
        join public.clinic_specialties c on c.id=g.specialty_id),'[]'::jsonb),
    'materialByDoctor',coalesce((select jsonb_agg(jsonb_build_object('name',d.full_name,'items',g.items,'quantity',g.quantity) order by d.full_name)
      from (select u.doctor_id,count(*) as items,sum(m.quantity) as quantity from public.clinical_material_usage m
        join scope s on s.id=m.appointment_id join public.app_users u on u.id=m.entered_by
        where s.status='completed' and u.doctor_id is not null group by u.doctor_id) g
        join public.doctors d on d.id=g.doctor_id),'[]'::jsonb)
  );
$$;
revoke execute on function public.clinic_activity_report(date,date,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.clinic_activity_report(date,date,uuid,uuid,text) to service_role;
create or replace function public.guard_pending_paypal_cancellation()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = 'no_show' and old.status <> 'confirmed' then
    raise exception 'Only confirmed appointments can be marked absent';
  end if;
  if new.status = 'cancelled' and old.status is distinct from 'cancelled'
    and exists (select 1 from public.payments p where p.appointment_id = old.id
      and p.provider = 'paypal' and p.status = 'pending') then
    raise exception 'PayPal payment is still pending reconciliation';
  end if;
  return new;
end $$;
drop trigger if exists guard_pending_paypal_cancellation on public.appointments;
create trigger guard_pending_paypal_cancellation before update of status on public.appointments
for each row execute function public.guard_pending_paypal_cancellation();

create table if not exists public.clinic_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references public.app_users(id) on delete cascade,
  event_type text not null,
  event_key text not null unique,
  title text not null check (char_length(trim(title)) between 2 and 180),
  message text not null check (char_length(trim(message)) between 2 and 500),
  appointment_id uuid references public.appointments(id) on delete set null,
  task_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists clinic_notifications_recipient_created_idx
  on public.clinic_notifications(recipient_user_id, created_at desc);
create index if not exists clinic_notifications_unread_idx
  on public.clinic_notifications(recipient_user_id, created_at desc) where read_at is null;
alter table public.clinic_notifications enable row level security;
revoke all on public.clinic_notifications from public, anon, authenticated;
grant all on public.clinic_notifications to service_role;

create or replace function public.try_clinical_json(raw_value text)
returns jsonb language plpgsql immutable set search_path = public as $$
begin
  return raw_value::jsonb;
exception when others then
  return null;
end $$;
revoke execute on function public.try_clinical_json(text) from public, anon, authenticated;
grant execute on function public.try_clinical_json(text) to service_role;

create or replace function public.doctor_patient_record_directory(
  doctor_id_value uuid, search_value text, gender_value text, age_group_value text,
  record_status_value text, page_value integer, focus_appointment_value uuid default null
)
returns jsonb language sql stable set search_path = '' as $$
  with assigned_visits as materialized (
    select a.id, a.patient_medical_profile_id, a.appointment_date, a.appointment_date as visit_date,
      coalesce(a.appointment_start_time, a.appointment_time) as visit_time, a.status, a.created_at
    from public.appointments a
    where a.doctor_id = doctor_id_value
      and a.checked_in_at is not null and a.status in ('confirmed', 'completed')
      and a.patient_medical_profile_id is not null
    union
    select a.id, a.patient_medical_profile_id, a.appointment_date, coalesce(slot.slot_date, a.appointment_date),
      coalesce(slot.start_time, a.appointment_start_time, a.appointment_time), a.status, a.created_at
    from public.clinical_encounters encounter
    join public.appointments a on a.id = encounter.appointment_id
    left join public.appointment_slots slot on slot.id = encounter.referred_slot_id
    where encounter.doctor_id = doctor_id_value and encounter.status in ('waiting', 'in_progress', 'completed')
      and a.checked_in_at is not null and a.status in ('confirmed', 'completed')
      and a.patient_medical_profile_id is not null
      and (coalesce(slot.slot_date, a.appointment_date) <= a.appointment_date or encounter.referral_checked_in_at is not null)
  ), latest as (
    select distinct on (visit.patient_medical_profile_id) visit.*
    from assigned_visits visit
    order by visit.patient_medical_profile_id, visit.visit_date desc,
      visit.visit_time desc nulls last, visit.created_at desc, visit.id desc
  ), records as (
    select profile.id as patient_id, profile.full_name as patient_name, profile.date_of_birth, profile.gender,
      ticket.patient_code, latest.id as appointment_id, latest.appointment_date, latest.visit_date, latest.visit_time,
      doctor.full_name as doctor_name,
      coalesce(nullif(trim(note.diagnosis), ''), nullif(trim(encounter.provisional_diagnosis), '')) as diagnosis,
      case when latest.status = 'completed' and note.appointment_id is not null then 'complete'
        when note.appointment_id is not null or encounter.status in ('in_progress', 'completed') then 'updating'
        else 'incomplete' end as record_status,
      extract(year from age((statement_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date, profile.date_of_birth)) as patient_age,
      replace(regexp_replace(lower(normalize(profile.full_name, NFD)), U&'[\0300-\036F]', '', 'g'), 'đ', 'd') as search_name,
      regexp_replace(profile.phone, '[^0-9]', '', 'g') as search_phone,
      exists (select 1 from assigned_visits focused where focused.id = focus_appointment_value
        and focused.patient_medical_profile_id = profile.id) as focused
    from latest
    join public.patient_medical_profiles profile on profile.id = latest.patient_medical_profile_id
    join public.doctors doctor on doctor.id = doctor_id_value and doctor.is_active and doctor.clinic_owned
    left join public.appointment_clinical_notes note on note.appointment_id = latest.id
    left join lateral (
      select e.status, e.provisional_diagnosis from public.clinical_encounters e
      where e.appointment_id = latest.id and e.doctor_id = doctor_id_value
      order by e.stage desc, e.id desc limit 1
    ) encounter on true
    left join lateral (
      select t.patient_code from public.queue_tickets t
      where t.appointment_id = latest.id and t.patient_code is not null
      order by t.created_at desc, t.id desc limit 1
    ) ticket on true
  ), query as (
    select replace(regexp_replace(lower(normalize(trim(coalesce(search_value, '')), NFD)), U&'[\0300-\036F]', '', 'g'), 'đ', 'd') as text,
      case when trim(search_value) ~ '^\+?[0-9][0-9 .()-]*$' then regexp_replace(search_value, '[^0-9]', '', 'g') end as phone
  ), matches as materialized (
    select records.* from records cross join query
    where (query.text = '' or strpos(records.search_name, query.text) > 0
        or strpos(lower(records.patient_code), query.text) > 0
        or (query.phone is not null and strpos(records.search_phone, query.phone) > 0))
      and (gender_value = '' or records.gender = gender_value)
      and (age_group_value = '' or age_group_value = case when patient_age < 18 then 'child'
        when patient_age < 40 then 'young' when patient_age < 60 then 'adult' else 'senior' end)
      and (record_status_value = '' or record_status_value = records.record_status)
  ), paged as (
    select * from matches order by focused desc, visit_date desc, visit_time desc nulls last, patient_id
    limit 8 offset ((greatest(page_value, 1) - 1) * 8)
  )
  select jsonb_build_object('total', (select count(*) from matches), 'pageSize', 8, 'rows',
    coalesce((select jsonb_agg(to_jsonb(paged) - 'search_name' - 'search_phone' - 'focused'
      order by focused desc, visit_date desc, visit_time desc nulls last, patient_id) from paged), '[]'::jsonb));
$$;

revoke all on function public.doctor_patient_record_directory(uuid, text, text, text, text, integer, uuid) from public, anon, authenticated;
grant execute on function public.doctor_patient_record_directory(uuid, text, text, text, text, integer, uuid) to service_role;

create or replace function public.doctor_patient_clinical_history(
  patient_ids_value uuid[], excluded_appointment_ids_value uuid[] default '{}',
  visit_offset_value integer default 0, visit_limit_value integer default 6
)
returns table (
  id uuid,
  patient_medical_profile_id uuid,
  appointment_date date,
  appointment_time_text text,
  appointment_clinical_notes jsonb,
  prescription_items jsonb,
  clinical_encounters jsonb,
  clinical_material_usage jsonb,
  clinical_note_addenda jsonb
)
language sql security definer set search_path = public as $$
  with requested_patients as (
    select distinct patient_id
    from unnest(coalesce(patient_ids_value, '{}'::uuid[])) as requested(patient_id)
    where patient_id is not null
  ), ranked_visits as (
    select a.id, a.patient_medical_profile_id,
      row_number() over (
        partition by a.patient_medical_profile_id
        order by a.appointment_date desc,
          coalesce(a.appointment_start_time, a.appointment_time) desc nulls last,
          a.created_at desc, a.id desc
      ) as visit_rank
    from public.appointments a
    join requested_patients requested on requested.patient_id = a.patient_medical_profile_id
    where a.status = 'completed'
      and not (a.id = any(coalesce(excluded_appointment_ids_value, '{}'::uuid[])))
  )
  select a.id, a.patient_medical_profile_id, a.appointment_date, a.appointment_time_text,
    case when note.appointment_id is null then null else jsonb_build_object(
      'clinician_name', note.clinician_name, 'summary', note.summary, 'diagnosis', note.diagnosis,
      'care_plan', note.care_plan, 'follow_up', note.follow_up,
      'follow_up_date', note.follow_up_date, 'follow_up_purpose', note.follow_up_purpose,
      'follow_up_instructions', note.follow_up_instructions, 'entered_at', note.entered_at
    ) end as appointment_clinical_notes,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'medicine_name', p.medicine_name, 'active_ingredient', p.active_ingredient,
        'strength', p.strength, 'dosage_form', p.dosage_form, 'reference_code', p.reference_code,
        'dosage', p.dosage, 'frequency', p.frequency, 'duration', p.duration,
        'route', p.route, 'quantity', p.quantity
      ) order by p.id)
      from public.prescription_items p where p.appointment_id = a.id
    ), '[]'::jsonb) as prescription_items,
    coalesce((
      select jsonb_agg(jsonb_build_object('material_name', material.material_name, 'quantity', material.quantity) order by material.id)
      from public.clinical_material_usage material where material.appointment_id = a.id
    ), '[]'::jsonb) as clinical_material_usage,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', encounter.id, 'stage', encounter.stage, 'status', encounter.status,
        'symptoms', encounter.symptoms, 'provisional_diagnosis', encounter.provisional_diagnosis,
        'completed_at', encounter.completed_at, 'doctor_name', doctor.full_name,
        'specialty_name', specialty.name, 'specialty_result', result.details
      ) order by encounter.stage)
      from public.clinical_encounters encounter
      left join public.doctors doctor on doctor.id = encounter.doctor_id
      left join public.clinic_specialties specialty on specialty.id = encounter.specialty_id
      left join lateral (
        select public.try_clinical_json(substring(addendum.content from
          char_length('Kết quả khám chuyên khoa [' || encounter.id::text || ']: ') + 1)) as details
        from public.clinical_note_addenda addendum
        where addendum.appointment_id = a.id
          and addendum.content like ('Kết quả khám chuyên khoa [' || encounter.id::text || ']:%')
        order by addendum.created_at desc, addendum.id desc limit 1
      ) result on true
      where encounter.appointment_id = a.id
    ), '[]'::jsonb) as clinical_encounters,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'author_name', addendum.author_name, 'content', addendum.content, 'created_at', addendum.created_at
      ) order by addendum.created_at)
      from public.clinical_note_addenda addendum
      where addendum.appointment_id = a.id
        and addendum.content not like 'Kết quả khám chuyên khoa [%'
    ), '[]'::jsonb) as clinical_note_addenda
  from ranked_visits ranked
  join public.appointments a on a.id = ranked.id
  left join public.appointment_clinical_notes note on note.appointment_id = a.id
  where ranked.visit_rank > greatest(coalesce(visit_offset_value, 0), 0)
    and ranked.visit_rank <= greatest(coalesce(visit_offset_value, 0), 0)
      + least(greatest(coalesce(visit_limit_value, 6), 1), 6)
  order by a.patient_medical_profile_id, a.appointment_date desc,
    coalesce(a.appointment_start_time, a.appointment_time) desc nulls last, a.created_at desc;
$$;
revoke execute on function public.doctor_patient_clinical_history(uuid[],uuid[],integer,integer) from public, anon, authenticated;
grant execute on function public.doctor_patient_clinical_history(uuid[],uuid[],integer,integer) to service_role;

create or replace function public.notify_new_doctor_encounter()
returns trigger language plpgsql security definer set search_path = public as $$
declare recipient_id uuid; patient_label text; visit_date date; visit_start_time time; referred_slot_id uuid;
begin
  select account.id, appointment.patient_name,
    coalesce(referred_slot.slot_date, appointment.appointment_date), referred_slot.start_time, new.referred_slot_id
    into recipient_id, patient_label, visit_date, visit_start_time, referred_slot_id
  from public.app_users account
  join public.appointments appointment on appointment.id = new.appointment_id
  left join public.appointment_slots referred_slot on referred_slot.id = new.referred_slot_id
  where account.doctor_id = new.doctor_id and account.status = 'active'
    and account.role in ('doctor', 'head')
  limit 1;
  if recipient_id is not null then
    insert into public.clinic_notifications(
      recipient_user_id, event_type, event_key, title, message, appointment_id, metadata, demo_data_batch_id
    ) values (
      recipient_id, 'encounter_assigned', 'encounter_assigned:' || new.id::text,
      case when referred_slot_id is null then 'Có lượt khám mới được phân công' else 'Có lượt khám chuyển đến khoa' end,
      case when referred_slot_id is null
        then 'Lượt khám của ' || coalesce(patient_label, 'người bệnh') || ' ngày ' || to_char(visit_date, 'DD/MM/YYYY') || ' đã được giao cho bạn.'
        else 'Lượt khám chuyển đến của ' || coalesce(patient_label, 'người bệnh') || ' ngày ' || to_char(visit_date, 'DD/MM/YYYY')
          || coalesce(' lúc ' || to_char(visit_start_time, 'HH24:MI'), '') || ' đã được giao cho bạn.' end,
      new.appointment_id, jsonb_build_object('encounterId', new.id, 'stage', new.stage,
        'referredSlotId', referred_slot_id, 'specialtyId', new.specialty_id,
        'referralDate', case when referred_slot_id is null then null else visit_date end,
        'referralStartTime', visit_start_time), new.demo_data_batch_id
    ) on conflict (event_key) do nothing;
  end if;
  return new;
end $$;
revoke execute on function public.notify_new_doctor_encounter() from public, anon, authenticated;
grant execute on function public.notify_new_doctor_encounter() to service_role;
drop trigger if exists notify_new_doctor_encounter on public.clinical_encounters;
create trigger notify_new_doctor_encounter after insert on public.clinical_encounters
for each row execute function public.notify_new_doctor_encounter();

-- Deliver assignments and specialist results that existed before this notification table was installed.
insert into public.clinic_notifications(
  recipient_user_id, event_type, event_key, title, message, appointment_id, metadata
)
select account.id, 'encounter_assigned', 'encounter_assigned:' || encounter.id::text,
  case when encounter.referred_slot_id is null then 'Có lượt khám mới được phân công' else 'Có lượt khám chuyển đến khoa' end,
  case when encounter.referred_slot_id is null
    then 'Lượt khám của ' || coalesce(appointment.patient_name, 'người bệnh') || ' ngày ' || to_char(appointment.appointment_date, 'DD/MM/YYYY') || ' đã được giao cho bạn.'
    else 'Lượt khám chuyển đến của ' || coalesce(appointment.patient_name, 'người bệnh') || ' ngày ' || to_char(referred_slot.slot_date, 'DD/MM/YYYY')
      || coalesce(' lúc ' || to_char(referred_slot.start_time, 'HH24:MI'), '') || ' đã được giao cho bạn.' end,
  appointment.id, jsonb_build_object('encounterId', encounter.id, 'stage', encounter.stage,
    'referredSlotId', encounter.referred_slot_id, 'specialtyId', encounter.specialty_id,
    'referralDate', referred_slot.slot_date, 'referralStartTime', referred_slot.start_time)
from public.clinical_encounters encounter
join public.appointments appointment on appointment.id = encounter.appointment_id
join public.app_users account on account.doctor_id = encounter.doctor_id and account.status = 'active'
  and account.role in ('doctor', 'head')
left join public.appointment_slots referred_slot on referred_slot.id = encounter.referred_slot_id
where encounter.status in ('waiting', 'in_progress') and appointment.status = 'confirmed' and appointment.checked_in_at is not null
on conflict (event_key) do nothing;

insert into public.clinic_notifications(
  recipient_user_id, event_type, event_key, title, message, appointment_id, metadata
)
select head_user.id, 'specialty_result_ready', 'specialty_result_ready:' || encounter.id::text || ':schema-backfill:' || head_user.id::text,
  'Có kết quả chuyên khoa cần tổng hợp',
  'Bác sĩ ' || coalesce(specialist.full_name, 'phụ trách') || ' đã lưu kết quả cho '
    || coalesce(appointment.patient_name, 'người bệnh') || ' ngày ' || to_char(appointment.appointment_date, 'DD/MM/YYYY') || '.',
  appointment.id, jsonb_build_object('encounterId', encounter.id, 'specialtyId', encounter.specialty_id)
from public.clinical_encounters encounter
join public.appointments appointment on appointment.id = encounter.appointment_id
join public.doctors specialist on specialist.id = encounter.doctor_id
join public.doctors head on head.specialty_id = encounter.specialty_id and head.clinic_owned
join public.app_users head_user on head_user.doctor_id = head.id and head_user.role = 'head' and head_user.status = 'active'
cross join lateral (
  select addendum.id
  from public.clinical_note_addenda addendum
  where addendum.appointment_id = appointment.id
    and addendum.content like ('Kết quả khám chuyên khoa [' || encounter.id::text || ']:%')
  order by addendum.created_at desc, addendum.id desc limit 1
) latest_result
where encounter.status = 'completed' and appointment.status = 'confirmed'
on conflict (event_key) do nothing;
notify pgrst, 'reload schema';


-- Dedicated prescription orders for patient records.
-- Separate patient prescriptions from appointment finalization and keep each visit's
-- prescription editable as one ordered set of medicine lines.


create table if not exists public.doctor_prescription_orders (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null unique references public.appointments(id) on delete cascade,
  created_by uuid not null references public.app_users(id),
  updated_by uuid not null references public.app_users(id),
  allergies_reviewed boolean not null default false,
  prescription_status text not null default 'pending',
  decision_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.doctor_prescription_orders
  add column if not exists prescription_status text not null default 'pending',
  add column if not exists decision_note text;
alter table public.doctor_prescription_orders drop constraint if exists doctor_prescription_orders_status_check;
alter table public.doctor_prescription_orders add constraint doctor_prescription_orders_status_check
  check (prescription_status in ('pending', 'prescribed', 'not_indicated'));
alter table public.doctor_prescription_orders drop constraint if exists doctor_prescription_orders_decision_check;
alter table public.doctor_prescription_orders add constraint doctor_prescription_orders_decision_check
  check ((prescription_status = 'not_indicated' and char_length(trim(coalesce(decision_note, ''))) between 5 and 1000)
    or (prescription_status <> 'not_indicated' and decision_note is null));

alter table public.doctor_prescription_orders enable row level security;
revoke all on public.doctor_prescription_orders from public, anon, authenticated;
grant all on public.doctor_prescription_orders to service_role;
drop trigger if exists set_doctor_prescription_orders_updated_at on public.doctor_prescription_orders;
create trigger set_doctor_prescription_orders_updated_at before update on public.doctor_prescription_orders
  for each row execute function public.set_updated_at();

create table if not exists public.doctor_prescription_order_revisions (
  id uuid primary key default gen_random_uuid(),
  prescription_order_id uuid not null references public.doctor_prescription_orders(id) on delete cascade,
  changed_by uuid not null references public.app_users(id),
  allergies_reviewed boolean not null default false,
  medicines jsonb not null default '[]'::jsonb check (jsonb_typeof(medicines) = 'array'),
  prescription_status text not null default 'pending',
  decision_note text,
  saved_at timestamptz not null default now()
);
alter table public.doctor_prescription_order_revisions
  add column if not exists prescription_status text not null default 'pending',
  add column if not exists decision_note text;
create index if not exists doctor_prescription_order_revisions_order_idx
  on public.doctor_prescription_order_revisions(prescription_order_id, saved_at desc);
alter table public.doctor_prescription_order_revisions enable row level security;
revoke all on public.doctor_prescription_order_revisions from public, anon, authenticated;
grant all on public.doctor_prescription_order_revisions to service_role;

alter table public.prescription_items
  add column if not exists prescription_order_id uuid references public.doctor_prescription_orders(id) on delete cascade;
create index if not exists prescription_items_order_idx
  on public.prescription_items(prescription_order_id) where prescription_order_id is not null;

-- Preserve and group prescriptions already written during the old finalization flow.
insert into public.doctor_prescription_orders(appointment_id, created_by, updated_by, allergies_reviewed, created_at, updated_at)
select pi.appointment_id,
  (array_agg(pi.entered_by order by pi.created_at))[1],
  (array_agg(pi.entered_by order by pi.created_at desc))[1],
  coalesce((select n.allergies_reviewed from public.appointment_clinical_notes n
    where n.appointment_id = pi.appointment_id order by n.entered_at desc limit 1), false),
  min(pi.created_at), max(pi.created_at)
from public.prescription_items pi
group by pi.appointment_id
on conflict (appointment_id) do nothing;

update public.prescription_items pi
set prescription_order_id = po.id
from public.doctor_prescription_orders po
where po.appointment_id = pi.appointment_id and pi.prescription_order_id is null;

update public.doctor_prescription_orders po
set prescription_status = 'prescribed', decision_note = null
where po.prescription_status = 'pending'
  and exists (select 1 from public.prescription_items pi where pi.prescription_order_id = po.id);

create or replace function public.record_doctor_no_prescription(
  appointment_id_value uuid,
  actor_id_value uuid,
  decision_note_value text,
  confirm_withdrawal_value boolean default false
) returns setof public.doctor_prescription_orders
language plpgsql security definer set search_path = public as $$
declare
  a public.appointments;
  actor public.app_users;
  order_row public.doctor_prescription_orders;
begin
  select * into a from public.appointments where id = appointment_id_value for update;
  if not found then raise exception 'Patient visit was not found'; end if;
  select * into actor from public.app_users where id = actor_id_value;
  if not found or actor.role not in ('doctor','head') or actor.status <> 'active' or actor.doctor_id is null
    or not exists (select 1 from public.doctors d where d.id = actor.doctor_id and d.specialty_id = a.specialty_id and d.is_active and d.clinic_owned)
    or (actor.role='doctor' and a.doctor_id is distinct from actor.doctor_id)
    then raise exception 'This doctor cannot record a prescription decision for the selected department'; end if;
  if a.status not in ('confirmed', 'completed') or a.checked_in_at is null
    then raise exception 'The patient must be checked in before closing the prescription decision'; end if;
  if char_length(trim(coalesce(decision_note_value, ''))) not between 5 and 1000
    then raise exception 'A reason is required when no medicine is prescribed'; end if;
  if not exists (select 1 from public.clinical_encounters e where e.appointment_id = a.id and e.status = 'completed')
    or exists (select 1 from public.clinical_encounters e where e.appointment_id = a.id and e.status <> 'completed')
    then raise exception 'All clinical results must be completed before recording a prescription decision'; end if;
  if actor.role='doctor' and not exists (select 1 from public.clinical_encounters e
    where e.appointment_id=a.id and e.doctor_id=actor.doctor_id and e.status='completed')
    then raise exception 'The assigned doctor must record their own completed result'; end if;

  select * into order_row from public.doctor_prescription_orders where appointment_id = a.id for update;
  if found then
    if actor.role = 'doctor' and order_row.created_by is distinct from actor_id_value
      then raise exception 'Only the doctor who created this prescription decision or the department head may update it'; end if;
    if order_row.prescription_status = 'prescribed' and actor.role <> 'head'
      then raise exception 'Only the department head may withdraw a saved prescription'; end if;
    if order_row.prescription_status = 'prescribed' and confirm_withdrawal_value is not true
      then raise exception 'Explicit confirmation is required to withdraw the saved prescription'; end if;
    if exists (select 1 from public.prescription_items pi where pi.appointment_id = a.id)
      and (order_row.prescription_status <> 'prescribed' or actor.role <> 'head')
      then raise exception 'Prescription lines must be reviewed before recording a no-medicine decision'; end if;
    insert into public.doctor_prescription_order_revisions(
      prescription_order_id, changed_by, allergies_reviewed, medicines, prescription_status, decision_note
    )
    select order_row.id, actor_id_value, order_row.allergies_reviewed,
      coalesce(jsonb_agg(to_jsonb(pi) - 'id' - 'appointment_id' - 'prescription_order_id' order by pi.created_at), '[]'::jsonb),
      order_row.prescription_status, order_row.decision_note
    from public.prescription_items pi where pi.appointment_id = a.id;
    delete from public.prescription_items where appointment_id = a.id;
    update public.doctor_prescription_orders
      set updated_by = actor_id_value, prescription_status = 'not_indicated', decision_note = trim(decision_note_value), allergies_reviewed = false
      where id = order_row.id returning * into order_row;
  else
    if exists (select 1 from public.prescription_items pi where pi.appointment_id = a.id)
      then raise exception 'A prescription already exists; update the prescription instead of replacing it with a no-medicine decision'; end if;
    insert into public.doctor_prescription_orders(
      appointment_id, created_by, updated_by, allergies_reviewed, prescription_status, decision_note
    ) values (a.id, actor_id_value, actor_id_value, false, 'not_indicated', trim(decision_note_value))
    returning * into order_row;
  end if;
  return next order_row;
end $$;
revoke execute on function public.record_doctor_no_prescription(uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.record_doctor_no_prescription(uuid, uuid, text, boolean) to service_role;

create or replace function public.save_doctor_prescription(
  appointment_id_value uuid,
  actor_id_value uuid,
  allergies_reviewed_value boolean,
  medicines_value jsonb
) returns setof public.doctor_prescription_orders
language plpgsql security definer set search_path = public as $$
declare
  a public.appointments;
  actor public.app_users;
  order_row public.doctor_prescription_orders;
  medicine jsonb;
  catalog_item public.doctor_clinical_catalog;
  medicine_name_value text;
  ingredient_value text;
  strength_value text;
  dosage_form_value text;
  reference_code_value text;
begin
  select * into a from public.appointments where id = appointment_id_value for update;
  if not found then raise exception 'Patient visit was not found'; end if;
  select * into actor from public.app_users where id = actor_id_value;
  if not found or actor.role not in ('doctor','head') or actor.status <> 'active' or actor.doctor_id is null
    or not exists(select 1 from public.doctors d where d.id = actor.doctor_id and d.specialty_id = a.specialty_id)
    then raise exception 'This doctor cannot prescribe for the selected department'; end if;
  if a.status not in ('confirmed','completed') or a.checked_in_at is null
    then raise exception 'The patient must be checked in before prescribing'; end if;
  if actor.role = 'doctor' then
    if not exists(select 1 from public.clinical_encounters e where e.appointment_id = a.id
      and e.doctor_id = actor.doctor_id and e.status = 'completed')
      then raise exception 'Complete your clinical result before prescribing'; end if;
  else
    if not exists(select 1 from public.clinical_encounters e where e.appointment_id = a.id and e.status = 'completed')
      or exists(select 1 from public.clinical_encounters e where e.appointment_id = a.id and e.status <> 'completed')
      then raise exception 'All clinical results must be completed before prescribing'; end if;
  end if;

  if jsonb_typeof(coalesce(medicines_value, '[]'::jsonb)) <> 'array'
    then raise exception 'Prescription medicines must be a list'; end if;
  if jsonb_array_length(coalesce(medicines_value, '[]'::jsonb)) not between 1 and 30
    then raise exception 'Add between 1 and 30 medicines to the prescription'; end if;
  if allergies_reviewed_value is not true then raise exception 'Review allergies and medication history before prescribing'; end if;

  select * into order_row from public.doctor_prescription_orders where appointment_id = a.id for update;
  if found then
    if actor.role = 'doctor' and order_row.created_by <> actor_id_value
      then raise exception 'Only the doctor who created this prescription or the department head may update it'; end if;
    insert into public.doctor_prescription_order_revisions(
      prescription_order_id, changed_by, allergies_reviewed, medicines, prescription_status, decision_note
    )
      select order_row.id, actor_id_value, order_row.allergies_reviewed,
        coalesce(jsonb_agg(to_jsonb(pi) - 'id' - 'appointment_id' - 'prescription_order_id' order by pi.created_at), '[]'::jsonb),
        order_row.prescription_status, order_row.decision_note
      from public.prescription_items pi where pi.prescription_order_id = order_row.id;
    update public.doctor_prescription_orders set updated_by = actor_id_value, allergies_reviewed = true,
      prescription_status = 'prescribed', decision_note = null
      where id = order_row.id returning * into order_row;
    delete from public.prescription_items where prescription_order_id = order_row.id;
  else
    insert into public.doctor_prescription_orders(appointment_id, created_by, updated_by, allergies_reviewed, prescription_status)
      values(a.id, actor_id_value, actor_id_value, true, 'prescribed') returning * into order_row;
  end if;

  for medicine in select value from jsonb_array_elements(medicines_value) loop
    if char_length(trim(coalesce(medicine->>'name',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'dosage',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'frequency',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'duration',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'route',''))) not between 2 and 120
      or coalesce(medicine->>'quantity','') !~ '^[0-9]+$'
      or (medicine->>'quantity')::numeric not between 1 and 1000
      then raise exception 'Prescription medicine details are invalid'; end if;
    if nullif(medicine->>'catalogItemId','') is not null then
      if (medicine->>'catalogItemId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then raise exception 'Prescription catalog item is invalid'; end if;
      select * into catalog_item from public.doctor_clinical_catalog c
        where c.id = (medicine->>'catalogItemId')::uuid and c.item_type = 'medicine' and c.is_active
          and ((c.scope_type = 'doctor' and c.doctor_id = actor.doctor_id)
            or (c.scope_type = 'specialty' and c.specialty_id = a.specialty_id));
      if not found then raise exception 'This medicine is not available to the selected department'; end if;
    else
      catalog_item := null;
    end if;
    if char_length(coalesce(medicine->>'activeIngredient','')) > 300
      or char_length(coalesce(medicine->>'strength','')) > 120
      or char_length(coalesce(medicine->>'dosageForm','')) > 120
      or char_length(coalesce(medicine->>'referenceCode','')) > 160
      then raise exception 'Prescription medicine details are invalid'; end if;
    medicine_name_value := coalesce(nullif(catalog_item.name,''), medicine->>'name');
    strength_value := coalesce(nullif(catalog_item.strength,''), nullif(trim(coalesce(medicine->>'strength','')),''));
    ingredient_value := coalesce(nullif(catalog_item.active_ingredient,''), nullif(trim(coalesce(medicine->>'activeIngredient','')),''));
    dosage_form_value := coalesce(nullif(catalog_item.dosage_form,''), nullif(trim(coalesce(medicine->>'dosageForm','')),''));
    reference_code_value := coalesce(nullif(catalog_item.reference_code,''), nullif(trim(coalesce(medicine->>'referenceCode','')),''));
    if strength_value is not null and catalog_item.id is not null then
      medicine_name_value := medicine_name_value || ' ' || strength_value;
    end if;
    insert into public.prescription_items(
      appointment_id, prescription_order_id, medicine_catalog_item_id, medicine_name, active_ingredient,
      strength, dosage_form, reference_code, dosage, frequency, duration, route, quantity, entered_by
    ) values (
      a.id, order_row.id, nullif(medicine->>'catalogItemId','')::uuid, medicine_name_value, ingredient_value,
      strength_value, dosage_form_value, reference_code_value, trim(medicine->>'dosage'),
      trim(medicine->>'frequency'), trim(medicine->>'duration'), trim(medicine->>'route'),
      (medicine->>'quantity')::integer, actor_id_value
    );
  end loop;
  return next order_row;
end $$;

revoke execute on function public.save_doctor_prescription(uuid,uuid,boolean,jsonb) from public, anon, authenticated;
grant execute on function public.save_doctor_prescription(uuid,uuid,boolean,jsonb) to service_role;

-- Keep the foreign key tags on each synthetic record for traceability.
alter table public.app_users add column if not exists demo_data_batch_id uuid references public.demo_data_batches(id) on delete restrict;
alter table public.patient_profiles add column if not exists demo_data_batch_id uuid references public.demo_data_batches(id) on delete restrict;
alter table public.patient_medical_profiles add column if not exists demo_data_batch_id uuid references public.demo_data_batches(id) on delete restrict;
alter table public.appointment_slots add column if not exists demo_data_batch_id uuid references public.demo_data_batches(id) on delete restrict;
alter table public.appointments add column if not exists demo_data_batch_id uuid references public.demo_data_batches(id) on delete restrict;
alter table public.clinical_encounters add column if not exists demo_data_batch_id uuid references public.demo_data_batches(id) on delete restrict;
alter table public.appointment_clinical_notes add column if not exists demo_data_batch_id uuid references public.demo_data_batches(id) on delete restrict;
alter table public.doctor_prescription_orders add column if not exists demo_data_batch_id uuid references public.demo_data_batches(id) on delete restrict;
alter table public.prescription_items add column if not exists demo_data_batch_id uuid references public.demo_data_batches(id) on delete restrict;
alter table public.queue_tickets add column if not exists demo_data_batch_id uuid references public.demo_data_batches(id) on delete restrict;
alter table public.payments add column if not exists demo_data_batch_id uuid references public.demo_data_batches(id) on delete restrict;
alter table public.clinic_notifications add column if not exists demo_data_batch_id uuid references public.demo_data_batches(id) on delete restrict;
alter table public.admin_events add column if not exists demo_data_batch_id uuid references public.demo_data_batches(id) on delete restrict;
alter table public.doctor_clinical_catalog add column if not exists demo_data_batch_id uuid references public.demo_data_batches(id) on delete restrict;

create index if not exists app_users_demo_batch_idx on public.app_users(demo_data_batch_id) where demo_data_batch_id is not null;
create index if not exists appointments_demo_batch_idx on public.appointments(demo_data_batch_id) where demo_data_batch_id is not null;
create index if not exists clinical_encounters_demo_batch_idx on public.clinical_encounters(demo_data_batch_id) where demo_data_batch_id is not null;
create index if not exists doctor_clinical_catalog_demo_batch_idx on public.doctor_clinical_catalog(demo_data_batch_id) where demo_data_batch_id is not null;
notify pgrst, 'reload schema';


commit;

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
    and (r.status='approved' or (r.status='pending' and r.leave_type='emergency'))
    and new.slot_date between r.start_date and r.end_date) then
    raise exception 'Doctor has active leave on this date';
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
      and not exists(select 1 from public.doctor_leave_requests r where r.doctor_id=d.id
        and (r.status='approved' or (r.status='pending' and r.leave_type='emergency'))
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


-- Consultation requests are attached to an existing encounter. Opinions are
-- append-only and attributed to their author; only the assigned clinician closes.
create table if not exists public.doctor_consultation_requests (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments(id) on delete restrict,
  encounter_id uuid not null references public.clinical_encounters(id) on delete restrict,
  requested_by uuid not null references public.app_users(id) on delete restrict,
  requesting_doctor_id uuid not null references public.doctors(id) on delete restrict,
  from_specialty_id uuid not null references public.clinic_specialties(id) on delete restrict,
  target_specialty_id uuid not null references public.clinic_specialties(id) on delete restrict,
  assigned_doctor_id uuid references public.doctors(id) on delete set null,
  status text not null default 'pending' check (status in ('pending','accepted','in_progress','completed','rejected','cancelled')),
  reason text not null check (char_length(trim(reason)) between 5 and 1000),
  clinical_question text not null check (char_length(trim(clinical_question)) between 10 and 4000),
  scheduled_at timestamptz,
  decision_note text,
  conclusion text,
  concluded_by uuid references public.app_users(id) on delete set null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (from_specialty_id <> target_specialty_id),
  check ((status <> 'completed') or (conclusion is not null and concluded_by is not null and completed_at is not null))
);
create index if not exists doctor_consultation_requests_target_status_idx
  on public.doctor_consultation_requests(target_specialty_id,status,created_at desc);
create index if not exists doctor_consultation_requests_assigned_status_idx
  on public.doctor_consultation_requests(assigned_doctor_id,status,created_at desc);
create unique index if not exists doctor_consultation_requests_active_encounter_target_idx
  on public.doctor_consultation_requests(encounter_id,target_specialty_id)
  where status in ('pending','accepted','in_progress');
alter table public.doctor_consultation_requests enable row level security;
revoke all on public.doctor_consultation_requests from public,anon,authenticated;
grant all on public.doctor_consultation_requests to service_role;

create table if not exists public.doctor_consultation_opinions (
  id uuid primary key default gen_random_uuid(),
  consultation_request_id uuid not null references public.doctor_consultation_requests(id) on delete restrict,
  author_user_id uuid not null references public.app_users(id) on delete restrict,
  author_doctor_id uuid not null references public.doctors(id) on delete restrict,
  opinion text not null check (char_length(trim(opinion)) between 10 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists doctor_consultation_opinions_request_idx
  on public.doctor_consultation_opinions(consultation_request_id,created_at);
alter table public.doctor_consultation_opinions enable row level security;
revoke all on public.doctor_consultation_opinions from public,anon,authenticated;
grant all on public.doctor_consultation_opinions to service_role;

create or replace function public.create_doctor_consultation_request(
  actor_id_value uuid, encounter_id_value uuid, target_specialty_id_value uuid,
  reason_value text, question_value text
) returns setof public.doctor_consultation_requests
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; encounter_row public.clinical_encounters; appointment_row public.appointments;
  source_doctor public.doctors; target_specialty public.clinic_specialties;
  reason_text text := trim(coalesce(reason_value,'')); question_text text := trim(coalesce(question_value,''));
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role <> 'doctor' or actor.doctor_id is null then raise exception 'Only an active doctor can request consultation'; end if;
  select * into encounter_row from public.clinical_encounters where id=encounter_id_value;
  if not found or encounter_row.doctor_id is distinct from actor.doctor_id or encounter_row.status not in ('in_progress','completed') then
    raise exception 'Encounter is outside this doctor scope or not ready for consultation';
  end if;
  select * into appointment_row from public.appointments where id=encounter_row.appointment_id;
  if not found or appointment_row.status not in ('confirmed','completed') or appointment_row.checked_in_at is null then raise exception 'Consultation requires a checked-in encounter'; end if;
  select * into source_doctor from public.doctors where id=actor.doctor_id and clinic_owned and is_active;
  if not found or source_doctor.specialty_id is distinct from encounter_row.specialty_id then raise exception 'Encounter specialty does not match the doctor'; end if;
  select * into target_specialty from public.clinic_specialties where id=target_specialty_id_value and clinic_owned and is_active;
  if not found or target_specialty.id=source_doctor.specialty_id then raise exception 'Choose a different active clinic specialty'; end if;
  if char_length(reason_text) not between 5 and 1000 or char_length(question_text) not between 10 and 4000 then raise exception 'Consultation content is invalid'; end if;
  return query insert into public.doctor_consultation_requests(
    appointment_id,encounter_id,requested_by,requesting_doctor_id,from_specialty_id,target_specialty_id,reason,clinical_question)
    values(appointment_row.id,encounter_row.id,actor.id,source_doctor.id,source_doctor.specialty_id,target_specialty.id,reason_text,question_text)
    returning *;
end $$;
revoke execute on function public.create_doctor_consultation_request(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.create_doctor_consultation_request(uuid,uuid,uuid,text,text) to service_role;

create or replace function public.review_doctor_consultation_request(
  actor_id_value uuid, request_id_value uuid, decision_value text,
  assigned_doctor_id_value uuid default null, scheduled_at_value timestamptz default null, note_value text default ''
) returns setof public.doctor_consultation_requests
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; request_row public.doctor_consultation_requests; head_specialty uuid;
  assignee public.doctors; note_text text := trim(coalesce(note_value,''));
begin
  if decision_value not in ('accepted','rejected') then raise exception 'Invalid consultation decision'; end if;
  if decision_value='rejected' and char_length(note_text)<5 then raise exception 'A reason is required when rejecting consultation'; end if;
  if char_length(note_text)>1000 then raise exception 'Decision note is too long'; end if;
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role <> 'head' or actor.doctor_id is null then raise exception 'Only an active department head can route consultation'; end if;
  select specialty_id into head_specialty from public.doctors where id=actor.doctor_id and clinic_owned and is_active;
  if head_specialty is null then raise exception 'Department head specialty is unavailable'; end if;
  select * into request_row from public.doctor_consultation_requests where id=request_id_value for update;
  if not found or request_row.status<>'pending' then raise exception 'Consultation request is no longer pending'; end if;
  if request_row.target_specialty_id is distinct from head_specialty then raise exception 'Consultation is outside the reviewer specialty'; end if;
  if decision_value='accepted' then
    if assigned_doctor_id_value is null then raise exception 'Assign an active doctor before accepting consultation'; end if;
    select * into assignee from public.doctors where id=assigned_doctor_id_value and clinic_owned and is_active
      and specialty_id=request_row.target_specialty_id;
    if not found then raise exception 'Assigned doctor is not active in the receiving specialty'; end if;
    if scheduled_at_value is not null and scheduled_at_value < now() then raise exception 'Consultation time must be in the future'; end if;
  end if;
  update public.doctor_consultation_requests set status=decision_value,assigned_doctor_id=case when decision_value='accepted' then assignee.id else null end,
    scheduled_at=case when decision_value='accepted' then scheduled_at_value else null end,
    decision_note=nullif(note_text,''),updated_at=now()
    where id=request_row.id returning * into request_row;
  return next request_row;
end $$;
revoke execute on function public.review_doctor_consultation_request(uuid,uuid,text,uuid,timestamptz,text) from public,anon,authenticated;
grant execute on function public.review_doctor_consultation_request(uuid,uuid,text,uuid,timestamptz,text) to service_role;

create or replace function public.start_doctor_consultation(actor_id_value uuid, request_id_value uuid)
returns setof public.doctor_consultation_requests
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; request_row public.doctor_consultation_requests;
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role not in ('doctor','head') or actor.doctor_id is null then raise exception 'Only an active assigned doctor can start consultation'; end if;
  select * into request_row from public.doctor_consultation_requests where id=request_id_value for update;
  if not found or request_row.assigned_doctor_id is distinct from actor.doctor_id then raise exception 'Consultation is outside this doctor assignment'; end if;
  if request_row.status='in_progress' then return next request_row; return; end if;
  if request_row.status<>'accepted' then raise exception 'Consultation is not accepted'; end if;
  update public.doctor_consultation_requests set status='in_progress',updated_at=now() where id=request_row.id returning * into request_row;
  return next request_row;
end $$;
revoke execute on function public.start_doctor_consultation(uuid,uuid) from public,anon,authenticated;
grant execute on function public.start_doctor_consultation(uuid,uuid) to service_role;

create or replace function public.add_doctor_consultation_opinion(actor_id_value uuid, request_id_value uuid, opinion_value text)
returns setof public.doctor_consultation_opinions
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; request_row public.doctor_consultation_requests; opinion_row public.doctor_consultation_opinions;
  opinion_text text := trim(coalesce(opinion_value,''));
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role not in ('doctor','head') or actor.doctor_id is null then raise exception 'Only an active clinician can add a consultation opinion'; end if;
  select * into request_row from public.doctor_consultation_requests where id=request_id_value for update;
  if not found or request_row.assigned_doctor_id is distinct from actor.doctor_id then raise exception 'Consultation is outside this doctor assignment'; end if;
  if request_row.status not in ('accepted','in_progress') then raise exception 'Consultation is not open for opinions'; end if;
  if char_length(opinion_text) not between 10 and 4000 then raise exception 'Opinion must be 10 to 4000 characters'; end if;
  insert into public.doctor_consultation_opinions(consultation_request_id,author_user_id,author_doctor_id,opinion)
    values(request_row.id,actor.id,actor.doctor_id,opinion_text) returning * into opinion_row;
  update public.doctor_consultation_requests set status='in_progress',updated_at=now() where id=request_row.id;
  return next opinion_row;
end $$;
revoke execute on function public.add_doctor_consultation_opinion(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.add_doctor_consultation_opinion(uuid,uuid,text) to service_role;

create or replace function public.complete_doctor_consultation(actor_id_value uuid, request_id_value uuid, conclusion_value text)
returns setof public.doctor_consultation_requests
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; request_row public.doctor_consultation_requests; conclusion_text text := trim(coalesce(conclusion_value,''));
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role not in ('doctor','head') or actor.doctor_id is null then raise exception 'Only an active assigned doctor can conclude consultation'; end if;
  select * into request_row from public.doctor_consultation_requests where id=request_id_value for update;
  if not found or request_row.assigned_doctor_id is distinct from actor.doctor_id then raise exception 'Consultation is outside this doctor assignment'; end if;
  if request_row.status<>'in_progress' then raise exception 'Consultation is not in progress'; end if;
  if char_length(conclusion_text) not between 10 and 4000 then raise exception 'Conclusion must be 10 to 4000 characters'; end if;
  update public.doctor_consultation_requests set status='completed',conclusion=conclusion_text,concluded_by=actor.id,completed_at=now(),updated_at=now()
    where id=request_row.id returning * into request_row;
  return next request_row;
end $$;
revoke execute on function public.complete_doctor_consultation(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.complete_doctor_consultation(uuid,uuid,text) to service_role;

create or replace function public.cancel_doctor_consultation_request(actor_id_value uuid, request_id_value uuid)
returns setof public.doctor_consultation_requests
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; request_row public.doctor_consultation_requests;
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role <> 'doctor' or actor.doctor_id is null then raise exception 'Only the requesting doctor can cancel consultation'; end if;
  select * into request_row from public.doctor_consultation_requests where id=request_id_value for update;
  if not found or request_row.requesting_doctor_id is distinct from actor.doctor_id then raise exception 'Consultation is outside this doctor scope'; end if;
  if request_row.status<>'pending' then raise exception 'Only a pending consultation can be cancelled'; end if;
  update public.doctor_consultation_requests set status='cancelled',updated_at=now() where id=request_row.id returning * into request_row;
  return next request_row;
end $$;
revoke execute on function public.cancel_doctor_consultation_request(uuid,uuid) from public,anon,authenticated;
grant execute on function public.cancel_doctor_consultation_request(uuid,uuid) to service_role;
notify pgrst,'reload schema';


-- Quality reviews record requests and responses without mutating clinical notes,
-- diagnoses, prescriptions, or the completed encounter itself.
create table if not exists public.doctor_medical_record_reviews (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments(id) on delete restrict,
  encounter_id uuid not null references public.clinical_encounters(id) on delete restrict,
  specialty_id uuid not null references public.clinic_specialties(id) on delete restrict,
  clinician_doctor_id uuid not null references public.doctors(id) on delete restrict,
  opened_by uuid not null references public.app_users(id) on delete restrict,
  purpose text not null check (char_length(trim(purpose)) between 10 and 1000),
  findings text not null check (char_length(trim(findings)) between 10 and 4000),
  status text not null default 'open' check (status in ('open','awaiting_correction','resubmitted','resolved','closed')),
  latest_request text,
  doctor_response text,
  responded_by uuid references public.app_users(id) on delete set null,
  responded_at timestamptz,
  resolution_note text,
  resolved_by uuid references public.app_users(id) on delete set null,
  resolved_at timestamptz,
  closed_by uuid references public.app_users(id) on delete set null,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (latest_request is null or char_length(latest_request) <= 4000),
  check (doctor_response is null or char_length(doctor_response) <= 4000),
  check (resolution_note is null or char_length(resolution_note) <= 1000)
);
create index if not exists doctor_medical_record_reviews_doctor_status_idx
  on public.doctor_medical_record_reviews(clinician_doctor_id,status,created_at desc);
create index if not exists doctor_medical_record_reviews_specialty_status_idx
  on public.doctor_medical_record_reviews(specialty_id,status,created_at desc);
alter table public.doctor_medical_record_reviews enable row level security;
revoke all on public.doctor_medical_record_reviews from public,anon,authenticated;
grant all on public.doctor_medical_record_reviews to service_role;

create table if not exists public.doctor_medical_record_review_events (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.doctor_medical_record_reviews(id) on delete restrict,
  actor_user_id uuid not null references public.app_users(id) on delete restrict,
  actor_role text not null check (actor_role in ('doctor','head')),
  event_type text not null check (event_type in ('opened','correction_requested','doctor_responded','resolved','closed')),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists doctor_medical_record_review_events_review_idx
  on public.doctor_medical_record_review_events(review_id,created_at);
alter table public.doctor_medical_record_review_events enable row level security;
revoke all on public.doctor_medical_record_review_events from public,anon,authenticated;
grant all on public.doctor_medical_record_review_events to service_role;

create or replace function public.open_doctor_medical_record_review(
  actor_id_value uuid, appointment_id_value uuid, encounter_id_value uuid, purpose_value text, findings_value text
) returns setof public.doctor_medical_record_reviews
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; head_specialty uuid; appointment_row public.appointments; encounter_row public.clinical_encounters; review_row public.doctor_medical_record_reviews;
  purpose_text text:=trim(coalesce(purpose_value,'')); findings_text text:=trim(coalesce(findings_value,''));
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role<>'head' or actor.doctor_id is null then raise exception 'Only an active department head can open a record review'; end if;
  select specialty_id into head_specialty from public.doctors where id=actor.doctor_id and clinic_owned and is_active;
  if head_specialty is null then raise exception 'Department head specialty is unavailable'; end if;
  select * into appointment_row from public.appointments where id=appointment_id_value and specialty_id=head_specialty and status='completed';
  if not found then raise exception 'Completed appointment is outside the reviewer specialty'; end if;
  select * into encounter_row from public.clinical_encounters where id=encounter_id_value and appointment_id=appointment_row.id
    and specialty_id=head_specialty and status='completed';
  if not found then raise exception 'Completed encounter was not found'; end if;
  if actor.doctor_id=encounter_row.doctor_id then raise exception 'A department head cannot review their own encounter'; end if;
  if not exists(select 1 from public.appointment_clinical_notes where appointment_id=appointment_row.id) then raise exception 'Completed clinical note was not found'; end if;
  if char_length(purpose_text) not between 10 and 1000 or char_length(findings_text) not between 10 and 4000 then raise exception 'Review purpose and findings are invalid'; end if;
  insert into public.doctor_medical_record_reviews(appointment_id,encounter_id,specialty_id,clinician_doctor_id,opened_by,purpose,findings)
    values(appointment_row.id,encounter_row.id,head_specialty,encounter_row.doctor_id,actor.id,purpose_text,findings_text) returning * into review_row;
  insert into public.doctor_medical_record_review_events(review_id,actor_user_id,actor_role,event_type,note)
    values(review_row.id,actor.id,'head','opened',purpose_text);
  return next review_row;
end $$;
revoke execute on function public.open_doctor_medical_record_review(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.open_doctor_medical_record_review(uuid,uuid,uuid,text,text) to service_role;

create or replace function public.request_doctor_medical_record_correction(actor_id_value uuid, review_id_value uuid, note_value text)
returns setof public.doctor_medical_record_reviews
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; review_row public.doctor_medical_record_reviews; head_specialty uuid; note_text text:=trim(coalesce(note_value,''));
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role<>'head' or actor.doctor_id is null then raise exception 'Only an active department head can request correction'; end if;
  select specialty_id into head_specialty from public.doctors where id=actor.doctor_id and clinic_owned and is_active;
  select * into review_row from public.doctor_medical_record_reviews where id=review_id_value for update;
  if not found or review_row.specialty_id is distinct from head_specialty then raise exception 'Record review is outside the reviewer specialty'; end if;
  if review_row.status not in ('open','resubmitted') then raise exception 'Record review is not ready for a correction request'; end if;
  if char_length(note_text) not between 10 and 4000 then raise exception 'Correction request must be 10 to 4000 characters'; end if;
  update public.doctor_medical_record_reviews set status='awaiting_correction',latest_request=note_text,updated_at=now()
    where id=review_row.id returning * into review_row;
  insert into public.doctor_medical_record_review_events(review_id,actor_user_id,actor_role,event_type,note)
    values(review_row.id,actor.id,'head','correction_requested',note_text);
  return next review_row;
end $$;
revoke execute on function public.request_doctor_medical_record_correction(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.request_doctor_medical_record_correction(uuid,uuid,text) to service_role;

create or replace function public.respond_doctor_medical_record_review(actor_id_value uuid, review_id_value uuid, response_value text)
returns setof public.doctor_medical_record_reviews
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; review_row public.doctor_medical_record_reviews; response_text text:=trim(coalesce(response_value,''));
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role not in ('doctor','head') or actor.doctor_id is null then raise exception 'Only the responsible doctor can respond to a record review'; end if;
  select * into review_row from public.doctor_medical_record_reviews where id=review_id_value for update;
  if not found or review_row.clinician_doctor_id is distinct from actor.doctor_id then raise exception 'Record review is outside this doctor scope'; end if;
  if review_row.status<>'awaiting_correction' then raise exception 'Record review is not awaiting a response'; end if;
  if char_length(response_text) not between 10 and 4000 then raise exception 'Doctor response must be 10 to 4000 characters'; end if;
  update public.doctor_medical_record_reviews set status='resubmitted',doctor_response=response_text,responded_by=actor.id,responded_at=now(),updated_at=now()
    where id=review_row.id returning * into review_row;
  insert into public.doctor_medical_record_review_events(review_id,actor_user_id,actor_role,event_type,note)
    values(review_row.id,actor.id,'doctor','doctor_responded',response_text);
  return next review_row;
end $$;
revoke execute on function public.respond_doctor_medical_record_review(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.respond_doctor_medical_record_review(uuid,uuid,text) to service_role;

create or replace function public.resolve_doctor_medical_record_review(actor_id_value uuid, review_id_value uuid, note_value text default '')
returns setof public.doctor_medical_record_reviews
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; review_row public.doctor_medical_record_reviews; head_specialty uuid; note_text text:=trim(coalesce(note_value,''));
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role<>'head' or actor.doctor_id is null then raise exception 'Only an active department head can resolve a record review'; end if;
  select specialty_id into head_specialty from public.doctors where id=actor.doctor_id and clinic_owned and is_active;
  select * into review_row from public.doctor_medical_record_reviews where id=review_id_value for update;
  if not found or review_row.specialty_id is distinct from head_specialty then raise exception 'Record review is outside the reviewer specialty'; end if;
  if review_row.status not in ('open','resubmitted') then raise exception 'Record review is not ready to resolve'; end if;
  if char_length(note_text)>1000 then raise exception 'Resolution note is too long'; end if;
  update public.doctor_medical_record_reviews set status='resolved',resolution_note=nullif(note_text,''),resolved_by=actor.id,resolved_at=now(),updated_at=now()
    where id=review_row.id returning * into review_row;
  insert into public.doctor_medical_record_review_events(review_id,actor_user_id,actor_role,event_type,note)
    values(review_row.id,actor.id,'head','resolved',nullif(note_text,''));
  return next review_row;
end $$;
revoke execute on function public.resolve_doctor_medical_record_review(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.resolve_doctor_medical_record_review(uuid,uuid,text) to service_role;

create or replace function public.close_doctor_medical_record_review(actor_id_value uuid, review_id_value uuid)
returns setof public.doctor_medical_record_reviews
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; review_row public.doctor_medical_record_reviews; head_specialty uuid;
begin
  select * into actor from public.app_users where id=actor_id_value and status='active';
  if not found or actor.role<>'head' or actor.doctor_id is null then raise exception 'Only an active department head can close a record review'; end if;
  select specialty_id into head_specialty from public.doctors where id=actor.doctor_id and clinic_owned and is_active;
  select * into review_row from public.doctor_medical_record_reviews where id=review_id_value for update;
  if not found or review_row.specialty_id is distinct from head_specialty then raise exception 'Record review is outside the reviewer specialty'; end if;
  if review_row.status<>'resolved' then raise exception 'Only a resolved record review can be closed'; end if;
  update public.doctor_medical_record_reviews set status='closed',closed_by=actor.id,closed_at=now(),updated_at=now()
    where id=review_row.id returning * into review_row;
  insert into public.doctor_medical_record_review_events(review_id,actor_user_id,actor_role,event_type)
    values(review_row.id,actor.id,'head','closed');
  return next review_row;
end $$;
revoke execute on function public.close_doctor_medical_record_review(uuid,uuid) from public,anon,authenticated;
grant execute on function public.close_doctor_medical_record_review(uuid,uuid) to service_role;
notify pgrst,'reload schema';

-- Canonical snapshot: patient-confirmed leave coordination.
-- Patient-confirmed rescheduling to coordinate an approved leave request.
-- Appointment and payment records remain attached to the same appointment.
create table if not exists public.doctor_appointment_reschedule_proposals (
  id uuid primary key default gen_random_uuid(),
  leave_request_id uuid not null references public.doctor_leave_requests(id) on delete restrict,
  appointment_id uuid not null references public.appointments(id) on delete restrict,
  owner_profile_id uuid not null references public.patient_profiles(id) on delete restrict,
  source_doctor_id uuid not null references public.doctors(id) on delete restrict,
  target_slot_id uuid not null references public.appointment_slots(id) on delete restrict,
  proposed_by uuid not null references public.app_users(id) on delete restrict,
  reason text not null check (char_length(trim(reason)) between 10 and 500),
  status text not null default 'pending' check (status in ('pending','accepted','declined','cancelled')),
  patient_note text check (patient_note is null or char_length(patient_note) <= 500),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists doctor_reschedule_proposals_appointment_idx
  on public.doctor_appointment_reschedule_proposals(appointment_id, created_at desc);
create index if not exists doctor_reschedule_proposals_leave_idx
  on public.doctor_appointment_reschedule_proposals(leave_request_id, status);
create unique index if not exists doctor_reschedule_proposals_one_pending_per_appointment_idx
  on public.doctor_appointment_reschedule_proposals(appointment_id) where status='pending';
alter table public.doctor_appointment_reschedule_proposals enable row level security;
revoke all on public.doctor_appointment_reschedule_proposals from public, anon, authenticated;
grant all on public.doctor_appointment_reschedule_proposals to service_role;

create or replace function public.cancel_stale_doctor_reschedule_proposals()
returns trigger language plpgsql set search_path=public as $$
begin
  if old.status='pending' and (new.status<>'pending' or new.start_date is distinct from old.start_date or new.end_date is distinct from old.end_date) then
    update public.doctor_appointment_reschedule_proposals set status='cancelled',responded_at=now(),updated_at=now()
      where leave_request_id=new.id and status='pending';
  end if;
  return new;
end $$;
drop trigger if exists cancel_stale_doctor_reschedule_proposals on public.doctor_leave_requests;
create trigger cancel_stale_doctor_reschedule_proposals after update of status,start_date,end_date
on public.doctor_leave_requests for each row execute function public.cancel_stale_doctor_reschedule_proposals();

-- A slot's capacity is shared by bookings and referrals. Serialize booking
-- claims against referral reservations so a proposed slot cannot overbook.
create or replace function public.enforce_clinic_slot_total_capacity()
returns trigger language plpgsql set search_path=public as $$
declare referral_count integer;
begin
  if new.booked_count > old.booked_count or new.capacity < old.capacity then
    select count(*) into referral_count from public.clinical_encounters where referred_slot_id=old.id;
    if new.booked_count + referral_count > new.capacity then
      raise exception 'Appointment slot capacity is reserved by bookings and referrals';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists enforce_clinic_slot_total_capacity on public.appointment_slots;
create trigger enforce_clinic_slot_total_capacity before update of booked_count,capacity
on public.appointment_slots for each row execute function public.enforce_clinic_slot_total_capacity();

-- Protect every reschedule path against a payment that is still being reconciled.
create or replace function public.prevent_reschedule_during_pending_payment()
returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.appointment_slot_id is distinct from old.appointment_slot_id and
    (old.payment_status='pending' or exists(select 1 from public.payments p where p.appointment_id=old.id
      and p.provider='paypal' and p.status='pending')) then
    raise exception 'Appointment payment is being reconciled';
  end if;
  return new;
end $$;
drop trigger if exists prevent_reschedule_during_pending_payment on public.appointments;
create trigger prevent_reschedule_during_pending_payment before update of appointment_slot_id
on public.appointments for each row execute function public.prevent_reschedule_during_pending_payment();

create or replace function public.cancel_stale_appointment_reschedule_proposals()
returns trigger language plpgsql set search_path=public as $$
begin
  if old.appointment_slot_id is distinct from new.appointment_slot_id or new.status not in ('pending','confirmed') then
    update public.doctor_appointment_reschedule_proposals set status='cancelled',responded_at=now(),updated_at=now()
      where appointment_id=new.id and status='pending';
  end if;
  return new;
end $$;
drop trigger if exists cancel_stale_appointment_reschedule_proposals on public.appointments;
create trigger cancel_stale_appointment_reschedule_proposals after update of appointment_slot_id,status
on public.appointments for each row execute function public.cancel_stale_appointment_reschedule_proposals();

create or replace function public.create_doctor_appointment_reschedule_proposal(
  actor_id_value uuid, leave_request_id_value uuid, appointment_id_value uuid,
  target_slot_id_value uuid, reason_value text
) returns setof public.doctor_appointment_reschedule_proposals
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; head_doctor public.doctors; leave_row public.doctor_leave_requests;
  appointment_row public.appointments; owner_row public.patient_profiles; target_slot public.appointment_slots;
  target_doctor public.doctors; recommendation date; reason_text text := trim(coalesce(reason_value,'')); referral_count integer;
  proposal_row public.doctor_appointment_reschedule_proposals;
begin
  select * into actor from public.app_users where id=actor_id_value and role='head' and status='active';
  if not found or actor.doctor_id is null then raise exception 'Only an active department head can propose a reschedule'; end if;
  select * into head_doctor from public.doctors where id=actor.doctor_id and clinic_owned;
  if not found or head_doctor.specialty_id is null then raise exception 'Department head has no clinic specialty'; end if;
  select * into leave_row from public.doctor_leave_requests where id=leave_request_id_value for update;
  if not found or leave_row.status<>'pending' then raise exception 'Leave request is no longer pending'; end if;
  if leave_row.specialty_id is distinct from head_doctor.specialty_id then raise exception 'Leave request is outside the reviewer specialty'; end if;
  if leave_row.doctor_id=actor.doctor_id then raise exception 'A department head cannot coordinate their own leave'; end if;
  select * into appointment_row from public.appointments where id=appointment_id_value;
  if not found or appointment_row.doctor_id is distinct from leave_row.doctor_id
    or appointment_row.appointment_date not between leave_row.start_date and leave_row.end_date
    or appointment_row.status not in ('pending','confirmed') or appointment_row.checked_in_at is not null then
    raise exception 'Appointment is no longer affected by this leave request';
  end if;
  if appointment_row.specialty_id is distinct from leave_row.specialty_id then raise exception 'Appointment is outside the leave specialty'; end if;
  if appointment_row.payment_status='pending' or exists(select 1 from public.payments p where p.appointment_id=appointment_row.id
      and p.provider='paypal' and p.status='pending') then raise exception 'Appointment payment is being reconciled'; end if;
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
  if not found or target_doctor.specialty_id is distinct from appointment_row.specialty_id
    or (target_slot.specialty_id is not null and target_slot.specialty_id is distinct from appointment_row.specialty_id)
    or (target_doctor.unavailable_from is not null and target_slot.slot_date between target_doctor.unavailable_from and target_doctor.unavailable_to)
    or exists(select 1 from public.doctor_leave_requests lr where lr.doctor_id=target_doctor.id and lr.status='approved'
      and target_slot.slot_date between lr.start_date and lr.end_date) then
    raise exception 'Target doctor is unavailable or outside the appointment specialty';
  end if;
  select count(*) into referral_count from public.clinical_encounters where referred_slot_id=target_slot.id;
  if target_slot.booked_count + referral_count >= target_slot.capacity then raise exception 'Target slot is full'; end if;
  if appointment_row.follow_up_from_appointment_id is not null then
    select follow_up_date into recommendation from public.appointment_clinical_notes where appointment_id=appointment_row.follow_up_from_appointment_id;
    if recommendation is null or target_slot.slot_date < recommendation then raise exception 'Target slot is before the recommended follow-up date'; end if;
  end if;
  insert into public.doctor_appointment_reschedule_proposals(
    leave_request_id,appointment_id,owner_profile_id,source_doctor_id,target_slot_id,proposed_by,reason
  ) values(leave_row.id,appointment_row.id,appointment_row.owner_profile_id,appointment_row.doctor_id,target_slot.id,actor.id,reason_text)
  returning * into proposal_row;
  insert into public.clinic_notifications(recipient_user_id,event_type,event_key,title,message,appointment_id,metadata)
    select u.id,'patient_reschedule_proposed','patient_reschedule_proposed:'||proposal_row.id,
      'Bác sĩ đề xuất đổi lịch khám','Trưởng khoa đề xuất một khung giờ khác do lịch bác sĩ thay đổi. Mở phiếu khám để xem và xác nhận.',
      proposal_row.appointment_id,jsonb_build_object('proposalId',proposal_row.id,'status','pending')
    from public.app_users u where u.firebase_uid=owner_row.firebase_uid and u.role='patient' and u.status='active'
    on conflict(event_key) do nothing;
  return next proposal_row;
end $$;
revoke execute on function public.create_doctor_appointment_reschedule_proposal(uuid,uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.create_doctor_appointment_reschedule_proposal(uuid,uuid,uuid,uuid,text) to service_role;

create or replace function public.respond_doctor_appointment_reschedule_proposal(
  actor_firebase_uid_value text, proposal_id_value uuid, decision_value text, note_value text default ''
) returns setof public.doctor_appointment_reschedule_proposals
language plpgsql security definer set search_path=public as $$
declare actor public.app_users; proposal public.doctor_appointment_reschedule_proposals;
  leave_row public.doctor_leave_requests; appointment_row public.appointments; owner_id uuid; rescheduled public.appointments;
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
    for recipient in
      select u.id from public.app_users u join public.doctors d on d.id=u.doctor_id
      where u.status='active' and (u.id=proposal.proposed_by or d.id=proposal.source_doctor_id or d.id=rescheduled.doctor_id)
    loop
      insert into public.clinic_notifications(recipient_user_id,event_type,event_key,title,message,appointment_id,metadata)
      values(recipient,'doctor_reschedule_patient_accepted','doctor_reschedule_patient_accepted:'||proposal.id||':'||recipient,
        'Bệnh nhân đã xác nhận đổi lịch','Lịch hẹn đã được chuyển theo đề xuất của trưởng khoa.',proposal.appointment_id,
        jsonb_build_object('proposalId',proposal.id,'status','accepted')) on conflict(event_key) do nothing;
    end loop;
    insert into public.clinic_notifications(recipient_user_id,event_type,event_key,title,message,appointment_id,metadata)
      select u.id,'patient_reschedule_completed','patient_reschedule_completed:'||proposal.id,
        'Đã đổi lịch khám','Lịch khám của bạn đã được chuyển theo khung giờ bạn xác nhận.',proposal.appointment_id,
        jsonb_build_object('proposalId',proposal.id,'status','accepted')
      from public.app_users u where u.id=actor.id on conflict(event_key) do nothing;
  else
    update public.doctor_appointment_reschedule_proposals set status='declined',patient_note=nullif(note_text,''),responded_at=now(),updated_at=now()
      where id=proposal.id returning * into proposal;
    for recipient in
      select u.id from public.app_users u join public.doctors d on d.id=u.doctor_id
      where u.status='active' and (u.id=proposal.proposed_by or d.id=proposal.source_doctor_id)
    loop
      insert into public.clinic_notifications(recipient_user_id,event_type,event_key,title,message,appointment_id,metadata)
      values(recipient,'doctor_reschedule_patient_declined','doctor_reschedule_patient_declined:'||proposal.id||':'||recipient,
        'Bệnh nhân chưa đồng ý đổi lịch','Vui lòng liên hệ bệnh nhân để trao đổi phương án phù hợp.',proposal.appointment_id,
        jsonb_build_object('proposalId',proposal.id,'status','declined')) on conflict(event_key) do nothing;
    end loop;
  end if;
  return next proposal;
end $$;
revoke execute on function public.respond_doctor_appointment_reschedule_proposal(text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.respond_doctor_appointment_reschedule_proposal(text,uuid,text,text) to service_role;

notify pgrst,'reload schema';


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

create index if not exists appointments_admin_created_page_idx
  on public.appointments(created_at desc, id);
create index if not exists appointments_admin_date_status_page_idx
  on public.appointments(appointment_date, status, id);
create index if not exists payments_appointment_status_method_idx
  on public.payments(appointment_id, status, method, provider);

create or replace function public.admin_transition_appointment(
  actor_id_value uuid,
  appointment_id_value uuid,
  status_value text,
  reason_value text
) returns setof public.appointments
language plpgsql security definer set search_path = public as $$
declare
  actor public.app_users;
  appointment_row public.appointments;
  updated_row public.appointments;
  reason_text text := trim(coalesce(reason_value, ''));
  appointment_time_value time;
begin
  select * into actor from public.app_users
  where id = actor_id_value and status = 'active' and role = 'admin' for update;
  if not found then raise exception 'Admin access required'; end if;
  if status_value is null or status_value not in ('confirmed', 'cancelled', 'no_show') then raise exception 'Invalid appointment status'; end if;
  if char_length(reason_text) < 5 or char_length(reason_text) > 500 then raise exception 'Reason must contain 5 to 500 characters'; end if;

  select * into appointment_row from public.appointments where id = appointment_id_value for update;
  if not found then return; end if;
  if appointment_row.status = status_value then return next appointment_row; return; end if;
  if appointment_row.status not in ('pending', 'confirmed') then raise exception 'Appointment is closed'; end if;

  if status_value = 'confirmed' then
    if appointment_row.status <> 'pending' then raise exception 'Appointment transition is not allowed'; end if;
    if appointment_row.checked_in_at is not null
      or exists(select 1 from public.clinical_encounters e where e.appointment_id = appointment_row.id and e.status in ('in_progress','completed')) then
      raise exception 'Appointment transition is not allowed after check-in';
    end if;
    if appointment_row.payment_status in ('pending','refunded')
      or exists(select 1 from public.payments p where p.appointment_id = appointment_row.id and p.status in ('pending','refunded')) then
      raise exception 'Payment review is required before confirmation';
    end if;
    if appointment_row.deposit_amount > 0 and appointment_row.payment_status <> 'paid' then
      raise exception 'Required payment must be confirmed before appointment confirmation';
    end if;
  elsif status_value = 'cancelled' then
    if appointment_row.checked_in_at is not null
      or exists(select 1 from public.clinical_encounters e where e.appointment_id = appointment_row.id and e.status in ('in_progress','completed')) then
      raise exception 'Appointment transition is not allowed after check-in';
    end if;
    if appointment_row.payment_status in ('paid','pending','refunded')
      or exists(select 1 from public.payments p where p.appointment_id = appointment_row.id and p.status in ('pending','paid','refunded')) then
      raise exception 'Payment review is required before cancellation';
    end if;
  elsif status_value = 'no_show' then
    if appointment_row.status <> 'confirmed' or appointment_row.checked_in_at is not null or appointment_row.clinician_absent
      or exists(select 1 from public.clinical_encounters e where e.appointment_id = appointment_row.id and e.status in ('in_progress','completed')) then
      raise exception 'Appointment transition is not allowed';
    end if;
    appointment_time_value := coalesce(appointment_row.appointment_start_time, appointment_row.appointment_time);
    if appointment_time_value is null then raise exception 'Appointment start time is unavailable'; end if;
    if appointment_row.payment_status in ('pending','refunded')
      or exists(select 1 from public.payments p where p.appointment_id = appointment_row.id and p.status in ('pending','refunded')) then
      raise exception 'Payment review is required before recording no-show';
    end if;
    if appointment_row.appointment_date + appointment_time_value + interval '15 minutes'
      + make_interval(mins => greatest(coalesce(appointment_row.delay_minutes, 0), 0))
      > (now() at time zone 'Asia/Ho_Chi_Minh') then
      raise exception 'Appointment has not started';
    end if;
  end if;

  select * into updated_row from public.transition_clinic_appointment(
    appointment_row.id, null, null, status_value
  );
  if updated_row.id is null then raise exception 'Appointment transition failed'; end if;

  insert into public.admin_events(
    actor_firebase_uid, actor_email, actor_role, event_type, entity_type, entity_id, message, metadata
  ) values (
    actor.firebase_uid, actor.email, actor.role, 'appointment_status_updated', 'appointment', appointment_row.id,
    'Admin changed appointment status to ' || status_value || '.',
    jsonb_build_object('status_before', appointment_row.status, 'status_after', status_value,
      'reason', reason_text, 'changed_at', now())
  );

  return next updated_row;
end;
$$;

revoke all on function public.admin_transition_appointment(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_transition_appointment(uuid, uuid, text, text) to service_role;
create or replace function public.admin_update_appointment_disruption(
  actor_id_value uuid,
  appointment_id_value uuid,
  kind_value text,
  minutes_value integer,
  reason_value text
) returns setof public.appointments
language plpgsql security definer set search_path = public as $$
declare
  actor public.app_users;
  appointment_row public.appointments;
  updated_row public.appointments;
  recipient_id uuid;
  reason_text text := trim(coalesce(reason_value, ''));
  event_type_value text;
begin
  select * into actor from public.app_users
  where id = actor_id_value and status = 'active' and role = 'admin' for update;
  if not found then raise exception 'Admin access required'; end if;
  if kind_value is null or kind_value not in ('delay', 'absent') then raise exception 'Invalid disruption kind'; end if;
  if char_length(reason_text) < 5 or char_length(reason_text) > 500 then raise exception 'Reason must contain 5 to 500 characters'; end if;
  if kind_value = 'delay' and (minutes_value is null or minutes_value < 1 or minutes_value > 240) then
    raise exception 'Delay minutes must be between 1 and 240';
  end if;

  select * into appointment_row from public.appointments where id = appointment_id_value for update;
  if not found then return; end if;
  if appointment_row.status not in ('pending', 'confirmed') or appointment_row.clinician_absent or appointment_row.checked_in_at is not null
    or exists(select 1 from public.clinical_encounters e where e.appointment_id = appointment_row.id and e.status in ('in_progress','completed')) then
    raise exception 'Appointment is not open for disruption handling';
  end if;

  if kind_value = 'absent' then
    event_type_value := 'clinician_marked_absent';
    update public.appointments set clinician_absent = true, absence_source = 'manual', delay_minutes = 0,
      delay_note = reason_text, updated_at = now() where id = appointment_row.id returning * into updated_row;
  else
    event_type_value := 'clinician_delay_updated';
    update public.appointments set clinician_absent = false, absence_source = null, delay_minutes = minutes_value,
      delay_note = reason_text, updated_at = now() where id = appointment_row.id returning * into updated_row;
  end if;

  insert into public.admin_events(
    actor_firebase_uid, actor_email, actor_role, event_type, entity_type, entity_id, message, metadata
  ) values (
    actor.firebase_uid, actor.email, actor.role, event_type_value, 'appointment', appointment_row.id,
    case when kind_value = 'absent' then 'Admin recorded a clinician absence.' else 'Admin recorded a clinician delay.' end,
    jsonb_build_object('reason', reason_text, 'minutes', case when kind_value = 'delay' then minutes_value else null end,
      'changed_at', now())
  );

  select p.app_user_id into recipient_id from public.patient_profiles p
  where p.id = appointment_row.owner_profile_id and p.app_user_id is not null;
  if recipient_id is not null then
    insert into public.clinic_notifications(recipient_user_id, event_type, event_key, title, message, appointment_id, metadata)
    values (
      recipient_id, case when kind_value = 'absent' then 'doctor_absent' else 'doctor_delay' end,
      'admin-disruption:' || appointment_row.id::text || ':' || gen_random_uuid()::text,
      case when kind_value = 'absent' then 'Thay đổi lịch khám' else 'Bác sĩ có thể đến trễ' end,
      case when kind_value = 'absent' then 'Phòng khám đang xử lý lịch khám của bạn và sẽ liên hệ để thống nhất phương án.'
        else 'Giờ khám dự kiến có thể thay đổi. Vui lòng mở MidHealth hoặc liên hệ phòng khám để được cập nhật.' end,
      appointment_row.id, jsonb_build_object('delayMinutes', case when kind_value = 'delay' then minutes_value else null end)
    );
  end if;

  return next updated_row;
end;
$$;
revoke all on function public.admin_update_appointment_disruption(uuid, uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.admin_update_appointment_disruption(uuid, uuid, text, integer, text) to service_role;
notify pgrst, 'reload schema';

-- Reception staff can confirm, reschedule, or cancel an appointment after recording patient contact.
create or replace function public.staff_manage_appointment(
  actor_id_value uuid,
  appointment_id_value uuid,
  action_value text,
  reason_value text,
  new_slot_id_value uuid default null,
  patient_confirmed_value boolean default false
) returns setof public.appointments
language plpgsql security definer set search_path = public as $$
declare
  actor public.app_users;
  appointment_row public.appointments;
  updated_row public.appointments;
  slot_row public.appointment_slots;
  doctor_row public.doctors;
  reason_text text := trim(coalesce(reason_value, ''));
  previous_slot_id uuid;
  recommended_follow_up_date date;
begin
  select * into actor from public.app_users
  where id = actor_id_value and status = 'active' and role = 'staff' for update;
  if not found then raise exception 'Staff access required'; end if;
  if action_value is null or action_value not in ('confirm', 'cancel', 'reschedule') then raise exception 'Invalid staff appointment action'; end if;
  if char_length(reason_text) < 5 or char_length(reason_text) > 500 then raise exception 'Reason must contain 5 to 500 characters'; end if;
  if action_value in ('cancel', 'reschedule') and patient_confirmed_value is not true then
    raise exception 'Patient confirmation is required';
  end if;

  if action_value = 'reschedule' then
    select * into appointment_row from public.appointments where id = appointment_id_value;
    if not found then return; end if;
    if appointment_row.status not in ('pending', 'confirmed') or appointment_row.checked_in_at is not null
      or exists(select 1 from public.clinical_encounters e where e.appointment_id = appointment_row.id and e.status in ('in_progress','completed')) then
      raise exception 'Appointment cannot be rescheduled';
    end if;
    if new_slot_id_value is null then raise exception 'A new appointment slot is required'; end if;
    if appointment_row.appointment_slot_id = new_slot_id_value then raise exception 'Choose a different appointment slot'; end if;

    -- Claim the target doctor's capacity before locking the appointment, matching the clinic reschedule lock order.
    select * into slot_row from public.claim_appointment_slot(new_slot_id_value);
    if not found then raise exception 'New slot is unavailable'; end if;
    select * into appointment_row from public.appointments where id = appointment_id_value for update;
    if not found then raise exception 'Appointment cannot be rescheduled'; end if;
    if appointment_row.status not in ('pending', 'confirmed') or appointment_row.checked_in_at is not null
      or exists(select 1 from public.clinical_encounters e where e.appointment_id = appointment_row.id and e.status in ('in_progress','completed')) then
      raise exception 'Appointment cannot be rescheduled';
    end if;
    if appointment_row.payment_status in ('pending','refunded') or exists(
      select 1 from public.payments p where p.appointment_id = appointment_row.id and p.status in ('pending','refunded')
    ) then raise exception 'Payment review is required before rescheduling'; end if;
    select * into doctor_row from public.doctors where id = slot_row.doctor_id and is_active = true;
    if not found or doctor_row.specialty_id <> appointment_row.specialty_id
      or (slot_row.specialty_id is not null and slot_row.specialty_id <> appointment_row.specialty_id) then
      raise exception 'New doctor must have the same specialty';
    end if;
    if appointment_row.follow_up_from_appointment_id is not null then
      select follow_up_date into recommended_follow_up_date from public.appointment_clinical_notes
        where appointment_id = appointment_row.follow_up_from_appointment_id;
      if recommended_follow_up_date is null or slot_row.slot_date < recommended_follow_up_date then
        raise exception 'Follow-up appointment must be on or after the recommended date';
      end if;
    end if;
    previous_slot_id := appointment_row.appointment_slot_id;
    update public.appointments set appointment_slot_id = slot_row.id, doctor_id = doctor_row.id,
      appointment_date = slot_row.slot_date, appointment_time = slot_row.start_time,
      appointment_start_time = slot_row.start_time, appointment_end_time = slot_row.end_time,
      appointment_time_text = left(slot_row.start_time::text,5) || '-' || left(slot_row.end_time::text,5),
      doctor_name_text = doctor_row.full_name, clinician_absent = false, absence_source = null,
      delay_minutes = 0, delay_note = null, rescheduled_at = now()
    where id = appointment_row.id returning * into updated_row;
    if previous_slot_id is not null then perform public.release_appointment_slot(previous_slot_id); end if;
  else
    select * into appointment_row from public.appointments where id = appointment_id_value for update;
    if not found then return; end if;
    if appointment_row.status not in ('pending', 'confirmed') then raise exception 'Appointment is closed'; end if;
    if appointment_row.checked_in_at is not null
      or exists(select 1 from public.clinical_encounters e where e.appointment_id = appointment_row.id and e.status in ('in_progress','completed')) then
      raise exception 'Appointment transition is not allowed after check-in';
    end if;
    if action_value = 'confirm' then
      if appointment_row.status <> 'pending' then raise exception 'Appointment transition is not allowed'; end if;
      if appointment_row.payment_status in ('pending','refunded') or exists(
        select 1 from public.payments p where p.appointment_id = appointment_row.id and p.status in ('pending','refunded')
      ) then raise exception 'Payment review is required before confirmation'; end if;
      if appointment_row.deposit_amount > 0 and appointment_row.payment_status <> 'paid' then
        raise exception 'Required payment must be confirmed before appointment confirmation';
      end if;
      select * into updated_row from public.transition_clinic_appointment(appointment_row.id, null, null, 'confirmed');
    else
      if appointment_row.payment_status in ('paid','pending','refunded') or exists(
        select 1 from public.payments p where p.appointment_id = appointment_row.id and p.status in ('pending','paid','refunded')
      ) then raise exception 'Payment review is required before cancellation'; end if;
      select * into updated_row from public.transition_clinic_appointment(appointment_row.id, null, null, 'cancelled');
    end if;
  end if;

  if updated_row.id is null then raise exception 'Appointment action failed'; end if;
  insert into public.admin_events(
    actor_firebase_uid, actor_email, actor_role, event_type, entity_type, entity_id, message, metadata
  ) values (
    actor.firebase_uid, actor.email, actor.role, 'staff_appointment_' || action_value, 'appointment', updated_row.id,
    'Reception staff performed appointment action: ' || action_value || '.',
    jsonb_build_object('action', action_value, 'reason', reason_text, 'patient_confirmed', patient_confirmed_value,
      'previous_status', appointment_row.status, 'current_status', updated_row.status,
      'previous_slot_id', appointment_row.appointment_slot_id, 'current_slot_id', updated_row.appointment_slot_id,
      'changed_at', now())
  );
  return next updated_row;
end;
$$;

revoke all on function public.staff_manage_appointment(uuid, uuid, text, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.staff_manage_appointment(uuid, uuid, text, text, uuid, boolean) to service_role;
notify pgrst, 'reload schema';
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

-- Apply the public website's booking settings in the same transaction as the reservation.
create or replace function public.check_clinic_online_booking(slot_id_value uuid, excluded_appointment_id uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  slot public.appointment_slots;
  settings jsonb;
  lead_minutes integer;
  max_days integer;
  gap_minutes integer;
  daily_limit integer;
begin
  select * into slot from public.appointment_slots where id = slot_id_value;
  if not found then raise exception 'Slot is unavailable'; end if;

  perform pg_advisory_xact_lock(7253881, slot.slot_date - date '2000-01-01');
  select profile->'onlineBooking' into settings from public.clinic_profile where id = true;
  if settings->'enabled' = 'false'::jsonb then raise exception 'Online booking is paused'; end if;

  lead_minutes := case when settings->>'minLeadMinutes' ~ '^\d{1,5}$' then (settings->>'minLeadMinutes')::integer else 0 end;
  max_days := case when settings->>'maxAdvanceDays' ~ '^\d{1,3}$' then (settings->>'maxAdvanceDays')::integer end;
  gap_minutes := case when settings->>'gapMinutes' ~ '^\d{1,3}$' then (settings->>'gapMinutes')::integer else 0 end;
  daily_limit := case when settings->>'dailyLimit' ~ '^[1-9]\d{0,4}$' then (settings->>'dailyLimit')::integer end;

  if (slot.slot_date + slot.start_time) at time zone 'Asia/Ho_Chi_Minh' < clock_timestamp() + make_interval(mins => lead_minutes) then
    raise exception 'Booking lead time not met';
  end if;
  if max_days is not null and slot.slot_date > (clock_timestamp() at time zone 'Asia/Ho_Chi_Minh')::date + max_days then
    raise exception 'Outside booking horizon';
  end if;
  if daily_limit is not null and (
    select count(*) from public.appointments a
    where a.appointment_date = slot.slot_date and a.status in ('pending','confirmed','completed')
      and a.id is distinct from excluded_appointment_id
  ) >= daily_limit then
    raise exception 'Clinic daily booking limit reached';
  end if;
  if gap_minutes > 0 and exists (
    select 1 from public.appointments a
    where a.appointment_date = slot.slot_date and a.doctor_id = slot.doctor_id
      and a.status in ('pending','confirmed','completed') and a.appointment_slot_id is distinct from slot.id
      and a.id is distinct from excluded_appointment_id
      and abs(extract(epoch from (coalesce(a.appointment_start_time, a.appointment_time) - slot.start_time))) < gap_minutes * 60
  ) then
    raise exception 'Doctor booking interval not met';
  end if;
end $$;
revoke execute on function public.check_clinic_online_booking(uuid,uuid) from public, anon, authenticated;
grant execute on function public.check_clinic_online_booking(uuid,uuid) to service_role;

create or replace function public.create_clinic_web_booking(booking jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.check_clinic_online_booking((booking->>'appointment_slot_id')::uuid);
  return public.create_clinic_booking(booking);
end $$;
revoke execute on function public.create_clinic_web_booking(jsonb) from public, anon, authenticated;
grant execute on function public.create_clinic_web_booking(jsonb) to service_role;

create or replace function public.reschedule_clinic_web_appointment(appointment_id_value uuid, new_slot_id_value uuid)
returns setof public.appointments language plpgsql security definer set search_path = public as $$
begin
  perform public.check_clinic_online_booking(new_slot_id_value, appointment_id_value);
  return query select * from public.reschedule_clinic_appointment(appointment_id_value, new_slot_id_value);
end $$;
revoke execute on function public.reschedule_clinic_web_appointment(uuid,uuid) from public, anon, authenticated;
grant execute on function public.reschedule_clinic_web_appointment(uuid,uuid) to service_role;
notify pgrst, 'reload schema';

-- Retain consultation and review tables and records. Disable their workflow RPCs.
revoke execute on function public.create_doctor_consultation_request(uuid,uuid,uuid,text,text) from service_role;
revoke execute on function public.review_doctor_consultation_request(uuid,uuid,text,uuid,timestamptz,text) from service_role;
revoke execute on function public.start_doctor_consultation(uuid,uuid) from service_role;
revoke execute on function public.add_doctor_consultation_opinion(uuid,uuid,text) from service_role;
revoke execute on function public.complete_doctor_consultation(uuid,uuid,text) from service_role;
revoke execute on function public.cancel_doctor_consultation_request(uuid,uuid) from service_role;
revoke execute on function public.open_doctor_medical_record_review(uuid,uuid,uuid,text,text) from service_role;
revoke execute on function public.request_doctor_medical_record_correction(uuid,uuid,text) from service_role;
revoke execute on function public.respond_doctor_medical_record_review(uuid,uuid,text) from service_role;
revoke execute on function public.resolve_doctor_medical_record_review(uuid,uuid,text) from service_role;
revoke execute on function public.close_doctor_medical_record_review(uuid,uuid) from service_role;

create or replace function public.update_doctor_personal_profile(
  actor_id_value uuid, doctor_patch jsonb, contact_patch jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  doctor_id_value uuid;
  settings jsonb;
  contacts jsonb;
  contact jsonb;
begin
  select d.id into doctor_id_value
    from public.app_users a join public.doctors d on d.id = a.doctor_id
   where a.id = actor_id_value and a.status = 'active' and a.role in ('doctor','head')
     and d.is_active and d.clinic_owned for update of d for share of a;
  if not found then raise exception 'Only the assigned clinician can update this profile' using errcode = '42501'; end if;

  if jsonb_typeof(doctor_patch) is distinct from 'object' or jsonb_typeof(contact_patch) is distinct from 'object'
    or (doctor_patch - array['title','intro','workplace_text','avatar_url','years_experience','clinical_workflow_notes']) <> '{}'::jsonb
    or (contact_patch - array['email','phone','education','expertise','shortDescription']) <> '{}'::jsonb then
    raise exception 'Invalid clinician profile fields' using errcode = '22023';
  end if;

  if doctor_patch <> '{}'::jsonb then
    update public.doctors
       set title = coalesce(doctor_patch->>'title', title),
           intro = coalesce(doctor_patch->>'intro', intro),
           workplace_text = coalesce(doctor_patch->>'workplace_text', workplace_text),
           avatar_url = case when doctor_patch ? 'avatar_url' then doctor_patch->>'avatar_url' else avatar_url end,
           years_experience = case when doctor_patch ? 'years_experience' then (doctor_patch->>'years_experience')::integer else years_experience end,
           clinical_workflow_notes = coalesce(doctor_patch->>'clinical_workflow_notes', clinical_workflow_notes)
     where id = doctor_id_value;
  end if;

  if contact_patch <> '{}'::jsonb then
    select profile into settings from public.clinic_profile where id = true for update;
    if not found then raise exception 'Clinic profile is missing'; end if;
    contacts := case when jsonb_typeof(settings->'doctorContacts') = 'object' then settings->'doctorContacts' else '{}'::jsonb end;
    contact := contacts->(doctor_id_value::text);
    if jsonb_typeof(contact) is distinct from 'object' then contact := '{}'::jsonb; end if;
    update public.clinic_profile set profile = jsonb_set(settings, '{doctorContacts}',
      contacts || jsonb_build_object(doctor_id_value::text, contact || contact_patch)) where id = true;
  end if;

  return doctor_id_value;
end $$;
revoke execute on function public.update_doctor_personal_profile(uuid,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.update_doctor_personal_profile(uuid,jsonb,jsonb) to service_role;

-- Save visit details and referral together, honor availability and preserve closed prescriptions.

begin;

create or replace function public.record_specialty_exam(encounter_id_value uuid, actor_id_value uuid,
  symptoms_value text, diagnosis_value text, next_specialty_id_value uuid default null,
  next_slot_id_value uuid default null, materials_value jsonb default '[]'::jsonb)
returns setof public.clinical_encounters language plpgsql security definer set search_path = public as $$
declare e public.clinical_encounters; a public.appointments; actor public.app_users; material jsonb;
  target_slot public.appointment_slots; referred_slot public.appointment_slots; referral_count integer; visit_date date;
begin
  select * into e from public.clinical_encounters where id=encounter_id_value for update;
  if not found then return; end if;
  select * into a from public.appointments where id=e.appointment_id for update;
  if e.referred_slot_id is not null then
    select * into referred_slot from public.appointment_slots where id=e.referred_slot_id;
    if not found then raise exception 'The referred appointment slot no longer exists'; end if;
    visit_date := referred_slot.slot_date;
  else
    visit_date := a.appointment_date;
  end if;
  select * into actor from public.app_users where id=actor_id_value;
  if not found or actor.role not in ('doctor','head') or actor.status <> 'active' or actor.doctor_id is distinct from e.doctor_id then
    raise exception 'Only the assigned specialist can record this exam';
  end if;
  if e.status <> 'in_progress' or a.status <> 'confirmed' or a.checked_in_at is null then raise exception 'Doctor must accept the patient before recording the examination'; end if;
  if visit_date > (now() at time zone 'Asia/Ho_Chi_Minh')::date then raise exception 'The scheduled visit day has not arrived'; end if;
  if char_length(trim(coalesce(symptoms_value,''))) < 5 or char_length(trim(coalesce(diagnosis_value,''))) < 2
    or char_length(symptoms_value) > 4000 or char_length(diagnosis_value) > 2000 then raise exception 'Exam details are incomplete'; end if;
  if jsonb_typeof(coalesce(materials_value,'[]'::jsonb)) <> 'array' then raise exception 'Material usage is invalid'; end if;
  if jsonb_array_length(coalesce(materials_value,'[]'::jsonb)) > 30 then raise exception 'Material usage is invalid'; end if;
  for material in select value from jsonb_array_elements(coalesce(materials_value,'[]'::jsonb)) loop
    if char_length(trim(coalesce(material->>'name',''))) not between 2 and 200 then raise exception 'Material usage is invalid'; end if;
    if coalesce(material->>'quantity','') !~ '^[0-9]+$' then raise exception 'Material usage is invalid'; end if;
    if (material->>'quantity')::numeric not between 1 and 10000 then raise exception 'Material usage is invalid'; end if;
  end loop;
  if next_specialty_id_value is not null then
    if e.stage >= 6 or next_specialty_id_value=e.specialty_id or next_slot_id_value is null then
      raise exception 'Referral limit, destination, and available time are required';
    end if;
    if exists(select 1 from public.clinical_encounters where appointment_id=a.id and specialty_id=next_specialty_id_value) then
      raise exception 'Patient already has an encounter in the destination department';
    end if;
    select s.* into target_slot from public.appointment_slots s
      join public.doctors d on d.id=s.doctor_id
      where s.id=next_slot_id_value and s.specialty_id=next_specialty_id_value
        and d.specialty_id=next_specialty_id_value and d.is_active and d.clinic_owned
        and (d.unavailable_from is null or s.slot_date not between d.unavailable_from and d.unavailable_to)
        and s.slot_date >= (now() at time zone 'Asia/Ho_Chi_Minh')::date
        and s.slot_date <= (now() at time zone 'Asia/Ho_Chi_Minh')::date + 180 and s.is_active
      for update of s for share of d;
    if target_slot.id is null then raise exception 'The selected referral time is no longer available'; end if;
    if (target_slot.slot_date + target_slot.start_time) at time zone 'Asia/Ho_Chi_Minh' < now() then
      raise exception 'The selected referral time has already started';
    end if;
    select count(*) into referral_count from public.clinical_encounters where referred_slot_id=target_slot.id;
    if target_slot.booked_count + referral_count >= target_slot.capacity then
      raise exception 'The selected referral time is full';
    end if;
  elsif next_slot_id_value is not null then
    raise exception 'Referral time requires a destination department';
  end if;
  update public.clinical_encounters set symptoms=trim(symptoms_value),provisional_diagnosis=trim(diagnosis_value),
    status='completed',completed_by=actor_id_value,completed_at=now() where id=e.id returning * into e;
  for material in select value from jsonb_array_elements(coalesce(materials_value,'[]'::jsonb)) loop
    insert into public.clinical_material_usage(appointment_id,material_name,quantity,entered_by)
      values(a.id,trim(material->>'name'),(material->>'quantity')::integer,actor_id_value);
  end loop;
  if next_specialty_id_value is not null then
    insert into public.clinical_encounters(appointment_id,stage,specialty_id,doctor_id,referred_slot_id)
      values(a.id,e.stage+1,next_specialty_id_value,target_slot.doctor_id,target_slot.id);
  end if;
  return next e;
end $$;
revoke execute on function public.record_specialty_exam(uuid,uuid,text,text,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.record_specialty_exam(uuid,uuid,text,text,uuid,uuid,jsonb) to service_role;

create or replace function public.commit_specialty_exam(
  encounter_id_value uuid, actor_id_value uuid, details_value text,
  next_specialty_id_value uuid default null, next_slot_id_value uuid default null,
  referral_reason_value text default null, referral_discussed_value boolean default false
) returns table(exam jsonb, result_at timestamptz, replayed boolean)
language plpgsql security definer set search_path = public as $$
declare
  source_exam public.clinical_encounters;
  destination public.clinical_encounters;
  actor public.app_users;
  saved public.clinical_note_addenda;
  details jsonb;
  reason text := trim(coalesce(referral_reason_value, ''));
  marker text := 'Kết quả khám chuyên khoa [' || encounter_id_value || ']: ';
begin
  if details_value is null or char_length(details_value) > 3800 then raise exception 'Invalid clinical result length'; end if;
  details := details_value::jsonb;
  if jsonb_typeof(details) is distinct from 'object' then raise exception 'Invalid clinical result'; end if;
  if (next_specialty_id_value is null) <> (next_slot_id_value is null)
    or (next_slot_id_value is not null and (reason='' or char_length(reason)>500 or referral_discussed_value is not true))
    then raise exception 'Referral schedule, reason and confirmation are required'; end if;

  select * into source_exam from public.clinical_encounters where id=encounter_id_value for update;
  if not found then return; end if;
  select * into actor from public.app_users where id=actor_id_value;
  if not found or actor.role not in ('doctor','head') or actor.status <> 'active'
    or actor.doctor_id is distinct from source_exam.doctor_id then
    raise exception 'Only the assigned specialist can record this exam';
  end if;

  if source_exam.status='completed' then
    select * into saved from public.clinical_note_addenda
      where appointment_id=source_exam.appointment_id and left(content,char_length(marker))=marker
      order by created_at desc,id desc limit 1;
    if not found or substring(saved.content from char_length(marker)+1)::jsonb is distinct from details then
      raise exception 'The clinical result was already saved or changed';
    end if;
    select * into destination from public.clinical_encounters
      where appointment_id=source_exam.appointment_id and stage=source_exam.stage+1;
    if destination.specialty_id is distinct from next_specialty_id_value
      or destination.referred_slot_id is distinct from next_slot_id_value
      or (next_slot_id_value is not null and destination.referral_reason is distinct from reason) then
      raise exception 'The existing referral differs from this request';
    end if;
    return query select to_jsonb(source_exam),saved.created_at,true;
    return;
  end if;

  if next_slot_id_value is not null then
    select * into source_exam from public.record_specialty_exam_with_referral(encounter_id_value, actor_id_value,
      details->>'symptoms', details->>'diagnosis', next_specialty_id_value, next_slot_id_value, reason, referral_discussed_value);
  else
    select * into source_exam from public.record_specialty_exam(encounter_id_value, actor_id_value,
      details->>'symptoms', details->>'diagnosis');
  end if;
  if source_exam.id is null then raise exception 'The examination could not be recorded'; end if;

  insert into public.clinical_note_addenda(appointment_id, entered_by, author_name, content)
    values(source_exam.appointment_id, actor_id_value,
      coalesce((select full_name from public.doctors where id=actor.doctor_id), actor.full_name, 'Bác sĩ'), marker || details_value)
    returning * into saved;
  return query select to_jsonb(source_exam),saved.created_at,false;
end $$;
revoke execute on function public.commit_specialty_exam(uuid,uuid,text,uuid,uuid,text,boolean) from public, anon, authenticated;
grant execute on function public.commit_specialty_exam(uuid,uuid,text,uuid,uuid,text,boolean) to service_role;

create or replace function public.record_doctor_no_prescription(
  appointment_id_value uuid,
  actor_id_value uuid,
  decision_note_value text,
  confirm_withdrawal_value boolean default false
) returns setof public.doctor_prescription_orders
language plpgsql security definer set search_path = public as $$
declare
  a public.appointments;
  actor public.app_users;
  order_row public.doctor_prescription_orders;
begin
  select * into a from public.appointments where id = appointment_id_value for update;
  if not found then raise exception 'Patient visit was not found'; end if;
  select * into actor from public.app_users where id = actor_id_value;
  if not found or actor.role not in ('doctor','head') or actor.status <> 'active' or actor.doctor_id is null
    or not exists (select 1 from public.doctors d where d.id = actor.doctor_id and d.specialty_id = a.specialty_id and d.is_active and d.clinic_owned)
    or (actor.role='doctor' and a.doctor_id is distinct from actor.doctor_id)
    then raise exception 'This doctor cannot record a prescription decision for the selected department'; end if;
  if a.status <> 'confirmed' or a.checked_in_at is null
    then raise exception 'The patient must be checked in before closing the prescription decision'; end if;
  if char_length(trim(coalesce(decision_note_value, ''))) not between 5 and 1000
    then raise exception 'A reason is required when no medicine is prescribed'; end if;
  if not exists (select 1 from public.clinical_encounters e where e.appointment_id = a.id and e.status = 'completed')
    or exists (select 1 from public.clinical_encounters e where e.appointment_id = a.id and e.status <> 'completed')
    then raise exception 'All clinical results must be completed before recording a prescription decision'; end if;
  if actor.role='doctor' and not exists (select 1 from public.clinical_encounters e
    where e.appointment_id=a.id and e.doctor_id=actor.doctor_id and e.status='completed')
    then raise exception 'The assigned doctor must record their own completed result'; end if;

  select * into order_row from public.doctor_prescription_orders where appointment_id = a.id for update;
  if found then
    if actor.role = 'doctor' and order_row.created_by is distinct from actor_id_value
      then raise exception 'Only the doctor who created this prescription decision or the department head may update it'; end if;
    if order_row.prescription_status = 'prescribed' and actor.role <> 'head'
      then raise exception 'Only the department head may withdraw a saved prescription'; end if;
    if order_row.prescription_status = 'prescribed' and confirm_withdrawal_value is not true
      then raise exception 'Explicit confirmation is required to withdraw the saved prescription'; end if;
    if exists (select 1 from public.prescription_items pi where pi.appointment_id = a.id)
      and (order_row.prescription_status <> 'prescribed' or actor.role <> 'head')
      then raise exception 'Prescription lines must be reviewed before recording a no-medicine decision'; end if;
    insert into public.doctor_prescription_order_revisions(
      prescription_order_id, changed_by, allergies_reviewed, medicines, prescription_status, decision_note
    )
    select order_row.id, actor_id_value, order_row.allergies_reviewed,
      coalesce(jsonb_agg(to_jsonb(pi) - 'id' - 'appointment_id' - 'prescription_order_id' order by pi.created_at), '[]'::jsonb),
      order_row.prescription_status, order_row.decision_note
    from public.prescription_items pi where pi.appointment_id = a.id;
    delete from public.prescription_items where appointment_id = a.id;
    update public.doctor_prescription_orders
      set updated_by = actor_id_value, prescription_status = 'not_indicated', decision_note = trim(decision_note_value), allergies_reviewed = false
      where id = order_row.id returning * into order_row;
  else
    if exists (select 1 from public.prescription_items pi where pi.appointment_id = a.id)
      then raise exception 'A prescription already exists; update the prescription instead of replacing it with a no-medicine decision'; end if;
    insert into public.doctor_prescription_orders(
      appointment_id, created_by, updated_by, allergies_reviewed, prescription_status, decision_note
    ) values (a.id, actor_id_value, actor_id_value, false, 'not_indicated', trim(decision_note_value))
    returning * into order_row;
  end if;
  return next order_row;
end $$;
revoke execute on function public.record_doctor_no_prescription(uuid, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.record_doctor_no_prescription(uuid, uuid, text, boolean) to service_role;

create or replace function public.save_doctor_prescription(
  appointment_id_value uuid,
  actor_id_value uuid,
  allergies_reviewed_value boolean,
  medicines_value jsonb
) returns setof public.doctor_prescription_orders
language plpgsql security definer set search_path = public as $$
declare
  a public.appointments;
  actor public.app_users;
  order_row public.doctor_prescription_orders;
  medicine jsonb;
  catalog_item public.doctor_clinical_catalog;
  medicine_name_value text;
  ingredient_value text;
  strength_value text;
  dosage_form_value text;
  reference_code_value text;
begin
  select * into a from public.appointments where id = appointment_id_value for update;
  if not found then raise exception 'Patient visit was not found'; end if;
  select * into actor from public.app_users where id = actor_id_value;
  if not found or actor.role not in ('doctor','head') or actor.status <> 'active' or actor.doctor_id is null
    or not exists(select 1 from public.doctors d where d.id = actor.doctor_id and d.specialty_id = a.specialty_id)
    then raise exception 'This doctor cannot prescribe for the selected department'; end if;
  if a.status <> 'confirmed' or a.checked_in_at is null
    then raise exception 'The patient must be checked in before prescribing'; end if;
  if actor.role = 'doctor' then
    if not exists(select 1 from public.clinical_encounters e where e.appointment_id = a.id
      and e.doctor_id = actor.doctor_id and e.status = 'completed')
      then raise exception 'Complete your clinical result before prescribing'; end if;
  else
    if not exists(select 1 from public.clinical_encounters e where e.appointment_id = a.id and e.status = 'completed')
      or exists(select 1 from public.clinical_encounters e where e.appointment_id = a.id and e.status <> 'completed')
      then raise exception 'All clinical results must be completed before prescribing'; end if;
  end if;

  if jsonb_typeof(coalesce(medicines_value, '[]'::jsonb)) <> 'array'
    then raise exception 'Prescription medicines must be a list'; end if;
  if jsonb_array_length(coalesce(medicines_value, '[]'::jsonb)) not between 1 and 30
    then raise exception 'Add between 1 and 30 medicines to the prescription'; end if;
  if allergies_reviewed_value is not true then raise exception 'Review allergies and medication history before prescribing'; end if;

  select * into order_row from public.doctor_prescription_orders where appointment_id = a.id for update;
  if found then
    if actor.role = 'doctor' and order_row.created_by <> actor_id_value
      then raise exception 'Only the doctor who created this prescription or the department head may update it'; end if;
    insert into public.doctor_prescription_order_revisions(
      prescription_order_id, changed_by, allergies_reviewed, medicines, prescription_status, decision_note
    )
      select order_row.id, actor_id_value, order_row.allergies_reviewed,
        coalesce(jsonb_agg(to_jsonb(pi) - 'id' - 'appointment_id' - 'prescription_order_id' order by pi.created_at), '[]'::jsonb),
        order_row.prescription_status, order_row.decision_note
      from public.prescription_items pi where pi.prescription_order_id = order_row.id;
    update public.doctor_prescription_orders set updated_by = actor_id_value, allergies_reviewed = true,
      prescription_status = 'prescribed', decision_note = null
      where id = order_row.id returning * into order_row;
    delete from public.prescription_items where prescription_order_id = order_row.id;
  else
    insert into public.doctor_prescription_orders(appointment_id, created_by, updated_by, allergies_reviewed, prescription_status)
      values(a.id, actor_id_value, actor_id_value, true, 'prescribed') returning * into order_row;
  end if;

  for medicine in select value from jsonb_array_elements(medicines_value) loop
    if char_length(trim(coalesce(medicine->>'name',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'dosage',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'frequency',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'duration',''))) not between 2 and 200
      or char_length(trim(coalesce(medicine->>'route',''))) not between 2 and 120
      or coalesce(medicine->>'quantity','') !~ '^[0-9]+$'
      or (medicine->>'quantity')::numeric not between 1 and 1000
      then raise exception 'Prescription medicine details are invalid'; end if;
    if nullif(medicine->>'catalogItemId','') is not null then
      if (medicine->>'catalogItemId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then raise exception 'Prescription catalog item is invalid'; end if;
      select * into catalog_item from public.doctor_clinical_catalog c
        where c.id = (medicine->>'catalogItemId')::uuid and c.item_type = 'medicine' and c.is_active
          and ((c.scope_type = 'doctor' and c.doctor_id = actor.doctor_id)
            or (c.scope_type = 'specialty' and c.specialty_id = a.specialty_id));
      if not found then raise exception 'This medicine is not available to the selected department'; end if;
    else
      catalog_item := null;
    end if;
    if char_length(coalesce(medicine->>'activeIngredient','')) > 300
      or char_length(coalesce(medicine->>'strength','')) > 120
      or char_length(coalesce(medicine->>'dosageForm','')) > 120
      or char_length(coalesce(medicine->>'referenceCode','')) > 160
      then raise exception 'Prescription medicine details are invalid'; end if;
    medicine_name_value := coalesce(nullif(catalog_item.name,''), medicine->>'name');
    strength_value := coalesce(nullif(catalog_item.strength,''), nullif(trim(coalesce(medicine->>'strength','')),''));
    ingredient_value := coalesce(nullif(catalog_item.active_ingredient,''), nullif(trim(coalesce(medicine->>'activeIngredient','')),''));
    dosage_form_value := coalesce(nullif(catalog_item.dosage_form,''), nullif(trim(coalesce(medicine->>'dosageForm','')),''));
    reference_code_value := coalesce(nullif(catalog_item.reference_code,''), nullif(trim(coalesce(medicine->>'referenceCode','')),''));
    if strength_value is not null and catalog_item.id is not null then
      medicine_name_value := medicine_name_value || ' ' || strength_value;
    end if;
    insert into public.prescription_items(
      appointment_id, prescription_order_id, medicine_catalog_item_id, medicine_name, active_ingredient,
      strength, dosage_form, reference_code, dosage, frequency, duration, route, quantity, entered_by
    ) values (
      a.id, order_row.id, nullif(medicine->>'catalogItemId','')::uuid, medicine_name_value, ingredient_value,
      strength_value, dosage_form_value, reference_code_value, trim(medicine->>'dosage'),
      trim(medicine->>'frequency'), trim(medicine->>'duration'), trim(medicine->>'route'),
      (medicine->>'quantity')::integer, actor_id_value
    );
  end loop;
  return next order_row;
end $$;

revoke execute on function public.save_doctor_prescription(uuid,uuid,boolean,jsonb) from public, anon, authenticated;
grant execute on function public.save_doctor_prescription(uuid,uuid,boolean,jsonb) to service_role;

notify pgrst, 'reload schema';

commit;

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
