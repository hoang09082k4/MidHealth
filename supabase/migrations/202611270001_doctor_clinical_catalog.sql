-- Doctor workspace clinical catalog and catalog-linked prescription fields.
alter table public.doctors
  add column if not exists clinical_workflow_notes text not null default '';
alter table public.appointments
  add column if not exists follow_up_from_appointment_id uuid references public.appointments(id);
alter table public.appointment_clinical_notes
  add column if not exists follow_up_date date,
  add column if not exists follow_up_purpose text,
  add column if not exists follow_up_instructions text;
alter table public.clinical_encounters
  add column if not exists accepted_by uuid references public.app_users(id),
  add column if not exists accepted_at timestamptz;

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
  on public.doctor_clinical_catalog(doctor_id,item_type,lower(name),lower(coalesce(strength,'')))
  where doctor_id is not null;
create unique index if not exists doctor_clinical_catalog_specialty_unique_idx
  on public.doctor_clinical_catalog(specialty_id,item_type,lower(name),lower(coalesce(strength,'')))
  where specialty_id is not null;
create index if not exists doctor_clinical_catalog_scope_idx
  on public.doctor_clinical_catalog(item_type,specialty_id,doctor_id,is_active,name);
drop trigger if exists set_doctor_clinical_catalog_updated_at on public.doctor_clinical_catalog;
create trigger set_doctor_clinical_catalog_updated_at before update on public.doctor_clinical_catalog
  for each row execute function public.set_updated_at();
alter table public.doctor_clinical_catalog enable row level security;
revoke all on public.doctor_clinical_catalog from public, anon, authenticated;
grant all on public.doctor_clinical_catalog to service_role;

alter table public.prescription_items
  add column if not exists route text,
  add column if not exists medicine_catalog_item_id uuid references public.doctor_clinical_catalog(id) on delete set null,
  add column if not exists active_ingredient text,
  add column if not exists strength text,
  add column if not exists dosage_form text,
  add column if not exists reference_code text;
do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'prescription_items_catalog_details_check'
      and conrelid = 'public.prescription_items'::regclass
  ) then
    alter table public.prescription_items add constraint prescription_items_catalog_details_check
      check ((active_ingredient is null or char_length(active_ingredient) <= 300)
        and (strength is null or char_length(strength) <= 120)
        and (dosage_form is null or char_length(dosage_form) <= 120)
        and (reference_code is null or char_length(reference_code) <= 160));
  end if;
end $$;

notify pgrst, 'reload schema';
