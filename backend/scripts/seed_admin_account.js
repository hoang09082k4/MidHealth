import { upsertAppUser } from '../src/account_service.js';
import { loginWithEmail, lookupAccount } from '../src/firebase_auth.js';
import { hasSupabaseConfig } from '../src/supabase.js';

const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const ADMIN_FIREBASE_UID = String(process.env.ADMIN_FIREBASE_UID || '').trim();
const ADMIN_NAME = String(process.env.ADMIN_NAME || 'MidHealth Admin').trim();

async function getOrCreateFirebaseUser() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD || !ADMIN_FIREBASE_UID) {
    throw new Error('Cần ADMIN_EMAIL, ADMIN_PASSWORD và ADMIN_FIREBASE_UID của tài khoản Firebase đã xác minh email.');
  }

  const loginResult = await loginWithEmail({
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
  });

  if (!loginResult.ok) {
    throw new Error('Không đăng nhập được tài khoản Firebase quản trị đã cấu hình.');
  }

  const account = await lookupAccount(loginResult.data.idToken);
  const user = account.data?.users?.[0];
  if (!account.ok || user?.localId !== ADMIN_FIREBASE_UID || String(user?.email || '').toLowerCase() !== ADMIN_EMAIL || !user?.emailVerified) {
    throw new Error('UID, email hoặc trạng thái xác minh Firebase không khớp; chưa cấp quyền quản trị.');
  }
  return user;
}

async function main() {
  if (!hasSupabaseConfig) {
    throw new Error('Thieu cau hinh Supabase trong env backend.');
  }

  const firebaseUser = await getOrCreateFirebaseUser();
  const result = await upsertAppUser(firebaseUser, {
    role: 'admin',
    allowRoleChange: true,
    status: 'active',
    fullName: ADMIN_NAME,
    email: ADMIN_EMAIL,
    authProvider: 'password',
    emailVerified: true,
    markLogin: true,
  });

  if (!result.ok) {
    throw new Error(result.data?.message || 'Khong the luu app_users admin.');
  }

  console.log('Đã cấp quyền admin cho tài khoản Firebase đã xác minh.');
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
