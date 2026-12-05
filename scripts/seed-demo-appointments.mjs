import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { getExistingMidAdminSession } from './demo-admin-auth.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.MIDHEALTH_DEMO_LOCAL ||= '1';
const artifactDirectory = path.join(root, 'artifacts', 'demo-data');
const credentialsPath = path.join(artifactDirectory, 'credentials.json');
const apiUrl = process.env.MIDHEALTH_DEMO_API_URL || 'http://127.0.0.1:4180';
const authUrl = process.env.MIDHEALTH_DEMO_FIREBASE_URL || 'http://127.0.0.1:9099';
const apiKey = 'midhealth-local-demo-api-key';
const doctorSlug = 'midhealth-local-demo-noi-tong-quat';
const patientAccountCount = 100;
const appointmentCount = 150;
const cancellationCount = 15;
const clinicalWorkflowBlocker = 'Tài khoản bác sĩ của hồ sơ bác sĩ demo local hiện đang active với vai trò Bác sĩ, không phải Trưởng khoa. Ràng buộc cơ sở dữ liệu chỉ cho phép một tài khoản gắn với mỗi doctor_id. Không đổi quyền/mật khẩu tài khoản hiện có và không tạo thêm bác sĩ, nên chưa có tài khoản Trưởng khoa được ủy quyền để xác nhận check-in và kết thúc lượt khám; không tạo giả hồ sơ khám hay lịch tái khám.';
const dayTimes = [480, 510, 540, 570, 600, 630, 660, 690, 780, 810, 840, 870, 900, 930, 960, 990];
const reasons = [
  'Đau đầu từng đợt, cần rà soát tiền sử và diễn tiến.',
  'Hắt hơi, ngứa mũi theo mùa; cần đánh giá triệu chứng.',
  'Ợ nóng sau bữa ăn; cần trao đổi yếu tố khởi phát.',
  'Nghẹt mũi và đau họng nhẹ trong vài ngày.',
  'Kiểm tra lại chỉ số huyết áp đo tại nhà.',
  'Đau lưng dưới sau khi ngồi lâu.',
  'Khó ngủ thoáng qua, muốn trao đổi lịch sinh hoạt.',
  'Theo dõi kết quả mỡ máu đã thực hiện.',
  'Mệt mỏi nhẹ sau giai đoạn làm việc căng thẳng.',
  'Khám tổng quát và rà soát tiền sử sức khỏe.',
];

function assertLoopback(value, label, port) {
  const url = new URL(value);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || (port && url.port !== port)) {
    throw new Error(`${label} must use the expected isolated loopback service${port ? ` on port ${port}` : ''}.`);
  }
  return url.origin;
}

function getLocalDatabase() {
  if (process.env.MIDHEALTH_DEMO_LOCAL !== '1') throw new Error('This script only runs in the local demo environment.');
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'supabase-cli.mjs'), 'status', '--output', 'json'], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30_000,
    env: { ...process.env, SUPABASE_TELEMETRY_DISABLED: '1' },
  });
  if (result.error || result.status !== 0) throw new Error('Local Supabase is unavailable; run npm run demo:start first.');
  const status = JSON.parse(result.stdout);
  const url = assertLoopback(status.API_URL || '', 'Supabase API', '54321');
  if (!status.SERVICE_ROLE_KEY) throw new Error('The local Supabase service role key is unavailable.');
  assertLoopback(authUrl, 'Firebase Auth Emulator', '9099');
  if (new URL(apiUrl).port !== '4180') throw new Error('The MidHealth API must use local port 4180.');
  return createClient(url, status.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
}

function todayLocal() {
  const fields = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).map(item => [item.type, item.value]));
  return `${fields.year}-${fields.month}-${fields.day}`;
}

function plusDays(value, offset) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + offset)).toISOString().slice(0, 10);
}

