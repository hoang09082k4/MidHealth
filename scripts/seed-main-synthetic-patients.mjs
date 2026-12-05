import { createClient } from '@supabase/supabase-js';
import { applicationDefault, cert, deleteApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { config } from '../backend/src/config.js';

const projectId = 'midhealth-1c1b9';
const supabaseHost = 'rjlllkjcnjipzcvdsqpr.supabase.co';
const batchKey = 'midhealth-main-patient-profiles-2026-12';
const password = process.env.MIDHEALTH_SYNTHETIC_PATIENT_PASSWORD || '';

if (process.env.MIDHEALTH_ALLOW_HOSTED_SYNTHETIC_WRITE !== projectId) {
  throw new Error(`Hosted write requires MIDHEALTH_ALLOW_HOSTED_SYNTHETIC_WRITE=${projectId}.`);
}
if (config.firebaseProjectId !== projectId || config.firebaseAuthEmulatorHost) {
  throw new Error('Firebase target is not the expected hosted MidHealth project.');
}
if (!config.supabaseUrl || new URL(config.supabaseUrl).host !== supabaseHost || !config.supabaseServiceRoleKey) {
  throw new Error('Supabase target is not the expected hosted MidHealth project.');
}
if (password.length < 6 || password.length > 128) {
  throw new Error('Firebase patient password must be between 6 and 128 characters.');
}
if (password.length < 8) {
  console.warn('The requested shared patient password is below the app admin workflow minimum of 8 characters.');
}

const patients = [
  { name: 'Nguyễn Minh Khang', handle: 'khangnm2001', dob: '2001-03-15', gender: 'male', phone: '090xxx0101', address: 'Hải Châu, Đà Nẵng', district: 'Hải Châu', occupation: 'Kỹ sư phần mềm', marital: 'Độc thân', blood: 'O+', height: 172, weight: 68, bmi: '23.0', history: 'Viêm mũi dị ứng', allergies: 'Bụi nhà', medicines: 'Không', guardian: { name: 'Nguyễn Văn Quang', relationship: 'Cha', phone: '090xxx0201' } },
  { name: 'Trần Thị Ngọc Anh', handle: 'anhttn2003', dob: '2003-07-22', gender: 'female', phone: '091xxx0102', address: 'Thanh Khê, Đà Nẵng', district: 'Thanh Khê', occupation: 'Sinh viên', marital: 'Độc thân', blood: 'A+', height: 158, weight: 49, bmi: '19.6', history: 'Chưa ghi nhận', allergies: 'Không ghi nhận', medicines: 'Không', guardian: { name: 'Phạm Thị Hương', relationship: 'Mẹ', phone: '091xxx0202' } },
  { name: 'Lê Hoàng Phúc', handle: 'phuclh1998', dob: '1998-11-09', gender: 'male', phone: '093xxx0103', address: 'Sơn Trà, Đà Nẵng', district: 'Sơn Trà', occupation: 'Kỹ sư xây dựng', marital: 'Đã kết hôn', blood: 'B+', height: 175, weight: 76, bmi: '24.8', history: 'Viêm dạ dày', allergies: 'Không ghi nhận', medicines: 'Không', guardian: { name: 'Nguyễn Thị Thảo', relationship: 'Vợ', phone: '093xxx0203' } },
  { name: 'Phạm Ngọc Bảo Trâm', handle: 'trampnb2002', dob: '2002-05-18', gender: 'female', phone: '096xxx0104', address: 'Ngũ Hành Sơn, Đà Nẵng', district: 'Ngũ Hành Sơn', occupation: 'Nhân viên marketing', marital: 'Độc thân', blood: 'O+', height: 162, weight: 53, bmi: '20.2', history: 'Viêm da cơ địa', allergies: 'Hải sản', medicines: 'Không', guardian: { name: 'Phạm Văn Bình', relationship: 'Cha', phone: '096xxx0204' } },
  { name: 'Võ Đức Thành', handle: 'thanhvd1995', dob: '1995-09-27', gender: 'male', phone: '097xxx0105', address: 'Liên Chiểu, Đà Nẵng', district: 'Liên Chiểu', occupation: 'Nhân viên ngân hàng', marital: 'Đã kết hôn', blood: 'AB+', height: 170, weight: 79, bmi: '27.3', history: 'Rối loạn lipid máu', allergies: 'Không ghi nhận', medicines: 'Atorvastatin', guardian: { name: 'Trần Ngọc Hân', relationship: 'Vợ', phone: '097xxx0205' } },
  { name: 'Huỳnh Thị Thu Hà', handle: 'hahtt1997', dob: '1997-04-12', gender: 'female', phone: '098xxx0106', address: 'Cẩm Lệ, Đà Nẵng', district: 'Cẩm Lệ', occupation: 'Giáo viên', marital: 'Đã kết hôn', blood: 'A+', height: 155, weight: 54, bmi: '22.5', history: 'Đau nửa đầu', allergies: 'Penicillin', medicines: 'Không', guardian: { name: 'Nguyễn Hoàng Nam', relationship: 'Chồng', phone: '098xxx0206' } },
  { name: 'Đặng Quốc Huy', handle: 'huydq2000', dob: '2000-08-06', gender: 'male', phone: '032xxx0107', address: 'Hải Châu, Đà Nẵng', district: 'Hải Châu', occupation: 'Thiết kế đồ họa', marital: 'Độc thân', blood: 'O+', height: 178, weight: 70, bmi: '22.1', history: 'Chưa ghi nhận', allergies: 'Phấn hoa', medicines: 'Không', guardian: { name: 'Đặng Văn Sơn', relationship: 'Cha', phone: '032xxx0207' } },
  { name: 'Bùi Khánh Linh', handle: 'linhbk2004', dob: '2004-12-25', gender: 'female', phone: '033xxx0108', address: 'Hội An, Đà Nẵng', district: 'Hội An', occupation: 'Sinh viên', marital: 'Độc thân', blood: 'B+', height: 160, weight: 47, bmi: '18.4', history: 'Thiếu máu thiếu sắt', allergies: 'Không ghi nhận', medicines: 'Viên bổ sung sắt', guardian: { name: 'Lê Thị Hạnh', relationship: 'Mẹ', phone: '033xxx0208' } },
  { name: 'Nguyễn Văn Hùng', handle: 'hungnv1978', dob: '1978-02-14', gender: 'male', phone: '034xxx0109', address: 'Hòa Vang, Đà Nẵng', district: 'Hòa Vang', occupation: 'Kinh doanh tự do', marital: 'Đã kết hôn', blood: 'O+', height: 168, weight: 82, bmi: '29.1', history: 'Tăng huyết áp, đái tháo đường type 2', allergies: 'Không ghi nhận', medicines: 'Amlodipine, Metformin', guardian: { name: 'Nguyễn Thị Lan', relationship: 'Vợ', phone: '034xxx0209' } },
  { name: 'Trần Thị Mỹ Duyên', handle: 'duyenttm1999', dob: '1999-06-30', gender: 'female', phone: '035xxx0110', address: 'Sơn Trà, Đà Nẵng', district: 'Sơn Trà', occupation: 'Nhân viên kế toán', marital: 'Độc thân', blood: 'A+', height: 159, weight: 52, bmi: '20.6', history: 'Viêm xoang', allergies: 'Bụi nhà', medicines: 'Không', guardian: { name: 'Trần Văn Minh', relationship: 'Cha', phone: '035xxx0210' } },
  { name: 'Phan Thanh Tùng', handle: 'tungpt1989', dob: '1989-10-19', gender: 'male', phone: '036xxx0111', address: 'Thanh Khê, Đà Nẵng', district: 'Thanh Khê', occupation: 'Kiến trúc sư', marital: 'Đã kết hôn', blood: 'B+', height: 174, weight: 75, bmi: '24.8', history: 'Thoát vị đĩa đệm thắt lưng', allergies: 'Không ghi nhận', medicines: 'Không', guardian: { name: 'Võ Thị Phương', relationship: 'Vợ', phone: '036xxx0211' } },
  { name: 'Lê Thị Thanh Mai', handle: 'mailtt1985', dob: '1985-03-08', gender: 'female', phone: '037xxx0112', address: 'Cẩm Lệ, Đà Nẵng', district: 'Cẩm Lệ', occupation: 'Nội trợ', marital: 'Đã kết hôn', blood: 'O+', height: 156, weight: 61, bmi: '25.1', history: 'Suy giáp', allergies: 'Không ghi nhận', medicines: 'Levothyroxine', guardian: { name: 'Hoàng Văn Long', relationship: 'Chồng', phone: '037xxx0212' } },
  { name: 'Đỗ Minh Quân', handle: 'quandm2005', dob: '2005-01-21', gender: 'male', phone: '038xxx0113', address: 'Liên Chiểu, Đà Nẵng', district: 'Liên Chiểu', occupation: 'Sinh viên', marital: 'Độc thân', blood: 'AB+', height: 180, weight: 65, bmi: '20.1', history: 'Cận thị', allergies: 'Không ghi nhận', medicines: 'Không', guardian: { name: 'Đỗ Thị Ngân', relationship: 'Chị gái', phone: '038xxx0213' } },
  { name: 'Hồ Ngọc Ánh Tuyết', handle: 'tuyethna1993', dob: '1993-07-17', gender: 'female', phone: '039xxx0114', address: 'Hải Châu, Đà Nẵng', district: 'Hải Châu', occupation: 'Nhân viên hành chính', marital: 'Đã kết hôn', blood: 'A+', height: 163, weight: 55, bmi: '20.7', history: 'Trào ngược dạ dày thực quản', allergies: 'Tôm', medicines: 'Không', guardian: { name: 'Lê Anh Dũng', relationship: 'Chồng', phone: '039xxx0214' } },
  { name: 'Nguyễn Đức Hải', handle: 'haind1968', dob: '1968-12-03', gender: 'male', phone: '070xxx0115', address: 'Điện Bàn, Đà Nẵng', district: 'Điện Bàn', occupation: 'Cán bộ nghỉ hưu', marital: 'Đã kết hôn', blood: 'O+', height: 165, weight: 67, bmi: '24.6', history: 'Tăng huyết áp', allergies: 'Không ghi nhận', medicines: 'Losartan', guardian: { name: 'Nguyễn Minh Hiếu', relationship: 'Con trai', phone: '070xxx0215' } },
  { name: 'Phạm Thị Kim Oanh', handle: 'oanhptk1975', dob: '1975-08-26', gender: 'female', phone: '076xxx0116', address: 'Ngũ Hành Sơn, Đà Nẵng', district: 'Ngũ Hành Sơn', occupation: 'Tiểu thương', marital: 'Đã kết hôn', blood: 'B+', height: 153, weight: 59, bmi: '25.2', history: 'Thoái hóa khớp gối', allergies: 'Không ghi nhận', medicines: 'Không', guardian: { name: 'Trần Quốc Dũng', relationship: 'Chồng', phone: '076xxx0216' } },
  { name: 'Trương Gia Bảo', handle: 'baotg2006', dob: '2006-06-11', gender: 'male', phone: '077xxx0117', address: 'Hòa Vang, Đà Nẵng', district: 'Hòa Vang', occupation: 'Sinh viên', marital: 'Độc thân', blood: 'O+', height: 176, weight: 62, bmi: '20.0', history: 'Hen phế quản', allergies: 'Lông động vật', medicines: 'Salbutamol dạng hít', guardian: { name: 'Trương Văn Hòa', relationship: 'Cha', phone: '077xxx0217' } },
  { name: 'Mai Thùy Dương', handle: 'duongmt2001', dob: '2001-09-29', gender: 'female', phone: '078xxx0118', address: 'Sơn Trà, Đà Nẵng', district: 'Sơn Trà', occupation: 'Nhân viên khách sạn', marital: 'Độc thân', blood: 'A+', height: 161, weight: 50, bmi: '19.3', history: 'Chưa ghi nhận', allergies: 'Mỹ phẩm có hương liệu', medicines: 'Không', guardian: { name: 'Mai Thị Nhung', relationship: 'Chị gái', phone: '078xxx0218' } },
  { name: 'Vũ Anh Tuấn', handle: 'tuanva1990', dob: '1990-05-04', gender: 'male', phone: '079xxx0119', address: 'Hải Châu, Đà Nẵng', district: 'Hải Châu', occupation: 'Quản lý kinh doanh', marital: 'Đã kết hôn', blood: 'B+', height: 173, weight: 85, bmi: '28.4', history: 'Gan nhiễm mỡ', allergies: 'Không ghi nhận', medicines: 'Không', guardian: { name: 'Phan Thị Huyền', relationship: 'Vợ', phone: '079xxx0219' } },
  { name: 'Lý Hoàng Yến', handle: 'yenlh1996', dob: '1996-11-16', gender: 'female', phone: '089xxx0120', address: 'Thanh Khê, Đà Nẵng', district: 'Thanh Khê', occupation: 'Nhân viên văn phòng', marital: 'Đã kết hôn', blood: 'AB+', height: 157, weight: 56, bmi: '22.7', history: 'Hội chứng ruột kích thích', allergies: 'Không ghi nhận', medicines: 'Không', guardian: { name: 'Nguyễn Quốc Đạt', relationship: 'Chồng', phone: '089xxx0220' } },
].map((patient, index) => ({ ...patient, index: index + 1, email: `${patient.handle}@example.com` }));

if (patients.length !== 20 || new Set(patients.map(patient => patient.email)).size !== patients.length) {
  throw new Error('Patient manifest must contain 20 unique email identities.');
}

const database = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const emails = patients.map(patient => patient.email);
const names = patients.map(patient => patient.name);
const dateOfBirths = patients.map(patient => patient.dob);

const [batchCheck, appUsersCheck, profileCheck, medicalCheck, guardianCheck, nameCheck, service, phoneCheck] = await Promise.all([
  database.from('demo_data_batches').select('id').eq('batch_key', batchKey).maybeSingle(),
  database.from('app_users').select('id,email').in('email', emails),
  database.from('patient_profiles').select('id,email').in('email', emails),
  database.from('patient_medical_profiles').select('id,full_name,date_of_birth').in('full_name', names),
  database.from('patient_guardians').select('id').limit(0),
  database.from('patient_medical_profiles').select('id,full_name,date_of_birth').in('date_of_birth', dateOfBirths),
  database.from('app_users').select('id,demo_data_batch_id').limit(0),
  database.from('patient_profiles').select('id,phone').in('phone', patients.map(patient => patient.phone)),
]);
for (const [label, result] of Object.entries({ batchCheck, appUsersCheck, profileCheck, medicalCheck, guardianCheck, nameCheck, service, phoneCheck })) {
  if (result.error) throw new Error(`Hosted Supabase preflight (${label}) failed: ${result.error.message}`);
}
if (batchCheck.data) throw new Error(`Batch ${batchKey} already exists; refusing to duplicate or alter it.`);
if (appUsersCheck.data?.length || profileCheck.data?.length || phoneCheck.data?.length) {
  throw new Error('An email or masked phone was added since the read-only duplicate check; refusing to write.');
}
const existingProfiles = new Set((medicalCheck.data || []).map(item => `${item.full_name}|${item.date_of_birth}`));
const dobRows = nameCheck.data || [];
if (patients.some(patient => existingProfiles.has(`${patient.name}|${patient.dob}`))
  || dobRows.some(item => patients.some(patient => item.full_name === patient.name && item.date_of_birth === patient.dob))) {
  throw new Error('A patient with the same name and date of birth already exists; refusing to write.');
}

const credential = config.firebaseAdminCredentials
  ? cert({
    projectId: config.firebaseAdminCredentials.projectId || config.firebaseProjectId,
    clientEmail: config.firebaseAdminCredentials.clientEmail,
    privateKey: config.firebaseAdminCredentials.privateKey,
  })
  : applicationDefault();
const firebaseApp = initializeApp({ projectId: config.firebaseProjectId, credential }, 'midhealth-main-synthetic-patient-seed');
const auth = getAuth(firebaseApp);
const firebaseUsers = [];
let batchId = null;
let databaseWriteStarted = false;

async function cleanup() {
  const failures = [];
  if (batchId && databaseWriteStarted) {
    const auditDelete = await database.from('admin_events').delete().eq('demo_data_batch_id', batchId);
    if (auditDelete.error) failures.push(`audit rollback: ${auditDelete.error.message}`);
    const accountDelete = await database.from('app_users').delete().eq('demo_data_batch_id', batchId);
    if (accountDelete.error) failures.push(`account rollback: ${accountDelete.error.message}`);
    const profileDelete = await database.from('patient_profiles').delete().eq('demo_data_batch_id', batchId);
    if (profileDelete.error) failures.push(`profile rollback: ${profileDelete.error.message}`);
    const medicalDelete = await database.from('patient_medical_profiles').delete().eq('demo_data_batch_id', batchId);
    if (medicalDelete.error) failures.push(`medical-profile rollback: ${medicalDelete.error.message}`);
  }
  for (const user of firebaseUsers) {
    try { await auth.deleteUser(user.uid); } catch (error) { failures.push(`Firebase rollback ${user.uid}: ${error.message}`); }
  }
  if (batchId) {
    const batchDelete = await database.from('demo_data_batches').delete().eq('id', batchId);
    if (batchDelete.error) failures.push(`batch rollback: ${batchDelete.error.message}`);
  }
  return failures;
}

try {
  const authCollisions = await Promise.all(patients.map(patient => auth.getUserByEmail(patient.email)
    .then(() => patient.email, error => error.code === 'auth/user-not-found' ? null : Promise.reject(error))));
  if (authCollisions.some(Boolean)) throw new Error('A Firebase email was created after preflight; refusing to write.');

  const batchResult = await database.from('demo_data_batches').insert({
    batch_key: batchKey,
    source: 'synthetic',
    environment: 'demo',
    purpose: 'Hồ sơ tổng hợp do người dùng cung cấp cho khu vực demo MidHealth; không đại diện cho bệnh nhân, email hay hồ sơ khám có thật.',
    status: 'active',
    manifest: {
      patient_accounts: patients.length,
      email_domain: 'example.com',
      synthetic_identity_and_health_data: true,
      masked_phone_numbers: true,
      appointments_created: false,
      clinical_encounters_created: false,
      prescriptions_created: false,
      payments_created: false,
    },
  }).select('id').single();
  if (batchResult.error || !batchResult.data?.id) throw batchResult.error || new Error('Could not create the synthetic batch marker.');
  batchId = batchResult.data.id;
  databaseWriteStarted = true;

  for (const patient of patients) {
    firebaseUsers.push(await auth.createUser({
      email: patient.email,
      password,
      displayName: patient.name,
      emailVerified: false,
      disabled: false,
    }));
  }

  const appUserRows = patients.map((patient, index) => ({
    firebase_uid: firebaseUsers[index].uid,
    email: patient.email,
    full_name: patient.name,
    role: 'patient',
    status: 'active',
    auth_provider: 'password',
    email_verified: false,
    demo_data_batch_id: batchId,
  }));
  const appUsersResult = await database.from('app_users').insert(appUserRows).select('id,firebase_uid,email');
  if (appUsersResult.error || appUsersResult.data?.length !== patients.length) throw appUsersResult.error || new Error('Patient account rows were not all created.');
  const userByUid = new Map(appUsersResult.data.map(user => [user.firebase_uid, user]));

  const profileRows = patients.map((patient, index) => {
    const account = userByUid.get(firebaseUsers[index].uid);
    return {
      firebase_uid: firebaseUsers[index].uid,
      app_user_id: account.id,
      email: patient.email,
      full_name: patient.name,
      phone: patient.phone,
      date_of_birth: patient.dob,
      gender: patient.gender,
      province: 'Đà Nẵng',
      district: patient.district,
      address: patient.address,
      ethnicity: null,
      occupation: patient.occupation,
      role: 'patient',
      status: 'active',
      email_verified: false,
      demo_data_batch_id: batchId,
    };
  });
  const profileResult = await database.from('patient_profiles').insert(profileRows).select('id,email');
  if (profileResult.error || profileResult.data?.length !== patients.length) throw profileResult.error || new Error('Patient profiles were not all created.');
  const profileByEmail = new Map(profileResult.data.map(profile => [profile.email, profile]));

  const medicalRows = patients.map(patient => {
    const syntheticHistory = [
      '[DỮ LIỆU TỔNG HỢP — KHÔNG PHẢI HỒ SƠ KHÁM THẬT]',
      `Tiền sử mẫu: ${patient.history}.`,
      `Chỉ số nhân trắc mẫu (chưa xác minh): ${patient.height} cm, ${patient.weight} kg, BMI ${patient.bmi}.`,
      `Thuốc đang sử dụng trong dữ liệu mẫu (không phải đơn kê): ${patient.medicines}.`,
      `Quốc tịch: Việt Nam. Tình trạng hôn nhân: ${patient.marital}.`,
    ].join('\n');
    return {
      owner_profile_id: profileByEmail.get(patient.email).id,
      relationship: 'Tôi',
      full_name: patient.name,
      phone: patient.phone,
      date_of_birth: patient.dob,
      gender: patient.gender,
      email: patient.email,
      province: 'Đà Nẵng',
      district: patient.district,
      address: patient.address,
      ethnicity: null,
      occupation: patient.occupation,
      is_primary: true,
      medical_history: syntheticHistory,
      blood_group: patient.blood,
      allergies: `[DỮ LIỆU TỔNG HỢP — CHƯA XÁC MINH] ${patient.allergies}`,
      demo_data_batch_id: batchId,
    };
  });
  const medicalResult = await database.from('patient_medical_profiles').insert(medicalRows).select('id,owner_profile_id');
  if (medicalResult.error || medicalResult.data?.length !== patients.length) throw medicalResult.error || new Error('Primary medical profiles were not all created.');
  const medicalByOwner = new Map(medicalResult.data.map(profile => [profile.owner_profile_id, profile]));

  const guardianRows = patients.map(patient => ({
    patient_medical_profile_id: medicalByOwner.get(profileByEmail.get(patient.email).id).id,
    relationship: patient.guardian.relationship,
    full_name: patient.guardian.name,
    phone: patient.guardian.phone,
  }));
  const guardianResult = await database.from('patient_guardians').insert(guardianRows).select('id');
  if (guardianResult.error || guardianResult.data?.length !== patients.length) throw guardianResult.error || new Error('Emergency contacts were not all created.');

  const auditResult = await database.from('admin_events').insert({
    actor_role: 'automation',
    event_type: 'synthetic.patient_profiles_created',
    entity_type: 'demo_data_batch',
    entity_id: batchId,
    message: 'Tạo lô 20 hồ sơ bệnh nhân tổng hợp cho môi trường demo; không tạo lịch khám hoặc giao dịch.',
    metadata: { batchKey, patientAccounts: patients.length, emailDomain: 'example.com', synthetic: true },
    demo_data_batch_id: batchId,
  });
  if (auditResult.error) throw auditResult.error;

  console.log(JSON.stringify({
    target: { firebaseProject: config.firebaseProjectId, supabaseHost: new URL(config.supabaseUrl).host },
    batchKey,
    batchId,
    created: { firebaseAccounts: firebaseUsers.length, appUsers: appUsersResult.data.length, patientProfiles: profileResult.data.length, primaryMedicalProfiles: medicalResult.data.length, emergencyContacts: guardianResult.data.length },
    emailDomain: 'example.com',
    emailsVerified: false,
    maskedPhonesRetained: true,
    appointmentsCreated: 0,
    encountersCreated: 0,
    prescriptionsCreated: 0,
    paymentsCreated: 0,
  }, null, 2));
} catch (error) {
  const failures = await cleanup();
  if (failures.length) console.error(`Compensation was incomplete: ${failures.join('; ')}`);
  throw error;
} finally {
  await deleteApp(firebaseApp);
}
