import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { getSpecialtyWorkflow } from '../frontend/src/lib/specialty_workflows.js';

const batchKey = process.argv[2];
assert.match(batchKey || '', /^[a-z0-9][a-z0-9-]{0,62}$/, 'Provide the new local synthetic batch key.');
const readArtifact = async name => JSON.parse(await fs.readFile(new URL(`../artifacts/${name}`, import.meta.url), 'utf8'));
const credentials = await readArtifact(`demo-data/${batchKey}.credentials.json`);
const roles = await readArtifact('local-workflow-credentials.json');
const api = 'http://127.0.0.1:4180';
const emulator = 'http://127.0.0.1:9099';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short' }).format(new Date());
const statuses = {};

const localStatus = spawnSync(process.execPath, ['scripts/supabase-cli.mjs', 'status', '--output', 'json'], {
  encoding: 'utf8', windowsHide: true, timeout: 25_000,
});
if (localStatus.error || localStatus.status !== 0) throw new Error('The local Supabase stack is unavailable.');
const { API_URL: databaseUrl, SERVICE_ROLE_KEY: key } = JSON.parse(localStatus.stdout);
assert.equal(new URL(databaseUrl).origin, 'http://127.0.0.1:54321');
assert.ok(key);
const db = createClient(databaseUrl, key, { auth: { persistSession: false, autoRefreshToken: false } });

