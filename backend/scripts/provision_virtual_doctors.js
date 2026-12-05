import crypto from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deleteNewFirebaseAccount, loginWithEmail, lookupAccount, registerWithEmail } from '../src/firebase_auth.js';
import { getDoctorWorkspace } from '../src/doctor_service.js';
import { hasSupabaseConfig, supabase } from '../src/supabase.js';

const slugs = [
  'midhealth-demo-minh-an',
  'midhealth-demo-thao-linh',
  'midhealth-demo-ngoc-ha',
  'midhealth-demo-quang-huy',
  'midhealth-demo-bao-chau',
  'midhealth-demo-hoai-nam',
  'midhealth-demo-hai-dang',
  'midhealth-demo-thu-trang',
  'midhealth-demo-gia-bao',
  'midhealth-demo-kim-ngan',
];
const workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outputFile = path.join(workspace, 'artifacts', 'virtual-doctor-credentials.json');

async function main() {
  if (!hasSupabaseConfig) throw new Error('Supabase chưa được cấu hình.');
  const { error: linkError } = await supabase.from('app_users').select('doctor_id').limit(1);
  if (linkError) throw new Error('Schema hiện tại thiếu app_users.doctor_id. Tài khoản bác sĩ chưa thể liên kết hồ sơ.');
  const { error: visitError } = await supabase.from('appointments').select('checked_in_at').limit(1);
  if (visitError) throw new Error('Schema hiện tại thiếu dữ liệu quy trình khám của bác sĩ.');
  const { error: noteError } = await supabase.from('appointment_clinical_notes').select('appointment_id').limit(1);
  if (noteError) throw new Error('Schema hiện tại thiếu bảng ghi chú khám của bác sĩ.');

  const { data: doctors, error: doctorError } = await supabase.from('doctors')
    .select('id,slug,full_name,is_demo,is_active,avatar_url').in('slug', slugs);
  if (doctorError || doctors?.length !== slugs.length || doctors.some(doctor => !doctor.is_demo || !doctor.is_active || !doctor.avatar_url)) {
    throw new Error('Cần chạy seed.sql và kiểm tra đủ 10 hồ sơ bác sĩ mô phỏng trước khi tạo tài khoản.');
  }
  if (process.argv.includes('--check')) {
    console.log('Sẵn sàng tạo 10 tài khoản bác sĩ mô phỏng.');
    return;
  }

  await mkdir(path.dirname(outputFile), { recursive: true });
  let saved = [];
  try { saved = JSON.parse(await readFile(outputFile, 'utf8')); } catch { /* First run. */ }
  if (!Array.isArray(saved)) throw new Error('Tệp thông tin đăng nhập đã tồn tại nhưng không hợp lệ.');
  const bySlug = new Map(doctors.map(doctor => [doctor.slug, doctor]));
  let createdCount = 0;
  for (const [index, slug] of slugs.entries()) {
    const doctor = bySlug.get(slug);
    const email = `doctor${String(index + 1).padStart(2, '0')}@demo.midhealth.local`;
    const { data: existing, error: existingError } = await supabase.from('app_users')
      .select('id,doctor_id').eq('email', email).maybeSingle();
    if (existingError) throw existingError;
    if (existing) {
      if (existing.doctor_id !== doctor.id) throw new Error(`Email ${email} đang liên kết hồ sơ khác.`);
      continue;
    }
    const password = crypto.randomBytes(18).toString('base64url') + 'A1!';
    const registered = await registerWithEmail({ email, password, fullName: doctor.full_name });
    if (!registered.ok || !registered.data?.localId) throw new Error(`Không thể tạo tài khoản Firebase cho ${slug}: ${registered.data?.code || 'unknown'}`);
    const { error: insertError } = await supabase.from('app_users').insert({
      firebase_uid: registered.data.localId,
      email,
      full_name: doctor.full_name,
      role: 'doctor',
      doctor_id: doctor.id,
      status: 'active',
      auth_provider: 'password',
      email_verified: false,
    });
    if (insertError) {
      await deleteNewFirebaseAccount(registered.data.idToken);
      throw new Error(`Không thể liên kết tài khoản ${slug}: ${insertError.message}`);
    }
    saved.push({ name: doctor.full_name, email, password, doctorId: doctor.id });
    await writeFile(outputFile, JSON.stringify(saved, null, 2), { mode: 0o600 });
    createdCount += 1;
  }
  const credentialsToCheck = saved.filter(item => slugs.some(slug => bySlug.get(slug)?.id === item.doctorId));
  if (credentialsToCheck.length !== slugs.length) throw new Error('Thiếu mật khẩu cục bộ của một hoặc nhiều tài khoản bác sĩ. Kiểm tra tệp artifacts/virtual-doctor-credentials.json.');
  for (const credential of credentialsToCheck) {
    const login = await loginWithEmail(credential);
    if (!login.ok) throw new Error(`Không thể kiểm tra đăng nhập của ${credential.email}.`);
    const account = await lookupAccount(login.data.idToken);
    const workspace = await getDoctorWorkspace(account.data?.users?.[0]);
    if (!workspace.ok || workspace.data.doctor.id !== credential.doctorId) {
      throw new Error(`Tài khoản ${credential.email} chưa vào được đúng trang làm việc bác sĩ.`);
    }
  }
  console.log(`Đã tạo ${createdCount} tài khoản mới. Tổng tài khoản mô phỏng: ${slugs.length}.`);
  console.log(`Thông tin đăng nhập lưu trong ${outputFile}.`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
