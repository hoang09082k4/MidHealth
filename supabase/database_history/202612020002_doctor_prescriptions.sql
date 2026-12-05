-- Separate patient prescriptions from appointment finalization and keep each visit's
-- prescription editable as one ordered set of medicine lines.
begin;

create table if not exists public.doctor_prescription_orders (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null unique references public.appointments(id) on delete cascade,
  created_by uuid not null references public.app_users(id),
  updated_by uuid not null references public.app_users(id),
  allergies_reviewed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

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
  saved_at timestamptz not null default now()
);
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
    insert into public.doctor_prescription_order_revisions(prescription_order_id, changed_by, allergies_reviewed, medicines)
      select order_row.id, actor_id_value, order_row.allergies_reviewed,
        coalesce(jsonb_agg(to_jsonb(pi) - 'id' - 'appointment_id' - 'prescription_order_id' order by pi.created_at), '[]'::jsonb)
      from public.prescription_items pi where pi.prescription_order_id = order_row.id;
    update public.doctor_prescription_orders set updated_by = actor_id_value, allergies_reviewed = true
      where id = order_row.id returning * into order_row;
    delete from public.prescription_items where prescription_order_id = order_row.id;
  else
    insert into public.doctor_prescription_orders(appointment_id, created_by, updated_by, allergies_reviewed)
      values(a.id, actor_id_value, actor_id_value, true) returning * into order_row;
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