function timeText(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function minutesOf(time) {
  const [hour, minute] = time.slice(0, 5).split(':').map(Number);
  return hour * 60 + minute;
}

function nextBusinessDay(today, businessOffset) {
  let date = today;
  let seen = 0;
  while (seen < businessOffset) {
    date = plusDays(date, 1);
    if (new Date(`${date}T00:00:00Z`).getUTCDay() !== 0) seen += 1;
  }
  return date;
}

function makeSlots(today, doctorId, existingRows, count) {
  const planned = [];
  const lastDate = plusDays(today, 190);
  for (let businessOffset = 1; businessOffset <= 190 && planned.length < count; businessOffset += 1) {
    const date = nextBusinessDay(today, businessOffset);
    if (date > lastDate) break;
    for (const startMinutes of dayTimes) {
      const start = timeText(startMinutes);
      const end = timeText(startMinutes + 30);
      const overlaps = [...existingRows, ...planned].some(slot => slot.doctor_id === doctorId
        && slot.slot_date === date && slot.is_active !== false
        && minutesOf(slot.start_time) < startMinutes + 30
        && minutesOf(slot.end_time || slot.start_time) > startMinutes);
      if (!overlaps) planned.push({ doctor_id: doctorId, slot_date: date, start_time: `${start}:00`, end_time: `${end}:00`, capacity: 1 });
      if (planned.length === count) break;
    }
  }
  if (planned.length !== count) throw new Error(`Only ${planned.length} non-overlapping published-horizon slots are available; ${count} are required.`);
  return planned;
}

async function authRequest(endpoint, body) {
  const response = await fetch(`${authUrl}/identitytoolkit.googleapis.com/v1/${endpoint}?key=${apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error?.message || `Auth Emulator returned HTTP ${response.status}.`);
  return payload;
}

async function saveCredentials(credentials) {
  await fs.mkdir(artifactDirectory, { recursive: true });
  const temporary = `${credentialsPath}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(credentials, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await fs.rename(temporary, credentialsPath);
}

async function apiRequest(pathname, token, { method = 'GET', body } = {}) {
  const response = await fetch(`${apiUrl}${pathname}`, {
    method, headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${method} ${pathname} failed (${response.status}): ${payload.message || 'local API error'}`);
  return payload.data;
}

async function createAppointment(person, token, doctor, slot, batchId, index) {
  const profile = person.medicalProfile;
  const start = slot.start_time.slice(0, 5);
  const end = slot.end_time.slice(0, 5);
  const result = await apiRequest('/api/appointments', token, {
    method: 'POST', body: {
      type: 'doctor', doctorId: doctor.id, doctor_id: doctor.id,
      doctorName: doctor.full_name, doctorShortName: doctor.full_name,
      appointmentSlotId: slot.id, appointment_slot_id: slot.id,
      appointmentDate: slot.slot_date, dateValue: slot.slot_date,
      appointmentTime: `${start}-${end}`, time: `${start}-${end}`, startTime: start, endTime: end,
      department: 'Nội tổng quát', specialty: 'Nội tổng quát',
      patient_id: profile.id, patientName: profile.full_name, birthDate: profile.date_of_birth,
      gender: profile.gender, phone: profile.phone, reason: reasons[index % reasons.length],
      note: 'Lịch thuộc lô dữ liệu mô phỏng local; không dùng cho người bệnh thật.',
      patientProfile: {
        id: profile.id, fullName: profile.full_name, name: profile.full_name,
        phone: profile.phone, birthDate: profile.date_of_birth, gender: profile.gender,
        email: profile.email, address: profile.address, province: profile.province,
      },
      demoDataBatchId: batchId,
    },
  });
  if (!result.id || result.doctorId !== doctor.id) throw new Error('Appointment API did not return the expected local clinic booking.');
  return result;
}

async function tagDependentRows(database, appointmentIds, batchId) {
  for (const table of ['queue_tickets', 'clinic_notifications']) {
    const result = await database.from(table).update({ demo_data_batch_id: batchId }).in('appointment_id', appointmentIds);
    if (result.error) throw new Error(`Could not tag generated ${table} rows: ${result.error.message}`);
  }
  const eventResult = await database.from('admin_events').update({ demo_data_batch_id: batchId }).in('entity_id', appointmentIds);
  if (eventResult.error) throw new Error(`Could not tag generated admin audit events: ${eventResult.error.message}`);
}

async function removePreviousOrphanDoctorLogin(database, credentials) {
  const email = 'demo.doctor@midhealth.test';
  const localAccount = credentials.accounts[email];
  if (!localAccount) return;
  const accountRow = await database.from('app_users').select('firebase_uid,demo_data_batch_id').eq('email', email).maybeSingle();
  if (accountRow.error) throw new Error(accountRow.error.message);
  if (accountRow.data) {
    if (accountRow.data.demo_data_batch_id !== credentials.batchId) return;
    throw new Error('A tagged demo doctor account exists; the protected account-link conflict needs review before appointment seeding.');
  }
  const login = await authRequest('accounts:signInWithPassword', { email, password: localAccount.password, returnSecureToken: true });
  await authRequest('accounts:delete', { idToken: login.idToken });
  delete credentials.accounts[email];
  await saveCredentials(credentials);
}

async function main() {
  assertLoopback(apiUrl, 'MidHealth API', '4180');
  const database = getLocalDatabase();
  const credentials = JSON.parse(await fs.readFile(credentialsPath, 'utf8'));
  const batchResult = await database.from('demo_data_batches').select('id,batch_key,status,manifest').eq('id', credentials.batchId).single();
  if (batchResult.error) throw new Error(batchResult.error.message);
  const batch = batchResult.data;
  if (batch.batch_key !== credentials.batchKey || batch.status !== 'active') throw new Error('The active local synthetic batch does not match the credential file.');
  if (batch.manifest?.requestedPatients !== patientAccountCount) throw new Error('Seed and verify the 100 synthetic patient accounts first.');
  if (batch.manifest?.appointmentsSeedStatus === 'complete') {
    const [notificationRows, auditRows] = await Promise.all([
      database.from('clinic_notifications').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
      database.from('admin_events').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    ]);
    if (notificationRows.error || auditRows.error) throw new Error(notificationRows.error?.message || auditRows.error?.message);
    const manifest = {
      ...batch.manifest, supportAccounts: 0, adminAccountEmail: 'mid@admin.midhealth.local',
      doctorNotifications: notificationRows.count || 0,
      auditEvents: auditRows.count || 0, clinicalWorkflowBlocker, verifiedAt: new Date().toISOString(),
    };
    const updated = await database.from('demo_data_batches').update({ manifest }).eq('id', batch.id);
    if (updated.error) throw new Error(updated.error.message);
    console.log(`Appointment data for ${batch.batch_key} is already complete: ${manifest.appointments} bookings, ${manifest.doctorNotifications} notifications, ${manifest.auditEvents} audit events; no appointment rows changed.`);
    return;
  }

  const [existingAppointments, existingSlots] = await Promise.all([
    database.from('appointments').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    database.from('appointment_slots').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
  ]);
  if (existingAppointments.error || existingSlots.error) throw new Error(existingAppointments.error?.message || existingSlots.error?.message);
  if ((existingAppointments.count || 0) || (existingSlots.count || 0)) {
    throw new Error('This batch already has partial appointment rows. Inspect `npm run demo:rollback` dry-run output before any cleanup.');
  }

  const adminSession = await getExistingMidAdminSession(database, authUrl, apiKey);
  if (!adminSession.available) throw new Error(`${adminSession.reason} Appointment cancellation requires the existing admin account; no substitute account was created.`);
  await removePreviousOrphanDoctorLogin(database, credentials);

  const doctorResult = await database.from('doctors')
    .select('id,slug,full_name,specialty_id,consultation_fee,is_demo,is_active,clinic_owned,clinic_specialties(id,name,is_active,clinic_owned)')
    .eq('slug', doctorSlug).eq('is_demo', true).eq('is_active', true).eq('clinic_owned', true).single();
  if (doctorResult.error || !doctorResult.data) throw new Error('The existing local demo doctor fixture is unavailable; no doctor profile will be created.');
  const doctor = doctorResult.data;
  const specialty = Array.isArray(doctor.clinic_specialties) ? doctor.clinic_specialties[0] : doctor.clinic_specialties;
  if (Number(doctor.consultation_fee) !== 0 || specialty?.name !== 'Nội tổng quát' || !specialty.is_active || !specialty.clinic_owned) {
    throw new Error('The zero-fee local doctor fixture no longer matches the expected demo policy.');
  }
  const linkedDoctorAccount = await database.from('app_users').select('role,status').eq('doctor_id', doctor.id).maybeSingle();
  if (linkedDoctorAccount.error) throw new Error(linkedDoctorAccount.error.message);
  if (!linkedDoctorAccount.data) throw new Error('The existing demo doctor has no linked account; the clinical workflow remains unavailable.');

  const patientUsersResult = await database.from('app_users').select('id,email,firebase_uid')
    .eq('demo_data_batch_id', batch.id).eq('role', 'patient').order('email');
  if (patientUsersResult.error) throw new Error(patientUsersResult.error.message);
  if (patientUsersResult.data.length !== patientAccountCount) throw new Error('The active batch does not contain 100 patient accounts.');
  const userIds = patientUsersResult.data.map(user => user.id);
  const [profilesResult, medicalResult, scheduleResult] = await Promise.all([
    database.from('patient_profiles').select('id,app_user_id').in('app_user_id', userIds),
    database.from('patient_medical_profiles').select('*').eq('demo_data_batch_id', batch.id).eq('is_primary', true),
    database.from('appointment_slots').select('doctor_id,slot_date,start_time,end_time,is_active')
      .eq('doctor_id', doctor.id).eq('is_active', true).gte('slot_date', todayLocal()).lte('slot_date', plusDays(todayLocal(), 190)),
  ]);
  if (profilesResult.error || medicalResult.error || scheduleResult.error) throw new Error(profilesResult.error?.message || medicalResult.error?.message || scheduleResult.error?.message);
  const profileByOwner = new Map((profilesResult.data || []).map(profile => [profile.app_user_id, profile]));
  const medicalByOwner = new Map((medicalResult.data || []).map(profile => [profile.owner_profile_id, profile]));
  const patients = patientUsersResult.data.map(user => {
    const profile = profileByOwner.get(user.id);
    return { user, medicalProfile: medicalByOwner.get(profile?.id) };
  });
  if (patients.some(patient => !patient.medicalProfile)) throw new Error('At least one synthetic patient is missing a linked medical profile.');

  const tokens = new Map();
  for (const patient of patients) {
    const identity = await authRequest('accounts:signInWithPassword', {
      email: patient.user.email, password: credentials.accounts[patient.user.email]?.password, returnSecureToken: true,
    });
    if (identity.localId !== patient.user.firebase_uid) throw new Error('A patient Auth UID does not match its local app account.');
    tokens.set(patient.user.email.toLowerCase(), identity.idToken);
  }

  const slotDrafts = makeSlots(todayLocal(), doctor.id, scheduleResult.data || [], appointmentCount);
  const slotRows = slotDrafts.map(slot => ({
    ...slot, specialty_id: doctor.specialty_id, booked_count: 0, is_active: true, demo_data_batch_id: batch.id,
  }));
  const insertedSlots = await database.from('appointment_slots').insert(slotRows)
    .select('id,slot_date,start_time,end_time,capacity,booked_count,is_active,doctor_id');
  if (insertedSlots.error) throw new Error(`Could not create isolated local demo slots: ${insertedSlots.error.message}`);

  const appointments = [];
  for (let index = 0; index < appointmentCount; index += 1) {
    const patientIndex = index < patientAccountCount ? index : index - patientAccountCount;
    const patient = patients[patientIndex];
    const appointment = await createAppointment(patient, tokens.get(patient.user.email.toLowerCase()), doctor, insertedSlots.data[index], batch.id, index);
    appointments.push({ id: appointment.id, patient, index });
  }

  const cancellationRows = appointments.slice(patientAccountCount, patientAccountCount + cancellationCount);
  for (const item of cancellationRows) {
    await apiRequest(`/api/admin/appointments/${item.id}`, adminSession.idToken, {
      method: 'PATCH', body: { status: 'cancelled' },
    });
  }
  await tagDependentRows(database, appointments.map(item => item.id), batch.id);

  const [accountCount, profileCount, medicalCount, appointmentCountResult, confirmedCount, cancelledCount, pendingCount, notificationRows, auditRows] = await Promise.all([
    database.from('app_users').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    database.from('patient_profiles').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    database.from('patient_medical_profiles').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    database.from('appointments').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    database.from('appointments').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id).eq('status', 'confirmed'),
    database.from('appointments').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id).eq('status', 'cancelled'),
    database.from('appointments').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id).eq('status', 'pending'),
    database.from('clinic_notifications').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    database.from('admin_events').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
  ]);
  const counts = [accountCount, profileCount, medicalCount, appointmentCountResult, confirmedCount, cancelledCount, pendingCount, notificationRows, auditRows];
  const firstError = counts.find(result => result.error);
  if (firstError) throw new Error(firstError.error.message);
  if (accountCount.count !== patientAccountCount || profileCount.count !== patientAccountCount
    || medicalCount.count !== patientAccountCount || appointmentCountResult.count !== appointmentCount
    || confirmedCount.count !== appointmentCount - cancellationCount || cancelledCount.count !== cancellationCount
    || pendingCount.count !== 0) throw new Error('The appointment batch did not match the verified booking and cancellation totals.');

  const manifest = {
    ...batch.manifest,
    supportAccounts: 0,
    adminAccountEmail: 'mid@admin.midhealth.local',
    patientAccounts: patientAccountCount,
    patientProfiles: profileCount.count,
    medicalProfiles: medicalCount.count,
    appointments: appointmentCountResult.count,
    completedEncounters: 0,
    clinicalEncounterRows: 0,
    appointmentStatuses: { completed: 0, cancelled: cancelledCount.count, confirmed: confirmedCount.count, pending: pendingCount.count },
    followUpAppointments: 0,
    prescriptionOrders: 0,
    prescriptionLines: 0,
    doctorNotifications: notificationRows.count || 0,
    auditEvents: auditRows.count || 0,
    targetAppointments: '150-200',
    targetCompletedEncounters: '40-60',
    targetCancelledAppointments: '10-20',
    targetPendingAppointments: '15-25',
    pendingAppointmentReason: 'The existing local doctor fixture has a zero consultation fee, so the existing booking logic confirms and marks appointments paid; no pending-payment rows were forced.',
    doctorInventoryCount: 1,
    doctorUsed: { id: doctor.id, slug: doctor.slug, isDemoFixture: true, specialty: specialty.name },
    appointmentsSeedStatus: 'complete',
    workflowStatus: 'appointments_seeded_clinical_workflow_blocked',
    clinicalWorkflowBlocker,
    verifiedAt: new Date().toISOString(),
  };
  const updated = await database.from('demo_data_batches').update({ manifest }).eq('id', batch.id).select('batch_key').single();
  if (updated.error) throw new Error(updated.error.message);
  await saveCredentials(credentials);
  console.log(`Local appointment batch ${updated.data.batch_key} is complete: 100 patient profiles, ${appointmentCount} appointments, ${cancelledCount.count} cancellations, ${confirmedCount.count} confirmed.`);
  console.log('Pending payments: 0 because the existing local clinic doctor is configured with a zero fee.');
  console.log('Clinical encounters and linked follow-ups were left uncreated because no authorized department-head account is configured for the existing doctor.');
}

main().catch(error => {
  console.error(`Local synthetic appointment seeding stopped: ${error.message}`);
  process.exitCode = 1;
});
