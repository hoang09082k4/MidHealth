import { config } from '../src/config.js';
import { registerWithEmail, loginWithEmail } from '../src/firebase_auth.js';
import { saveMedicalProfile } from '../src/appointment_service.js';
import { savePatientProfile } from '../src/profile_service.js';
import { hasSupabaseConfig, supabase } from '../src/supabase.js';

const password = 'MidHealthLocal!2026';
const doctorId = 'a1000000-0000-4000-8000-000000000001';
const accounts = [
  { email: 'patient@demo.midhealth.local', fullName: 'Nguyễn Minh Hòa (BỆNH NHÂN THỬ)', role: 'patient' },
  { email: 'doctor@demo.midhealth.local', fullName: 'BS. Nguyễn Minh An (THỬ NGHIỆM)', role: 'head', doctorId },
  { email: 'staff@demo.midhealth.local', fullName: 'Trần Thu (TIẾP NHẬN THỬ)', role: 'staff' },
];

function assertLocalOnly() {
  const databaseHost = new URL(config.supabaseUrl || 'http://missing').hostname;
  if (!hasSupabaseConfig || !['127.0.0.1', 'localhost'].includes(databaseHost)) {
    throw new Error('Từ chối tạo dữ liệu demo: SUPABASE_URL phải trỏ tới localhost.');
  }
  if (!config.firebaseAuthEmulatorHost || process.env.NODE_ENV === 'production') {
    throw new Error('Từ chối tạo tài khoản: cần Firebase Auth Emulator và NODE_ENV khác production.');
  }
}

async function emulatorUser(account) {
  let result = await registerWithEmail({ ...account, password });
  if (!result.ok && String(result.data?.code || '').includes('EMAIL_EXISTS')) {
    result = await loginWithEmail({ email: account.email, password });
  }
  if (!result.ok || !result.data?.localId) {
    throw new Error(`Không tạo/đăng nhập được ${account.email}: ${result.data?.code || result.data?.message || 'lỗi không rõ'}`);
  }
  return { localId: result.data.localId, email: account.email, displayName: account.fullName, emailVerified: true };
}

async function saveRoleAccount(firebaseUser, account) {
  if (account.role === 'patient') {
    const saved = await savePatientProfile(firebaseUser, {
      authProvider: 'password',
      profile: {
        fullName: account.fullName,
        phone: '0900000001',
        dateOfBirth: '1998-05-16',
        gender: 'female',
        province: 'Đà Nẵng',
        address: 'Địa chỉ giả lập — chỉ dùng local',
      },
    });
    if (!saved.ok) throw new Error(`Không tạo hồ sơ bệnh nhân local: ${saved.data?.message || 'lỗi không rõ'}`);

    const medical = await saveMedicalProfile(firebaseUser, {
      profile: {
        fullName: account.fullName,
        phone: '0900000001',
        dateOfBirth: '1998-05-16',
        gender: 'female',
        relationship: 'Tôi',
        isPrimary: true,
        province: 'Đà Nẵng',
        address: 'Địa chỉ giả lập — chỉ dùng local',
        medicalHistory: 'DỮ LIỆU HƯ CẤU DÙNG KIỂM TRA GIAO DIỆN. Chưa ghi nhận tiền sử trong ca thử.',
        bloodGroup: '',
        allergies: 'DỮ LIỆU THỬ — cần xác minh khi khám',
      },
    });
    if (!medical.ok) throw new Error(`Không tạo hồ sơ y tế local: ${medical.data?.message || 'lỗi không rõ'}`);
    return;
  }

  const { error } = await supabase.from('app_users').upsert({
    firebase_uid: firebaseUser.localId,
    email: account.email,
    full_name: account.fullName,
    role: account.role,
    status: 'active',
    auth_provider: 'password',
    email_verified: true,
    ...(account.doctorId ? { doctor_id: account.doctorId } : {}),
  }, { onConflict: 'firebase_uid' });
  if (error) throw error;
}

async function main() {
  assertLocalOnly();
  const { data: doctor, error: doctorError } = await supabase.from('doctors')
    .select('id').eq('id', doctorId).eq('is_demo', true).eq('clinic_owned', true).maybeSingle();
  if (doctorError || !doctor) throw new Error('Chưa có bác sĩ thử local. Hãy nạp supabase/local_workflow_demo.sql trước.');

  for (const account of accounts) {
    const firebaseUser = await emulatorUser(account);
    await saveRoleAccount(firebaseUser, account);
  }

  const credentials = {
    note: 'Tài khoản giả lập local; không tồn tại trên Firebase thật và không dùng trên hệ thống phòng khám.',
    password,
    accounts: accounts.map(({ email, fullName, role }) => ({ email, fullName, role })),
  };
  const { mkdir, writeFile } = await import('node:fs/promises');
  const { resolve } = await import('node:path');
  const output = resolve(process.cwd(), 'artifacts/local-workflow-credentials.json');
  await mkdir(resolve(process.cwd(), 'artifacts'), { recursive: true });
  await writeFile(output, JSON.stringify(credentials, null, 2), { mode: 0o600 });
  console.log('Đã tạo 3 tài khoản demo trong Auth Emulator và liên kết với database local.');
  console.log(`Thông tin đăng nhập lưu trong ${output} (thư mục artifacts đã được Git bỏ qua).`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
