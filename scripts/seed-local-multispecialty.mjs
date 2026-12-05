import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const root = process.cwd();
const authUrl = new URL(process.env.MIDHEALTH_DEMO_FIREBASE_URL || 'http://127.0.0.1:9099');
const apiUrl = new URL(process.env.MIDHEALTH_DEMO_API_URL || 'http://127.0.0.1:4180');
const apiKey = 'midhealth-local-demo-api-key';
const patientCredentialsPath = path.join(root, 'artifacts', 'demo-data', 'credentials.json');
const credentialsPath = path.join(root, 'artifacts', 'local-multispecialty-credentials.json');
const batchKey = 'midhealth-local-multispecialty-2026-12-05';

const specialtyRoster = {
  'da-lieu': {
    doctor: { id: 3, name: 'BS. Phạm Quang Huy', initials: 'PQH', slug: 'midhealth-local-doctor-da-lieu', email: 'bs.quanghuy@midhealth.test' },
    head: { id: 4, name: 'BS. Võ Thanh Hằng', initials: 'VTH', slug: 'midhealth-local-head-da-lieu', email: 'head.dalieu@midhealth.test' },
    reason: 'Khám theo dõi tình trạng da.',
  },
  'dinh-duong': {
    doctor: { id: 5, name: 'BS. Phạm Kim Ngân', initials: 'PKN', slug: 'midhealth-local-doctor-dinh-duong', email: 'bs.kimngan@midhealth.test' },
    head: { id: 6, name: 'BS. Hoàng Minh Châu', initials: 'HMC', slug: 'midhealth-local-head-dinh-duong', email: 'head.dinhduong@midhealth.test' },
    reason: 'Tư vấn dinh dưỡng tổng quát.',
  },
  'kham-tong-quat': {
    doctor: { id: 7, name: 'BS. Lê Hải Đăng', initials: 'LHD', slug: 'midhealth-local-doctor-kham-tong-quat', email: 'bs.haidang@midhealth.test' },
    head: { id: 8, name: 'BS. Trương Thanh Bình', initials: 'TTB', slug: 'midhealth-local-head-kham-tong-quat', email: 'head.khamtongquat@midhealth.test' },
    reason: 'Khám sức khỏe tổng quát.',
  },
  'nhi-khoa': {
    doctor: { id: 9, name: 'BS. Trần Thảo Linh', initials: 'TTL', slug: 'midhealth-local-doctor-nhi-khoa', email: 'bs.thaolinh@midhealth.test' },
    head: { id: 10, name: 'BS. Nguyễn Hồng Nhung', initials: 'NHN', slug: 'midhealth-local-head-nhi-khoa', email: 'head.nhikhoa@midhealth.test' },
    reason: 'Khám sức khỏe định kỳ nhi khoa.',
  },
  'san-phu-khoa': {
    doctor: { id: 11, name: 'BS. Nguyễn Thu Trang', initials: 'NTT', slug: 'midhealth-local-doctor-san-phu-khoa', email: 'bs.thutrang@midhealth.test' },
    head: { id: 12, name: 'BS. Lê Minh Phương', initials: 'LMP', slug: 'midhealth-local-head-san-phu-khoa', email: 'head.sanphu@midhealth.test' },
    reason: 'Khám sức khỏe phụ khoa định kỳ.',
  },
  'tai-mui-hong': {
    doctor: { id: 13, name: 'BS. Trần Gia Bảo', initials: 'TGB', slug: 'midhealth-local-doctor-tai-mui-hong', email: 'bs.giabao@midhealth.test' },
    head: { id: 14, name: 'BS. Nguyễn Đức Long', initials: 'NDL', slug: 'midhealth-local-head-tai-mui-hong', email: 'head.taimuihong@midhealth.test' },
    reason: 'Khám tai mũi họng.',
  },
};

function assertLocalUrl(url, expectedPort, label) {
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.port !== expectedPort) {
    throw new Error(label + ' must use the isolated local service on port ' + expectedPort + '.');
  }
}

