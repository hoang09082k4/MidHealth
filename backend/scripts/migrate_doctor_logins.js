import crypto from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { doctorLoginEmail } from '../src/doctor_login_email.js';
import { deleteNewFirebaseAccount, loginWithEmail, lookupAccount, registerWithEmail } from '../src/firebase_auth.js';
import { supabase } from '../src/supabase.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const output = path.join(root, 'artifacts', 'doctor-login-accounts.json');
const slugs = [
  'midhealth-demo-minh-an', 'midhealth-demo-thao-linh', 'midhealth-demo-ngoc-ha',
  'midhealth-demo-quang-huy', 'midhealth-demo-bao-chau', 'midhealth-demo-hoai-nam',
  'midhealth-demo-hai-dang', 'midhealth-demo-thu-trang', 'midhealth-demo-gia-bao',
  'midhealth-demo-kim-ngan',
];
let rows;
try {
  rows = JSON.parse(await readFile(output, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  const { data: existingDoctors, error: doctorError } = await supabase.from('doctors').select('id,slug,full_name').in('slug', slugs);
  if (doctorError || existingDoctors?.length !== 10) throw doctorError || new Error('Không tìm thấy đủ bác sĩ.');
  const { data: accounts, error: accountError } = await supabase.from('app_users').select('doctor_id,email').in('doctor_id', existingDoctors.map(item => item.id));
  if (accountError || accounts?.length !== 10) throw accountError || new Error('Không tìm thấy đủ tài khoản.');
  const bySlug = new Map(existingDoctors.map(item => [item.slug, item]));
  const byDoctor = new Map(accounts.map(item => [item.doctor_id, item]));
  rows = slugs.map((slug, index) => {
    const doctor = bySlug.get(slug);
    const account = byDoctor.get(doctor.id);
    if (!account || !account.email.endsWith(`+midhealth.bacsi${String(index + 1).padStart(2, '0')}@gmail.com`)) throw new Error(`Email cũ đã thay đổi: ${slug}`);
    return { name: doctor.full_name, email: account.email, password: '123456', doctorId: doctor.id };
  });
  for (const row of rows) {
    const check = await loginWithEmail(row);
    if (!check.ok) throw new Error(`Không xác minh được mật khẩu cũ: ${row.name}`);
  }
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(rows, null, 2), { mode: 0o600 });
}
if (!Array.isArray(rows) || rows.length !== 10) throw new Error('Cần đủ 10 tài khoản cục bộ trước khi chuyển email.');
const { data: doctors, error: doctorError } = await supabase.from('doctors').select('id,full_name').in('id', rows.map(row => row.doctorId));
if (doctorError || doctors?.length !== 10) throw doctorError || new Error('Không tìm thấy đủ bác sĩ.');
const { data: clinic, error: clinicError } = await supabase.from('clinic_profile').select('profile').eq('id', true).single();
if (clinicError) throw clinicError;
const byId = new Map(doctors.map(doctor => [doctor.id, doctor]));
const targets = rows.map(row => {
  const doctor = byId.get(row.doctorId);
  const birthDate = clinic.profile?.doctorContacts?.[row.doctorId]?.birthDate;
  const email = doctorLoginEmail(doctor.full_name, birthDate?.slice(0, 4));
  if (!email) throw new Error(`Thiếu ngày sinh hợp lệ: ${doctor.full_name}`);
  return { ...row, name: doctor.full_name, newEmail: email };
});
if (new Set(targets.map(row => row.newEmail)).size !== 10) throw new Error('Email mới bị trùng.');
for (const item of targets) {
  const { data: account, error } = await supabase.from('app_users').select('id,email,firebase_uid,doctor_id').eq('doctor_id', item.doctorId).single();
  if (error || !account || account.email !== item.email) throw error || new Error(`Tài khoản thay đổi: ${item.name}`);
  if (item.email === item.newEmail) continue;
  const collision = await supabase.from('app_users').select('id').eq('email', item.newEmail).maybeSingle();
  if (collision.error || collision.data) throw collision.error || new Error(`Email đã có tài khoản: ${item.newEmail}`);
}
if (!process.argv.includes('--apply')) {
  for (const item of targets) console.log(`${item.name}: ${item.email} → ${item.newEmail}`);
  console.log('Chạy lại với --apply để cập nhật Firebase và database.');
} else {
  for (const item of targets) {
    if (item.email === item.newEmail) { console.log(`Đã có email đúng: ${item.name}`); continue; }
    const { data: account } = await supabase.from('app_users').select('id,email,firebase_uid').eq('doctor_id', item.doctorId).single();
    const login = await loginWithEmail(item);
    if (!login.ok || login.data.localId !== account.firebase_uid) throw new Error(`Không xác minh được tài khoản cũ: ${item.name}`);
    const password = crypto.randomBytes(24).toString('base64url') + 'A1!';
    const created = await registerWithEmail({ email: item.newEmail, password, fullName: item.name });
    if (!created.ok || !created.data?.localId) throw new Error(`Firebase từ chối ${item.newEmail}: ${created.data?.code || created.data?.message}`);
    const oldEmail = item.email;
    const oldPassword = item.password;
    const index = rows.findIndex(row => row.doctorId === item.doctorId);
    rows[index] = { name: item.name, email: item.newEmail, password, doctorId: item.doctorId };
    try {
      await writeFile(output, JSON.stringify(rows, null, 2), { mode: 0o600 });
    } catch (error) {
      rows[index] = { name: item.name, email: oldEmail, password: oldPassword, doctorId: item.doctorId };
      await deleteNewFirebaseAccount(created.data.idToken);
      throw error;
    }
    const saved = await supabase.from('app_users').update({ email: item.newEmail, firebase_uid: created.data.localId, full_name: item.name }).eq('id', account.id).eq('firebase_uid', account.firebase_uid).select('id').single();
    if (saved.error || !saved.data) {
      await deleteNewFirebaseAccount(created.data.idToken);
      rows[index] = { name: item.name, email: oldEmail, password: oldPassword, doctorId: item.doctorId };
      await writeFile(output, JSON.stringify(rows, null, 2), { mode: 0o600 });
      throw saved.error || new Error(`Không lưu được email mới: ${item.name}`);
    }
    const check = await loginWithEmail({ email: item.newEmail, password });
    const identity = check.ok ? await lookupAccount(check.data.idToken) : null;
    if (!check.ok || identity?.data?.users?.[0]?.localId !== created.data.localId) throw new Error(`Đăng nhập mới thất bại: ${item.name}`);
    const removed = await deleteNewFirebaseAccount(login.data.idToken);
    if (!removed.ok) console.warn(`Tài khoản Firebase cũ chưa xóa được: ${item.name}`);
    console.log(`Đã chuyển ${item.name}: ${item.newEmail}`);
  }
}
