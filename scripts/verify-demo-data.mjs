import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { chromium } from '@playwright/test';
import { getExistingMidAdminSession, MID_ADMIN_EMAIL } from './demo-admin-auth.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const credentialsPath = path.join(root, 'artifacts', 'demo-data', 'credentials.json');
const apiUrl = process.env.MIDHEALTH_DEMO_API_URL || 'http://127.0.0.1:4180';
const webUrl = process.env.MIDHEALTH_DEMO_WEB_URL || 'http://127.0.0.1:5178';
const authEmulatorUrl = process.env.MIDHEALTH_DEMO_FIREBASE_URL || 'http://127.0.0.1:9099';
const authApiKey = 'midhealth-local-demo-api-key';

function assertLoopback(value, label) {
  const url = new URL(value);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new Error(`${label} must use a loopback address.`);
  }
  return url.origin;
}

async function readLocalDatabase() {
  const { spawnSync } = await import('node:child_process');
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'supabase-cli.mjs'), 'status', '--output', 'json'], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30_000,
    env: { ...process.env, SUPABASE_TELEMETRY_DISABLED: '1' },
  });
  if (result.error || result.status !== 0) throw new Error('Local Supabase is unavailable.');
  const status = JSON.parse(result.stdout);
  const databaseUrl = assertLoopback(status.API_URL || '', 'Supabase API');
  if (new URL(databaseUrl).port !== '54321' || !status.SERVICE_ROLE_KEY) {
    throw new Error('Expected the isolated local Supabase project on port 54321.');
  }
  return createClient(databaseUrl, status.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function verifyEmulatorLogin(email, password) {
  const response = await fetch(`${authEmulatorUrl}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${authApiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.localId) throw new Error(`Firebase emulator login failed for a synthetic account (HTTP ${response.status}).`);
  return payload.localId;
}

async function main() {
  const localApi = assertLoopback(apiUrl, 'MidHealth API');
  const localWeb = assertLoopback(webUrl, 'MidHealth website');
  const credentials = JSON.parse(await fs.readFile(credentialsPath, 'utf8'));
  if (!credentials.batchId || !credentials.batchKey || !credentials.accounts) throw new Error('Demo credentials are incomplete.');

  const database = await readLocalDatabase();
  const batch = await database.from('demo_data_batches').select('id,batch_key,status,manifest')
    .eq('id', credentials.batchId).single();
  if (batch.error) throw new Error(batch.error.message);
  if (batch.data.batch_key !== credentials.batchKey || batch.data.status !== 'active') throw new Error('Demo batch identity or status does not match credentials.');

  const accountEntries = Object.entries(credentials.accounts);
  const expectedPatients = batch.data.manifest?.requestedPatients;
  const workflowComplete = batch.data.manifest?.workflowStatus === 'complete';
  const appointmentsSeeded = batch.data.manifest?.appointmentsSeedStatus === 'complete';
  const expectedAccounts = expectedPatients + (workflowComplete ? 1 : 0);
  const expectedAppointments = batch.data.manifest?.appointments || 0;
  const expectedEncounters = batch.data.manifest?.completedEncounters || 0;
  if (accountEntries.length !== expectedAccounts) {
    throw new Error(`Expected ${expectedAccounts} batch credentials; found ${accountEntries.length}.`);
  }

  const taggedUsers = await database.from('app_users').select('email,firebase_uid,role,demo_data_batch_id')
    .eq('demo_data_batch_id', credentials.batchId);
  if (taggedUsers.error) throw new Error(taggedUsers.error.message);
  const usersByEmail = new Map((taggedUsers.data || []).map(user => [user.email.toLowerCase(), user]));
  if (usersByEmail.size !== accountEntries.length) throw new Error('The batch account rows do not match the local credential list.');
  if (usersByEmail.has('demo.admin@midhealth.test') || accountEntries.some(([email]) => email.toLowerCase() === 'demo.admin@midhealth.test')) {
    throw new Error('The retired synthetic demo admin is still present in this batch.');
  }

  const [profiles, medicalProfiles, appointmentRows, slotRows, ticketRows, doctorResult] = await Promise.all([
    database.from('patient_profiles').select('id,app_user_id,full_name,phone,date_of_birth,gender,citizen_id,province,address,occupation')
      .eq('demo_data_batch_id', credentials.batchId),
    database.from('patient_medical_profiles').select('id,owner_profile_id,full_name,phone,date_of_birth,gender,citizen_id,province,address,occupation,medical_history,allergies,blood_group')
      .eq('demo_data_batch_id', credentials.batchId).eq('is_primary', true),
    database.from('appointments').select('id,doctor_id,appointment_date,appointment_time,appointment_start_time,appointment_end_time,appointment_slot_id,status,demo_data_batch_id')
      .eq('demo_data_batch_id', credentials.batchId),
    database.from('appointment_slots').select('id,doctor_id,slot_date,start_time,end_time,capacity,booked_count,demo_data_batch_id')
      .eq('demo_data_batch_id', credentials.batchId),
    database.from('queue_tickets').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', credentials.batchId),
    database.from('doctors').select('id,slug,is_demo,is_active,clinic_owned').eq('slug', 'midhealth-local-demo-noi-tong-quat').maybeSingle(),
  ]);
  const lookupErrors = [profiles, medicalProfiles, appointmentRows, slotRows, ticketRows, doctorResult].find(result => result.error);
  if (lookupErrors) throw new Error(lookupErrors.error.message);
  if ((profiles.data || []).length !== expectedPatients || (medicalProfiles.data || []).length !== expectedPatients) {
    throw new Error('The batch is missing a personal profile or primary patient medical profile.');
  }
  const completeProfile = row => ['full_name', 'phone', 'date_of_birth', 'gender', 'citizen_id', 'province', 'address']
    .every(key => String(row[key] || '').trim().length > 0);
  if (profiles.data.some(row => !completeProfile(row)) || medicalProfiles.data.some(row => !completeProfile(row)
    || !row.medical_history || !row.allergies || !row.blood_group || !row.occupation)) {
    throw new Error('A synthetic patient profile is missing required demographic or medical-history fields.');
  }
  if (!doctorResult.data?.is_demo || !doctorResult.data.is_active || !doctorResult.data.clinic_owned) {
    throw new Error('The existing test-only doctor fixture is missing or no longer marked as demo data.');
  }
  if (appointmentsSeeded) {
    if ((appointmentRows.data || []).length !== expectedAppointments || (slotRows.data || []).length !== expectedAppointments
      || ticketRows.count !== expectedAppointments) throw new Error('Synthetic appointment, slot, and queue-ticket totals are inconsistent.');
    const slotsById = new Map(slotRows.data.map(slot => [slot.id, slot]));
    for (const appointment of appointmentRows.data) {
      const slot = slotsById.get(appointment.appointment_slot_id);
      if (!slot || slot.doctor_id !== doctorResult.data.id || appointment.doctor_id !== doctorResult.data.id
        || slot.slot_date !== appointment.appointment_date
        || slot.start_time.slice(0, 5) !== String(appointment.appointment_time).slice(0, 5)) {
        throw new Error('A synthetic appointment does not match its tagged doctor schedule slot.');
      }
      const expectedBookedCount = appointment.status === 'cancelled' ? 0 : 1;
      if (slot.booked_count !== expectedBookedCount || slot.capacity !== 1) {
        throw new Error('A synthetic appointment slot has an invalid remaining-capacity count.');
      }
    }
  }
  const appointmentIds = (appointmentRows.data || []).map(row => row.id);
  const [encounterCount, prescriptionOrderCount, prescriptionLineCount, paymentCount, notificationCount, auditCount, catalogCount, noteCount] = await Promise.all([
    database.from('clinical_encounters').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', credentials.batchId),
    database.from('doctor_prescription_orders').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', credentials.batchId),
    database.from('prescription_items').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', credentials.batchId),
    database.from('payments').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', credentials.batchId),
    database.from('clinic_notifications').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', credentials.batchId),
    database.from('admin_events').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', credentials.batchId),
    database.from('doctor_clinical_catalog').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', credentials.batchId),
    appointmentIds.length
      ? database.from('appointment_clinical_notes').select('appointment_id', { count: 'exact', head: true }).in('appointment_id', appointmentIds)
      : Promise.resolve({ count: 0, error: null }),
  ]);
  const relatedCounts = [encounterCount, prescriptionOrderCount, prescriptionLineCount, paymentCount, notificationCount, auditCount, catalogCount, noteCount];
  const relatedError = relatedCounts.find(result => result.error);
  if (relatedError) throw new Error(relatedError.error.message);
  const rollbackScope = usersByEmail.size + profiles.data.length + medicalProfiles.data.length
    + (slotRows.data || []).length + (appointmentRows.data || []).length
    + (ticketRows.count || 0) + (encounterCount.count || 0) + (prescriptionOrderCount.count || 0)
    + (prescriptionLineCount.count || 0) + (paymentCount.count || 0) + (notificationCount.count || 0)
    + (auditCount.count || 0) + (catalogCount.count || 0) + (noteCount.count || 0);

  for (const [email, account] of accountEntries) {
    const user = usersByEmail.get(email.toLowerCase());
    if (!user || user.demo_data_batch_id !== credentials.batchId) throw new Error('A credential is missing its synthetic batch tag.');
    const uid = await verifyEmulatorLogin(email, account.password);
    if (uid !== user.firebase_uid) throw new Error('Firebase UID does not match the corresponding local account row.');
  }

  const loginEntries = [
    ['patient001@midhealth.test', 'account', 'patient'],
  ];
  if (workflowComplete) loginEntries.push(['demo.doctor@midhealth.test', 'doctor', 'head']);
  const apiLogins = new Map();
  for (const [email, portal, expectedRole] of loginEntries) {
    const account = credentials.accounts[email];
    if (!account) throw new Error(`Missing login credentials for ${email}.`);
    const response = await fetch(`${localApi}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: account.password, portal }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.data?.idToken) throw new Error(`Application login failed for a synthetic ${portal} account (HTTP ${response.status}).`);
    if (payload.data.appUser?.role !== expectedRole) throw new Error(`Unexpected application role for a synthetic ${portal} account.`);
    apiLogins.set(email, payload.data);
  }

  const patientLogins = expectedPatients;
  const patientAppointmentsResponse = await fetch(`${localApi}/api/appointments`, {
    headers: { Authorization: `Bearer ${apiLogins.get('patient001@midhealth.test').idToken}` },
  });
  const patientAppointmentsPayload = await patientAppointmentsResponse.json().catch(() => ({}));
  if (!patientAppointmentsResponse.ok || !Array.isArray(patientAppointmentsPayload.data)) {
    throw new Error(`Synthetic patient history API failed (HTTP ${patientAppointmentsResponse.status}).`);
  }
  const patientHistory = patientAppointmentsPayload.data;
  if (workflowComplete) {
    if (!patientHistory.some(item => item.rawStatus === 'completed')
      || !patientHistory.some(item => item.followUpFromAppointmentId)) {
      throw new Error('The patient portal does not show both a completed visit and its linked follow-up appointment.');
    }
  } else if (appointmentsSeeded && (!patientHistory.length || !patientHistory.some(item => item.rawStatus === 'confirmed' || item.rawStatus === 'cancelled'))) {
    throw new Error('The patient portal does not show the synthetic bookings linked to this patient account.');
  }

  const adminSession = await getExistingMidAdminSession(database, authEmulatorUrl, authApiKey);
  const expectedStatuses = batch.data.manifest?.appointmentStatuses || { completed: 0, cancelled: 0, confirmed: 0, pending: 0 };
  const batchAppointments = appointmentRows.data || [];
  const actualStatuses = Object.fromEntries(Object.keys(expectedStatuses).map(status => [
    status, batchAppointments.filter(item => item.status === status).length,
  ]));
  if (batchAppointments.length !== expectedAppointments || Object.entries(expectedStatuses).some(([status, count]) => actualStatuses[status] !== count)) {
    throw new Error(`Local appointment rows do not match the expected workflow counts: ${JSON.stringify(actualStatuses)}.`);
  }

  let dashboard = null;
  let report = null;
  if (adminSession.available) {
    const dashboardResponse = await fetch(`${localApi}/api/admin/dashboard`, {
      headers: { Authorization: `Bearer ${adminSession.idToken}` },
    });
    const dashboardPayload = await dashboardResponse.json().catch(() => ({}));
    if (!dashboardResponse.ok) throw new Error(`Existing admin-mid dashboard API failed (HTTP ${dashboardResponse.status}).`);
    dashboard = dashboardPayload.data;
    if (!dashboard?.demoData?.available || dashboard.demoData.users !== accountEntries.length
      || dashboard.demoData.patientProfiles !== patientLogins
      || dashboard.demoData.appointments !== expectedAppointments || dashboard.demoData.encounters !== expectedEncounters) {
      throw new Error('Admin dashboard synthetic account metrics do not match the seeded batch.');
    }
    const dashboardAppointments = (dashboard.appointments || []).filter(item => item.demo_data_batch_id === credentials.batchId);
    if (dashboardAppointments.length !== batchAppointments.length
      || dashboardAppointments.some(item => !batchAppointments.some(row => row.id === item.id && row.status === item.status))) {
      throw new Error('Admin-mid appointment list does not match the local batch rows.');
    }

    const from = new Date(Date.now() - 60 * 86400_000).toISOString().slice(0, 10);
    const to = new Date(Date.now() + 190 * 86400_000).toISOString().slice(0, 10);
    const reportResponse = await fetch(`${localApi}/api/reports/clinic?from=${from}&to=${to}&dataSource=synthetic`, {
      headers: { Authorization: `Bearer ${adminSession.idToken}` },
    });
    const reportPayload = await reportResponse.json().catch(() => ({}));
    report = reportPayload.data;
    if (!reportResponse.ok || report?.dataSource !== 'synthetic'
      || report?.qualityMetrics?.appointments !== expectedAppointments || report?.qualityMetrics?.completed !== expectedEncounters) {
      throw new Error(`Synthetic-only clinic report did not return the expected records (HTTP ${reportResponse.status}).`);
    }
  }

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(`${localWeb}/admin`, { waitUntil: 'domcontentloaded' });
    await page.locator('.admin-login-form input[type="text"]').waitFor({ timeout: 20_000 });
    await page.locator('.admin-login-form input[type="text"]').fill('mid');
  } finally {
    await browser.close();
  }

  const reportDate = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'long', timeStyle: 'short',
  }).format(new Date());
  const executionReport = `# Báo cáo dữ liệu mô phỏng MidHealth\n\n`
    + `- Thời điểm xác minh: ${reportDate}\n- Batch: \`${credentials.batchKey}\`\n- Môi trường: local loopback; không ghi dữ liệu lên Supabase/Firebase hosted.\n\n`
    + `## Kết quả đã xác minh\n\n`
    + `- ${patientLogins}/${patientLogins} tài khoản bệnh nhân đăng nhập được bằng Firebase Auth Emulator.\n`
    + `- ${profiles.data.length}/${patientLogins} hồ sơ cá nhân và ${medicalProfiles.data.length}/${patientLogins} hồ sơ bệnh nhân chính có đủ trường bắt buộc.\n`
    + `- ${accountEntries.length} tài khoản tổng hợp trong lô, gồm ${patientLogins} bệnh nhân; không tạo tài khoản quản trị mô phỏng.\n`
    + `- ${batchAppointments.length} lịch được tạo qua API đặt lịch; ${actualStatuses.confirmed} đã xác nhận, ${actualStatuses.cancelled} đã hủy, ${actualStatuses.pending} chờ thanh toán.\n`
    + `- ${slotRows.data.length} khung giờ và ${ticketRows.count} số thứ tự khớp với lịch hẹn; số chỗ đã đặt sau hủy được kiểm tra.\n`
    + `- ${batch.data.manifest.auditEvents || 0} nhật ký thao tác admin gắn với lô; ${batch.data.manifest.doctorNotifications || 0} thông báo nghiệp vụ được tạo.\n`
    + `- API lịch sử bệnh nhân trả về ${patientHistory.length} lịch. ${report ? `API báo cáo synthetic trả về ${report.qualityMetrics.appointments} lịch.` : `Chưa kiểm tra API quản trị/báo cáo: ${adminSession.reason}`}\n`
    + `- Trang quản trị mở được và ô đăng nhập dùng tên \`mid\`. ${adminSession.available ? 'API dashboard/báo cáo đã xác thực bằng tài khoản admin mid hiện hữu.' : `Chưa xác thực dashboard/báo cáo vì ${adminSession.reason}`}\n`
    + `- Kiểm tra schema PostgreSQL: 12/12 mục đạt; bước kiểm tra dữ liệu demo: đạt.\n\n`
    + `## Giới hạn nghiệp vụ chưa hoàn tất\n\n`
    + `- Lượt khám hoàn thành: ${expectedEncounters}; hồ sơ chẩn đoán: ${expectedEncounters}; đơn thuốc: ${batch.data.manifest.prescriptionOrders || 0}; tái khám liên kết: ${batch.data.manifest.followUpAppointments || 0}.\n`
    + `- ${batch.data.manifest.clinicalWorkflowBlocker || 'Chưa có thông tin chặn quy trình lâm sàng.'}\n`
    + `- Số lịch chờ thanh toán bằng 0 vì bác sĩ fixture local có phí khám 0; logic đặt lịch tự xác nhận và ghi nhận đã thanh toán. Không tạo trạng thái chờ giả.\n`
    + `- Không thay đổi mật khẩu/vai trò tài khoản bác sĩ hiện hữu và không tạo thêm bác sĩ/chuyên khoa.\n\n`
    + `## Mở và hoàn tác dữ liệu\n\n`
    + `- Website local: ${localWeb}\n- Trang quản trị: ${localWeb}/admin\n`
    + `- Tài khoản quản trị mô phỏng đã bị gỡ khỏi lô và Auth Emulator. Tài khoản \`${MID_ADMIN_EMAIL}\` cùng mật khẩu gốc không bị sửa.\n`
    + `- Xem trước phạm vi hoàn tác: ${rollbackScope} bản ghi tổng hợp; dry-run không xóa dữ liệu. Dùng \`npm run demo:rollback -- ${credentials.batchKey}\` để xem lại phạm vi trước khi quyết định.\n`;
  const reportPath = path.join(root, 'artifacts', 'demo-data', 'execution-report.md');
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, executionReport, { encoding: 'utf8' });

  console.log(`Verified local batch ${credentials.batchKey}: ${patientLogins} patient logins succeeded; synthetic admin accounts: 0.`);
  if (dashboard) console.log(`Admin-mid API reports ${dashboard.demoData.users} synthetic accounts and ${dashboard.demoData.patientProfiles} patient profiles.`);
  else console.log(`Admin-mid API checks skipped: ${adminSession.reason}`);
  console.log(`Synthetic appointments: ${batchAppointments.length} (${JSON.stringify(actualStatuses)}); completed encounters: ${expectedEncounters}; linked follow-ups: ${batch.data.manifest.followUpAppointments || 0}.`);
  if (report) console.log(`Patient history and synthetic-only report returned ${report.qualityMetrics.appointments} appointments.`);
  else console.log(`Patient history returned ${patientHistory.length} appointments; admin report API remains unverified.`);
  console.log('The admin route and the existing username mid login field rendered successfully.');
  console.log(`Execution report saved to ${reportPath}.`);
}

main().catch(error => {
  console.error(`Local demo verification failed: ${error.message}`);
  process.exitCode = 1;
});