function getLocalDatabase() {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'supabase-cli.mjs'), 'status', '--output', 'json'], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30_000,
    env: { ...process.env, SUPABASE_TELEMETRY_DISABLED: '1' },
  });
  if (result.status !== 0) throw new Error('Local Supabase is unavailable. Start npm run demo:start first.');
  const status = JSON.parse(result.stdout);
  const url = new URL(status.API_URL || '');
  assertLocalUrl(url, '54321', 'Supabase');
  if (!status.SERVICE_ROLE_KEY) throw new Error('Local Supabase service key is missing.');
  return {
    db: createClient(url.origin, status.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } }),
    status,
  };
}

function localDate() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).map(part => [part.type, part.value]));
  return parts.year + '-' + parts.month + '-' + parts.day;
}

function localMinuteOfDay() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map(part => [part.type, part.value]));
  return Number(parts.hour) * 60 + Number(parts.minute);
}

function timeText(minutes) {
  return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
}

function doctorId(number) {
  return 'a1000000-0000-4000-8000-' + String(number).padStart(12, '0');
}

function randomPassword() {
  return crypto.randomBytes(24).toString('base64url') + 'Aa1!';
}

async function authRequest(endpoint, body) {
  const response = await fetch(authUrl.origin + '/identitytoolkit.googleapis.com/v1/' + endpoint + '?key=' + apiKey, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error?.message || 'Firebase Auth Emulator returned HTTP ' + response.status + '.');
  return result;
}

async function ensureLocalLogin(account, credentials) {
  let password = credentials.accounts[account.email]?.password;
  if (!password) {
    password = randomPassword();
    credentials.accounts[account.email] = {
      password, fullName: account.name, role: account.role, specialty: account.specialty,
    };
    await saveCredentials(credentials);
  }
  let identity;
  try {
    identity = await authRequest('accounts:signUp', {
      email: account.email, password, displayName: account.name, returnSecureToken: true,
    });
  } catch (error) {
    if (!String(error.message).includes('EMAIL_EXISTS')) throw error;
    identity = await authRequest('accounts:signInWithPassword', {
      email: account.email, password, returnSecureToken: true,
    });
  }
  if (!identity.localId || !identity.idToken) throw new Error('Could not create or sign in to local account ' + account.email + '.');
  await authRequest('accounts:update', { idToken: identity.idToken, emailVerified: true, returnSecureToken: true });
  return { uid: identity.localId, token: identity.idToken, password };
}

