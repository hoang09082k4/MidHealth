import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { makeSchedulePlan, scheduleDate } from '../shared/schedule_proposal_plan.mjs';

const root = new URL('../', import.meta.url);
const read = name => fs.readFile(new URL(name, root), 'utf8');
const db = new PGlite();
const checks = [];
const check = async (name, fn) => { await fn(); checks.push(name); console.log(`OK ${name}`); };
const scalar = async (sql, params = []) => {
  try { return Object.values((await db.query(sql, params)).rows[0])[0]; }
  catch (error) { console.error('Failed scalar query:', sql, params); throw error; }
};
try {
  // Minimal Supabase platform objects. Storage API and PostgREST are not simulated.
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema storage; create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);`);
  await check('fresh schema executes on PostgreSQL', async () => {
    const schema = (await read('supabase/schema.sql')).replace(/create extension if not exists pgcrypto;/g, '');
    // gen_random_uuid is built into PostgreSQL; the pgcrypto extension is not bundled with WASM.
    await db.exec(schema);
  });
  await check('admin appointment migration applies twice to the schema snapshot', async () => {
    const migration = await read('supabase/migrations/202612030005_admin_appointment_controls.sql');
    await db.exec(migration);
    await db.exec(migration);
    assert.equal(await scalar("select to_regclass('public.appointments_admin_created_page_idx') is not null"), true);
    assert.equal(await scalar("select to_regclass('public.appointments_admin_date_status_page_idx') is not null"), true);
    assert.equal(await scalar("select to_regprocedure('public.admin_transition_appointment(uuid,uuid,text,text)') is not null"), true);
    assert.equal(await scalar("select to_regprocedure('public.admin_update_appointment_disruption(uuid,uuid,text,integer,text)') is not null"), true);
  });
  await check('staff appointment actions require staff access, patient consent, and write audit', async () => {
    const migration = await read('supabase/migrations/202612030006_staff_appointment_actions.sql');
    await db.exec(migration);
    await db.exec(migration);
    assert.equal(await scalar("select to_regprocedure('public.staff_manage_appointment(uuid,uuid,text,text,uuid,boolean)') is not null"), true);
    for (const role of ['anon', 'authenticated']) {
      assert.equal(await scalar("select has_function_privilege($1,'public.staff_manage_appointment(uuid,uuid,text,text,uuid,boolean)','EXECUTE')", [role]), false);
    }
    assert.equal(await scalar("select has_function_privilege('service_role','public.staff_manage_appointment(uuid,uuid,text,text,uuid,boolean)','EXECUTE')"), true);

  });
  await check('cash settlement and emergency handoff migration is repeatable and private', async () => {
    const migration = await read('supabase/migrations/202612030008_staff_reception_cash_settlement.sql');
    await db.exec(migration);
    await db.exec(migration);
    for (const signature of [
      'public.clinic_counter_payment_summary_v2(uuid[])',
      'public.settle_clinic_appointment_at_counter_v2(uuid,uuid,numeric,boolean,text)',
      'public.check_in_clinic_appointment_v2(uuid,text,text,uuid,numeric,boolean,text)',
      'public.check_in_clinic_referral_v2(uuid,text,text,uuid,numeric,boolean,text)',
      'public.check_in_clinic_emergency_v2(uuid,text,text,uuid,text)',
    ]) assert.equal(await scalar('select to_regprocedure($1) is not null', [signature]), true);
    assert.equal(await scalar("select to_regclass('public.payments_idempotency_key_uidx') is not null"), true);
    for (const role of ['anon', 'authenticated']) {
      assert.equal(await scalar("select has_function_privilege($1,'public.check_in_clinic_appointment_v2(uuid,text,text,uuid,numeric,boolean,text)','EXECUTE')", [role]), false);
      assert.equal(await scalar("select has_function_privilege($1,'public.check_in_clinic_emergency_v2(uuid,text,text,uuid,text)','EXECUTE')", [role]), false);
    }
  });
  await check('fresh schema includes clinic booking RPCs', async () => {
    assert.equal(await scalar("select to_regprocedure('public.create_clinic_booking(jsonb)') is not null"), true);
    assert.equal(await scalar("select to_regprocedure('public.create_clinic_walkin_booking(uuid,uuid,uuid,boolean,text)') is not null"), true);
    assert.equal(await scalar("select to_regprocedure('public.check_in_clinic_appointment(uuid,text,text,uuid,numeric,boolean)') is null"), true);
    assert.equal(await scalar("select to_regprocedure('public.check_in_clinic_appointment_v2(uuid,text,text,uuid,numeric,boolean,text)') is not null"), true);
    assert.equal(await scalar("select to_regprocedure('public.check_in_clinic_referral_v2(uuid,text,text,uuid,numeric,boolean,text)') is not null"), true);
    assert.equal(await scalar("select to_regprocedure('public.check_in_clinic_emergency_v2(uuid,text,text,uuid,text)') is not null"), true);
    assert.equal(await scalar("select to_regprocedure('public.check_in_clinic_appointment(uuid,text,date,uuid)') is null"), true);
    assert.equal(await scalar("select to_regprocedure('public.clinic_counter_payment_summary_v2(uuid[])') is not null"), true);
    assert.equal(await scalar("select to_regprocedure('public.settle_clinic_appointment_at_counter_v2(uuid,uuid,numeric,boolean,text)') is not null"), true);
  });
  await check('fresh schema has five clinic roles without marketplace tables', async () => {
    assert.equal(await scalar("select to_regclass('public.medical_facilities')"), null);
    assert.equal(await scalar("select to_regclass('public.provider_workspaces')"), null);
    assert.equal(await scalar("select to_regclass('public.health_experts')"), null);
    const roles = (await db.query("select unnest(enum_range(null::public.app_user_role))::text as role")).rows.map(row => row.role);
    assert.deepEqual(roles, ['patient', 'staff', 'doctor', 'head', 'admin']);
  });
  await check('browser roles cannot read private data or execute privileged RPCs', async () => {
    for (const role of ['anon', 'authenticated']) {
      for (const table of ['app_users', 'patient_profiles', 'appointments', 'payments', 'email_otp_challenges', 'doctor_leave_requests', 'doctor_appointment_reschedule_proposals', 'doctor_consultation_requests', 'doctor_consultation_opinions', 'doctor_medical_record_reviews', 'doctor_medical_record_review_events']) {
        assert.equal(await scalar('select has_table_privilege($1, $2, $3)', [role, 'public.' + table, 'SELECT']), false);
      }
      assert.equal(await scalar("select has_function_privilege($1, 'public.consume_email_otp(text,uuid)', 'EXECUTE')", [role]), false);
      for (const fn of ['public.claim_appointment_emails(integer)',
        'public.check_in_clinic_appointment_v2(uuid,text,text,uuid,numeric,boolean,text)',
        'public.check_in_clinic_referral_v2(uuid,text,text,uuid,numeric,boolean,text)',
        'public.check_in_clinic_emergency_v2(uuid,text,text,uuid,text)',
        'public.settle_clinic_appointment_at_counter_v2(uuid,uuid,numeric,boolean,text)',
        'public.clinic_counter_payment_summary_v2(uuid[])',
        'public.complete_clinic_visit(uuid,text,text,text,text,text,uuid)', 'public.set_clinic_doctor_absence(uuid,boolean,date,date,text)',
        'public.reschedule_clinic_appointment(uuid,uuid)', 'public.confirm_clinic_deposit(uuid)',
        'public.create_doctor_appointment_reschedule_proposal(uuid,uuid,uuid,uuid,text)',
        'public.respond_doctor_appointment_reschedule_proposal(text,uuid,text,text)',
        'public.create_clinic_walkin_booking(uuid,uuid,uuid,boolean,text)',
        'public.create_counter_patient(uuid,text,text,text,text,date,text,text,text,text)',
        'public.record_specialty_exam(uuid,uuid,text,text,uuid,uuid,jsonb)',
        'public.finalize_clinic_visit(uuid,uuid,text,text,text,text,boolean,jsonb,jsonb)',
        'public.append_clinical_note_addendum(uuid,uuid,text)',
        'public.clinic_activity_report(date,date,uuid,uuid,text)']) {
        assert.equal(await scalar('select has_function_privilege($1,$2,$3)', [role, fn, 'EXECUTE']), false);
      }
    }
  });
  await check('OTP cooldown, attempt lock, verification and consumption are persisted', async () => {
    const email = 'test@example.com';
    const request = () => scalar("select public.request_email_otp($1,'hash',now()+interval '5 minutes')", [email]);
    assert.equal(await request(), 'created');
    assert.equal(await request(), 'cooldown');
    const id = '11111111-1111-4111-8111-111111111111';
    for (let attempt = 1; attempt <= 5; attempt++) {
      assert.equal(await scalar('select public.verify_email_otp($1,$2,$3)', [email, 'wrong', id]), attempt === 5 ? 'locked' : 'invalid');
    }
    assert.equal(await scalar('select public.verify_email_otp($1,$2,$3)', [email, 'hash', id]), 'locked');
    await db.exec("update public.email_otp_challenges set last_sent_at=now()-interval '2 minutes'");
    assert.equal(await request(), 'created');
    assert.equal(await scalar('select public.verify_email_otp($1,$2,$3)', [email, 'hash', id]), 'verified');
    assert.equal(await scalar('select public.verify_email_otp($1,$2,$3)', [email, 'hash', id]), 'expired');
    assert.equal(await scalar('select public.consume_email_otp($1,$2)', [email, id]), true);
    assert.equal(await scalar('select public.consume_email_otp($1,$2)', [email, id]), false);
  });
  await check('slot capacity and cancellation are enforced by PostgreSQL', async () => {
    await db.exec(`insert into public.app_users(firebase_uid,email) values ('test','test@example.com');
      insert into public.patient_profiles(firebase_uid,app_user_id,email,full_name,phone,date_of_birth,gender)
        select 'test',id,'test@example.com','Test patient','0900000000','2000-01-01','other' from public.app_users;
      insert into public.patient_medical_profiles(owner_profile_id,full_name,phone,date_of_birth,gender)
        select id,'Test patient','0900000000','2000-01-01','other' from public.patient_profiles;
      insert into public.clinic_specialties(name,slug) values ('Test specialty','test-specialty');
      insert into public.doctors(full_name,specialty_id) select 'Test doctor',id from public.clinic_specialties;
      insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time)
        select id,specialty_id,current_date+2,'09:00','09:30' from public.doctors;`);
    const slot = await scalar('select id from public.appointment_slots limit 1');
    assert.equal((await db.query('select * from public.claim_appointment_slot($1)', [slot])).rows.length, 1);
    assert.equal((await db.query('select * from public.claim_appointment_slot($1)', [slot])).rows.length, 0);
    await db.exec(`insert into public.appointments(owner_profile_id,patient_medical_profile_id,appointment_slot_id,doctor_id,specialty_id,appointment_date,appointment_time,patient_name)
      select p.owner_profile_id,p.id,s.id,s.doctor_id,s.specialty_id,s.slot_date,s.start_time,p.full_name from public.patient_medical_profiles p cross join public.appointment_slots s;`);
    const appointment = await scalar('select id from public.appointments limit 1');
    await assert.rejects(db.exec('delete from public.patient_profiles'), /foreign key constraint/);
    await assert.rejects(db.exec("update public.appointment_slots set start_time='10:00',end_time='10:30'"), /Cannot move/);
    await assert.rejects(db.query("select * from public.transition_clinic_appointment($1,null,null,'completed')", [appointment]), /check in first/);
    await db.query("select * from public.transition_clinic_appointment($1,null,null,'cancelled')", [appointment]);
    await db.query("select * from public.transition_clinic_appointment($1,null,null,'cancelled')", [appointment]);
    assert.equal(await scalar('select booked_count from public.appointment_slots'), 0);
    await assert.rejects(db.exec('delete from public.appointment_slots'), /Cannot delete/);
  });
  await check('staff appointment actions confirm, cancel, and reschedule with consent and audit', async () => {
    const staffId = await scalar("insert into public.app_users(firebase_uid,email,role) values ('staff-appointment-test','staff-appointment@example.test','staff') returning id");
    const adminId = await scalar("insert into public.app_users(firebase_uid,email,role) values ('staff-appointment-admin-test','staff-appointment-admin@example.test','admin') returning id");
    const specialtyId = await scalar("select id from public.clinic_specialties where slug='test-specialty'");
    const sourceDoctor = await scalar("insert into public.doctors(slug,full_name,specialty_id) values ('staff-appointment-doctor','Staff appointment doctor',$1) returning id", [specialtyId]);
    const patientActor = await scalar("insert into public.app_users(firebase_uid,email,role) values ('staff-action-patient','staff-action-patient@example.test','patient') returning id");
    const patientOwner = await scalar("insert into public.patient_profiles(firebase_uid,app_user_id,email,full_name,phone,date_of_birth,gender) values ('staff-action-patient',$1,'staff-action-patient@example.test','Staff action patient','0900000200','2000-01-01','other') returning id", [patientActor]);
    const patient = { owner_profile_id: patientOwner, id: await scalar("insert into public.patient_medical_profiles(owner_profile_id,full_name,phone,date_of_birth,gender) values ($1,'Staff action patient','0900000200','2000-01-01','other') returning id", [patientOwner]), phone: '0900000200' };
    const date1 = await scalar('select (current_date+1)::text');
    const date2 = await scalar('select (current_date+2)::text');
    const makeSlot = async (slotDate, startTime) => scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time,capacity)
      values ($1,$2,$3,$4::time,($4::time+interval '30 minutes'),2) returning id`, [sourceDoctor, specialtyId, slotDate, startTime]);
    const makeAppointment = async (slotId, slotDate, startTime, label) => {
      await db.query('select * from public.claim_appointment_slot($1)', [slotId]);
      return scalar(`insert into public.appointments(owner_profile_id,patient_medical_profile_id,appointment_slot_id,doctor_id,specialty_id,
        appointment_date,appointment_time,appointment_time_text,appointment_start_time,appointment_end_time,patient_name,patient_phone,status,payment_status)
        values ($1,$2,$3,$4,$5,$6,$7::time,to_char($7::time,'HH24:MI')||'-'||to_char(($7::time+interval '30 minutes'),'HH24:MI'),$7::time,($7::time+interval '30 minutes'),$8,$9,'pending','unpaid') returning id`,
      [patient.owner_profile_id, patient.id, slotId, sourceDoctor, specialtyId, slotDate, startTime, label, patient.phone]);
    };

    const confirmSlot = await makeSlot(date1, '09:00');
    const confirmAppointment = await makeAppointment(confirmSlot, date1, '09:00', 'Staff confirm patient');
    await assert.rejects(db.query("select * from public.staff_manage_appointment($1,$2,'confirm','Valid confirmation reason',null,false)", [adminId, confirmAppointment]), /Staff access required/);
    await assert.rejects(db.query("select * from public.staff_manage_appointment($1,$2,'confirm','no',null,false)", [staffId, confirmAppointment]), /Reason must contain/);
    const confirmed = await db.query("select status from public.staff_manage_appointment($1,$2,'confirm','Patient confirmed by phone',null,false)", [staffId, confirmAppointment]);
    assert.equal(confirmed.rows[0].status, 'confirmed');

    const cancelSlot = await makeSlot(date1, '10:00');
    const cancelAppointment = await makeAppointment(cancelSlot, date1, '10:00', 'Staff cancel patient');
    await assert.rejects(db.query("select * from public.staff_manage_appointment($1,$2,'cancel','Patient requested cancellation',null,false)", [staffId, cancelAppointment]), /Patient confirmation is required/);
    const cancelled = await db.query("select status from public.staff_manage_appointment($1,$2,'cancel','Patient requested cancellation',null,true)", [staffId, cancelAppointment]);
    assert.equal(cancelled.rows[0].status, 'cancelled');
    assert.equal(await scalar("select count(*)::int from public.admin_events where entity_id=$1 and event_type='staff_appointment_cancel'", [cancelAppointment]), 1);

    const moveSlot = await makeSlot(date1, '11:00');
    const targetSlot = await makeSlot(date2, '11:00');
    const moveAppointment = await makeAppointment(moveSlot, date1, '11:00', 'Staff move patient');
    await assert.rejects(db.query("select * from public.staff_manage_appointment($1,$2,'reschedule','Patient requested a new time',$3,false)", [staffId, moveAppointment, targetSlot]), /Patient confirmation is required/);
    const moved = await db.query("select appointment_slot_id,appointment_date::text,status from public.staff_manage_appointment($1,$2,'reschedule','Patient requested a new time',$3,true)", [staffId, moveAppointment, targetSlot]);
    assert.deepEqual(moved.rows[0], { appointment_slot_id: targetSlot, appointment_date: date2, status: 'pending' });
    assert.equal(await scalar('select booked_count from public.appointment_slots where id=$1', [moveSlot]), 0);
    assert.equal(await scalar('select booked_count from public.appointment_slots where id=$1', [targetSlot]), 1);
    const pendingPaymentSlot = await makeSlot(date1, '12:00');
    const pendingPaymentAppointment = await makeAppointment(pendingPaymentSlot, date1, '12:00', 'Staff pending payment patient');
    await db.query("update public.appointments set payment_status='pending' where id=$1", [pendingPaymentAppointment]);
    await assert.rejects(db.query("select * from public.staff_manage_appointment($1,$2,'cancel','Patient requested cancellation',null,true)", [staffId, pendingPaymentAppointment]), /Payment review is required before cancellation/);
    await assert.rejects(db.query("select * from public.staff_manage_appointment($1,$2,'reschedule','Patient requested another time',$3,true)", [staffId, pendingPaymentAppointment, targetSlot]), /Payment review is required before rescheduling/);
    assert.equal(await scalar('select booked_count from public.appointment_slots where id=$1', [targetSlot]), 1);
    const fixtureAppointmentIds = [confirmAppointment, cancelAppointment, moveAppointment, pendingPaymentAppointment];
    const fixtureSlotIds = [confirmSlot, cancelSlot, moveSlot, targetSlot, pendingPaymentSlot];
    await db.query('delete from public.appointment_email_outbox where appointment_id=any($1::uuid[])', [fixtureAppointmentIds]);
    await db.query('delete from public.admin_events where entity_id=any($1::uuid[])', [fixtureAppointmentIds]);
    await db.query('delete from public.appointments where id=any($1::uuid[])', [fixtureAppointmentIds]);
    await db.query('update public.appointment_slots set booked_count=0 where id=any($1::uuid[])', [fixtureSlotIds]);
    await db.query('delete from public.appointment_slots where id=any($1::uuid[])', [fixtureSlotIds]);
    await db.query('delete from public.doctors where id=$1', [sourceDoctor]);
    await db.query('delete from public.patient_medical_profiles where id=$1', [patient.id]);
    await db.query('delete from public.patient_profiles where id=$1', [patient.owner_profile_id]);
    await db.query('delete from public.app_users where id in ($1,$2,$3)', [patientActor, staffId, adminId]);
  });
  await check('admin appointment controls require a reason, enforce payment state, and write audit/notifications', async () => {
    assert.equal(await scalar("select to_regprocedure('public.admin_transition_appointment(uuid,uuid,text,text)') is not null"), true);
    assert.equal(await scalar("select to_regprocedure('public.admin_update_appointment_disruption(uuid,uuid,text,integer,text)') is not null"), true);
    for (const role of ['anon', 'authenticated']) {
      assert.equal(await scalar("select has_function_privilege($1,'public.admin_transition_appointment(uuid,uuid,text,text)','EXECUTE')", [role]), false);
      assert.equal(await scalar("select has_function_privilege($1,'public.admin_update_appointment_disruption(uuid,uuid,text,integer,text)','EXECUTE')", [role]), false);
    }
    assert.equal(await scalar("select has_function_privilege('service_role','public.admin_transition_appointment(uuid,uuid,text,text)','EXECUTE')"), true);

    const adminId = await scalar("insert into public.app_users(firebase_uid,email,role) values ('admin-controls-test','admin-controls@example.test','admin') returning id");
    const { rows: patientRows } = await db.query("select owner_profile_id,id from public.patient_medical_profiles where full_name='Test patient' limit 1");
    const { owner_profile_id: ownerId, id: medicalProfileId } = patientRows[0];
    const clinicSlot = (await db.query('select id,doctor_id,specialty_id,slot_date,start_time from public.appointment_slots limit 1')).rows[0];
    await db.query('update public.appointment_slots set capacity=3 where id=$1', [clinicSlot.id]);
    await db.query('select * from public.claim_appointment_slot($1)', [clinicSlot.id]);
    await db.query('select * from public.claim_appointment_slot($1)', [clinicSlot.id]);
    await db.query('select * from public.claim_appointment_slot($1)', [clinicSlot.id]);
    const appointmentId = await scalar(`insert into public.appointments(owner_profile_id,patient_medical_profile_id,appointment_slot_id,doctor_id,specialty_id,
      appointment_date,appointment_time,appointment_start_time,patient_name,patient_phone,status,payment_status,deposit_amount)
      values ($1,$2,$3,$4,$5,$6,$7,$7,'Admin control pending','0900000100','pending','unpaid',100) returning id`,
    [ownerId, medicalProfileId, clinicSlot.id, clinicSlot.doctor_id, clinicSlot.specialty_id, clinicSlot.slot_date, clinicSlot.start_time]);
    await assert.rejects(db.query("select * from public.admin_transition_appointment($1,$2,'cancelled','no')", [adminId, appointmentId]), /Reason must contain/);
    await assert.rejects(db.query("select * from public.admin_transition_appointment($1,$2,'confirmed','Confirmation test reason')", [adminId, appointmentId]), /Required payment/);
    const cancelled = await db.query("select status from public.admin_transition_appointment($1,$2,'cancelled','Patient requested cancellation')", [adminId, appointmentId]);
    assert.equal(cancelled.rows[0].status, 'cancelled');
    const audit = await scalar("select metadata from public.admin_events where entity_id=$1 and event_type='appointment_status_updated'", [appointmentId]);
    assert.deepEqual({ status_before: audit.status_before, status_after: audit.status_after, reason: audit.reason },
      { status_before: 'pending', status_after: 'cancelled', reason: 'Patient requested cancellation' });

    const freeAppointmentId = await scalar(`insert into public.appointments(owner_profile_id,patient_medical_profile_id,appointment_slot_id,doctor_id,specialty_id,
      appointment_date,appointment_time,appointment_start_time,patient_name,patient_phone,status,payment_status)
      values ($1,$2,$3,$4,$5,$6,$7,$7,'Admin control free visit','0900000102','pending','unpaid') returning id`,
    [ownerId, medicalProfileId, clinicSlot.id, clinicSlot.doctor_id, clinicSlot.specialty_id, clinicSlot.slot_date, clinicSlot.start_time]);
    const freeConfirmation = await db.query("select status from public.admin_transition_appointment($1,$2,'confirmed','No deposit is required for this visit')", [adminId, freeAppointmentId]);
    assert.equal(freeConfirmation.rows[0].status, 'confirmed');

    const disruptedId = await scalar(`insert into public.appointments(owner_profile_id,patient_medical_profile_id,appointment_slot_id,doctor_id,specialty_id,
      appointment_date,appointment_time,appointment_start_time,patient_name,patient_phone,status,payment_status)
      values ($1,$2,$3,$4,$5,$6,$7,$7,'Admin control disruption','0900000101','pending','unpaid') returning id`,
    [ownerId, medicalProfileId, clinicSlot.id, clinicSlot.doctor_id, clinicSlot.specialty_id, clinicSlot.slot_date, clinicSlot.start_time]);
    const delayed = await db.query("select delay_minutes,delay_note from public.admin_update_appointment_disruption($1,$2,'delay',20,'Clinician delayed by traffic')", [adminId, disruptedId]);
    assert.equal(delayed.rows[0].delay_minutes, 20);
    assert.equal(delayed.rows[0].delay_note, 'Clinician delayed by traffic');
    assert.equal(await scalar('select count(*)::int from public.clinic_notifications where appointment_id=$1 and event_type=\'doctor_delay\'', [disruptedId]), 1);
    const absent = await db.query("select clinician_absent,delay_minutes from public.admin_update_appointment_disruption($1,$2,'absent',null,'Clinician unavailable for this appointment')", [adminId, disruptedId]);
    assert.equal(absent.rows[0].clinician_absent, true);
    assert.equal(absent.rows[0].delay_minutes, 0);
    assert.equal(await scalar('select count(*)::int from public.admin_events where entity_id=$1 and event_type in (\'clinician_delay_updated\',\'clinician_marked_absent\')', [disruptedId]), 2);
    await assert.rejects(db.query("select * from public.admin_update_appointment_disruption($1,$2,'delay',20,'')", [adminId, disruptedId]), /Reason must contain/);
    await db.query('delete from public.clinic_notifications where appointment_id in ($1,$2,$3)', [appointmentId, freeAppointmentId, disruptedId]);
    await db.query('delete from public.admin_events where entity_id in ($1,$2,$3)', [appointmentId, freeAppointmentId, disruptedId]);
    await db.query('delete from public.appointment_email_outbox where appointment_id in ($1,$2,$3)', [appointmentId, freeAppointmentId, disruptedId]);
    await db.query('delete from public.appointments where id in ($1,$2,$3)', [appointmentId, freeAppointmentId, disruptedId]);
    await db.query('update public.appointment_slots set booked_count=0,capacity=1 where id=$1', [clinicSlot.id]);
  });
  await check('booking RPC commits ticket and capacity together and rolls back failures', async () => {
    await db.exec('update public.doctors set consultation_fee=250000 where id=(select doctor_id from public.appointment_slots limit 1)');
    const booking = (await db.query(`select jsonb_build_object(
      'owner_profile_id',p.owner_profile_id,'patient_medical_profile_id',p.id,
      'appointment_slot_id',s.id,'doctor_id',s.doctor_id,'specialty_id',s.specialty_id,
      'final_amount',250000,'reason','Test booking') as booking
      from public.patient_medical_profiles p cross join public.appointment_slots s limit 1`)).rows[0].booking;
    await assert.rejects(db.query('select public.create_clinic_booking($1)', [{ ...booking, final_amount: 1 }]), /fee changed/);
    assert.equal(await scalar('select booked_count from public.appointment_slots'), 0);
    const created = await scalar('select public.create_clinic_booking($1)', [booking]);
    assert.ok(created.appointment.id && created.ticket.id);
    assert.equal(created.appointment.status, 'pending');
    assert.equal(Number(created.appointment.final_amount), 250000);
    assert.equal(Number(created.appointment.deposit_amount), 75000);
    await assert.rejects(db.query("select * from public.transition_clinic_appointment($1,null,null,'confirmed')", [created.appointment.id]), /Deposit must be paid/);
    await assert.rejects(db.query("update public.appointments set status='no_show' where id=$1", [created.appointment.id]), /Only confirmed appointments/);
    assert.equal(created.appointment.id, created.ticket.appointment_id);
    assert.equal(await scalar('select booked_count from public.appointment_slots'), 1);
    await db.exec('update public.appointment_slots set capacity=2');
    await assert.rejects(db.query('select public.create_clinic_booking($1)', [booking]), /already booked/);
    assert.equal(await scalar('select booked_count from public.appointment_slots'), 1);
    const otherPatient = await scalar(`insert into public.patient_medical_profiles(owner_profile_id,full_name,phone,date_of_birth,gender)
      select owner_profile_id,'Second patient','0900000001','2001-01-01','other'
      from public.patient_medical_profiles where id=$1 returning id`, [booking.patient_medical_profile_id]);
    const secondBooking = { ...booking, patient_medical_profile_id: otherPatient };
    const second = await scalar('select public.create_clinic_booking($1)', [secondBooking]);
    assert.ok(second.appointment.id && second.ticket.id);
    assert.equal(await scalar('select booked_count from public.appointment_slots'), 2);
    await assert.rejects(db.query('select public.create_clinic_booking($1)', [booking]), /Slot is unavailable/);
    assert.equal(await scalar('select booked_count from public.appointment_slots'), 2);
    const pendingPayment = await scalar(`insert into public.payments(appointment_id,amount,provider,status,paypal_order_id)
      values($1,75000,'paypal','pending','TEST-PENDING-ORDER') returning id`, [created.appointment.id]);
    await assert.rejects(db.query("select * from public.transition_clinic_appointment($1,null,null,'cancelled')", [created.appointment.id]), /pending reconciliation/);
    await db.query("update public.payments set status='failed' where id=$1", [pendingPayment]);
    await db.query("select * from public.transition_clinic_appointment($1,null,null,'cancelled')", [created.appointment.id]);
    await db.query("select * from public.transition_clinic_appointment($1,null,null,'cancelled')", [second.appointment.id]);
    const staffActor = await scalar("insert into public.app_users(firebase_uid,email,role) values ('staff-test','staff-test@example.com','staff') returning id");
    await db.exec(`insert into public.clinic_profile(id,profile) values (true,'{"depositPercent":40}'::jsonb)
      on conflict (id) do update set profile=excluded.profile`);
    const patientActor = await scalar("select id from public.app_users where role='patient' limit 1");
    await assert.rejects(db.query('select public.create_clinic_walkin_booking($1,$2,$3,true,$4)',
      [otherPatient, booking.appointment_slot_id, patientActor, 'Counter visit']), /Only reception staff/);
    await assert.rejects(db.query('select public.create_clinic_walkin_booking($1,$2,$3,false,$4)',
      [otherPatient, booking.appointment_slot_id, staffActor, 'Counter visit']), /deposit must be received/);
    const counter = await scalar('select public.create_clinic_walkin_booking($1,$2,$3,true,$4)',
      [otherPatient, booking.appointment_slot_id, staffActor, 'Counter visit']);
    assert.ok(counter.appointment_code);
    assert.equal(await scalar('select status from public.appointments where id=$1', [counter.appointment_id]), 'confirmed');
    assert.equal(Number(await scalar('select amount from public.payments where appointment_id=$1', [counter.appointment_id])), 100000);
    await db.query("select * from public.transition_clinic_appointment($1,null,null,'cancelled')", [counter.appointment_id]);
    await db.exec('update public.doctors set consultation_fee=null where id=(select doctor_id from public.appointment_slots limit 1)');
    await db.query('update public.clinic_specialties set consultation_fee=0 where id=$1', [booking.specialty_id]);
    const freeCounter = await scalar('select public.create_clinic_walkin_booking($1,$2,$3,false,$4)',
      [otherPatient, booking.appointment_slot_id, staffActor, 'Free visit']);
    assert.equal(await scalar('select status from public.appointments where id=$1', [freeCounter.appointment_id]), 'confirmed');
    assert.equal(await scalar('select count(*)::int from public.payments where appointment_id=$1', [freeCounter.appointment_id]), 0);
    await db.query("select * from public.transition_clinic_appointment($1,null,null,'cancelled')", [freeCounter.appointment_id]);
    await db.query('update public.clinic_specialties set consultation_fee=180000 where id=$1', [booking.specialty_id]);
    await db.exec(`update public.clinic_profile set profile='{"depositPercent":30}'::jsonb where id=true`);
    const before = await scalar('select count(*)::int from public.appointments');
    const beforeTickets = await scalar('select count(*)::int from public.queue_tickets');
    await db.exec('delete from public.queue_number_counter');
    await assert.rejects(db.query('select public.create_clinic_booking($1)', [{ ...booking, final_amount: 180000 }]), /not initialized/);
    assert.equal(await scalar('select count(*)::int from public.appointments'), before);
    assert.equal(await scalar('select booked_count from public.appointment_slots'), 0);
    assert.equal(await scalar('select count(*)::int from public.queue_tickets'), beforeTickets);
  });
  await check('reception creates complete patient records with role enforcement', async () => {
    const staff = await scalar("select id from public.app_users where role='staff' limit 1");
    const patient = await scalar("select id from public.app_users where role='patient' limit 1");
    const args = ['counter-patient-uid', 'counter-patient@example.com', 'Counter patient', '0900000002', '2002-01-01', 'female', 'Asthma', 'O+', 'Penicillin'];
    await assert.rejects(db.query('select public.create_counter_patient($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [patient, ...args]), /Only reception staff/);
    const created = await scalar('select public.create_counter_patient($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [staff, ...args]);
    assert.ok(created.patientId && created.accountId);
    assert.equal(await scalar('select role from public.app_users where id=$1', [created.accountId]), 'patient');
    assert.equal(await scalar('select medical_history from public.patient_medical_profiles where id=$1', [created.patientId]), 'Asthma');
    assert.equal(await scalar('select count(*)::int from public.patient_profiles where app_user_id=$1', [created.accountId]), 1);
  });
  await check('counter requires full payment, registered phone and staff confirmation before check-in', async () => {
    await db.exec('insert into public.queue_number_counter(id,last_number) select true,coalesce(max(queue_number),0) from public.queue_tickets');
    const source = (await db.query(`select jsonb_build_object('owner_profile_id',p.owner_profile_id,
      'patient_medical_profile_id',p.id,'appointment_slot_id',s.id,'doctor_id',s.doctor_id,
      'specialty_id',s.specialty_id,'final_amount',180000,'reason','Workflow check') as booking
      from public.patient_medical_profiles p cross join public.appointment_slots s where p.full_name='Test patient' limit 1`)).rows[0].booking;
    const first = await scalar('select public.create_clinic_booking($1)', [source]);
    assert.equal(await scalar("select count(*)::int from public.appointment_email_outbox where appointment_id=$1", [first.appointment.id]), 0);
    await db.query("update public.appointments set appointment_date=(now() at time zone 'Asia/Ho_Chi_Minh')::date, appointment_time='00:00' where id=$1", [first.appointment.id]);
    const actor = await scalar("insert into public.app_users(firebase_uid,email,role) values ('checkin-staff','checkin-staff@example.com','staff') returning id");
    const patient = (await db.query('select full_name,phone from public.patient_medical_profiles where id=$1', [source.patient_medical_profile_id])).rows[0];
    const departmentHead = await scalar("insert into public.doctors(full_name,specialty_id) values ('Department head',$1) returning id", [source.specialty_id]);
    const headActor = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('head-test','head-test@example.com','head',$1) returning id", [departmentHead]);
    const checkIn = (name, phone, amount, confirmed = true, idempotencyKey = randomUUID()) => db.query(
      'select public.check_in_clinic_appointment_v2($1,$2,$3,$4,$5,$6,$7)',
      [first.appointment.id, name, phone, actor, amount, confirmed, idempotencyKey]);
    assert.equal(Number(await scalar('select amount_paid from public.clinic_counter_payment_summary_v2(array[$1::uuid])', [first.appointment.id])), 0);
    assert.equal(Number(await scalar('select amount_due from public.clinic_counter_payment_summary_v2(array[$1::uuid])', [first.appointment.id])), 180000);
    await assert.rejects(checkIn(patient.full_name, patient.phone, 180000, false), /Counter must explicitly confirm full payment/);
    await assert.rejects(checkIn(patient.full_name, '0909999999', 180000), /Patient identity does not match/);
    await assert.rejects(checkIn(patient.full_name, patient.phone, 179999), /Cash tendered is less than the outstanding amount/);
    const pendingPayment = await scalar(`insert into public.payments(appointment_id,owner_profile_id,amount,status)
      select id,owner_profile_id,deposit_amount,'pending' from public.appointments where id=$1 returning id`, [first.appointment.id]);
    await assert.rejects(checkIn(patient.full_name, patient.phone, 180000), /Payment review is required/);
    assert.equal(await scalar("select count(*)::int from public.payments where appointment_id=$1 and provider='counter'", [first.appointment.id]), 0);
    await db.query("update public.payments set status='failed' where id=$1", [pendingPayment]);
    const payment = await scalar(`insert into public.payments(appointment_id,owner_profile_id,amount,status)
      select id,owner_profile_id,deposit_amount,'paid' from public.appointments where id=$1 returning id`, [first.appointment.id]);
    await db.query('select * from public.confirm_clinic_deposit($1)', [payment]);
    await db.query('select * from public.confirm_clinic_deposit($1)', [payment]);
    assert.equal(await scalar('select status from public.appointments where id=$1', [first.appointment.id]), 'confirmed');
    assert.equal(await scalar("select count(*)::int from public.appointment_email_outbox where appointment_id=$1", [first.appointment.id]), 2);
    assert.equal(Number(await scalar('select amount_paid from public.clinic_counter_payment_summary_v2(array[$1::uuid])', [first.appointment.id])), 54000);
    assert.equal(Number(await scalar('select amount_due from public.clinic_counter_payment_summary_v2(array[$1::uuid])', [first.appointment.id])), 126000);
    await assert.rejects(checkIn(patient.full_name, '0909999999', 126000), /Patient identity does not match/);
    await assert.rejects(checkIn(patient.full_name, patient.phone, 125999), /Cash tendered is less than the outstanding amount/);
    assert.equal(await scalar("select count(*)::int from public.payments where appointment_id=$1 and provider='counter'", [first.appointment.id]), 0);
    const successfulKey = randomUUID();
    const successfulResponse = await scalar('select public.check_in_clinic_appointment_v2($1,$2,$3,$4,$5,$6,$7)',
      [first.appointment.id, patient.full_name, patient.phone, actor, 200000, true, successfulKey]);
    assert.equal(Number(successfulResponse.payment.amount_collected), 126000);
    assert.equal(Number(successfulResponse.payment.cash_received), 200000);
    assert.equal(Number(successfulResponse.payment.change_due), 74000);
    await checkIn(patient.full_name, patient.phone, 200000, true, successfulKey);
    assert.ok(await scalar('select checked_in_at from public.appointments where id=$1', [first.appointment.id]));
    assert.ok(await scalar('select full_payment_confirmed_at from public.appointments where id=$1', [first.appointment.id]));
    assert.equal(await scalar('select full_payment_confirmed_by from public.appointments where id=$1', [first.appointment.id]), actor);
    assert.equal(Number(await scalar("select amount from public.payments where appointment_id=$1 and provider='counter'", [first.appointment.id])), 126000);
    assert.ok(await scalar("select receipt_number from public.payments where appointment_id=$1 and provider='counter'", [first.appointment.id]));
    assert.equal(Number(await scalar('select amount_due from public.clinic_counter_payment_summary_v2(array[$1::uuid])', [first.appointment.id])), 0);
    await assert.rejects(db.query("select * from public.transition_clinic_appointment($1,null,null,'no_show')", [first.appointment.id]), /Checked-in patient/);
    const emergencySlot = await scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time)
      select doctor_id,specialty_id,(now() at time zone 'Asia/Ho_Chi_Minh')::date+2,'10:00','10:30'
      from public.appointment_slots where id=$1 returning id`, [source.appointment_slot_id]);
    const emergencyBooking = await scalar('select public.create_clinic_booking($1)', [{ ...source, appointment_slot_id: emergencySlot }]);
    await db.query("update public.appointments set appointment_date=(now() at time zone 'Asia/Ho_Chi_Minh')::date, appointment_time='00:00' where id=$1", [emergencyBooking.appointment.id]);
    const emergencyResult = await scalar('select public.check_in_clinic_emergency_v2($1,$2,$3,$4,$5)',
      [emergencyBooking.appointment.id, patient.full_name, patient.phone, actor, 'Bệnh nhân cần đánh giá y tế ngay tại quầy.']);
    assert.equal(emergencyResult.payment.emergency_transfer, true);
    assert.equal(Number(emergencyResult.payment.amount_collected), 0);
    assert.equal(Number(emergencyResult.payment.amount_due), 180000);
    assert.ok(emergencyResult.appointment.checked_in_at);
    assert.equal(emergencyResult.appointment.full_payment_confirmed_at, null);
    assert.equal(await scalar('select urgent_handoff from public.clinical_encounters where appointment_id=$1 and stage=1', [emergencyBooking.appointment.id]), true);
    assert.equal(await scalar('select doctor_id from public.clinical_encounters where appointment_id=$1 and stage=1', [emergencyBooking.appointment.id]), source.doctor_id);
    assert.equal(await scalar("select count(*)::int from public.payments where appointment_id=$1 and provider='counter'", [emergencyBooking.appointment.id]), 0);
    const emergencyRetry = await scalar('select public.check_in_clinic_emergency_v2($1,$2,$3,$4,$5)',
      [emergencyBooking.appointment.id, patient.full_name, patient.phone, actor, 'Bệnh nhân cần đánh giá y tế ngay tại quầy.']);
    assert.equal(emergencyRetry.payment.idempotent, true);
    assert.equal(await scalar("select count(*)::int from public.admin_events where entity_id=$1 and event_type='appointment_emergency_handoff'", [emergencyBooking.appointment.id]), 1);
    const doctorActor = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('doctor-test','doctor-test@example.com','doctor',$1) returning id", [source.doctor_id]);
    const otherDoctor = await scalar("insert into public.doctors(full_name,specialty_id) values ('Other doctor',$1) returning id", [source.specialty_id]);
    const otherDoctorActor = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('doctor-other','doctor-other@example.com','doctor',$1) returning id", [otherDoctor]);
    const encounter = await scalar('select id from public.clinical_encounters where appointment_id=$1', [first.appointment.id]);
    assert.equal(await scalar('select doctor_id from public.clinical_encounters where id=$1', [encounter]), source.doctor_id);
    await db.query('select * from public.accept_clinic_encounter($1,$2)', [encounter, doctorActor]);
    await assert.rejects(db.query('select * from public.record_specialty_exam($1,$2,$3,$4,null)',
      [encounter, actor, 'Patient symptoms', 'Preliminary diagnosis']), /Only the assigned specialist/);
    await assert.rejects(db.query('select * from public.record_specialty_exam($1,$2,$3,$4,null)',
      [encounter, otherDoctorActor, 'Patient symptoms', 'Preliminary diagnosis']), /Only the assigned specialist/);
    assert.equal(await scalar('select status from public.clinical_encounters where id=$1', [encounter]), 'in_progress');
    await db.query("update public.app_users set role='head' where id=$1", [otherDoctorActor]);
    await assert.rejects(db.query('select * from public.finalize_clinic_visit($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [first.appointment.id, otherDoctorActor, 'Patient summary', 'Final diagnosis', 'Care instructions', 'Follow up', true, [], []]), /All specialist results/);
    await db.query('select * from public.record_specialty_exam($1,$2,$3,$4,null,null)',
      [encounter, doctorActor, 'Patient symptoms', 'Preliminary diagnosis']);
    await db.query('select * from public.save_doctor_prescription($1,$2,true,$3)',
      [first.appointment.id, headActor, [{ name: 'Test medicine', dosage: '1 tablet', frequency: 'Twice daily', duration: '3 days', route: 'Oral', quantity: 6 }]]);
    await db.query('select * from public.finalize_clinic_visit($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [first.appointment.id, otherDoctorActor, 'Patient summary', 'Final diagnosis', 'Care instructions', 'Follow up',
        true, [], [{ name: 'Test material', quantity: 2 }]]);
    assert.equal(await scalar('select count(*)::int from public.prescription_items where appointment_id=$1', [first.appointment.id]), 1);
    assert.equal(await scalar('select count(*)::int from public.clinical_material_usage where appointment_id=$1', [first.appointment.id]), 1);
    const activity = await scalar("select public.clinic_activity_report((now() at time zone 'Asia/Ho_Chi_Minh')::date,(now() at time zone 'Asia/Ho_Chi_Minh')::date,null,null,'all')");
    assert.ok(Number(activity.prescriptionItems) >= 1);
    assert.ok(Number(activity.materialItems) >= 1);
    assert.equal(await scalar('select status from public.appointments where id=$1', [first.appointment.id]), 'completed');
    assert.equal((await db.query('select status from public.confirm_clinic_deposit($1)', [payment])).rows[0].status, 'completed');
    assert.equal(await scalar("select count(*)::int from public.appointment_email_outbox where appointment_id=$1 and kind='completed'", [first.appointment.id]), 1);
    const nextPatient = await scalar('select id from public.patient_medical_profiles where id<>$1 and owner_profile_id=$2 limit 1', [source.patient_medical_profile_id, source.owner_profile_id]);
    const second = await scalar('select public.create_clinic_booking($1)', [{ ...source, patient_medical_profile_id: nextPatient }]);
    const doctorId = source.doctor_id;
    const leaveDate = await scalar('select slot_date from public.appointment_slots where id=$1', [source.appointment_slot_id]);
    await db.query('select * from public.set_clinic_doctor_absence($1,true,$2,$2,$3)', [doctorId, leaveDate, 'Emergency leave']);
    assert.equal(await scalar('select clinician_absent from public.appointments where id=$1', [second.appointment.id]), true);
    assert.equal(await scalar("select count(*)::int from public.appointment_email_outbox where appointment_id=$1 and kind='doctor_absent'", [second.appointment.id]), 1);
    await db.exec('update public.appointment_slots set capacity=3');
    assert.equal((await db.query('select * from public.claim_appointment_slot($1)', [source.appointment_slot_id])).rows.length, 0);
    const substitute = await scalar("insert into public.doctors(full_name,specialty_id) values ('Substitute doctor',$1) returning id", [source.specialty_id]);
    const newSlot = await scalar("insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time) values ($1,$2,$3,'10:00','10:30') returning id",
      [substitute, source.specialty_id, leaveDate]);
    await db.query('select * from public.reschedule_clinic_appointment($1,$2)', [second.appointment.id, newSlot]);
    assert.equal(await scalar('select doctor_id from public.appointments where id=$1', [second.appointment.id]), substitute);
    assert.ok(await scalar('select rescheduled_at from public.appointments where id=$1', [second.appointment.id]));
    assert.equal(await scalar('select booked_count from public.appointment_slots where id=$1', [source.appointment_slot_id]), 1);
    assert.equal(await scalar('select booked_count from public.appointment_slots where id=$1', [newSlot]), 1);
    assert.equal(await scalar("select count(*)::int from public.appointment_email_outbox where appointment_id=$1 and kind='rescheduled'", [second.appointment.id]), 1);
    const wrongSpecialty = await scalar("insert into public.clinic_specialties(name,slug) values ('Other specialty','other-specialty') returning id");
    const wrongDoctor = await scalar("insert into public.doctors(full_name,specialty_id) values ('Wrong specialty doctor',$1) returning id", [wrongSpecialty]);
    const wrongSlot = await scalar("insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time) values ($1,$2,$3,'11:00','11:30') returning id",
      [wrongDoctor, wrongSpecialty, leaveDate]);
    await assert.rejects(db.query('select * from public.reschedule_clinic_appointment($1,$2)', [second.appointment.id, wrongSlot]), /same specialty/);
    assert.equal(await scalar('select booked_count from public.appointment_slots where id=$1', [wrongSlot]), 0);
    assert.equal(await scalar('select appointment_slot_id from public.appointments where id=$1', [second.appointment.id]), newSlot);
    await db.query('select * from public.set_clinic_doctor_absence($1,false,null,null,$2)', [doctorId, '']);
    assert.equal(await scalar('select clinician_absent from public.appointments where id=$1', [second.appointment.id]), false);
    const secondPayment = await scalar(`insert into public.payments(appointment_id,owner_profile_id,amount,status)
      select id,owner_profile_id,deposit_amount,'paid' from public.appointments where id=$1 returning id`, [second.appointment.id]);
    await db.query('select * from public.confirm_clinic_deposit($1)', [secondPayment]);
    await db.query("update public.appointments set appointment_date=((now() at time zone 'Asia/Ho_Chi_Minh')-interval '20 minutes')::date, appointment_time=((now() at time zone 'Asia/Ho_Chi_Minh')-interval '20 minutes')::time, delay_minutes=30 where id=$1", [second.appointment.id]);
    await assert.rejects(db.query("select * from public.transition_clinic_appointment($1,null,null,'no_show')", [second.appointment.id]), /Wait 15 minutes/);
    await db.query("update public.appointments set appointment_date=(now() at time zone 'Asia/Ho_Chi_Minh')::date-1, appointment_time='00:00' where id=$1", [second.appointment.id]);
    await db.query("select * from public.transition_clinic_appointment($1,null,null,'no_show')", [second.appointment.id]);
    assert.equal(await scalar('select status from public.appointments where id=$1', [second.appointment.id]), 'no_show');
  });
  await check('seed can run twice without duplicate virtual doctors', async () => {
    const seed = await read('supabase/seed.sql');
    await db.exec(seed);
    // The seed contains clinic catalog data only. Real doctors are loaded from
    // verified clinic records, so seeding must not create fictional clinicians.
    assert.equal(await scalar('select count(*)::int from public.doctors where is_demo'), 0);
    await db.exec(seed);
    assert.equal(await scalar('select count(*)::int from public.doctors where is_demo'), 0);
  });
  await check('head workflow RPCs and access rules exist in the schema snapshot', async () => {
    for (const fn of [
      'public.record_specialty_exam(uuid,uuid,text,text,uuid,uuid,jsonb)',
      'public.finalize_clinic_visit(uuid,uuid,text,text,text,text,boolean,jsonb,jsonb)',
      'public.append_clinical_note_addendum(uuid,uuid,text)',
      'public.clinic_activity_report(date,date,uuid,uuid,text)',
    ]) assert.equal(await scalar('select to_regprocedure($1) is not null', [fn]), true);
    assert.equal(await scalar("select has_function_privilege('service_role','public.finalize_clinic_visit(uuid,uuid,text,text,text,text,boolean,jsonb,jsonb)','EXECUTE')"), true);
    assert.equal(await scalar("select has_function_privilege('anon','public.finalize_clinic_visit(uuid,uuid,text,text,text,text,boolean,jsonb,jsonb)','EXECUTE')"), false);
  });
  await check('schedule approval migration blocks a head from reviewing their own proposal', async () => {
    const migration = await read('supabase/migrations/202612020003_department_head_self_approval.sql');
    await db.exec(migration);
    assert.equal(await scalar("select to_regprocedure('public.review_doctor_schedule_proposal(uuid,uuid,text,text)') is not null"), true);
    const specialtyId = await scalar(`insert into public.clinic_specialties(name,slug)
      values ('Migration guard check','migration-guard-check') returning id`);
    const doctorId = await scalar(`insert into public.doctors(slug,full_name,specialty_id)
      values ('migration-guard-head','Migration guard head', $1) returning id`, [specialtyId]);
    const headId = await scalar(`insert into public.app_users(firebase_uid,email,role,doctor_id,status)
      values ('migration-guard-head','migration-guard-head@example.test','head',$1,'active') returning id`, [doctorId]);
    const proposalId = await scalar(`insert into public.doctor_schedule_proposals(
        doctor_id,requested_by,action,slot_date,start_time,end_time,capacity)
      values ($1,$2,'create',current_date+3,'09:00','09:30',1) returning id`, [doctorId, headId]);
    await assert.rejects(db.query(
      'select * from public.review_doctor_schedule_proposal($1,$2,$3,$4)',
      [proposalId, headId, 'approved', ''],
    ), /A department head cannot review their own schedule proposal/);
    assert.deepEqual((await db.query('select status,decided_by from public.doctor_schedule_proposals where id=$1', [proposalId])).rows[0], {
      status: 'pending', decided_by: null,
    });

    const scheduleDoctorId = await scalar(`insert into public.doctors(slug,full_name,specialty_id)
      values ('migration-guard-schedule-doctor','Migration guard schedule doctor',$1) returning id`, [specialtyId]);
    const doctorActor = await scalar(`insert into public.app_users(firebase_uid,email,role,doctor_id,status)
      values ('migration-guard-doctor','migration-guard-doctor@example.test','doctor',$1,'active') returning id`, [scheduleDoctorId]);
    const updateDate = await scalar("select (current_date+4)::text");
    const updateSlotId = await scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time,capacity)
      values ($1,$2,$3,'09:00','09:30',3) returning id`, [scheduleDoctorId, specialtyId, updateDate]);
    const updateProposalId = await scalar(`insert into public.doctor_schedule_proposals(
        doctor_id,requested_by,slot_id,action,slot_date,start_time,end_time,capacity)
      values ($1,$2,$3,'update',$4,'09:00','10:00',8) returning id`, [scheduleDoctorId, doctorActor, updateSlotId, updateDate]);
    const updatedProposal = await scalar(`select published_slot_id from public.review_doctor_schedule_proposal($1,$2,'approved','')`, [updateProposalId, headId]);
    assert.equal(updatedProposal, updateSlotId);
    assert.deepEqual((await db.query('select start_time::text,end_time::text,capacity,is_active from public.appointment_slots where id=$1', [updateSlotId])).rows[0], {
      start_time: '09:00:00', end_time: '10:00:00', capacity: 8, is_active: true,
    });

    const overlapSlotId = await scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time,capacity)
      values ($1,$2,$3,'11:00','11:30',3) returning id`, [scheduleDoctorId, specialtyId, updateDate]);
    const overlapProposalId = await scalar(`insert into public.doctor_schedule_proposals(
        doctor_id,requested_by,slot_id,action,slot_date,start_time,end_time,capacity)
      values ($1,$2,$3,'update',$4,'09:30','10:30',3) returning id`, [scheduleDoctorId, doctorActor, overlapSlotId, updateDate]);
    await assert.rejects(db.query("select * from public.review_doctor_schedule_proposal($1,$2,'approved','')", [overlapProposalId, headId]), /Overlapping active clinic schedule/);
    assert.equal(await scalar('select status from public.doctor_schedule_proposals where id=$1', [overlapProposalId]), 'pending');
    assert.deepEqual((await db.query('select start_time::text,end_time::text from public.appointment_slots where id=$1', [overlapSlotId])).rows[0], {
      start_time: '11:00:00', end_time: '11:30:00',
    });

    const reservedSlotId = await scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time,capacity)
      values ($1,$2,$3,'13:00','13:30',3) returning id`, [scheduleDoctorId, specialtyId, updateDate]);
    await db.query('update public.appointment_slots set booked_count=1 where id=$1', [reservedSlotId]);
    const reservedProposalId = await scalar(`insert into public.doctor_schedule_proposals(
        doctor_id,requested_by,slot_id,action,slot_date,start_time,end_time,capacity)
      values ($1,$2,$3,'update',$4,'13:30','14:00',3) returning id`, [scheduleDoctorId, doctorActor, reservedSlotId, updateDate]);
    await assert.rejects(db.query("select * from public.review_doctor_schedule_proposal($1,$2,'approved','')", [reservedProposalId, headId]), /A slot with bookings cannot be moved/);
    assert.equal(await scalar('select status from public.doctor_schedule_proposals where id=$1', [reservedProposalId]), 'pending');
    assert.deepEqual((await db.query('select start_time::text,end_time::text,booked_count from public.appointment_slots where id=$1', [reservedSlotId])).rows[0], {
      start_time: '13:00:00', end_time: '13:30:00', booked_count: 1,
    });
  });
  await check('schedule plans preserve legacy rows, validate conflicts and publish only the approved selection', async () => {
    const migration = await read('supabase/migrations/202612050002_doctor_schedule_plans.sql');
    const prior = await scalar('select count(*)::int from public.doctor_schedule_proposals');
    await db.exec(migration);
    await db.exec(migration);
    assert.equal(await scalar('select count(*)::int from public.doctor_schedule_proposals'), prior);
    for (const role of ['anon', 'authenticated']) {
      assert.equal(await scalar("select has_table_privilege($1,'public.doctor_schedule_proposal_slots','SELECT')", [role]), false);
      assert.equal(await scalar("select has_function_privilege($1,'public.review_doctor_schedule_plan(uuid,uuid,text,text,uuid[])','EXECUTE')", [role]), false);
    }
    const specialty = await scalar("insert into public.clinic_specialties(slug,name) values ('plan-test','Plan test') returning id");
    const profile = async (slug, role, specialtyId) => {
      const doctorId = await scalar('insert into public.doctors(slug,full_name,specialty_id) values ($1,$1,$2) returning id', [slug, specialtyId]);
      const actorId = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ($1,$1||'@example.test',$2,$3) returning id", [slug, role, doctorId]);
      return { doctorId, actorId };
    };
    const doctor = await profile('schedule-plan-doctor', 'doctor', specialty);
    const head = await profile('schedule-plan-head', 'head', specialty);
    const outside = await profile('schedule-outside-head', 'head', await scalar('select id from public.clinic_specialties where id<>$1 limit 1', [specialty]));
    const today = await scalar("select ((now() at time zone 'Asia/Ho_Chi_Minh')::date)::text");
    const from = scheduleDate(today, 24);
    const to = scheduleDate(from, 7);
    const plan = { mode: 'weekly', startDate: from, endDate: to, weekdays: [new Date(from).getUTCDay()],
      shifts: [{ id: 'am', name: 'Sáng', startTime: '08:00', endTime: '09:00', duration: 30, capacity: 2 }],
      overrides: { [from]: { shifts: { am: { slots: { 1: { excluded: true } } } } } } };
    const generated = makeSchedulePlan(plan, today);
    assert.equal(generated.error, '');
    assert.equal(generated.slots.length, 3);
    const slots = generated.slots.map(slot => ({
      slot_key: slot.key, shift_key: slot.shiftId, shift_name: slot.shiftName,
      slot_date: slot.date, start_time: slot.startTime, end_time: slot.endTime, capacity: slot.capacity,
    }));
    const save = (id, version, submit, config = plan, entries = slots, parent = null) => db.query(
      'select public.save_doctor_schedule_plan($1,$2,$3,$4,$5,$6,$7,$8) as proposal',
      [doctor.actorId, id, version, submit, JSON.stringify(config), JSON.stringify(entries), 'Kiểm tra lịch', parent],
    ).then(result => result.rows[0].proposal);
    const detail = (actor, id) => scalar('select public.get_doctor_schedule_plan_detail($1,$2)', [actor, id]);
    const id = randomUUID();
    const draft = await save(id, 0, false, { ...plan, startDate: '' }, []);
    assert.equal(draft.status, 'draft');
    assert.equal(await detail(head.actorId, id), null);
    assert.equal((await detail(doctor.actorId, id)).plan.startDate, '');
    const submitted = await save(id, draft.version, true);
    assert.equal(submitted.status, 'pending');
    assert.equal(submitted.day_count, 2);
    assert.equal((await save(id, draft.version, true)).version, submitted.version);
    await assert.rejects(save(randomUUID(), 0, true), error => error.code === '23P01' && /pending/.test(error.detail));
    await assert.rejects(db.query("select * from public.review_doctor_schedule_proposal($1,$2,'approved','')", [id, head.actorId]),
      error => error.code === '22023');
    assert.equal(await scalar('select count(*)::int from public.appointment_slots where doctor_id=$1', [doctor.doctorId]), 0);
    const proposedSlots = (await detail(head.actorId, id)).slots;
    const review = (actor, decision, selected = null, proposalId = id) => db.query(
      'select public.review_doctor_schedule_plan($1,$2,$3,$4,$5) as proposal',
      [actor, proposalId, decision, 'Đã kiểm tra kế hoạch', selected],
    ).then(result => result.rows[0].proposal);
    for (const actor of [doctor.actorId, outside.actorId]) {
      await assert.rejects(review(actor, 'approved'), error => error.code === '42501');
    }
    await assert.rejects(review(head.actorId, 'partially_approved', [randomUUID()]), error => error.code === '22023');
    await scalar("select id from public.create_doctor_leave_request($1,'personal',$2,$2,'Kiểm tra ngày nghỉ')", [doctor.actorId, to]);
    const conflicts = (await detail(head.actorId, id)).conflicts;
    assert.equal(Object.values(conflicts).filter(value => value === 'leave').length, 2);
    await assert.rejects(review(head.actorId, 'approved'), error => error.code === '23P01');
    assert.equal(await scalar('select count(*)::int from public.appointment_slots where doctor_id=$1', [doctor.doctorId]), 0);
    const selected = [proposedSlots[0].id];
    const result = await review(head.actorId, 'partially_approved', selected);
    assert.equal(result.approved_slot_count, 1);
    assert.equal((await review(head.actorId, 'partially_approved', selected)).version, result.version);
    const published = (await detail(doctor.actorId, id)).slots;
    assert.deepEqual(published.map(slot => slot.status), ['approved', 'rejected', 'rejected']);
    const claimed = await scalar('select id from public.claim_appointment_slot($1)', [published[0].published_slot_id]);
    assert.equal(claimed, published[0].published_slot_id);
    assert.equal(await scalar("select count(*)::int from public.admin_events where entity_id=$1 and event_type='schedule.proposal_partially_approved'", [id]), 1);
    assert.equal(await scalar("select count(*)::int from public.clinic_notifications where metadata->>'proposalId'=$1", [id]), 2);
    await assert.rejects(save(randomUUID(), 0, true), error => error.code === '23P01' && /published/.test(error.detail));

    const revised = randomUUID();
    const later = scheduleDate(to, 7);
    const laterPlan = { ...plan, startDate: later, endDate: later, overrides: {} };
    const laterSlots = [{ ...slots[0], slot_key: later, slot_date: later }];
    await save(revised, 0, true, laterPlan, laterSlots);
    assert.equal((await review(head.actorId, 'returned', null, revised)).status, 'returned');
    const revision = await save(randomUUID(), 0, false, laterPlan, laterSlots, revised);
    assert.equal((await detail(doctor.actorId, revised)).revision_id, revision.id);
    await assert.rejects(save(randomUUID(), 0, false, laterPlan, laterSlots, revised), error => error.code === '23505');
    assert.equal((await save(revision.id, revision.version, true, laterPlan, laterSlots, revised)).status, 'pending');
    assert.equal((await review(head.actorId, 'rejected', null, revision.id)).status, 'rejected');
    const complete = await save(randomUUID(), 0, true, laterPlan, [
      ...laterSlots, { ...laterSlots[0], slot_key: `${later}/am/1`, start_time: '08:30', end_time: '09:00' },
    ]);
    assert.equal((await review(head.actorId, 'approved', null, complete.id)).approved_slot_count, 2);
    assert.equal((await detail(doctor.actorId, complete.id)).slots.every(slot => slot.published_slot_id), true);
  });
  await check('doctor leave migration is idempotent and approval blocks bookings without cancelling appointments', async () => {
    await db.exec(await read('supabase/migrations/202612020004_doctor_leave_requests.sql'));
    assert.equal(await scalar("select to_regclass('public.doctor_leave_requests') is not null"), true);
    assert.equal(await scalar("select has_table_privilege('anon','public.doctor_leave_requests','SELECT')"), false);
    for (const fn of [
      'public.create_doctor_leave_request(uuid,text,date,date,text)',
      'public.resubmit_doctor_leave_request(uuid,uuid,text,date,date,text)',
      'public.review_doctor_leave_request(uuid,uuid,text,text)',
      'public.withdraw_doctor_leave_request(uuid,uuid)',
    ]) assert.equal(await scalar('select to_regprocedure($1) is not null', [fn]), true);
    const specialtyId = await scalar(`insert into public.clinic_specialties(name,slug)
      values ('Leave workflow check','leave-workflow-check') returning id`);
    const doctorId = await scalar("insert into public.doctors(slug,full_name,specialty_id) values ('leave-workflow-doctor','Leave workflow doctor',$1) returning id", [specialtyId]);
    const doctorActor = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('leave-doctor','leave-doctor@example.test','doctor',$1) returning id", [doctorId]);
    const headDoctorId = await scalar("insert into public.doctors(slug,full_name,specialty_id) values ('leave-workflow-head','Leave workflow head',$1) returning id", [specialtyId]);
    const headActor = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('leave-head','leave-head@example.test','head',$1) returning id", [headDoctorId]);
    const dates = (await db.query("select (current_date+20)::text as from_date,(current_date+21)::text as to_date")).rows[0];
    const slotId = await scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time)
      values ($1,$2,$3,'09:00','09:30') returning id`, [doctorId, specialtyId, dates.from_date]);
    const requestId = await scalar(`select id from public.create_doctor_leave_request($1,'annual',$2,$2,$3)`, [doctorActor, dates.from_date, 'Annual leave for personal rest']);
    assert.equal(await scalar('select status from public.doctor_leave_requests where id=$1', [requestId]), 'pending');
    await assert.rejects(db.query('select * from public.create_doctor_leave_request($1,$2,$3,$4,$5)',
      [doctorActor, 'sick', dates.from_date, dates.from_date, 'Overlapping leave request']), /overlaps another active/);
    await assert.rejects(db.query('select * from public.review_doctor_leave_request($1,$2,$3,$4)',
      [doctorActor, requestId, 'approved', '']), /Only an active department head/);
    const approved = await scalar('select status from public.review_doctor_leave_request($1,$2,$3,$4)', [headActor, requestId, 'approved', '']);
    assert.equal(approved, 'approved');
    assert.equal(await scalar('select is_active from public.appointment_slots where id=$1', [slotId]), false);
    assert.equal((await db.query('select * from public.claim_appointment_slot($1)', [slotId])).rows.length, 0);
    await assert.rejects(db.query(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time)
      values ($1,$2,$3,'10:00','10:30')`, [doctorId, specialtyId, dates.from_date]), /approved leave/);
    const heldSlot = await scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time)
      values ($1,$2,$3,'11:00','11:30') returning id`, [doctorId, specialtyId, dates.to_date]);
    await db.query('update public.appointment_slots set booked_count=1 where id=$1', [heldSlot]);
    const secondRequest = await scalar(`select id from public.create_doctor_leave_request($1,'personal',$2,$2,$3)`, [doctorActor, dates.to_date, 'Personal leave request']);
    await assert.rejects(db.query('select * from public.review_doctor_leave_request($1,$2,$3,$4)',
      [headActor, secondRequest, 'approved', '']), /reserved appointment or referral slots/);
    assert.equal(await scalar('select status from public.doctor_leave_requests where id=$1', [secondRequest]), 'pending');
    await db.query('update public.appointment_slots set booked_count=0 where id=$1', [heldSlot]);
    await db.query('select * from public.withdraw_doctor_leave_request($1,$2)', [doctorActor, secondRequest]);
    assert.equal(await scalar('select status from public.doctor_leave_requests where id=$1', [secondRequest]), 'withdrawn');
    const revisionRequest = await scalar(`select id from public.create_doctor_leave_request($1,'personal',$2,$2,$3)`, [doctorActor, await scalar("select (current_date+22)::text"), 'Updated personal leave']);
    await db.query('select * from public.review_doctor_leave_request($1,$2,$3,$4)', [headActor, revisionRequest, 'revision_required', 'Please clarify coverage.']);
    assert.equal(await scalar('select status from public.doctor_leave_requests where id=$1', [revisionRequest]), 'revision_required');
    const revisedDate = await scalar("select (current_date+23)::text");
    await db.query('select * from public.resubmit_doctor_leave_request($1,$2,$3,$4,$4,$5)', [doctorActor, revisionRequest, 'personal', revisedDate, 'Updated leave plan and coverage']);
    assert.equal(await scalar('select status from public.doctor_leave_requests where id=$1', [revisionRequest]), 'pending');
    assert.equal(await scalar('select start_date::text from public.doctor_leave_requests where id=$1', [revisionRequest]), revisedDate);
  });
  await check('pending emergency leave temporarily blocks new bookings and releases a declined hold', async () => {
    const emergencyMigration = await read('supabase/migrations/202612030004_emergency_leave_booking_hold.sql');
    await db.exec(emergencyMigration);
    await db.exec(emergencyMigration);
    const specialty = await scalar("insert into public.clinic_specialties(name,slug) values ('Emergency leave check','emergency-leave-check') returning id");
    const doctor = await scalar("insert into public.doctors(slug,full_name,specialty_id) values ('emergency-leave-doctor','Emergency leave doctor',$1) returning id", [specialty]);
    const doctorActor = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('emergency-leave-doctor','emergency-leave-doctor@example.test','doctor',$1) returning id", [doctor]);
    const headDoctor = await scalar("insert into public.doctors(slug,full_name,specialty_id) values ('emergency-leave-head','Emergency leave head',$1) returning id", [specialty]);
    const headActor = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('emergency-leave-head','emergency-leave-head@example.test','head',$1) returning id", [headDoctor]);
    const date = await scalar("select (current_date+30)::text");
    const slot = await scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time)
      values ($1,$2,$3,'09:00','09:30') returning id`, [doctor, specialty, date]);
    const leave = await scalar(`select id from public.create_doctor_leave_request($1,'emergency',$2,$2,$3)`, [doctorActor, date, 'Emergency coverage pending review']);
    assert.equal(await scalar('select status from public.doctor_leave_requests where id=$1', [leave]), 'pending');
    assert.equal(await scalar('select is_active from public.appointment_slots where id=$1', [slot]), true);
    assert.equal((await db.query('select * from public.claim_appointment_slot($1)', [slot])).rows.length, 0);
    await assert.rejects(db.query(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time)
      values ($1,$2,$3,'10:00','10:30')`, [doctor, specialty, date]), /active leave/);
    assert.equal(await scalar('select booked_count from public.appointment_slots where id=$1', [slot]), 0);
    assert.equal(await scalar("select status from public.review_doctor_leave_request($1,$2,'rejected',$3)",
      [headActor, leave, 'Emergency coverage declined']), 'rejected');
    assert.equal((await db.query('select * from public.claim_appointment_slot($1)', [slot])).rows.length, 1);
    assert.equal(await scalar('select booked_count from public.appointment_slots where id=$1', [slot]), 1);
    await db.query('update public.appointment_slots set booked_count=0 where id=$1', [slot]);
  });
  await check('leave rescheduling waits for patient consent and preserves appointment payment', async () => {
    await db.exec(await read('supabase/migrations/202612030001_patient_confirmed_leave_reschedules.sql'));
    await db.exec(await read('supabase/migrations/202612030002_patient_confirmed_referral_reschedules.sql'));
    assert.equal(await scalar("select to_regclass('public.doctor_appointment_reschedule_proposals') is not null"), true);
    assert.equal(await scalar("select has_table_privilege('anon','public.doctor_appointment_reschedule_proposals','SELECT')"), false);
    assert.equal(await scalar("select to_regprocedure('public.create_doctor_referral_reschedule_proposal(uuid,uuid,uuid,uuid,text)') is not null"), true);
    assert.equal(await scalar("select has_function_privilege('anon','public.create_doctor_referral_reschedule_proposal(uuid,uuid,uuid,uuid,text)','EXECUTE')"), false);
    const specialty = await scalar("insert into public.clinic_specialties(name,slug) values ('Patient coordination','patient-coordination') returning id");
    const sourceDoctor = await scalar("insert into public.doctors(slug,full_name,specialty_id) values ('coord-source-doctor','Coordination source doctor',$1) returning id", [specialty]);
    const sourceActor = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('coord-source','coord-source@example.test','doctor',$1) returning id", [sourceDoctor]);
    const headDoctor = await scalar("insert into public.doctors(slug,full_name,specialty_id) values ('coord-head','Coordination head',$1) returning id", [specialty]);
    const headActor = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('coord-head','coord-head@example.test','head',$1) returning id", [headDoctor]);
    const targetDoctor = await scalar("insert into public.doctors(slug,full_name,specialty_id) values ('coord-target-doctor','Coordination target doctor',$1) returning id", [specialty]);
    const targetActor = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('coord-target','coord-target@example.test','doctor',$1) returning id", [targetDoctor]);
    const patientActor = await scalar("insert into public.app_users(firebase_uid,email,role) values ('coord-patient','coord-patient@example.test','patient') returning id");
    const owner = await scalar(`insert into public.patient_profiles(firebase_uid,app_user_id,email,full_name,phone,date_of_birth,gender)
      values ('coord-patient',$1,'coord-patient@example.test','Coordination patient','0900000001','1990-01-01','other') returning id`, [patientActor]);
    const medicalProfile = await scalar(`insert into public.patient_medical_profiles(owner_profile_id,full_name,phone,date_of_birth,gender)
      values ($1,'Coordination patient','0900000001','1990-01-01','other') returning id`, [owner]);
    const dates = (await db.query("select (current_date+50)::text as leave_date,(current_date+53)::text as target_date,(current_date+54)::text as second_target_date,(current_date+60)::text as pending_source_date,(current_date+61)::text as pending_target_date")).rows[0];
    const sourceSlot = await scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time,capacity,booked_count)
      values ($1,$2,$3,'09:00','09:30',2,1) returning id`, [sourceDoctor, specialty, dates.leave_date]);
    const targetSlot = await scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time,capacity)
      values ($1,$2,$3,'10:00','10:30',2) returning id`, [targetDoctor, specialty, dates.target_date]);
    const referralTargetSlot = await scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time,capacity)
      values ($1,$2,$3,'12:00','12:30',1) returning id`, [targetDoctor, specialty, dates.second_target_date]);
    const appointmentId = await scalar(`insert into public.appointments(owner_profile_id,patient_medical_profile_id,appointment_slot_id,doctor_id,specialty_id,
      appointment_date,appointment_time,appointment_time_text,appointment_start_time,appointment_end_time,patient_name,patient_phone,status,payment_status,final_amount,deposit_amount)
      values ($1,$2,$3,$4,$5,$6,'09:00','09:00-09:30','09:00','09:30','Coordination patient','0900000001','confirmed','paid',250000,75000) returning id`,
    [owner, medicalProfile, sourceSlot, sourceDoctor, specialty, dates.leave_date]);
    const leaveId = await scalar("select id from public.create_doctor_leave_request($1,'annual',$2,$2,$3)", [sourceActor, dates.leave_date, 'Annual leave and patient coverage coordination']);
    const proposalId = await scalar(`select id from public.create_doctor_appointment_reschedule_proposal($1,$2,$3,$4,$5)`,
      [headActor, leaveId, appointmentId, targetSlot, 'Doctor leave requires a mutually agreed appointment time']);
    assert.equal(await scalar('select status from public.doctor_appointment_reschedule_proposals where id=$1', [proposalId]), 'pending');
    assert.equal(await scalar("select count(*) from public.clinic_notifications where recipient_user_id=$1 and event_type='patient_reschedule_proposed'", [patientActor]), 1);
    await assert.rejects(db.query('select * from public.create_doctor_appointment_reschedule_proposal($1,$2,$3,$4,$5)',
      [headActor, leaveId, appointmentId, targetSlot, 'A second duplicate proposal is not allowed']), /duplicate key|unique/i);
    await db.query('select * from public.respond_doctor_appointment_reschedule_proposal($1,$2,$3,$4)', ['coord-patient', proposalId, 'declined', 'The new time does not work']);
    assert.equal(await scalar('select appointment_slot_id from public.appointments where id=$1', [appointmentId]), sourceSlot);
    assert.equal(await scalar('select status from public.doctor_appointment_reschedule_proposals where id=$1', [proposalId]), 'declined');
    const secondProposalId = await scalar('select id from public.create_doctor_appointment_reschedule_proposal($1,$2,$3,$4,$5)',
      [headActor, leaveId, appointmentId, targetSlot, 'Doctor leave requires a mutually agreed appointment time']);
    await db.query('select * from public.respond_doctor_appointment_reschedule_proposal($1,$2,$3,$4)', ['coord-patient', secondProposalId, 'accepted', '']);
    const moved = (await db.query('select id,appointment_slot_id,doctor_id,appointment_date::text,payment_status,final_amount,deposit_amount from public.appointments where id=$1', [appointmentId])).rows[0];
    assert.deepEqual(moved, { id: appointmentId, appointment_slot_id: targetSlot, doctor_id: targetDoctor, appointment_date: dates.target_date, payment_status: 'paid', final_amount: '250000.00', deposit_amount: '75000.00' });
    assert.equal(await scalar('select status from public.doctor_appointment_reschedule_proposals where id=$1', [secondProposalId]), 'accepted');
    assert.equal(await scalar('select booked_count from public.appointment_slots where id=$1', [sourceSlot]), 0);
    assert.equal(await scalar('select booked_count from public.appointment_slots where id=$1', [targetSlot]), 1);
    assert.equal(await scalar("select count(*) from public.clinic_notifications where recipient_user_id=$1 and event_type='patient_reschedule_completed'", [patientActor]), 1);
    const referralParentSlot = await scalar("insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time,capacity,booked_count) values ($1,$2,current_date+1,'23:00','23:30',1,1) returning id",
      [headDoctor, specialty]);
    const referralParent = await scalar("insert into public.appointments(owner_profile_id,patient_medical_profile_id,appointment_slot_id,appointment_type,doctor_id,specialty_id,appointment_date,appointment_time,patient_name,patient_phone,status,checked_in_at,checked_in_by,payment_status,final_amount,deposit_amount) values ($1,$2,$3,'doctor',$4,$5,current_date+1,'23:00','Coordination patient','0900000001','confirmed',now(),$6,'paid',250000,75000) returning id",
      [owner, medicalProfile, referralParentSlot, headDoctor, specialty, headActor]);
    const referralId = await scalar("insert into public.clinical_encounters(appointment_id,stage,specialty_id,doctor_id,referred_slot_id,status,symptoms) values ($1,2,$2,$3,$4,'waiting','Leave referral coordination test') returning id",
      [referralParent, specialty, sourceDoctor, sourceSlot]);
    await assert.rejects(db.query("select * from public.review_doctor_leave_request($1,$2,'approved','')", [headActor, leaveId]), /reserved appointment or referral slots/);
    const referralProposal = await scalar("select id from public.create_doctor_referral_reschedule_proposal($1,$2,$3,$4,$5)",
      [headActor, leaveId, referralId, referralTargetSlot, 'Coordinate the referral with a same-specialty doctor']);
    assert.equal(await scalar('select encounter_id from public.doctor_appointment_reschedule_proposals where id=$1', [referralProposal]), referralId);
    assert.equal(await scalar('select source_slot_id from public.doctor_appointment_reschedule_proposals where id=$1', [referralProposal]), sourceSlot);
    await assert.rejects(db.query('select * from public.create_doctor_referral_reschedule_proposal($1,$2,$3,$4,$5)',
      [headActor, leaveId, referralId, referralTargetSlot, 'A duplicate referral proposal should be blocked']), /duplicate key|unique/i);
    const otherPatientActor = await scalar("insert into public.app_users(firebase_uid,email,role) values ('coord-other-patient','coord-other-patient@example.test','patient') returning id");
    await scalar("insert into public.patient_profiles(firebase_uid,app_user_id,email,full_name,phone,date_of_birth,gender) values ('coord-other-patient',$1,'coord-other-patient@example.test','Other patient','0900000002','1990-01-01','other') returning id",
      [otherPatientActor]);
    await assert.rejects(db.query('select * from public.respond_doctor_appointment_reschedule_proposal($1,$2,$3,$4)',
      ['coord-other-patient', referralProposal, 'accepted', '']), /outside this patient account/);
    await db.query('update public.appointment_slots set booked_count=1 where id=$1', [referralTargetSlot]);
    await assert.rejects(db.query('select * from public.respond_doctor_appointment_reschedule_proposal($1,$2,$3,$4)',
      ['coord-patient', referralProposal, 'accepted', '']), /Target slot is full/);
    assert.equal(await scalar('select status from public.doctor_appointment_reschedule_proposals where id=$1', [referralProposal]), 'pending');
    await db.query('update public.appointment_slots set booked_count=0 where id=$1', [referralTargetSlot]);
    await db.query('select * from public.respond_doctor_appointment_reschedule_proposal($1,$2,$3,$4)',
      ['coord-patient', referralProposal, 'declined', 'The proposed referral time does not work']);
    assert.equal(await scalar('select referred_slot_id from public.clinical_encounters where id=$1', [referralId]), sourceSlot);
    const acceptedReferralProposal = await scalar('select id from public.create_doctor_referral_reschedule_proposal($1,$2,$3,$4,$5)',
      [headActor, leaveId, referralId, referralTargetSlot, 'Coordinate the referral with a same-specialty doctor']);
    await db.query('select * from public.respond_doctor_appointment_reschedule_proposal($1,$2,$3,$4)',
      ['coord-patient', acceptedReferralProposal, 'accepted', '']);
    assert.deepEqual((await db.query('select appointment_id,doctor_id,specialty_id,referred_slot_id,status from public.clinical_encounters where id=$1', [referralId])).rows[0], {
      appointment_id: referralParent, doctor_id: targetDoctor, specialty_id: specialty, referred_slot_id: referralTargetSlot, status: 'waiting',
    });
    const referralParentState = (await db.query('select doctor_id,appointment_slot_id,appointment_date::text,payment_status,final_amount::text,deposit_amount::text from public.appointments where id=$1', [referralParent])).rows[0];
    assert.deepEqual(referralParentState, {
      doctor_id: headDoctor, appointment_slot_id: referralParentSlot, appointment_date: await scalar('select (current_date+1)::text'),
      payment_status: 'paid', final_amount: '250000.00', deposit_amount: '75000.00',
    });
    assert.equal(await scalar('select status from public.doctor_appointment_reschedule_proposals where id=$1', [acceptedReferralProposal]), 'accepted');
    // Pending PayPal reconciliation blocks the appointment move at the database boundary too.
    const pendingSource = await scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time,capacity,booked_count)
      values ($1,$2,$3,'11:00','11:30',2,1) returning id`, [sourceDoctor, specialty, dates.pending_source_date]);
    const pendingTarget = await scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time,capacity)
      values ($1,$2,$3,'11:00','11:30',2) returning id`, [targetDoctor, specialty, dates.pending_target_date]);
    const pendingAppointment = await scalar(`insert into public.appointments(owner_profile_id,patient_medical_profile_id,appointment_slot_id,doctor_id,specialty_id,
      appointment_date,appointment_time,appointment_time_text,appointment_start_time,appointment_end_time,patient_name,patient_phone,status,payment_status)
      values ($1,$2,$3,$4,$5,$6,'11:00','11:00-11:30','11:00','11:30','Coordination patient','0900000001','confirmed','unpaid') returning id`,
    [owner, medicalProfile, pendingSource, sourceDoctor, specialty, dates.pending_source_date]);
    await db.exec(`insert into public.payments(appointment_id,owner_profile_id,amount,provider,status) values ('${pendingAppointment}','${owner}',100,'paypal','pending')`);
    await assert.rejects(db.query('select * from public.reschedule_clinic_appointment($1,$2)', [pendingAppointment, pendingTarget]), /payment is being reconciled/);
    assert.equal(await scalar('select booked_count from public.appointment_slots where id=$1', [pendingTarget]), 0);
    assert.equal(await scalar('select appointment_slot_id from public.appointments where id=$1', [pendingAppointment]), pendingSource);
    assert.equal(await scalar('select status from public.review_doctor_leave_request($1,$2,$3,$4)', [headActor, leaveId, 'approved', '']), 'approved');
    assert.equal(await scalar('select status from public.doctor_leave_requests where id=$1', [leaveId]), 'approved');
    assert.ok(targetActor);
  });
  await check('consultation workflow keeps specialty scope, assignments and clinician opinions separate', async () => {
    await db.exec(await read('supabase/migrations/202612020005_doctor_consultations.sql'));
    assert.equal(await scalar("select to_regclass('public.doctor_consultation_requests') is not null"), true);
    assert.equal(await scalar("select to_regclass('public.doctor_consultation_opinions') is not null"), true);
    for (const fn of [
      'public.create_doctor_consultation_request(uuid,uuid,uuid,text,text)',
      'public.review_doctor_consultation_request(uuid,uuid,text,uuid,timestamptz,text)',
      'public.start_doctor_consultation(uuid,uuid)',
      'public.add_doctor_consultation_opinion(uuid,uuid,text)',
      'public.complete_doctor_consultation(uuid,uuid,text)',
      'public.cancel_doctor_consultation_request(uuid,uuid)',
    ]) assert.equal(await scalar('select to_regprocedure($1) is not null', [fn]), true);
    const sourceSpecialty = await scalar("insert into public.clinic_specialties(name,slug) values ('Consult source','consult-source') returning id");
    const targetSpecialty = await scalar("insert into public.clinic_specialties(name,slug) values ('Consult target','consult-target') returning id");
    const sourceDoctor = await scalar("insert into public.doctors(slug,full_name,specialty_id) values ('consult-source-doctor','Consult source doctor',$1) returning id", [sourceSpecialty]);
    const sourceActor = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('consult-source','consult-source@example.test','doctor',$1) returning id", [sourceDoctor]);
    const headDoctor = await scalar("insert into public.doctors(slug,full_name,specialty_id) values ('consult-target-head','Consult target head',$1) returning id", [targetSpecialty]);
    const headActor = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('consult-head','consult-head@example.test','head',$1) returning id", [headDoctor]);
    const targetDoctor = await scalar("insert into public.doctors(slug,full_name,specialty_id) values ('consult-target-doctor','Consult target doctor',$1) returning id", [targetSpecialty]);
    const targetActor = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('consult-target','consult-target@example.test','doctor',$1) returning id", [targetDoctor]);
    const patient = await scalar("select id from public.patient_medical_profiles where full_name='Test patient' limit 1");
    // Use a daytime slot on the next clinic day. Relative short offsets can
    // cross midnight when the suite starts late at night, making end_time
    // earlier than start_time and failing the real appointment_slots check.
    const slotData = (await db.query(`select (current_date+1)::text as date,
      time '09:00' as start_time, time '09:30' as end_time`)).rows[0];
    const slotId = await scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time,booked_count)
      values ($1,$2,$3,$4,$5,1) returning id`, [sourceDoctor, sourceSpecialty, slotData.date, slotData.start_time, slotData.end_time]);
    const appointmentId = await scalar(`insert into public.appointments(owner_profile_id,patient_medical_profile_id,appointment_slot_id,appointment_type,
      doctor_id,specialty_id,appointment_date,appointment_time,appointment_time_text,appointment_start_time,appointment_end_time,
      patient_name,patient_phone,status,checked_in_at)
      select p.owner_profile_id,p.id,$1,'doctor',$2,$3,$4,$5::time,($5::time)::text,$5::time,$6::time,p.full_name,p.phone,'confirmed',now()
      from public.patient_medical_profiles p where p.id=$7 returning id`,
    [slotId, sourceDoctor, sourceSpecialty, slotData.date, slotData.start_time, slotData.end_time, patient]);
    const encounterId = await scalar(`insert into public.clinical_encounters(appointment_id,stage,specialty_id,doctor_id,status)
      values ($1,1,$2,$3,'in_progress') returning id`, [appointmentId, sourceSpecialty, sourceDoctor]);
    const requestId = await scalar(`select id from public.create_doctor_consultation_request($1,$2,$3,$4,$5)`,
      [sourceActor, encounterId, targetSpecialty, 'Need a second specialty opinion', 'Please review these symptoms and propose the next examination.']);
    assert.equal(await scalar('select status from public.doctor_consultation_requests where id=$1', [requestId]), 'pending');
    await assert.rejects(db.query('select * from public.review_doctor_consultation_request($1,$2,$3,$4,$5,$6)',
      [sourceActor, requestId, 'accepted', targetDoctor, null, '']), /Only an active department head/);
    await assert.rejects(db.query('select * from public.review_doctor_consultation_request($1,$2,$3,$4,$5,$6)',
      [headActor, requestId, 'accepted', sourceDoctor, null, '']), /not active in the receiving specialty/);
    await db.query('select * from public.review_doctor_consultation_request($1,$2,$3,$4,$5,$6)',
      [headActor, requestId, 'accepted', targetDoctor, new Date(Date.now() + 86400000).toISOString(), '']);
    assert.equal(await scalar('select status from public.doctor_consultation_requests where id=$1', [requestId]), 'accepted');
    await db.query('select * from public.start_doctor_consultation($1,$2)', [targetActor, requestId]);
    await assert.rejects(db.query('select * from public.add_doctor_consultation_opinion($1,$2,$3)',
      [sourceActor, requestId, 'This opinion belongs to the assigned specialist only.']), /outside this doctor assignment/);
    await db.query('select * from public.add_doctor_consultation_opinion($1,$2,$3)', [targetActor, requestId, 'First independent consultation opinion.']);
    await db.query('select * from public.add_doctor_consultation_opinion($1,$2,$3)', [targetActor, requestId, 'Second independent opinion with new details.']);
    await db.query('select * from public.complete_doctor_consultation($1,$2,$3)', [targetActor, requestId, 'Proceed with the agreed examination and return for follow up.']);
    assert.equal(await scalar('select status from public.doctor_consultation_requests where id=$1', [requestId]), 'completed');
    assert.equal(await scalar('select count(*)::int from public.doctor_consultation_opinions where consultation_request_id=$1', [requestId]), 2);
    assert.equal(await scalar("select count(*)::int from public.doctor_consultation_opinions where consultation_request_id=$1 and author_user_id=$2", [requestId, targetActor]), 2);
    const cancelledRequest = await scalar(`select id from public.create_doctor_consultation_request($1,$2,$3,$4,$5)`,
      [sourceActor, encounterId, targetSpecialty, 'Need review of another point', 'Please advise on whether this separate finding needs follow up.']);
    await assert.rejects(db.query('select * from public.cancel_doctor_consultation_request($1,$2)', [targetActor, cancelledRequest]), /outside this doctor scope/);
    await db.query('select * from public.cancel_doctor_consultation_request($1,$2)', [sourceActor, cancelledRequest]);
    assert.equal(await scalar('select status from public.doctor_consultation_requests where id=$1', [cancelledRequest]), 'cancelled');
  });
  await check('medical record review preserves history and never changes the clinical note', async () => {
    await db.exec(await read('supabase/migrations/202612020006_medical_record_reviews.sql'));
    for (const fn of [
      'public.open_doctor_medical_record_review(uuid,uuid,uuid,text,text)',
      'public.request_doctor_medical_record_correction(uuid,uuid,text)',
      'public.respond_doctor_medical_record_review(uuid,uuid,text)',
      'public.resolve_doctor_medical_record_review(uuid,uuid,text)',
      'public.close_doctor_medical_record_review(uuid,uuid)',
    ]) assert.equal(await scalar('select to_regprocedure($1) is not null', [fn]), true);
    const completed = (await db.query(`select a.id as appointment_id,a.specialty_id,e.id as encounter_id,e.doctor_id as clinician_doctor_id
      from public.appointments a join public.clinical_encounters e on e.appointment_id=a.id
      where a.status='completed' and e.status='completed' and exists(select 1 from public.appointment_clinical_notes n where n.appointment_id=a.id)
      order by e.completed_at desc limit 1`)).rows[0];
    assert.ok(completed?.appointment_id);
    const reviewerDoctor = await scalar("insert into public.doctors(slug,full_name,specialty_id) values ('record-review-head','Record review head',$1) returning id", [completed.specialty_id]);
    const head = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('record-review-head','record-review-head@example.test','head',$1) returning id", [reviewerDoctor]);
    const doctor = await scalar('select id from public.app_users where doctor_id=$1', [completed.clinician_doctor_id]);
    const invalidActor = await scalar("select id from public.app_users where role='patient' limit 1");
    const beforeNote = await scalar('select diagnosis from public.appointment_clinical_notes where appointment_id=$1', [completed.appointment_id]);
    const reviewId = await scalar('select id from public.open_doctor_medical_record_review($1,$2,$3,$4,$5)',
      [head, completed.appointment_id, completed.encounter_id, 'Quality review for documentation completeness', 'Check that the assessment and follow up are clearly documented.']);
    await db.query('select * from public.request_doctor_medical_record_correction($1,$2,$3)', [head, reviewId, 'Clarify which finding supports the recorded diagnosis.']);
    assert.equal(await scalar('select status from public.doctor_medical_record_reviews where id=$1', [reviewId]), 'awaiting_correction');
    await assert.rejects(db.query('select * from public.respond_doctor_medical_record_review($1,$2,$3)', [invalidActor, reviewId, 'Response from wrong actor and role.']), /Only the responsible doctor/);
    await db.query('select * from public.respond_doctor_medical_record_review($1,$2,$3)', [doctor, reviewId, 'The diagnosis rationale is documented in the original note.']);
    await db.query('select * from public.resolve_doctor_medical_record_review($1,$2,$3)', [head, reviewId, 'Reviewed the response and closed the quality query.']);
    await db.query('select * from public.close_doctor_medical_record_review($1,$2)', [head, reviewId]);
    assert.equal(await scalar('select status from public.doctor_medical_record_reviews where id=$1', [reviewId]), 'closed');
    assert.equal(await scalar('select count(*)::int from public.doctor_medical_record_review_events where review_id=$1', [reviewId]), 5);
    assert.equal(await scalar('select diagnosis from public.appointment_clinical_notes where appointment_id=$1', [completed.appointment_id]), beforeNote);
  });
  await check('doctor patient directory filters scoped records across dates and deduplicates visits', async () => {
    const migration = await read('supabase/migrations/202612040002_doctor_patient_records.sql');
    await db.exec(migration);
    await db.exec(migration);
    const signature = 'public.doctor_patient_record_directory(uuid,text,text,text,text,integer,uuid)';
    assert.equal(await scalar('select has_function_privilege($1,$2,\'execute\')', ['authenticated', signature]), false);
    assert.equal(await scalar('select has_function_privilege($1,$2,\'execute\')', ['service_role', signature]), true);
    const owner = await scalar("select id from public.patient_profiles where firebase_uid='test'");
    const specialty = await scalar("select id from public.clinic_specialties where slug='test-specialty'");
    const addDoctor = slug => scalar('insert into public.doctors(slug,full_name,specialty_id) values ($1,$1,$2) returning id', [slug, specialty]);
    const doctor = await addDoctor('directory-doctor');
    const colleague = await addDoctor('directory-colleague');
    const addPatient = (name, phone) => scalar(`insert into public.patient_medical_profiles(owner_profile_id,full_name,phone,date_of_birth,gender)
      values ($1,$2,$3,(current_date - interval '45 years')::date,'female') returning id`, [owner, name, phone]);
    const patient = await addPatient('Nguyễn Thị Ánh', '0901234567');
    const unrelated = await addPatient('Hồ sơ ngoài phạm vi', '0901234568');
    const unchecked = await addPatient('Hồ sơ chưa tiếp nhận', '0901234569');
    const addVisit = async (record, assigned, days, checkedIn) => {
      const slotId = await scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time,booked_count)
        values ($1,$2,current_date+$3::integer,'09:00','09:30',1) returning id`, [assigned, specialty, days]);
      return scalar(`insert into public.appointments(
        patient_medical_profile_id,doctor_id,specialty_id,appointment_date,appointment_time,patient_name,status,checked_in_at,owner_profile_id,appointment_slot_id)
        values ($1,$2,$3,current_date+$4::integer,'09:00','Synthetic directory visit','confirmed',case when $5 then now() end,$6,$7) returning id`,
      [record, assigned, specialty, days, checkedIn, owner, slotId]);
    };
    const older = await addVisit(patient, doctor, 4, true);
    const recent = await addVisit(patient, doctor, 11, true);
    const otherVisit = await addVisit(unrelated, colleague, 12, true);
    await addVisit(unchecked, doctor, 13, false);
    const slot = await scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time)
      values ($1,$2,current_date+18,'09:00','09:30') returning id`, [doctor, specialty]);
    await db.query('insert into public.clinical_encounters(appointment_id,stage,specialty_id,doctor_id,referred_slot_id) values ($1,2,$2,$3,$4)', [otherVisit, specialty, doctor, slot]);
    await db.query("insert into public.queue_tickets(appointment_id,owner_profile_id,patient_medical_profile_id,ticket_code,patient_code,queue_number) values ($1,$2,$3,'DIRECTORY-TEST','BN000410',1)", [recent, owner, patient]);
    const directory = (search = '', gender = '', age = '', status = '', focus = null) => scalar(
      'select public.doctor_patient_record_directory($1,$2,$3,$4,$5,1,$6)', [doctor, search, gender, age, status, focus],
    );
    const result = await directory('nguyen thi anh', 'female', 'adult', 'incomplete', older);
    assert.equal(result.total, 1);
    assert.equal(result.rows[0].appointment_id, recent);
    assert.equal(result.rows[0].patient_code, 'BN000410');
    assert.equal(result.rows[0].search_phone, undefined);
    assert.equal((await directory('090 123 4567')).total, 1);
    assert.equal((await directory('BN000410')).total, 1);
    assert.equal((await directory('', 'male')).total, 0);
    assert.deepEqual((await directory('', '', '', '', otherVisit)).rows.map(row => row.patient_id), [patient]);
  });
  await check('retiring workflows preserves archived records and lets only the treating doctor or authorized head close a visit', async () => {
    const archiveTables = ['doctor_consultation_requests', 'doctor_consultation_opinions', 'doctor_medical_record_reviews', 'doctor_medical_record_review_events'];
    const snapshot = async () => Promise.all(archiveTables.map(table => scalar(`select md5(coalesce(string_agg(to_jsonb(row)::text, ',' order by id), '')) from public.${table} row`)));
    const original = await snapshot();
    const migration = await read('supabase/migrations/202612040003_retire_doctor_workflow_modules.sql');
    await db.exec(migration);
    await db.exec(migration);
    for (const [, signature] of migration.matchAll(/revoke execute on function (public\.[^;]+) from service_role;/g)) {
      assert.equal(await scalar("select has_function_privilege('service_role',$1,'EXECUTE')", [signature]), false);
    }
    assert.deepEqual(await snapshot(), original);

    const appointment = (await db.query(`select a.id,a.doctor_id,a.specialty_id from public.appointments a
      join public.doctors d on d.id=a.doctor_id where d.slug='directory-doctor' and a.checked_in_at is not null
      order by a.appointment_date desc limit 1`)).rows[0];
    await db.query("update public.appointments set appointment_date=current_date-1 where id=$1", [appointment.id]);
    const owner = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('directory-closing-doctor','directory-closing@example.test','doctor',$1) returning id", [appointment.doctor_id]);
    const colleague = await scalar(`insert into public.app_users(firebase_uid,email,role,doctor_id)
      select 'directory-unassigned-doctor','directory-unassigned@example.test','doctor',id from public.doctors where slug='directory-colleague' returning id`);
    await db.query(`insert into public.clinical_encounters(appointment_id,stage,doctor_id,specialty_id,status)
      values ($1,1,$2,$3,'completed') on conflict (appointment_id,stage) do update set status='completed'`, [appointment.id, appointment.doctor_id, appointment.specialty_id]);
    const decide = actor => db.query('select * from public.record_doctor_no_prescription($1,$2,$3,false)', [appointment.id, actor, 'No indication for medicine in this synthetic visit.']);
    const close = (actor, diagnosis) => db.query('select * from public.finalize_clinic_visit($1,$2,$3,$4,$5,$6,false,$7,$8)',
      [appointment.id, actor, 'Synthetic consultation summary', diagnosis, 'Synthetic instructions', '', [], []]);
    await assert.rejects(decide(colleague), /cannot record a prescription decision/);
    await assert.rejects(close(colleague, 'Outside clinician'), /Only the assigned doctor or department head/);
    await assert.rejects(close(owner, 'Incomplete decision'), /prescription or explicit no-medicine/);
    await decide(owner);
    assert.equal(await scalar('select prescription_status from public.doctor_prescription_orders where appointment_id=$1', [appointment.id]), 'not_indicated');
    await close(owner, 'Treating doctor conclusion');
    assert.equal(await scalar('select status from public.appointments where id=$1', [appointment.id]), 'completed');
    assert.equal(await scalar('select entered_by from public.appointment_clinical_notes where appointment_id=$1', [appointment.id]), owner);
    assert.deepEqual(await snapshot(), original);
  });
  await check('clinical referral reserves a slot and saves the handoff together', async () => {
    const migration = await read('supabase/migrations/202612040004_clinical_referral_handoff.sql');
    await db.exec(migration);
    await db.exec(migration);
    const signature = 'public.record_specialty_exam_with_referral(uuid,uuid,text,text,uuid,uuid,text,boolean)';
    for (const role of ['anon', 'authenticated']) {
      assert.equal(await scalar("select has_function_privilege($1,$2,'EXECUTE')", [role, signature]), false);
    }
    assert.equal(await scalar("select has_function_privilege('service_role',$1,'EXECUTE')", [signature]), true);

    const source = await scalar("insert into public.clinic_specialties(slug,name) values ('test-handoff-source','Test handoff source') returning id");
    const destination = await scalar("insert into public.clinic_specialties(slug,name) values ('test-handoff-receiving','Test handoff receiving') returning id");
    const referring = await scalar("insert into public.doctors(full_name,specialty_id) values ('Test referring doctor',$1) returning id", [source]);
    const receiving = await scalar("insert into public.doctors(full_name,specialty_id) values ('Test receiving doctor',$1) returning id", [destination]);
    const actor = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('test-referral-actor','test-referral-actor@example.com','doctor',$1) returning id", [referring]);
    const receiver = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('test-referral-receiver','test-referral-receiver@example.com','doctor',$1) returning id", [receiving]);
    const owner = await scalar(`insert into public.patient_profiles(firebase_uid,email,full_name,phone,date_of_birth,gender)
      values ('test-referral-owner','test-referral-owner@example.com','Test referral patient','0900000019','1990-01-01','other') returning id`);
    const patient = await scalar(`insert into public.patient_medical_profiles(owner_profile_id,full_name,phone,date_of_birth,gender)
      values ($1,'Test referral patient','0900000019','1990-01-01','other') returning id`, [owner]);
    const originalSlot = await scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time,capacity,booked_count)
      values ($1,$2,(now() at time zone 'Asia/Ho_Chi_Minh')::date+1,'09:00','09:30',1,1) returning id`, [referring, source]);
    const appointment = await scalar(`insert into public.appointments(owner_profile_id,patient_medical_profile_id,appointment_slot_id,doctor_id,specialty_id,appointment_date,appointment_time,patient_name,status,checked_in_at)
      values ($1,$2,$3,$4,$5,(now() at time zone 'Asia/Ho_Chi_Minh')::date+1,'09:00','Test referral patient','confirmed',now()) returning id`,
    [owner, patient, originalSlot, referring, source]);
    await db.query("update public.appointments set appointment_date=(now() at time zone 'Asia/Ho_Chi_Minh')::date where id=$1", [appointment]);
    const exam = await scalar("insert into public.clinical_encounters(appointment_id,stage,doctor_id,specialty_id,status) values ($1,1,$2,$3,'in_progress') returning id", [appointment, referring, source]);
    const slot = await scalar(`insert into public.appointment_slots(doctor_id,specialty_id,slot_date,start_time,end_time,capacity,booked_count)
      values ($1,$2,(now() at time zone 'Asia/Ho_Chi_Minh')::date+1,'08:00','08:30',1,1) returning id`, [receiving, destination]);
    const send = (reason, discussed, submittingDoctor = actor) => db.query('select * from public.record_specialty_exam_with_referral($1,$2,$3,$4,$5,$6,$7,$8)',
      [exam, submittingDoctor, 'Symptoms recorded for testing', 'Initial assessment', destination, slot, reason, discussed]);
    await assert.rejects(send('   ', true), /referral reason/);
    await assert.rejects(send('Specialist review requested', false), /referral reason/);
    await assert.rejects(send('Specialist review requested', true, receiver), /Only the assigned specialist/);
    await assert.rejects(send('Specialist review requested', true), /referral time is full/);
    assert.equal(await scalar('select status from public.clinical_encounters where id=$1', [exam]), 'in_progress');
    assert.equal(await scalar('select count(*)::int from public.clinical_encounters where appointment_id=$1', [appointment]), 1);

    await db.query('update public.appointment_slots set booked_count=0 where id=$1', [slot]);
    await send('  Specialist review requested  ', true);
    await assert.rejects(send('Specialist review requested', true), /Doctor must accept/);
    const records = (await db.query('select stage,doctor_id,status,referred_slot_id,referral_reason,referral_discussed_at from public.clinical_encounters where appointment_id=$1 order by stage', [appointment])).rows;
    assert.equal(records.length, 2);
    assert.equal(records[0].status, 'completed');
    assert.equal(records[1].status, 'waiting');
    assert.equal(records[1].doctor_id, receiving);
    assert.equal(records[1].referred_slot_id, slot);
    assert.equal(records[1].referral_reason, 'Specialist review requested');
    assert.ok(records[1].referral_discussed_at);
  });

  await check('personal profile updates are scoped to the clinician and atomic', async () => {
    const migration = await read('supabase/migrations/202612040005_doctor_personal_profile.sql');
    await db.exec(migration);
    await db.exec(migration);
    const signature = 'public.update_doctor_personal_profile(uuid,jsonb,jsonb)';
    for (const role of ['anon', 'authenticated', 'service_role']) {
      assert.equal(await scalar("select has_function_privilege($1,$2,'EXECUTE')", [role, signature]), role === 'service_role');
    }
    const doctor = await scalar("insert into public.doctors(full_name,title) values ('Test profile doctor','Original title') returning id");
    const colleague = await scalar("insert into public.doctors(full_name,title) values ('Test profile colleague','Other title') returning id");
    const actor = await scalar("insert into public.app_users(firebase_uid,email,role,doctor_id) values ('test-profile-actor','test-profile-actor@example.com','doctor',$1) returning id", [doctor]);
    const otherRole = await scalar("insert into public.app_users(firebase_uid,email,role) values ('test-profile-staff','test-profile-staff@example.com','staff') returning id");
    const update = async (account, profile, contact) => (await db.query(
      'select public.update_doctor_personal_profile($1,$2::jsonb,$3::jsonb) as id',
      [account, JSON.stringify(profile), JSON.stringify(contact)],
    )).rows[0].id;
    const contacts = { [doctor]: { licenseNumber: 'TEST-LICENSE' }, [colleague]: { phone: '0900000018' } };
    await db.query("insert into public.clinic_profile(id,profile) values (true,jsonb_build_object('doctorContacts',$1::jsonb)) on conflict(id) do update set profile = clinic_profile.profile || excluded.profile", [JSON.stringify(contacts)]);
    await assert.rejects(update(otherRole, { title: 'Disallowed' }, {}), /Only the assigned clinician/);
    await assert.rejects(update(actor, { consultation_fee: 10 }, {}), /Invalid clinician profile fields/);
    await assert.rejects(update(actor, { title: 'Disallowed' }, { licenseNumber: 'FAKE' }), /Invalid clinician profile fields/);
    assert.equal(await scalar('select title from public.doctors where id=$1', [doctor]), 'Original title');
    assert.equal(await update(actor, { title: 'Updated title', years_experience: 0 }, { phone: '0900000019' }), doctor);
    assert.equal(await scalar('select years_experience from public.doctors where id=$1', [doctor]), 0);
    assert.equal(await scalar('select title from public.doctors where id=$1', [colleague]), 'Other title');
    assert.deepEqual(await scalar("select profile->'doctorContacts' from public.clinic_profile where id=true"), {
      ...contacts, [doctor]: { ...contacts[doctor], phone: '0900000019' },
    });

    await db.exec('delete from public.clinic_profile where id=true');
    await assert.rejects(update(actor, { title: 'Partial update' }, { phone: '0900000020' }), /Clinic profile is missing/);
    assert.equal(await scalar('select title from public.doctors where id=$1', [doctor]), 'Updated title');
  });

  console.log(`Database checks passed: ${checks.length}. PostgreSQL WASM; external services and multi-connection races are not covered.`);
} catch (error) {
  console.error(`Database check failed: ${error.stack || error.message}`);
  process.exitCode = 1;
} finally { await db.close(); }
