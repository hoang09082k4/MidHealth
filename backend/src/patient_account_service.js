import { APP_ROLES, requireRoles } from './authorization_service.js';
import { normalizeClinicPhone } from './admin_service.js';
import { logAdminEvent } from './admin_audit_service.js';
import { validateBookingPatient } from './booking_policy.js';
import { deleteNewFirebaseAccount, registerWithEmail } from './firebase_auth.js';
import { supabase } from './supabase.js';

const genders = ['male', 'female', 'other'];

function fail(status, message) {
  return { ok: false, status, data: { message } };
}

async function rollbackPatientAccount(firebaseUid, idToken) {
  const operations = [deleteNewFirebaseAccount(idToken)];
  if (firebaseUid) {
    operations.push(supabase.from('app_users').delete().eq('firebase_uid', firebaseUid));
  }
  const results = await Promise.allSettled(operations);
  if (results.some(result => result.status === 'rejected' || result.value?.error || result.value?.ok === false)) {
    console.warn('Unable to fully roll back patient account provisioning.');
  }
}

export async function createPatientAccount(adminUser, payload = {}) {
  const access = await requireRoles(adminUser, APP_ROLES.ADMIN);
  if (!access.ok) return access;

  const { fullName: name, email: address, phone: contact, birthDate, gender, password } = payload;
  const fullName = typeof name === 'string' ? name.trim() : '';
  const email = typeof address === 'string' ? address.trim().toLowerCase() : '';
  const phone = typeof contact === 'string' ? normalizeClinicPhone(contact) : '';
  if (fullName.length < 2 || fullName.length > 120 || !email || email.length > 254
    || typeof password !== 'string' || password.length < 8 || password.length > 128
    || !genders.includes(gender) || typeof birthDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
    return fail(400, 'Kiểm tra họ tên, email, ngày sinh, giới tính và mật khẩu từ 8 đến 128 ký tự.');
  }
  if (!/^0[35789]\d{8}$/.test(phone)) return fail(400, 'Nhập số điện thoại di động Việt Nam hợp lệ.');
  const validationError = validateBookingPatient({ fullName, email, phone, birthDate });
  if (validationError) return fail(400, validationError);

  const existing = await Promise.all([
    supabase.from('app_users').select('id').eq('email', email).limit(1).maybeSingle(),
    supabase.from('patient_profiles').select('id').eq('email', email).limit(1).maybeSingle(),
  ]);
  const duplicateEmail = 'Email này đã có tài khoản hoặc hồ sơ bệnh nhân.';
  if (existing.some(result => result.error)) return fail(503, 'Không thể kiểm tra email hiện có.');
  if (existing.some(result => result.data)) return fail(409, duplicateEmail);

  const created = await registerWithEmail({ email, password, fullName });
  if (!created.ok) return created.data?.code?.includes('EMAIL_EXISTS') ? fail(409, duplicateEmail) : created;
  const { localId: firebaseUid, idToken } = created.data || {};
  if (!firebaseUid || !idToken) {
    if (idToken) await rollbackPatientAccount(firebaseUid, idToken);
    return fail(503, 'Firebase không xác nhận được tài khoản mới.');
  }

  let account;
  try {
    // Keep the login disabled until a corresponding patient profile exists.
    const draft = await supabase.from('app_users').insert({
      firebase_uid: firebaseUid, email, full_name: fullName, role: APP_ROLES.PATIENT,
      status: 'pending', auth_provider: 'password', email_verified: false,
    }).select('id').single();
    if (draft.error || !draft.data?.id) throw draft.error || new Error('Missing account ID');

    const profile = await supabase.from('patient_profiles').insert({
      firebase_uid: firebaseUid, app_user_id: draft.data.id, email, full_name: fullName,
      phone, date_of_birth: birthDate, gender, role: APP_ROLES.PATIENT, status: 'active', email_verified: false,
    });
    if (profile.error) throw profile.error;

    const activated = await supabase.from('app_users').update({ status: 'active' })
      .eq('id', draft.data.id).eq('status', 'pending')
      .select('id,email,full_name,role,status').single();
    if (activated.error || !activated.data?.id) throw activated.error || new Error('Account not activated');
    account = activated.data;
  } catch (error) {
    await rollbackPatientAccount(firebaseUid, idToken);
    return error?.code === '23505' ? fail(409, duplicateEmail)
      : fail(503, 'Không thể hoàn tất tài khoản và hồ sơ bệnh nhân. Vui lòng thử lại.');
  }

  await logAdminEvent({
    actor: adminUser, eventType: 'patient_account_created', entityType: 'app_user', entityId: account.id,
    message: 'Đã tạo tài khoản và hồ sơ bệnh nhân.', metadata: { role: account.role },
  }).catch(() => console.warn('Unable to record patient account creation.'));
  return { ok: true, status: 201, data: { ...account, password } };
}