async function saveCredentials(credentials) {
  await fs.mkdir(path.dirname(credentialsPath), { recursive: true });
  const temporary = credentialsPath + '.tmp';
  await fs.writeFile(temporary, JSON.stringify(credentials, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  await fs.rename(temporary, credentialsPath);
}

async function appRequest(pathname, token, body) {
  const response = await fetch(apiUrl.origin + pathname, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.message || 'Local MidHealth API returned HTTP ' + response.status + '.');
  return payload.data;
}

async function main() {
  assertLocalUrl(apiUrl, '4180', 'MidHealth API');
  assertLocalUrl(authUrl, '9099', 'Firebase Auth Emulator');
  const { db } = getLocalDatabase();
  const date = localDate();
  const startMinutes = Math.max(9 * 60, Math.ceil((localMinuteOfDay() + 90) / 30) * 30);
  if (startMinutes + 5 * 30 >= 17 * 60) throw new Error('There is not enough clinic time left today for six local appointments.');

  const [specialtiesResult, batchResult, patientCredentialsText] = await Promise.all([
    db.from('clinic_specialties').select('id,name,slug,is_active,clinic_owned')
      .eq('is_active', true).eq('clinic_owned', true),
    db.from('demo_data_batches').select('id,batch_key,source,environment,status,manifest')
      .eq('batch_key', batchKey).maybeSingle(),
    fs.readFile(patientCredentialsPath, 'utf8'),
  ]);
  if (specialtiesResult.error || batchResult.error) throw specialtiesResult.error || batchResult.error;
  const specialties = specialtiesResult.data || [];
  if (specialties.length !== 7) throw new Error('Expected exactly seven active clinic-owned local specialties.');
  for (const slug of Object.keys(specialtyRoster)) {
    if (!specialties.some(specialty => specialty.slug === slug)) throw new Error('Missing local specialty ' + slug + '.');
  }

  const patientCredentials = JSON.parse(patientCredentialsText);
  if (!patientCredentials.batchId || !patientCredentials.accounts) throw new Error('Existing local patient credentials are incomplete.');
  const patientBatch = await db.from('demo_data_batches').select('id,batch_key,source,environment,status')
    .eq('id', patientCredentials.batchId).single();
  if (patientBatch.error) throw patientBatch.error;
  if (patientBatch.data.source !== 'synthetic' || patientBatch.data.environment !== 'local' || patientBatch.data.status !== 'active') {
    throw new Error('Patient accounts are not from an active local synthetic batch.');
  }

  let batch = batchResult.data;
  if (batch && (batch.source !== 'synthetic' || batch.environment !== 'local' || batch.status !== 'active')) {
    throw new Error('The multi-specialty batch key belongs to a non-local or non-synthetic batch.');
  }
  if (!batch) {
    const created = await db.from('demo_data_batches').insert({
      batch_key: batchKey, source: 'synthetic', environment: 'local', status: 'active',
      purpose: 'Local academic-project specialty workspaces and appointment records.',
      manifest: { workflowDataSource: 'synthetic-local', specialtyCount: 6, doctorAccounts: 0, headAccounts: 0, appointments: 0 },
    }).select('id,batch_key,source,environment,status,manifest').single();
    if (created.error) throw created.error;
    batch = created.data;
  }

  let credentials = { environment: 'LOCAL ONLY - Firebase Auth Emulator', batchKey, batchId: batch.id, accounts: {} };
  try {
    const saved = JSON.parse(await fs.readFile(credentialsPath, 'utf8'));
    if (saved.batchId !== batch.id || saved.batchKey !== batchKey) throw new Error('Credentials belong to another batch.');
    credentials = saved;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const doctorProfiles = [];
  const accounts = [];
  for (const [slug, roster] of Object.entries(specialtyRoster)) {
    const specialty = specialties.find(row => row.slug === slug);
    for (const [roleKey, role] of [['doctor', 'doctor'], ['head', 'head']]) {
      const person = roster[roleKey];
      const id = doctorId(person.id);
      doctorProfiles.push({
        id, slug: person.slug, full_name: person.name, initials: person.initials, title: 'BS.',
        specialty_id: specialty.id, workplace_text: 'MidHealth · ' + specialty.name + ' · local',
        years_experience: roleKey === 'head' ? 12 : 7, consultation_fee: 0,
        intro: 'Hồ sơ tổng hợp dùng cho đồ án local.',
        is_active: true, homepage_featured: false, homepage_order: 200 + person.id,
        is_demo: true, clinic_owned: true,
        notice: 'Hồ sơ tổng hợp trong môi trường local, phục vụ đồ án.',
        clinical_workflow_notes: 'Dữ liệu tổng hợp cho quy trình làm việc của ' + specialty.name + '.',
      });
      accounts.push({ email: person.email, name: person.name, role, specialty: specialty.name, doctorId: id });
    }
  }

  const [existingDoctors, existingUsers] = await Promise.all([
    db.from('doctors').select('id,slug,full_name,specialty_id,is_demo,clinic_owned,is_active')
      .in('id', doctorProfiles.map(row => row.id)),
    db.from('app_users').select('id,email,role,doctor_id,status')
      .in('email', accounts.map(account => account.email)),
  ]);
  if (existingDoctors.error || existingUsers.error) throw existingDoctors.error || existingUsers.error;
  const doctorsById = new Map((existingDoctors.data || []).map(row => [row.id, row]));
  const usersByEmail = new Map((existingUsers.data || []).map(row => [row.email.toLowerCase(), row]));
  for (const desired of doctorProfiles) {
    const existing = doctorsById.get(desired.id);
    if (existing && (existing.slug !== desired.slug || existing.full_name !== desired.full_name
      || existing.specialty_id !== desired.specialty_id || !existing.is_demo || !existing.clinic_owned)) {
      throw new Error('A deterministic local doctor ID belongs to a different record; no account was changed.');
    }
  }
  for (const account of accounts) {
    const existing = usersByEmail.get(account.email.toLowerCase());
    if (existing && (existing.role !== account.role || existing.doctor_id !== account.doctorId || existing.status !== 'active')) {
      throw new Error('Local email ' + account.email + ' is linked to a different role or doctor.');
    }
    const linkedDoctor = (existingUsers.data || []).find(row => row.doctor_id === account.doctorId);
    if (linkedDoctor && linkedDoctor.email.toLowerCase() !== account.email.toLowerCase()) {
      throw new Error('Doctor profile already belongs to a different account.');
    }
  }

  for (const doctor of doctorProfiles) {
    if (!doctorsById.has(doctor.id)) {
      const inserted = await db.from('doctors').insert(doctor);
      if (inserted.error) throw inserted.error;
    }
  }
  for (const account of accounts) {
    const login = await ensureLocalLogin(account, credentials);
    const existing = usersByEmail.get(account.email.toLowerCase());
    if (!existing) {
      const inserted = await db.from('app_users').insert({
        firebase_uid: login.uid, email: account.email, full_name: account.name, role: account.role,
        status: 'active', auth_provider: 'password', email_verified: true,
        doctor_id: account.doctorId, demo_data_batch_id: batch.id,
      });
      if (inserted.error) throw inserted.error;
    }
    credentials.accounts[account.email] = {
      password: login.password, fullName: account.name, role: account.role, specialty: account.specialty,
    };
    await saveCredentials(credentials);
  }

  const patientUsers = await db.from('app_users').select('id,email,firebase_uid')
    .eq('demo_data_batch_id', patientBatch.data.id).eq('role', 'patient');
  if (patientUsers.error) throw patientUsers.error;
  const patientUserIds = (patientUsers.data || []).map(row => row.id);
  const personalProfiles = await db.from('patient_profiles')
    .select('id,app_user_id,email,full_name,phone,date_of_birth,gender,address,province')
    .in('app_user_id', patientUserIds);
  if (personalProfiles.error) throw personalProfiles.error;
  const personalById = new Map((personalProfiles.data || []).map(row => [row.id, row]));
  const medicalProfiles = await db.from('patient_medical_profiles')
    .select('id,owner_profile_id,full_name,phone,date_of_birth,gender,email,address,province,is_primary')
    .eq('demo_data_batch_id', patientBatch.data.id).eq('is_primary', true);
  if (medicalProfiles.error) throw medicalProfiles.error;
  const existingToday = await db.from('appointments').select('patient_medical_profile_id')
    .eq('appointment_date', date).not('patient_medical_profile_id', 'is', null);
  if (existingToday.error) throw existingToday.error;
  const alreadyBooked = new Set((existingToday.data || []).map(row => row.patient_medical_profile_id));
  const candidatePatients = (medicalProfiles.data || [])
    .filter(profile => personalById.has(profile.owner_profile_id) && !alreadyBooked.has(profile.id))
    .map(profile => {
      const personal = personalById.get(profile.owner_profile_id);
      return { profile, personal, email: personal.email };
    })
    .filter(row => patientCredentials.accounts[row.email]?.password);
  if (candidatePatients.length < 6) throw new Error('Not enough unbooked local patient profiles for six appointments.');

  const existingAppointments = await db.from('appointments').select('id,doctor_id,demo_data_batch_id')
    .eq('demo_data_batch_id', batch.id);
  if (existingAppointments.error) throw existingAppointments.error;
  const appointmentsByDoctor = new Map((existingAppointments.data || []).map(row => [row.doctor_id, row]));
  const nowMinutes = localMinuteOfDay();
  const slotStart = Math.max(9 * 60, Math.ceil((nowMinutes + 90) / 30) * 30);
  const schedule = [];
  let patientIndex = 0;
  const appointmentIds = [];

  for (const [index, [slug, roster]] of Object.entries(specialtyRoster).entries()) {
    const specialty = specialties.find(row => row.slug === slug);
    const doctor = doctorProfiles.find(row => row.slug === roster.doctor.slug);
    let appointment = appointmentsByDoctor.get(doctor.id);
    const start = timeText(slotStart + index * 30);
    const end = timeText(slotStart + index * 30 + 30);
    let slot = await db.from('appointment_slots').select('id,doctor_id,specialty_id,slot_date,start_time,end_time,capacity,booked_count,demo_data_batch_id')
      .eq('doctor_id', doctor.id).eq('slot_date', date).eq('start_time', start + ':00').maybeSingle();
    if (slot.error) throw slot.error;
    if (!slot.data) {
      const insertedSlot = await db.from('appointment_slots').insert({
        doctor_id: doctor.id, specialty_id: specialty.id, slot_date: date,
        start_time: start + ':00', end_time: end + ':00', capacity: 1, booked_count: 0,
        is_active: true, demo_data_batch_id: batch.id,
      }).select('id,doctor_id,specialty_id,slot_date,start_time,end_time,capacity,booked_count,demo_data_batch_id').single();
      if (insertedSlot.error) throw insertedSlot.error;
      slot = { data: insertedSlot.data };
    }
    schedule.push(slot.data);
    if (appointment) {
      appointmentIds.push(appointment.id);
      continue;
    }

    const person = candidatePatients[patientIndex++];
    const patientCredential = patientCredentials.accounts[person.email];
    const patientIdentity = await authRequest('accounts:signInWithPassword', {
      email: person.email, password: patientCredential.password, returnSecureToken: true,
    });
    const profile = person.profile;
    const personal = person.personal;
    const patientProfile = {
      id: profile.id, fullName: profile.full_name, name: profile.full_name, phone: profile.phone,
      birthDate: profile.date_of_birth, gender: profile.gender, email: profile.email,
      address: profile.address, province: profile.province,
    };
    const appointmentResult = await appRequest('/api/appointments', patientIdentity.idToken, {
      type: 'doctor', doctorId: doctor.id, doctor_id: doctor.id,
      doctorName: doctor.full_name, doctorShortName: doctor.full_name,
      appointmentSlotId: slot.data.id, appointment_slot_id: slot.data.id,
      appointmentDate: date, dateValue: date, appointmentTime: start + '-' + end, time: start + '-' + end,
      startTime: start, endTime: end, department: specialty.name, specialty: specialty.name,
      patient_id: profile.id, patientName: profile.full_name,
      birthDate: profile.date_of_birth, gender: profile.gender, phone: profile.phone,
      reason: roster.reason, patientProfile, demoDataBatchId: batch.id,
    });
    if (!appointmentResult?.id || appointmentResult.doctorId !== doctor.id) {
      throw new Error('Booking API did not return the expected local appointment for ' + specialty.name + '.');
    }
    appointment = appointmentResult;
    appointmentIds.push(appointment.id);
  }

  if (appointmentIds.length) {
    for (const table of ['queue_tickets', 'clinic_notifications']) {
      const tagged = await db.from(table).update({ demo_data_batch_id: batch.id }).in('appointment_id', appointmentIds);
      if (tagged.error) throw tagged.error;
    }
    const taggedEvents = await db.from('admin_events').update({ demo_data_batch_id: batch.id }).in('entity_id', appointmentIds);
    if (taggedEvents.error) throw taggedEvents.error;
  }

  const [doctorCount, headCount, appointmentCount, slotCount] = await Promise.all([
    db.from('app_users').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id).eq('role', 'doctor'),
    db.from('app_users').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id).eq('role', 'head'),
    db.from('appointments').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    db.from('appointment_slots').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
  ]);
  for (const result of [doctorCount, headCount, appointmentCount, slotCount]) if (result.error) throw result.error;
  const manifest = {
    ...(batch.manifest || {}), workflowDataSource: 'synthetic-local',
    specialtyCount: Object.keys(specialtyRoster).length, doctorAccounts: doctorCount.count || 0,
    headAccounts: headCount.count || 0, appointments: appointmentCount.count || 0,
    slots: slotCount.count || 0, appointmentDate: date, firstSlotStart: timeText(slotStart),
    financialRecordsCreated: 0, verifiedAt: new Date().toISOString(),
  };
  const updated = await db.from('demo_data_batches').update({ manifest }).eq('id', batch.id);
  if (updated.error) throw updated.error;
  await saveCredentials(credentials);
  console.log(JSON.stringify({
    target: 'isolated local Supabase and Firebase Auth Emulator',
    batchKey, specialties: Object.keys(specialtyRoster).length,
    doctorAccounts: doctorCount.count, headAccounts: headCount.count,
    appointments: appointmentCount.count, appointmentDate: date,
    appointmentTimes: schedule.map(slot => slot.start_time.slice(0, 5)),
    financialRecordsCreated: 0,
    credentialsPath: path.relative(root, credentialsPath),
  }, null, 2));
}

main().catch(error => {
  console.error('Local multi-specialty seed failed: ' + error.message);
  process.exitCode = 1;
});
