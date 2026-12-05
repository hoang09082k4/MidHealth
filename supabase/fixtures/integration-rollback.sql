do $rollback$
declare c fixture_context; item record; blocker boolean; child_key text;
begin
  select * into c from fixture_context;
  if c.outcome='rolled_back' then return; end if;
  if c.outcome<>'active' then raise exception 'No active local integration fixture batch'; end if;

  lock table public.appointment_slots,public.appointments,public.doctor_schedule_proposals,public.doctor_schedule_proposal_slots,
    public.doctor_leave_requests,public.patient_medical_profiles,public.clinical_encounters,
    public.doctor_appointment_reschedule_proposals in share row exclusive mode;
  create temporary table fixture_owned(table_name text,key_name text,row_id uuid,primary key(table_name,row_id)) on commit drop;
  for item in select table_name,case when table_name='appointment_clinical_notes' then 'appointment_id' else 'id' end as key_name
    from information_schema.columns where table_schema='public' and column_name='demo_data_batch_id'
  loop
    execute format('insert into fixture_owned select $1,$2,%I from public.%I where demo_data_batch_id=$3',item.key_name,item.table_name)
      using item.table_name,item.key_name,c.batch_id;
  end loop;
  for item in select * from (values ('doctor_schedule_proposals','plans'),('doctor_schedule_proposal_slots','planSlots'),
    ('doctor_leave_requests','leaves'),('doctor_appointment_reschedule_proposals','reschedules'),
    ('patient_guardians','guardians'),('clinical_note_addenda','addenda'),
    ('doctor_prescription_order_revisions','revisions')) as x(table_name,manifest_key)
  loop
    insert into fixture_owned select item.table_name,'id',value::uuid from jsonb_array_elements_text(c.manifest->item.manifest_key);
  end loop;
  analyze fixture_owned;

  -- Refuse a cascading deletion or SET NULL on records created outside this fixture.
  for item in
    select distinct child.relname
    from pg_constraint key join pg_class parent on parent.oid=key.confrelid
      join pg_class child on child.oid=key.conrelid
    where key.contype='f' and parent.relnamespace='public'::regnamespace and child.relnamespace='public'::regnamespace
      and exists(select 1 from fixture_owned o where o.table_name=parent.relname)
    order by child.relname
  loop
    execute format('lock table public.%I in share row exclusive mode',item.relname);
  end loop;
  if exists (
    select 1 from pg_constraint key join pg_class parent on parent.oid=key.confrelid
    where key.contype='f' and cardinality(key.conkey)>1 and parent.relnamespace='public'::regnamespace
      and exists(select 1 from fixture_owned o where o.table_name=parent.relname)
  ) then raise exception 'A composite foreign key references these fixtures and needs a rollback rule'; end if;

  for item in
    select parent.relname as parent_table,child.relname as child_table,
      pa.attname as parent_column,ca.attname as child_column,key.conname,
      (select o.key_name from fixture_owned o where o.table_name=parent.relname limit 1) as parent_key,
      (select o.key_name from fixture_owned o where o.table_name=child.relname limit 1) as child_key
    from pg_constraint key join pg_class parent on parent.oid=key.confrelid
      join pg_class child on child.oid=key.conrelid
      join pg_attribute pa on pa.attrelid=parent.oid and pa.attnum=key.confkey[1]
      join pg_attribute ca on ca.attrelid=child.oid and ca.attnum=key.conkey[1]
    where key.contype='f' and parent.relnamespace='public'::regnamespace and child.relnamespace='public'::regnamespace
      and cardinality(key.conkey)=1 and exists(select 1 from fixture_owned o where o.table_name=parent.relname)
    order by child.relname,key.conname
  loop
    child_key := case when item.child_key is null then 'null::uuid' else format('child.%I',item.child_key) end;
    execute format('select exists(select 1 from public.%I child join public.%I parent on child.%I=parent.%I
      join fixture_owned owner on owner.table_name=$1 and parent.%I=owner.row_id
      where not exists(select 1 from fixture_owned owned_child
        where owned_child.table_name=$2 and %s=owned_child.row_id))',
      item.child_table,item.parent_table,item.child_column,item.parent_column,item.parent_key,child_key)
    into blocker using item.parent_table,item.child_table;
    if blocker then raise exception 'Outside-batch rows reference this fixture through % (%)',item.conname,item.child_table; end if;
  end loop;

  for item in select * from (values
    ('admin_events','id'),('clinic_notifications','id'),('payments','id'),('queue_tickets','id'),
    ('doctor_appointment_reschedule_proposals','id'),
    ('clinical_note_addenda','id'),('doctor_prescription_order_revisions','id'),('prescription_items','id'),
    ('doctor_prescription_orders','id'),('appointment_clinical_notes','appointment_id'),('clinical_encounters','id'),
    ('appointments','id'),('doctor_schedule_proposal_slots','id'),('doctor_schedule_proposals','id'),
    ('doctor_leave_requests','id'),('appointment_slots','id'),('patient_guardians','id'),('patient_medical_profiles','id')
  ) as ordered(table_name,key_name)
  loop
    if item.table_name='appointment_slots' then
      update public.appointment_slots set booked_count=0 where demo_data_batch_id=c.batch_id;
    end if;
    if item.table_name='appointments' then
      if c.target_environment='demo' then
        update public.appointment_slots s set booked_count=s.booked_count-released.quantity
        from (
          select appointment_slot_id,count(*) as quantity from public.appointments
          where demo_data_batch_id=c.batch_id and status not in ('cancelled','no_show')
          group by appointment_slot_id
        ) released where s.id=released.appointment_slot_id and s.demo_data_batch_id is distinct from c.batch_id;
      end if;
      update public.appointments set follow_up_from_appointment_id=null where demo_data_batch_id=c.batch_id;
    end if;
    execute format('delete from public.%I t using fixture_owned owned where owned.table_name=$1 and t.%I=owned.row_id',
      item.table_name,item.key_name) using item.table_name;
  end loop;
  update public.demo_data_batches set status='rolled_back',rolled_back_at=clock_timestamp() where id=c.batch_id;
  update fixture_context set outcome='rollback_completed';
end
$rollback$;
