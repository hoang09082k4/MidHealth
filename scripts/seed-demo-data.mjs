import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.MIDHEALTH_DEMO_LOCAL ||= '1';
const artifactDirectory = path.join(root, 'artifacts', 'demo-data');
const apiKey = 'midhealth-local-demo-api-key';
const firebaseUrl = process.env.MIDHEALTH_DEMO_FIREBASE_URL || 'http://127.0.0.1:9099';
const { values: options } = parseArgs({ options: {
  batch: { type: 'string' }, count: { type: 'string', default: '5' },
  offset: { type: 'string', default: '0' }, 'dry-run': { type: 'boolean' },
} });
const clinicDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short' }).format(new Date());
const batchKey = options.batch || process.env.MIDHEALTH_DEMO_BATCH_KEY || `midhealth-demo-${clinicDate}`;
if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(batchKey)) throw new Error('Use a batch key of up to 63 lowercase letters, digits, and hyphens.');
const credentialsPath = path.join(artifactDirectory, options.batch ? `${batchKey}.credentials.json` : 'credentials.json');
const count = readInteger(options.count, 1, 100, '--count');
const offset = readInteger(options.offset, 0, 9999 - count, '--offset');

function readInteger(input, minimum, maximum, label) {
  const value = Number(input);
  if (!/^\d+$/.test(input) || !Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${label} must be an integer from ${minimum} to ${maximum}.`);
  }
  return value;
}

function assertLocalUrl(value, label) {
  const url = new URL(value);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error(`${label} must point to loopback; no cloud host is allowed.`);
  return url;
}

async function command(args) {
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'supabase-cli.mjs'), ...args], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30_000,
    env: { ...process.env, SUPABASE_TELEMETRY_DISABLED: '1' },
  });
  if (result.error || result.status !== 0) throw new Error('Could not read the local Supabase status. Run npm run demo:init first.');
  return result.stdout;
}

async function localDatabase() {
  if (process.env.MIDHEALTH_DEMO_LOCAL !== '1') throw new Error('Set MIDHEALTH_DEMO_LOCAL=1 through npm run demo:seed; this guard prevents accidental cloud writes.');
  const statusText = await command(['status', '--output', 'json']);
  const status = JSON.parse(statusText);
  const url = assertLocalUrl(status.API_URL || '', 'Supabase API');
  if (url.port !== '54321' || !status.SERVICE_ROLE_KEY) throw new Error('Expected the unlinked local MidHealth Supabase project on port 54321.');
  assertLocalUrl(firebaseUrl, 'Firebase Auth Emulator');
  if (new URL(firebaseUrl).port !== '9099') throw new Error('Firebase Auth must use the isolated emulator on port 9099.');
  return createClient(url.origin, status.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
}

function randomPassword() {
  return `${crypto.randomBytes(24).toString('base64url')}Aa1!`;
}

async function authRequest(endpoint, body) {
  const response = await fetch(`${firebaseUrl}/identitytoolkit.googleapis.com/v1/${endpoint}?key=${apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error?.message || `Firebase emulator returned ${response.status}.`);
  return result;
}

async function provisionLogin(email, fullName, credentials) {
  let password = credentials.accounts[email]?.password;
  if (!password) {
    password = randomPassword();
    credentials.accounts[email] = { password, fullName };
    await saveCredentials(credentials);
  }

  let account;
  try {
    account = await authRequest('accounts:signUp', { email, password, displayName: fullName, returnSecureToken: true });
  } catch (error) {
    if (!String(error.message).includes('EMAIL_EXISTS')) throw error;
    account = await authRequest('accounts:signInWithPassword', { email, password, returnSecureToken: true });
  }

  if (!account.localId || !account.idToken) throw new Error(`Firebase emulator did not create a login for ${email}.`);
  const verified = await authRequest('accounts:update', { idToken: account.idToken, emailVerified: true, returnSecureToken: true });
  const signedIn = await authRequest('accounts:signInWithPassword', { email, password, returnSecureToken: true });
  if (signedIn.localId !== account.localId || signedIn.localId !== verified.localId) {
    throw new Error(`Login verification returned a different account for ${email}.`);
  }
  return { uid: signedIn.localId, password };
}

async function saveCredentials(credentials) {
  await fs.mkdir(artifactDirectory, { recursive: true });
  const temporaryPath = `${credentialsPath}.tmp`;
  await fs.writeFile(temporaryPath, `${JSON.stringify(credentials, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await fs.rename(temporaryPath, credentialsPath);
}

async function readCredentials() {
  try {
    return JSON.parse(await fs.readFile(credentialsPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { batchKey, accounts: {} };
  }
}

function patient(index) {
  const male = index % 2 === 0;
  const families = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Huỳnh', 'Phan', 'Vũ', 'Võ', 'Đặng'];
  const maleMiddle = ['Văn', 'Hữu', 'Minh', 'Quang', 'Quốc', 'Anh', 'Đức', 'Hoàng', 'Gia', 'Trọng'];
  const femaleMiddle = ['Thị', 'Ngọc', 'Thu', 'Thanh', 'Bảo', 'Minh', 'Khánh', 'Phương', 'Mỹ', 'Diệu'];
  const maleGiven = ['An', 'Bình', 'Dũng', 'Hải', 'Khang', 'Long', 'Nam', 'Phúc', 'Quân', 'Tùng'];
  const femaleGiven = ['Anh', 'Chi', 'Giang', 'Hà', 'Hạnh', 'Lan', 'Linh', 'Mai', 'Ngân', 'Trang'];
  const givenIndex = Math.floor(index / 2) % 10;
  const middleIndex = Math.floor(index / 10) % 10;
  const familyIndex = index % 10;
  const fullName = `${families[familyIndex]} ${male ? maleMiddle[middleIndex] : femaleMiddle[middleIndex]} ${male ? maleGiven[givenIndex] : femaleGiven[givenIndex]}`;
  const year = 1950 + ((index * 7) % 59);
  const month = (index * 5) % 12;
  const day = 1 + ((index * 11) % 27);
  const dateOfBirth = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const phone = `099${String(1_000_000 + index + 1).padStart(7, '0')}`;
  const histories = [
    'Chưa ghi nhận bệnh mạn tính; người bệnh khai báo sức khỏe ổn định trong lần cập nhật hồ sơ.',
    'Tiền sử viêm mũi dị ứng theo mùa; đã theo dõi tại cơ sở y tế trước đây.',
    'Tiền sử tăng huyết áp được người bệnh khai báo; hồ sơ demo chưa có số đo xác minh.',
    'Từng điều trị viêm dạ dày; người bệnh đang theo dõi triệu chứng định kỳ.',
    'Tiền sử rối loạn giấc ngủ thoáng qua; chưa ghi nhận can thiệp gần đây.',
    'Có tiền sử hen phế quản do người bệnh khai báo; thông tin phục vụ kiểm thử hồ sơ.',
    'Từng bị đau nửa đầu; triệu chứng xuất hiện không thường xuyên theo mô tả giả lập.',
    'Tiền sử dị ứng da nhẹ; chưa ghi nhận phản ứng nghiêm trọng trong dữ liệu demo.',
    'Đang theo dõi rối loạn mỡ máu trong kịch bản hồ sơ tổng hợp.',
    'Chưa có thông tin bệnh sử bổ sung; người bệnh được nhắc cập nhật khi có thay đổi.',
  ];
  const allergies = [
    'Chưa ghi nhận dị ứng theo thông tin người bệnh khai báo.',
    'Dị ứng phấn hoa theo mùa; chưa ghi nhận phản ứng thuốc.',
    'Dị ứng tôm trong kịch bản hồ sơ tổng hợp.',
    'Chưa rõ tác nhân gây dị ứng; cần xác minh khi tiếp nhận khám.',
    'Không ghi nhận dị ứng đã biết trong hồ sơ giả lập.',
  ];
  const bloodGroups = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
  const regions = ['Đông Nam Bộ', 'Đồng bằng sông Hồng', 'Bắc Trung Bộ', 'Duyên hải miền Trung', 'Đồng bằng sông Cửu Long'];
  return {
    index, fullName, gender: male ? 'male' : 'female', dateOfBirth, phone,
    email: `patient${String(index + 1).padStart(3, '0')}@midhealth.test`,
    address: `Số ${10 + (index % 80)}, đường Demo ${1 + (index % 12)}, khu dân cư mô phỏng ${String(1 + (index % 20)).padStart(2, '0')}`,
    province: regions[index % regions.length],
    medicalHistory: histories[index % histories.length],
    allergies: allergies[index % allergies.length],
    bloodGroup: index % 3 === 0 ? bloodGroups[index % bloodGroups.length] : null,
    occupation: ['Nhân viên văn phòng', 'Giáo viên', 'Kỹ thuật viên', 'Kinh doanh tự do', 'Nội trợ', 'Hưu trí'][index % 6],
  };
}

async function ensureNoConflicts(database, names, batchId) {
  const emails = names.map(item => item.email);
  const existing = await database.from('app_users').select('email,demo_data_batch_id').in('email', emails);
  if (existing.error) throw new Error(`Could not check account conflicts: ${existing.error.message}`);
  const conflict = (existing.data || []).find(row => row.demo_data_batch_id !== batchId);
  if (conflict) throw new Error(`Account ${conflict.email} already exists outside this synthetic batch; no record was changed.`);
}

async function main() {
  const people = Array.from({ length: count }, (_, index) => patient(offset + index));
  if (options['dry-run']) {
    console.log(JSON.stringify({ batchKey, count, offset, firstEmail: people[0].email, lastEmail: people.at(-1).email,
      target: 'Supabase local and Firebase Auth Emulator', credentialsPath: path.relative(root, credentialsPath) }, null, 2));
    return;
  }
  const database = await localDatabase();
  const schemaCheck = await database.from('demo_data_batches').select('id').limit(0);
  if (schemaCheck.error) throw new Error('The local demo schema is not initialized. Run npm run demo:init first.');

  const existingBatch = await database.from('demo_data_batches').select('*').eq('batch_key', batchKey).maybeSingle();
  if (existingBatch.error) throw new Error(existingBatch.error.message);
  if (existingBatch.data?.status === 'rolled_back') throw new Error('This batch was rolled back. Choose a new MIDHEALTH_DEMO_BATCH_KEY before reseeding.');
  if (existingBatch.data?.manifest?.patientOffset != null && existingBatch.data.manifest.patientOffset !== offset) {
    throw new Error('Use the original --offset to resume a batch. Use a new batch key for a different patient range.');
  }

  const credentials = await readCredentials();
  if (credentials.batchKey !== batchKey || (credentials.batchId && credentials.batchId !== existingBatch.data?.id)) {
    throw new Error('Local credentials belong to a different batch. Select a separate --batch key.');
  }
  await ensureNoConflicts(database, people, existingBatch.data?.id);
  const authHealth = await fetch(`${firebaseUrl}/emulator/v1/projects/demo-midhealth/config`, { signal: AbortSignal.timeout(8000) });
  if (!authHealth.ok) throw new Error('Could not verify the local Firebase Auth Emulator project.');

  let batch = existingBatch.data;
  if (!batch) {
    const created = await database.from('demo_data_batches').insert({
      batch_key: batchKey, source: 'synthetic', environment: 'local',
      purpose: 'Synthetic patient login accounts and histories for isolated local MidHealth testing and demonstration.',
      manifest: { patientOffset: offset, requestedPatients: count, patientProfiles: 0, medicalProfiles: 0, appointments: 0, completedEncounters: 0 },
    }).select('*').single();
    if (created.error) throw new Error(created.error.message);
    batch = created.data;
  }

  credentials.batchKey = batchKey;
  credentials.batchId = batch.id;

  const accounts = people.map(item => ({ email: item.email, fullName: item.fullName, role: 'patient' }));
  const authUsers = new Map();
  for (const account of accounts) {
    const login = await provisionLogin(account.email, account.fullName, credentials);
    authUsers.set(account.email, login);
  }
  await saveCredentials(credentials);

  const currentUsers = await database.from('app_users').select('id,email,firebase_uid,demo_data_batch_id')
    .eq('demo_data_batch_id', batch.id);
  if (currentUsers.error) throw new Error(currentUsers.error.message);
  const knownUsers = new Map((currentUsers.data || []).map(row => [row.email.toLowerCase(), row]));
  for (const [email, login] of authUsers) {
    if (knownUsers.has(email) && knownUsers.get(email).firebase_uid !== login.uid) {
      throw new Error(`Firebase UID differs from the existing local account for ${email}.`);
    }
  }
  const insertUsers = accounts.filter(account => !knownUsers.has(account.email.toLowerCase())).map(account => ({
    firebase_uid: authUsers.get(account.email).uid,
    email: account.email,
    full_name: account.fullName,
    role: account.role,
    status: 'active',
    auth_provider: 'password',
    email_verified: true,
    demo_data_batch_id: batch.id,
  }));
  if (insertUsers.length) {
    const inserted = await database.from('app_users').insert(insertUsers).select('id,email,firebase_uid');
    if (inserted.error) throw new Error(`Could not add demo login records: ${inserted.error.message}`);
    for (const row of inserted.data || []) knownUsers.set(row.email.toLowerCase(), row);
  }

  const userIds = people.map(item => knownUsers.get(item.email.toLowerCase())?.id).filter(Boolean);
  const existingProfiles = await database.from('patient_profiles').select('id,app_user_id,demo_data_batch_id')
    .in('app_user_id', userIds);
  if (existingProfiles.error) throw new Error(existingProfiles.error.message);
  const profilesByOwner = new Map((existingProfiles.data || []).map(row => [row.app_user_id, row]));
  const profileRows = people.filter(item => !profilesByOwner.has(knownUsers.get(item.email.toLowerCase()).id)).map(item => ({
    firebase_uid: authUsers.get(item.email).uid,
    app_user_id: knownUsers.get(item.email.toLowerCase()).id,
    email: item.email, full_name: item.fullName, phone: item.phone,
    date_of_birth: item.dateOfBirth, gender: item.gender,
    province: item.province, address: item.address,
    occupation: item.occupation, role: 'patient', status: 'active', email_verified: true,
    demo_data_batch_id: batch.id,
  }));
  if (profileRows.length) {
    const inserted = await database.from('patient_profiles').insert(profileRows).select('id,app_user_id');
    if (inserted.error) throw new Error(`Could not create demo patient profiles: ${inserted.error.message}`);
    for (const row of inserted.data || []) profilesByOwner.set(row.app_user_id, row);
  }

  const profileIds = people.map(item => profilesByOwner.get(knownUsers.get(item.email.toLowerCase()).id)?.id).filter(Boolean);
  const existingMedical = await database.from('patient_medical_profiles').select('id,owner_profile_id,demo_data_batch_id')
    .in('owner_profile_id', profileIds).eq('is_primary', true);
  if (existingMedical.error) throw new Error(existingMedical.error.message);
  const medicalByOwner = new Set((existingMedical.data || []).map(row => row.owner_profile_id));
  const medicalRows = people.filter(item => {
    const profileId = profilesByOwner.get(knownUsers.get(item.email.toLowerCase()).id)?.id;
    return profileId && !medicalByOwner.has(profileId);
  }).map(item => {
    const profileId = profilesByOwner.get(knownUsers.get(item.email.toLowerCase()).id).id;
    return {
      owner_profile_id: profileId, relationship: 'Bản thân', full_name: item.fullName,
      phone: item.phone, date_of_birth: item.dateOfBirth, gender: item.gender,
      email: item.email, province: item.province, address: item.address,
      occupation: item.occupation, is_primary: true, medical_history: item.medicalHistory,
      blood_group: item.bloodGroup, allergies: item.allergies, demo_data_batch_id: batch.id,
    };
  });
  if (medicalRows.length) {
    const inserted = await database.from('patient_medical_profiles').insert(medicalRows);
    if (inserted.error) throw new Error(`Could not create demo medical profiles: ${inserted.error.message}`);
  }

  const activeDoctors = await database.from('doctors').select('id', { count: 'exact', head: true })
    .eq('is_active', true).eq('clinic_owned', true);
  if (activeDoctors.error) throw new Error(activeDoctors.error.message);
  const finalCounts = await Promise.all([
    database.from('app_users').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id).eq('role', 'patient'),
    database.from('patient_profiles').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    database.from('patient_medical_profiles').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    database.from('appointments').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    database.from('clinical_encounters').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id).eq('status', 'completed'),
  ]);
  const counts = finalCounts.map(result => {
    if (result.error) throw new Error(result.error.message);
    return result.count || 0;
  });
  const manifest = {
    ...batch.manifest,
    patientOffset: offset,
    requestedPatients: Math.max(count, Number(batch.manifest?.requestedPatients) || 0),
    patientAccounts: counts[0],
    supportAccounts: batch.manifest?.supportAccounts || 0,
    adminAccountEmail: 'mid@admin.midhealth.local',
    patientProfiles: counts[1],
    medicalProfiles: counts[2],
    appointments: counts[3],
    completedEncounters: counts[4],
    targetAppointments: '150-200',
    targetCompletedEncounters: '40-60',
    doctorInventoryCount: activeDoctors.count || 0,
    verifiedAt: new Date().toISOString(),
  };
  const updatedBatch = await database.from('demo_data_batches').update({ manifest }).eq('id', batch.id).select('batch_key').single();
  if (updatedBatch.error) throw new Error(updatedBatch.error.message);

  await saveCredentials(credentials);
  console.log(`Synthetic batch ${updatedBatch.data.batch_key} is active in the local database.`);
  console.log(`Patient accounts: ${manifest.patientAccounts}; personal profiles: ${manifest.patientProfiles}; medical profiles: ${manifest.medicalProfiles}.`);
  console.log(`Appointments: ${manifest.appointments}; completed encounters: ${manifest.completedEncounters}.`);
  console.log(`Login list saved to ${path.relative(root, credentialsPath)}; this file contains local demo passwords and is git-ignored.`);
  console.log('Reuse the same batch key and offset to resume without creating duplicate accounts.');
}

main().catch(error => {
  console.error(`Local demo seed failed: ${error.message}`);
  process.exitCode = 1;
});
