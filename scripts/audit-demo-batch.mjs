import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { batch: { type: 'string' } } });
const batchKey = values.batch || '';
if (batchKey && !/^[a-z0-9][a-z0-9-]{0,62}$/.test(batchKey)) {
  throw new Error('Use the exact local synthetic batch key.');
}

const sql = `
begin read only;
with batches as (
  select id, batch_key, created_at from public.demo_data_batches
  where environment = 'local' and source = 'synthetic' and status = 'active'
    and (:'batch_key' = '' or batch_key = :'batch_key')
), counts as (
  select b.batch_key, b.created_at,
    (select count(*) from app_users u where u.demo_data_batch_id = b.id and role = 'patient') as patient_accounts,
    (select count(*) from patient_profiles p where p.demo_data_batch_id = b.id) as personal_profiles,
    (select count(*) from patient_medical_profiles m where m.demo_data_batch_id = b.id and m.is_primary) as primary_records,
    (select count(*) from app_users u
      left join patient_profiles p on p.app_user_id = u.id and p.firebase_uid = u.firebase_uid and p.demo_data_batch_id = b.id
      left join patient_medical_profiles m on m.owner_profile_id = p.id and m.is_primary and m.demo_data_batch_id = b.id
      where u.demo_data_batch_id = b.id and u.role = 'patient' and m.id is null) as accounts_missing_linked_records,
    (select count(*) from appointment_slots s where s.demo_data_batch_id = b.id) as slots,
    (select count(*) from appointments a where a.demo_data_batch_id = b.id) as appointments,
    (select count(*) from appointments a where a.demo_data_batch_id = b.id and a.checked_in_at is not null) as check_ins,
    (select count(*) from appointments a where a.demo_data_batch_id = b.id and a.rescheduled_at is not null) as rescheduled_appointments,
    (select count(*) from appointments a where a.demo_data_batch_id = b.id and a.follow_up_from_appointment_id is not null) as follow_ups,
    (select count(*) from clinical_encounters e join appointments a on a.id = e.appointment_id
      where a.demo_data_batch_id = b.id and e.status = 'completed') as completed_encounters,
    (select count(*) from appointment_clinical_notes n join appointments a on a.id = n.appointment_id
      where a.demo_data_batch_id = b.id) as clinical_notes,
    (select count(*) from doctor_prescription_orders o join appointments a on a.id = o.appointment_id
      where a.demo_data_batch_id = b.id and o.prescription_status = 'prescribed') as prescriptions,
    (select count(*) from doctor_prescription_orders o join appointments a on a.id = o.appointment_id
      where a.demo_data_batch_id = b.id and o.prescription_status = 'not_indicated') as no_prescription_decisions,
    (select count(*) from payments p join appointments a on a.id = p.appointment_id
      where a.demo_data_batch_id = b.id) as payment_rows,
    (select count(*) from clinic_notifications n join appointments a on a.id = n.appointment_id
      where a.demo_data_batch_id = b.id) as appointment_notifications,
    (select count(*) from doctor_schedule_proposals p
      where left(p.request_note,length(b.batch_key)+3) = '[' || b.batch_key || '] ') as schedule_proposals,
    (select count(*) from doctor_leave_requests l
      where left(l.reason,length(b.batch_key)+3) = '[' || b.batch_key || '] ') as leave_requests,
    (select count(*) from admin_events e where e.demo_data_batch_id = b.id or e.entity_id in (
      select id from appointments a where a.demo_data_batch_id = b.id
      union all select id from appointment_slots s where s.demo_data_batch_id = b.id
      union all select e2.id from clinical_encounters e2 join appointments a on a.id = e2.appointment_id where a.demo_data_batch_id = b.id
      union all select p.id from doctor_schedule_proposals p where left(p.request_note,length(b.batch_key)+3) = '[' || b.batch_key || '] '
      union all select l.id from doctor_leave_requests l where left(l.reason,length(b.batch_key)+3) = '[' || b.batch_key || '] '
    )) as audit_events,
    (select count(*) from appointments a
      left join appointment_slots s on s.id = a.appointment_slot_id and s.doctor_id = a.doctor_id and s.slot_date = a.appointment_date
      left join patient_medical_profiles m on m.id = a.patient_medical_profile_id and m.owner_profile_id = a.owner_profile_id
      where a.demo_data_batch_id = b.id and (s.id is null or m.id is null)) as appointment_link_errors,
    (select count(*) from appointment_slots s where s.booked_count > s.capacity and s.demo_data_batch_id = b.id) as overbooked_slots,
    (select count(*) from appointments a where a.demo_data_batch_id = b.id
      and a.appointment_date > (now() at time zone 'Asia/Ho_Chi_Minh')::date
      and (a.checked_in_at is not null or a.status = 'completed')) as future_progress_errors,
    (select coalesce(jsonb_agg(to_jsonb(monthly) order by month, status), '[]'::jsonb) from (
      select to_char(appointment_date, 'YYYY-MM') as month, status, count(*) as total
      from appointments a where a.demo_data_batch_id = b.id
      group by 1, 2
    ) monthly) as appointment_months
  from batches b
)
select jsonb_pretty(jsonb_build_object(
  'source', 'local Supabase',
  'account_counts', (select jsonb_object_agg(role, total) from (select role, count(*) total from app_users group by role) roles),
  'batches', coalesce((select jsonb_agg(to_jsonb(counts) order by batch_key) from counts), '[]'::jsonb)
));
commit;
`;

const result = spawnSync('docker', [
  'exec', '-i', 'supabase_db_MidHealth', 'psql', '-XqAt', '-U', 'postgres', '-d', 'postgres',
  '-v', 'ON_ERROR_STOP=1', '-v', `batch_key=${batchKey}`,
], { input: sql, encoding: 'utf8', windowsHide: true, timeout: 20_000 });
if (result.error || result.status !== 0) {
  console.error(result.error?.message || result.stderr.trim());
  process.exitCode = 1;
} else {
  console.log(result.stdout.trim());
}