function checked({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}

async function request(path, token, method = 'GET', body) {
  const response = await fetch(`${api}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status} ${payload.message || ''}`);
  return payload.data;
}

async function signIn(email, password, expectedUid) {
  const response = await fetch(`${emulator}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=midhealth-local-demo-api-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }), signal: AbortSignal.timeout(10_000),
  });
  const session = await response.json();
  assert.ok(response.ok && session.localId === expectedUid && session.idToken, `Local Auth UID mismatch for ${email}`);
  return session.idToken;
}

const batch = checked(await db.from('demo_data_batches').select('id,batch_key,status,environment,source,manifest').eq('id', credentials.batchId).single());
assert.equal(batch.batch_key, batchKey);
assert.equal(batch.status, 'active');
assert.equal(batch.environment, 'local');
assert.equal(batch.source, 'synthetic');
const doctor = checked(await db.from('doctors').select('id,full_name,specialty_id,consultation_fee')
  .eq('slug', 'midhealth-local-demo-noi-tong-quat').eq('clinic_owned', true).eq('is_demo', true).eq('is_active', true).single());
assert.equal(Number(doctor.consultation_fee), 0, 'This plan expects the existing zero-fee demo fixture.');

const [admin, physician, staff] = await Promise.all([
  ['admin', 'admin@demo.midhealth.local'], ['doctor', 'doctor@demo.midhealth.local'], ['staff', 'staff@demo.midhealth.local'],
].map(async ([role, email]) => {
  const row = checked(await db.from('app_users').select('id,email,firebase_uid,doctor_id')
    .eq('email', email).eq('role', role).eq('status','active').single());
  const token = await signIn(email, roles.password, row.firebase_uid);
  return { ...row, token };
}));
assert.equal(physician.doctor_id, doctor.id);
await request('/api/admin/clinic/catalog', admin.token);
statuses.adminCatalog = true;

const users = checked(await db.from('app_users').select('id,firebase_uid,email').eq('demo_data_batch_id', batch.id)
  .eq('role','patient').order('email'));
assert.ok(users.length >= 12);
const profiles = checked(await db.from('patient_profiles').select('id,app_user_id')
  .eq('demo_data_batch_id', batch.id));
const medical = checked(await db.from('patient_medical_profiles').select('id,owner_profile_id,full_name,phone,date_of_birth,gender')
  .eq('demo_data_batch_id', batch.id).eq('is_primary', true));
const patients = users.map(user => {
  const owner = profiles.find(profile => profile.app_user_id === user.id);
  const record = medical.find(row => row.owner_profile_id === owner?.id);
  assert.ok(record, 'Synthetic patient is missing a primary record.');
  return { ...user, record };
});
for (const patient of patients) {
  patient.token = await signIn(patient.email, credentials.accounts[patient.email].password, patient.firebase_uid);
  const history = await request('/api/appointments', patient.token);
  assert.ok(Array.isArray(history));
}
statuses.patientLogins = patients.length;

const marker = `[${batchKey}]`;
const arrival = checked(await db.from('appointments').select('id,status,appointment_date,patient_medical_profile_id,queue_tickets(appointment_code)')
  .eq('demo_data_batch_id', batch.id).eq('note', `${marker} historical-6`).maybeSingle());
if (arrival && arrival.appointment_date === today) {
  const patient = patients.find(item => item.record.id === arrival.patient_medical_profile_id);
  const checkIn = {
    code: arrival.queue_tickets[0].appointment_code, patientName: patient.record.full_name, phone: patient.record.phone,
    cashReceived: 0, confirmFullPayment: true, idempotencyKey: arrival.id,
  };
  if (arrival.status !== 'completed') {
    await assert.rejects(request('/api/staff/check-in', staff.token, 'POST', { ...checkIn, phone: '0000000000' }), /HTTP 409/);
    await request('/api/staff/check-in', staff.token, 'POST', checkIn);
  }
  await request('/api/staff/check-in', staff.token, 'POST', checkIn);
  const encounters = checked(await db.from('clinical_encounters').select('id,status').eq('appointment_id',arrival.id));
  assert.equal(encounters.length, 1, 'Counter retries must not create duplicate encounters.');
  const encounter = encounters[0];
  if (arrival.status !== 'completed') {
    const details = {
      chiefComplaint: 'Đánh giá sức khỏe định kỳ theo kịch bản mẫu.',
      symptoms: 'Người bệnh mô phỏng muốn trao đổi các thay đổi trong sinh hoạt gần đây.',
      examination: 'Ghi nhận kết quả thăm khám tổng hợp để đối chiếu các trường trên phiếu.',
      diagnosis: 'Lượt đánh giá sức khỏe định kỳ trong dữ liệu minh họa.',
      assessment: 'Đã rà soát nội dung hồ sơ, dị ứng đã khai và các ghi nhận trước đây.',
      carePlan: 'Thống nhất tiếp tục theo dõi trong kịch bản kiểm thử.',
      workflowChecklist: Object.fromEntries(getSpecialtyWorkflow('Nội tổng quát').map(step => [step.id,'not_applicable'])),
      investigations: [],
    };
    if (encounter.status === 'waiting') await request(`/api/doctor/encounters/${encounter.id}/accept`, physician.token, 'POST', {});
    if (encounter.status !== 'completed') {
      await request(`/api/doctor/encounters/${encounter.id}/result`, physician.token, 'POST',
        { symptoms: details.symptoms, diagnosis: details.diagnosis, details });
    }
    await request(`/api/doctor/encounters/${encounter.id}/result-details`, physician.token, 'POST', details);
    await request(`/api/doctor/prescriptions/${arrival.id}/no-medication`, physician.token, 'POST',
      { decisionNote: 'Bác sĩ xác nhận không kê thuốc trong tình huống thử nghiệm này.' });
    await request(`/api/doctor/appointments/${arrival.id}/complete`, physician.token, 'POST', {
      summary: details.examination, diagnosis: details.diagnosis, carePlan: details.carePlan, allergiesReviewed: true,
    });
  }
  const published = await request('/api/appointments', patient.token);
  assert.ok(published.some(item => item.id === arrival.id && item.rawStatus === 'completed' && item.visitResult),
    'The patient must see the published result for their completed appointment.');
  statuses.counterAndClinicalWorkflow = true;
}

const followUpSource = checked(await db.from('appointments').select('id').eq('demo_data_batch_id',batch.id)
  .eq('note', `${marker} historical-1`).maybeSingle());
const plans = [
  ['2026-12-15','08:00',0,'Theo dõi sức khỏe định kỳ'],
  ['2026-12-17','09:00',1,'Kiểm tra triệu chứng ho kéo dài theo kịch bản demo'],
  ['2026-12-18','14:30',2,'Đánh giá sức khỏe trước khi bắt đầu tập luyện'],
  ['2026-12-21','13:30',3,'Tư vấn theo dõi giấc ngủ'],
  ['2026-12-23','10:30',4,'Khám định kỳ và rà soát hồ sơ sức khỏe'],
  ['2026-12-28','08:30',0,'Kiểm tra lại sau lần tư vấn ban đầu'],
  ['2026-12-30','15:00',5,'Đăng ký khám theo lịch nghỉ cuối năm'],
  ['2027-01-05','08:30',6,'Khám sức khỏe đầu năm'],
  ['2027-01-07','10:00',7,'Đánh giá khó chịu đường tiêu hóa theo kịch bản demo'],
  ['2027-01-12','09:30',8,'Trao đổi về lịch theo dõi định kỳ'],
  ['2027-01-14','14:00',1,'Đánh giá lại vấn đề sức khỏe đã ghi nhận'],
  ['2027-01-19','15:30',9,'Khám tổng quát định kỳ'],
  ['2027-01-21','08:30',3,'Theo dõi sau đánh giá ban đầu'],
];
assert.ok(plans.every(([date]) => date > today), 'Review dates in the demo booking plan before rerunning it after the first appointment date.');
const minutesLater = time => {
  const [hour, minute] = time.split(':').map(Number);
  const end = hour * 60 + minute + 30;
  return `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
};

async function ensureSlot(date, startTime) {
  const endTime = minutesLater(startTime);
  const existing = checked(await db.from('appointment_slots').select('id,end_time,demo_data_batch_id,is_active')
    .eq('doctor_id',doctor.id).eq('slot_date',date).eq('start_time',startTime).maybeSingle());
  if (existing) {
    assert.ok(existing.is_active && existing.end_time.slice(0,5) === endTime, 'The requested demo time conflicts with the existing schedule.');
    return existing.id;
  }
  const slot = await request(`/api/admin/doctors/${doctor.id}/slots`, admin.token, 'POST', { date, startTime, endTime, capacity: 1 });
  checked(await db.from('appointment_slots').update({ demo_data_batch_id: batch.id }).eq('id', slot.id).is('demo_data_batch_id',null));
  return slot.id;
}

async function ensureBooking(patient, plan, index) {
  const [date, start, , reason] = plan;
  const note = `${marker} booking-${index + 1}`;
  const existing = checked(await db.from('appointments').select('id,status').eq('demo_data_batch_id', batch.id).eq('note', note).maybeSingle());
  if (existing) return existing;
  const slotId = await ensureSlot(date, start);
  const record = patient.record;
  const time = `${start}-${minutesLater(start)}`;
  return request('/api/appointments', patient.token, 'POST', {
    type: 'doctor', doctorId: doctor.id, appointmentSlotId: slotId, appointmentDate: date,
    dateValue: date, time, reason: `${marker} ${reason}`, note, demoDataBatchId: batch.id,
    ...(index === 5 && followUpSource ? { followUpFromAppointmentId: followUpSource.id } : {}),
    patientProfile: { id: record.id, fullName: record.full_name, phone: record.phone, birthDate: record.date_of_birth, gender: record.gender },
  });
}

const booked = [];
for (const [index, plan] of plans.entries()) {
  const patient = patients[plan[2]];
  const appointment = await ensureBooking(patient, plan, index);
  booked.push(appointment.id);
  if ([4, 9].includes(index) && appointment.status !== 'cancelled' && appointment.rawStatus !== 'cancelled') {
    await assert.rejects(request(`/api/appointments/${appointment.id}/cancel`, patient.token, 'PATCH'), /HTTP 409/);
    await assert.rejects(request(`/api/staff/appointments/${appointment.id}/actions`, staff.token, 'POST', {
      action: 'cancel', reason: `${marker} Người bệnh demo đã đồng ý hủy lịch.`, patientConfirmed: true,
    }), /HTTP 409/);
    statuses.confirmedPaymentCancellationGuard = true;
  }
}
statuses.plannedBookings = booked.length;
const replacement = await ensureSlot('2026-12-29','14:00');
const beforeReschedule = checked(await db.from('appointments').select('appointment_slot_id').eq('id',booked[6]).single());
if (beforeReschedule.appointment_slot_id !== replacement) {
  await request(`/api/staff/appointments/${booked[6]}/actions`, staff.token, 'POST', {
    action: 'reschedule', newSlotId: replacement,
    reason: `${marker} Người bệnh demo đã đồng ý giờ khám mới.`, patientConfirmed: true,
  });
}
assert.ok((await request('/api/staff/appointments?date=2026-12-15', staff.token)).some(item => item.id === booked[0]));
statuses.receptionList = true;

const proposalDates = ['2027-01-08','2027-01-15','2027-01-22'];
const existingProposals = checked(await db.from('doctor_schedule_proposals').select('id,slot_date')
  .eq('requested_by', physician.id).eq('request_note', `${marker} Bổ sung ca khám thử nghiệm`));
for (const date of proposalDates) {
  if (existingProposals.some(row => row.slot_date === date)) continue;
  await request('/api/doctor/schedule-proposals', physician.token, 'POST',
    { date, startTime: '08:30', endTime: '09:00', capacity: 1, note: `${marker} Bổ sung ca khám thử nghiệm` });
}
const leaveReason = `${marker} Nghỉ phép thử nghiệm để kiểm tra luồng gửi yêu cầu.`;
const existingLeave = checked(await db.from('doctor_leave_requests').select('id').eq('requested_by', physician.id).eq('reason',leaveReason));
if (!existingLeave.length) {
  await request('/api/doctor/leave-requests', physician.token, 'POST', {
    leaveType: 'annual', startDate: '2027-01-25', endDate: '2027-01-25', reason: leaveReason,
  });
}
statuses.scheduleProposals = proposalDates.length;
statuses.leaveRequests = 1;

await request('/api/doctor/dashboard?date=2026-12-15', physician.token);
await request('/api/admin/dashboard', admin.token);
for (const [from,to] of [['2026-11-01','2026-11-30'],['2026-12-01','2026-12-31'],['2027-01-01','2027-01-31']]) {
  const report = await request(`/api/reports/clinic?from=${from}&to=${to}&dataSource=synthetic`, admin.token);
  assert.equal(report.dataSource, 'synthetic');
}
statuses.adminReports = 3;
console.log(JSON.stringify({ batchKey, ...statuses }, null, 2));
