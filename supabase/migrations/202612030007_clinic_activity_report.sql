-- Restore the activity report RPC for existing databases. Keep in sync with schema.sql.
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
notify pgrst, 'reload schema';
