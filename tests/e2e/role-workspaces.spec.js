const { test, expect } = require('@playwright/test');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createClient } = require('@supabase/supabase-js');
const { useTestClientIp } = require('./test_client_ip.js');

const accounts = JSON.parse(process.env.MIDHEALTH_E2E_ACCOUNTS_JSON || '{}');
const apiBase = process.env.MIDHEALTH_E2E_API_URL;

function clinicDate(offsetDays = 30) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(Date.now() + offsetDays * 86400_000)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

async function captureWorkspaceView(page, role, screen, viewport = { width: 1672, height: 941 }) {
  await page.setViewportSize(viewport);
  await page.locator('body').waitFor({ state: 'visible' });
  await page.evaluate(() => document.fonts?.ready.then(() => true));
  const hasHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(hasHorizontalOverflow, `${role}/${screen} must not overflow horizontally at ${viewport.width}px`).toBe(false);
  const root = process.env.MIDHEALTH_E2E_ARTIFACT_DIR || path.resolve(__dirname, '..', '..', 'artifacts', 'e2e-manual');
  const directory = path.join(root, 'workspace-visual-qa', role);
  await fs.mkdir(directory, { recursive: true });
  await page.screenshot({ path: path.join(directory, `${screen}-${viewport.width}.png`), fullPage: true, animations: 'disabled' });
}

async function seedAdminAppointments(count) {
  const database = createClient(
    process.env.MIDHEALTH_E2E_SUPABASE_URL,
    process.env.MIDHEALTH_E2E_SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const prefix = `AdminDesk-${crypto.randomUUID()}`;
  const patientUid = `admin-list-${crypto.randomUUID()}`;
  const patientEmail = `admin-list-${crypto.randomUUID()}@midhealth.test`;
  const patientAccount = await database.from('app_users').insert({
    firebase_uid: patientUid,
    email: patientEmail,
    full_name: `${prefix} Account`, role: 'patient', status: 'active', email_verified: true,
  }).select('id').single();
  if (patientAccount.error) throw patientAccount.error;
  const patientProfile = await database.from('patient_profiles').insert({
    firebase_uid: patientUid,
    app_user_id: patientAccount.data.id,
    email: patientEmail,
    full_name: `${prefix} Account`, phone: '0900000999', date_of_birth: '1990-01-01', gender: 'other',
  }).select('id').single();
  if (patientProfile.error) throw patientProfile.error;
  const medicalProfile = await database.from('patient_medical_profiles').insert({
    owner_profile_id: patientProfile.data.id,
    full_name: `${prefix} Account`, phone: '0900000999', date_of_birth: '1990-01-01', gender: 'other', is_primary: true,
  }).select('id').single();
  if (medicalProfile.error) throw medicalProfile.error;

  const slots = Array.from({ length: count }, (_, index) => ({
    doctor_id: process.env.MIDHEALTH_E2E_DOCTOR_ID,
    specialty_id: process.env.MIDHEALTH_E2E_SPECIALTY_ID,
    slot_date: clinicDate(30 + index),
    start_time: '14:00:00',
    end_time: '14:30:00',
    capacity: 1,
    is_active: true,
  }));
  const slotResult = await database.from('appointment_slots').insert(slots).select('id,slot_date,start_time');
  if (slotResult.error) throw slotResult.error;
  for (const slot of slotResult.data || []) {
    const reservation = await database.rpc('claim_appointment_slot', { slot_id: slot.id });
    if (reservation.error || !reservation.data?.length) throw reservation.error || new Error('Could not reserve an isolated Admin appointment slot.');
  }

  const rows = (slotResult.data || []).map((slot, index) => ({
    owner_profile_id: patientProfile.data.id,
    patient_medical_profile_id: medicalProfile.data.id,
    appointment_slot_id: slot.id,
    doctor_id: process.env.MIDHEALTH_E2E_DOCTOR_ID,
    specialty_id: process.env.MIDHEALTH_E2E_SPECIALTY_ID,
    appointment_date: slot.slot_date,
    appointment_time: '14:00:00',
    appointment_start_time: '14:00:00',
    appointment_end_time: '14:30:00',
    appointment_time_text: '14:00 – 14:30',
    patient_name: `${prefix} Patient ${String(index + 1).padStart(2, '0')}`,
    patient_phone: '0900000999',
    status: 'pending',
    payment_status: 'unpaid',
    final_amount: 180000,
    deposit_amount: 0,
    created_at: new Date(Date.now() - index * 1000).toISOString(),
  }));
  const { data, error } = await database.from('appointments').insert(rows).select('id');
  if (error) throw error;
  return {
    database,
    ids: (data || []).map(row => row.id),
    slotIds: (slotResult.data || []).map(row => row.id),
    patientAccountId: patientAccount.data.id,
    patientProfileId: patientProfile.data.id,
    prefix,
  };
}

async function cleanupAdminAppointmentFixtures(fixture) {
  if (fixture.ids.length) {
    await fixture.database.from('admin_events').delete().eq('entity_type', 'appointment').in('entity_id', fixture.ids);
    await fixture.database.from('clinic_notifications').delete().in('appointment_id', fixture.ids);
    await fixture.database.from('appointments').delete().in('id', fixture.ids);
  }
  for (const slotId of fixture.slotIds) {
    await fixture.database.rpc('release_appointment_slot', { slot_id: slotId });
  }
  if (fixture.slotIds.length) await fixture.database.from('appointment_slots').delete().in('id', fixture.slotIds);
  await fixture.database.from('app_users').delete().eq('id', fixture.patientAccountId);
}

test('tài khoản bác sĩ mở workspace của mình và bị từ chối API tiếp tân/admin @p0 @role @authorization', async ({ page }) => {
  const account = accounts.doctor;
  expect(account, 'synthetic doctor account must be provisioned').toBeTruthy();
  let doctorToken = '';
  let workspaceStatus = 0;
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/doctor/workspace') {
      doctorToken = String(request.headers().authorization || '').replace(/^Bearer\s+/i, '');
    }
  });
  page.on('response', response => {
    if (new URL(response.url()).pathname === '/api/doctor/workspace') workspaceStatus = response.status();
  });

  await page.goto('/danh-cho-bac-si');
  await page.getByRole('textbox', { name: 'Email' }).fill(account.email);
  await page.getByRole('textbox', { name: 'Mật khẩu' }).fill(account.password);
  await useTestClientIp(page);
  await page.locator('form').getByRole('button', { name: /Đăng nhập/ }).click();
  await expect(page.getByRole('heading', { name: /Xin chào|Tổng quan/ })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => workspaceStatus).toBe(200);
  expect(doctorToken).toBeTruthy();

  const headers = { Authorization: `Bearer ${doctorToken}` };
  const adminResponse = await page.request.get(`${apiBase}/api/admin/dashboard`, { headers });
  expect(adminResponse.status()).toBe(403);
  const staffResponse = await page.request.get(`${apiBase}/api/staff/appointments`, { headers });
  expect(staffResponse.status()).toBe(403);
  const createStaffResponse = await page.request.post(`${apiBase}/api/admin/staff-accounts`, {
    headers,
    data: { fullName: 'Forbidden E2E Staff', email: 'forbidden-role@midhealth.test', password: 'E2eLocal!123456' },
  });
  expect(createStaffResponse.status()).toBe(403);
  const catalogWriteResponse = await page.request.post(`${apiBase}/api/admin/clinic/catalog`, {
    headers,
    data: { kind: 'specialty', name: 'Forbidden E2E Specialty', consultationFee: 1 },
  });
  expect(catalogWriteResponse.status()).toBe(403);
  const reportResponse = await page.request.get(`${apiBase}/api/reports/clinic`, { headers });
  expect(reportResponse.status()).toBe(403);
});

test('dashboard bác sĩ tổng hợp KPI theo đúng dữ liệu được phân quyền và mở danh sách liên quan @p1 @dashboard @ui', async ({ page }) => {
  const account = accounts.doctor;
  expect(account, 'synthetic doctor account must be provisioned').toBeTruthy();
  let doctorToken = '';
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/doctor/workspace') {
      doctorToken = String(request.headers().authorization || '').replace(/^Bearer\s+/i, '');
    }
  });
  await page.goto('/danh-cho-bac-si');
  await page.getByRole('textbox', { name: 'Email' }).fill(account.email);
  await page.getByRole('textbox', { name: 'Mật khẩu' }).fill(account.password);
  await useTestClientIp(page);
  await page.locator('form').getByRole('button', { name: /Đăng nhập/ }).click();
  await expect(page.getByRole('heading', { name: /Xin chào|Tổng quan/ })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('doctor-dashboard-kpi').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('doctor-dashboard-kpi')).toHaveCount(4);
  await expect(page.locator('.doctor-primary-nav button')).toHaveText([
    'Tổng quan', 'Lịch làm việc', 'Lịch hẹn', 'Khám bệnh', 'Hồ sơ bệnh nhân',
  ]);
  await expect.poll(() => doctorToken).toBeTruthy();
  await captureWorkspaceView(page, 'doctor', 'dashboard');
  await captureWorkspaceView(page, 'doctor', 'dashboard-mobile', { width: 390, height: 844 });

  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const headers = { Authorization: `Bearer ${doctorToken}` };
  const [workspaceResponse, dashboardResponse, reportResponse, notificationsResponse] = await Promise.all([
    page.request.get(`${apiBase}/api/doctor/workspace?date=${today}`, { headers }),
    page.request.get(`${apiBase}/api/doctor/dashboard?date=${today}`, { headers }),
    page.request.get(`${apiBase}/api/doctor/report?from=${today}&to=${today}`, { headers }),
    page.request.get(`${apiBase}/api/doctor/notifications?page=1`, { headers }),
  ]);
  for (const response of [workspaceResponse, dashboardResponse, reportResponse, notificationsResponse]) expect(response.status()).toBe(200);
  const workspace = (await workspaceResponse.json()).data;
  const dashboard = (await dashboardResponse.json()).data;
  const report = (await reportResponse.json()).data;
  const notifications = (await notificationsResponse.json()).data;
  expect(dashboard).toMatchObject({ doctorId: workspace.doctor.id, date: today });
  expect(dashboard.stats).toMatchObject({
    totalAppointments: report.total,
    pendingAppointments: report.byStatus.pending,
    confirmedAppointments: report.byStatus.confirmed,
    completed: report.byStatus.completed,
    noShow: report.byStatus.no_show,
    cancelled: report.byStatus.cancelled,
    checkedIn: report.checkedIn,
    unreadNotifications: notifications.unreadCount,
  });
  expect(Object.values(dashboard.stats).every(value => Number.isInteger(value) && value >= 0)).toBeTruthy();
  expect(dashboard.activityByDate).toHaveLength(7);
  expect(dashboard.upcomingSlots.length).toBeLessThanOrEqual(5);
  expect(dashboard.stats.upcomingSlots).toBeGreaterThanOrEqual(dashboard.upcomingSlots.length);

  await page.getByRole('button', { name: /Lịch hẹn hôm nay/ }).click();
  await expect(page.getByRole('heading', { name: 'Lịch hẹn của tôi', exact: true })).toBeVisible();
  await captureWorkspaceView(page, 'doctor', 'appointments');
  for (const [label, screen] of [['Lịch làm việc', 'schedule'], ['Khám bệnh', 'clinical'], ['Hồ sơ bệnh nhân', 'patients']]) {
    const navigationButton = page.locator('.doctor-primary-nav').getByRole('button', { name: label, exact: true });
    await navigationButton.click();
    await expect(navigationButton).toHaveAttribute('aria-current', 'page');
    await captureWorkspaceView(page, 'doctor', screen);
  }
});

test('dashboard trưởng khoa hiển thị 5 chỉ số, biểu đồ và lịch làm việc của khoa @p1 @dashboard @ui @authorization', async ({ page }) => {
  const account = accounts.head;
  expect(account, 'synthetic department head account must be provisioned').toBeTruthy();
  let token = '';
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/doctor/workspace') {
      token = String(request.headers().authorization || '').replace(/^Bearer\s+/i, '');
    }
  });
  await page.goto('/danh-cho-bac-si');
  await page.getByRole('textbox', { name: 'Email' }).fill(account.email);
  await page.getByRole('textbox', { name: 'Mật khẩu' }).fill(account.password);
  await useTestClientIp(page);
  await page.locator('form').getByRole('button', { name: /Đăng nhập/ }).click();
  await expect(page.getByRole('heading', { name: /^Tổng quan khoa/ })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => token).not.toBe('');
  await expect(page.locator('.doctor-primary-nav button')).toHaveText([
    'Tổng quan khoa', 'Bác sĩ trong khoa', 'Lịch làm việc', 'Lịch hẹn của khoa', 'Báo cáo chuyên khoa',
  ]);
  await expect(page.locator('.head-overview-metric')).toHaveCount(5);
  await expect(page.getByRole('heading', { name: 'Lượt khám của khoa' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Lịch làm việc toàn khoa' })).toBeVisible();
  const period = page.getByRole('combobox', { name: 'Khoảng thống kê lượt khám' });
  const refreshed = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === '/api/doctor/department/overview' && url.searchParams.get('days') === '14';
  });
  await period.selectOption('14');
  const overviewResponse = await refreshed;
  expect(overviewResponse.status()).toBe(200);
  const overview = (await overviewResponse.json()).data;
  expect(overview.trend).toHaveLength(14);
  await expect(page.getByRole('status').filter({ hasText: 'Đang tải tổng quan khoa' })).toHaveCount(0);
  await captureWorkspaceView(page, 'department-head', 'dashboard');
  await captureWorkspaceView(page, 'department-head', 'dashboard-mobile', { width: 390, height: 844 });

  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const reportResponse = await page.request.get(`${apiBase}/api/reports/clinic?from=${today}&to=${today}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(reportResponse.status()).toBe(200);
  const report = (await reportResponse.json()).data;
  expect(report).not.toHaveProperty('revenue');
  expect(report).not.toHaveProperty('paymentTotals');
  const adminScheduleResponse = await page.request.get(`${apiBase}/api/admin/schedule`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(adminScheduleResponse.status()).toBe(403);
  await page.locator('.head-overview-metric').filter({ hasText: 'Lịch hẹn hôm nay' }).click();
  await expect(page.getByRole('heading', { name: 'Lịch hẹn của khoa' })).toBeVisible();
  await captureWorkspaceView(page, 'department-head', 'appointments');
  for (const [label, screen] of [['Bác sĩ trong khoa', 'doctors'], ['Lịch làm việc', 'schedule'], ['Báo cáo chuyên khoa', 'report']]) {
    const navigationButton = page.locator('.doctor-primary-nav').getByRole('button', { name: label, exact: true });
    await navigationButton.click();
    await expect(navigationButton).toHaveAttribute('aria-current', 'page');
    await captureWorkspaceView(page, 'department-head', screen);
  }
});

test('admin đăng nhập qua giao diện và xem dashboard @p1 @role @admin', async ({ page }) => {
  const account = accounts.admin;
  expect(account, 'synthetic admin account must be provisioned').toBeTruthy();
  let adminToken = '';
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/admin/dashboard') {
      adminToken = String(request.headers().authorization || '').replace(/^Bearer\s+/i, '');
    }
  });
  await page.goto('/admin');
  await page.locator('.admin-login-form input[type="text"]').fill(account.email);
  await page.locator('.admin-login-form input[type="password"]').fill(account.password);
  await useTestClientIp(page);
  await page.locator('.admin-login-form button[type="submit"]').click();
  await expect(page.getByRole('heading', { name: 'Tổng quan hệ thống' })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.admin-overview-stat')).toHaveCount(4);
  await expect(page.getByRole('heading', { name: 'Xu hướng lịch hẹn' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Trạng thái lịch hẹn' })).toBeVisible();
  await expect.poll(() => adminToken).toBeTruthy();
  await captureWorkspaceView(page, 'admin', 'dashboard');
  await captureWorkspaceView(page, 'admin', 'dashboard-mobile', { width: 390, height: 844 });
  await page.setViewportSize({ width: 1366, height: 768 });
  const scheduleResponse = await page.request.get(`${apiBase}/api/admin/schedule?from=${clinicDate(0)}&to=${clinicDate(6)}&status=all`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  expect(scheduleResponse.status()).toBe(200);
  expect((await scheduleResponse.json()).data.slots).toEqual(expect.any(Array));

  const visualDirectory = path.join(process.env.MIDHEALTH_E2E_ARTIFACT_DIR || path.resolve(__dirname, '..', '..', 'artifacts', 'e2e-manual'), 'workspace-visual-qa', 'admin');
  await fs.mkdir(visualDirectory, { recursive: true });
  await page.screenshot({ path: path.join(visualDirectory, 'dashboard-before-after-after.png'), fullPage: true });
  await page.getByRole('button', { name: 'Lịch làm việc', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lịch làm việc', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ngày', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tuần', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tháng', exact: true })).toBeVisible();
  await expect(page.locator('.admin-calendar-grid.is-week')).toBeVisible();
  await page.screenshot({ path: path.join(visualDirectory, 'schedule-week-after.png'), fullPage: true });
  await page.getByRole('button', { name: 'Tháng', exact: true }).click();
  await expect(page.locator('.admin-calendar-grid.is-month')).toBeVisible();
  await page.screenshot({ path: path.join(visualDirectory, 'schedule-month-after.png'), fullPage: true });
  await captureWorkspaceView(page, 'admin', 'schedule');
});

test('admin quản lý tài khoản, danh mục, báo cáo và nhật ký @p1 @role @admin', async ({ page }) => {
  const account = accounts.admin;
  expect(account, 'synthetic admin account must be provisioned').toBeTruthy();
  let adminToken = '';
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/admin/dashboard') {
      adminToken = String(request.headers().authorization || '').replace(/^Bearer\s+/i, '');
    }
  });

  await page.goto('/admin');
  await page.locator('.admin-login-form input[type="text"]').fill(account.email);
  await page.locator('.admin-login-form input[type="password"]').fill(account.password);
  await useTestClientIp(page);
  await page.locator('.admin-login-form button[type="submit"]').click();
  await expect(page.getByRole('heading', { name: 'Tổng quan hệ thống' })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => adminToken).toBeTruthy();

  const headers = { Authorization: `Bearer ${adminToken}` };
  const createAccount = await page.request.post(`${apiBase}/api/admin/staff-accounts`, {
    headers,
    data: {
      fullName: 'Synthetic E2E Staff',
      email: `e2e-admin-${crypto.randomUUID()}@midhealth.test`,
      password: `E2eLocal!${crypto.randomBytes(8).toString('hex')}`,
    },
  });
  expect(createAccount.status()).toBe(201);
  const createdAccount = (await createAccount.json()).data;
  expect(createdAccount).toMatchObject({ role: 'staff', status: 'active' });

  const updateAccount = await page.request.patch(`${apiBase}/api/admin/users/${createdAccount.id}`, {
    headers,
    data: { status: 'disabled', reason: 'Tài khoản kiểm thử cần xác minh quyền truy cập.' },
  });
  expect(updateAccount.status()).toBe(200);
  expect((await updateAccount.json()).data.status).toBe('disabled');

  const syntheticSpecialtyName = `E2E Specialty ${crypto.randomUUID().slice(0, 8)}`;
  const createSpecialty = await page.request.post(`${apiBase}/api/admin/clinic/catalog`, {
    headers,
    data: { kind: 'specialty', name: syntheticSpecialtyName, consultationFee: 180000, isActive: true },
  });
  expect(createSpecialty.status()).toBe(201);
  const createdSpecialty = (await createSpecialty.json()).data;

  const renamedSpecialtyName = `${syntheticSpecialtyName} Updated`;
  const updateSpecialty = await page.request.post(`${apiBase}/api/admin/clinic/catalog`, {
    headers,
    data: { kind: 'specialty', id: createdSpecialty.id, name: renamedSpecialtyName, consultationFee: 190000, isActive: true },
  });
  expect(updateSpecialty.status()).toBe(200);

  const hideSpecialty = await page.request.post(`${apiBase}/api/admin/clinic/catalog`, {
    headers,
    data: { kind: 'specialty', id: createdSpecialty.id, name: renamedSpecialtyName, consultationFee: 190000, isActive: false },
  });
  expect(hideSpecialty.status()).toBe(200);
  const catalogResponse = await page.request.get(`${apiBase}/api/admin/clinic/catalog`, { headers });
  expect(catalogResponse.status()).toBe(200);
  const catalog = (await catalogResponse.json()).data;
  expect(catalog.specialties.find(item => item.id === createdSpecialty.id)).toMatchObject({
    name: renamedSpecialtyName,
    consultation_fee: 190000,
    is_active: false,
  });

  const dashboardResponse = await page.request.get(`${apiBase}/api/admin/dashboard`, { headers });
  expect(dashboardResponse.status()).toBe(200);
  const dashboard = (await dashboardResponse.json()).data;
  expect(dashboard.users.find(item => item.id === createdAccount.id)).toMatchObject({ role: 'staff', status: 'disabled' });
  const selfChange = await page.request.patch(`${apiBase}/api/admin/users/${dashboard.admin.id}`, {
    headers,
    data: { status: 'disabled', reason: 'Kiểm tra tự khóa account quản trị.' },
  });
  expect(selfChange.status()).toBe(409);

  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const reportResponse = await page.request.get(`${apiBase}/api/reports/clinic?from=${today}&to=${today}`, { headers });
  expect(reportResponse.status()).toBe(200);
  const report = (await reportResponse.json()).data;
  expect(report).toMatchObject({ from: today, to: today });
  expect(Number.isInteger(report.appointments)).toBeTruthy();

  const auditResponse = await page.request.get(`${apiBase}/api/admin/audit-events?page=1&pageSize=50&eventType=user_updated`, { headers });
  expect(auditResponse.status()).toBe(200);
  const audit = (await auditResponse.json()).data;
  const accountAudit = audit.events.find(event => event.entity_id === createdAccount.id && event.event_type === 'user_updated');
  expect(accountAudit).toBeTruthy();
  expect(accountAudit.metadata.reason).toBe('Tài khoản kiểm thử cần xác minh quyền truy cập.');

  const adminNav = page.locator('.admin-primary-nav');
  await adminNav.getByRole('button', { name: 'Tài khoản' }).click();
  await expect(page.locator('.accounts-table')).toBeVisible();
  await captureWorkspaceView(page, 'admin', 'accounts');
  await adminNav.getByRole('button', { name: 'Bác sĩ & chuyên khoa' }).click();
  await expect(page.locator('.catalog-list-card')).toBeVisible();
  await captureWorkspaceView(page, 'admin', 'doctors-specialties');
  await adminNav.getByRole('button', { name: 'Báo cáo' }).click();
  await expect(page.locator('.clinic-analytics')).toBeVisible({ timeout: 20_000 });
  await captureWorkspaceView(page, 'admin', 'reports');
  await adminNav.getByRole('button', { name: 'Nhật ký hoạt động' }).click();
  await expect(page.locator('.audit-summary')).toBeVisible({ timeout: 20_000 });
  await captureWorkspaceView(page, 'admin', 'audit-log');
  await adminNav.getByRole('button', { name: 'Thông tin phòng khám' }).click();
  await expect(page.locator('.clinic-settings-workspace')).toBeVisible();
  await captureWorkspaceView(page, 'admin', 'clinic-settings');
});

test('lễ tân mở đủ năm màn hình, xem dữ liệu tiếp nhận và không truy cập API quản trị/bác sĩ @p1 @role @ui @authorization', async ({ page }) => {
  const account = accounts.staff;
  expect(account, 'synthetic staff account must be provisioned').toBeTruthy();
  let token = '';
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/staff/appointments') {
      token = String(request.headers().authorization || '').replace(/^Bearer\s+/i, '');
    }
  });

  await page.goto('/nhan-vien');
  await page.getByRole('textbox', { name: 'Email' }).fill(account.email);
  await page.getByRole('textbox', { name: 'Mật khẩu' }).fill(account.password);
  await useTestClientIp(page);
  await page.locator('form').getByRole('button', { name: /Đăng nhập/ }).click();
  await expect(page.getByRole('heading', { name: 'Tổng quan lễ tân' })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => token).toBeTruthy();
  await expect(page.locator('.staff-sidebar-nav button')).toHaveText([
    'Tổng quan', 'Lịch hẹn', 'Tiếp nhận bệnh nhân', 'Hồ sơ bệnh nhân', 'Thu phí',
  ]);

  const headers = { Authorization: `Bearer ${token}` };
  const [adminResponse, doctorResponse] = await Promise.all([
    page.request.get(`${apiBase}/api/admin/dashboard`, { headers }),
    page.request.get(`${apiBase}/api/doctor/workspace`, { headers }),
  ]);
  expect(adminResponse.status()).toBe(403);
  expect(doctorResponse.status()).toBe(403);

  const dayPicker = page.getByLabel('Ngày xem tổng quan lễ tân');
  const today = await dayPicker.inputValue();
  const overviewResponse = await page.request.get(`${apiBase}/api/staff/appointments?date=${today}`, { headers });
  expect(overviewResponse.status()).toBe(200);
  const todayAppointments = (await overviewResponse.json()).data;
  expect(todayAppointments.every(row => row.appointment_date === today)).toBe(true);
  await expect(page.locator('.staff-day-metrics strong').first()).toHaveText(String(todayAppointments.length));
  await expect(page.getByRole('heading', { name: 'Bệnh nhân chờ tiếp nhận', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Xem tất cả lịch hẹn trong ngày', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lịch hẹn', exact: true })).toBeVisible();
  await expect(page.getByLabel('Ngày xem lịch hẹn')).toHaveValue(today);
  await expect(page.getByRole('navigation', { name: 'Nhóm trạng thái lịch hẹn' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Điều hướng lễ tân' }).getByRole('button', { name: 'Tổng quan', exact: true }).click();

  await captureWorkspaceView(page, 'staff', 'overview');
  await captureWorkspaceView(page, 'staff', 'overview-mobile', { width: 390, height: 844 });
  const expectedScreens = [
    ['Lịch hẹn', 'appointments', 'Lịch hẹn'],
    ['Tiếp nhận bệnh nhân', 'reception', 'Tiếp nhận bệnh nhân'],
    ['Hồ sơ bệnh nhân', 'patients', 'Hồ sơ bệnh nhân'],
    ['Thu phí', 'payments', 'Thu phí'],
  ];
  for (const [label, screen, heading] of expectedScreens) {
    const navigationButton = page.locator('.staff-sidebar-nav').getByRole('button', { name: label, exact: true });
    await navigationButton.click();
    await expect(navigationButton).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await captureWorkspaceView(page, 'staff', screen);
  }
});

test('admin phân trang danh sách lịch hẹn và xem số điện thoại trong Drawer @p1 @ui @admin', async ({ page }) => {
  const account = accounts.admin;
  expect(account, 'synthetic admin account must be provisioned').toBeTruthy();
  const fixture = await seedAdminAppointments(21);
  const visualDirectory = path.join(process.env.MIDHEALTH_E2E_ARTIFACT_DIR || path.resolve(__dirname, '..', '..', 'artifacts', 'e2e-manual'), 'workspace-visual-qa', 'admin');
  try {
    await fs.mkdir(visualDirectory, { recursive: true });
    await page.goto('/admin');
    await page.locator('.admin-login-form input[type="text"]').fill(account.email);
    await page.locator('.admin-login-form input[type="password"]').fill(account.password);
    await useTestClientIp(page);
    await page.locator('.admin-login-form button[type="submit"]').click();
    await expect(page.getByRole('heading', { name: 'Tổng quan hệ thống' })).toBeVisible({ timeout: 20_000 });
    await page.locator('.admin-primary-nav').getByRole('button', { name: 'Lịch hẹn' }).click();
    await expect(page.getByRole('heading', { name: 'Lịch hẹn', exact: true })).toBeVisible();
    await page.getByRole('group', { name: 'Phạm vi ngày khám' }).getByRole('button', { name: 'Tất cả ngày' }).click();
    await page.getByLabel('Số lịch mỗi trang').selectOption('20');

    await page.getByRole('searchbox', { name: 'Tìm mã lịch, bệnh nhân hoặc số điện thoại' }).fill(fixture.prefix);
    await expect(page.locator('.admin-appointment-pagination')).toContainText('21 lịch');
    await expect(page.locator('.admin-appointment-table tbody tr')).toHaveCount(20);
    await expect(page.locator('.admin-appointment-table tbody')).not.toContainText('0900000000');
    await page.screenshot({ path: path.join(visualDirectory, 'appointments-desktop-after.png'), fullPage: true });

    await page.getByRole('button', { name: 'Trang sau' }).click();
    await expect(page.locator('.admin-appointment-pagination')).toContainText('2 / 2');
    await expect(page.locator('.admin-appointment-table tbody tr')).toHaveCount(1);
    const detailButton = page.locator('.admin-appointment-table tbody tr').filter({ hasText: fixture.prefix })
      .getByRole('button', { name: /Xem chi tiết lịch/ });
    await detailButton.click();
    const drawer = page.locator('.admin-appointment-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText('0900000999', { exact: true })).toBeVisible();
    await page.screenshot({ path: path.join(visualDirectory, 'appointment-drawer-after.png'), fullPage: true });

    for (const viewport of [{ width: 1024, height: 768 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await expect(drawer).toBeVisible();
      const suffix = viewport.width === 1024 ? 'tablet' : 'mobile';
      await page.screenshot({ path: path.join(visualDirectory, `appointment-${suffix}-after.png`), fullPage: true });
    }
  } finally {
    await cleanupAdminAppointmentFixtures(fixture);
  }
});

test('admin hủy lịch chưa thanh toán với lý do và audit atomically @p1 @workflow @admin', async ({ page }) => {
  const account = accounts.admin;
  expect(account, 'synthetic admin account must be provisioned').toBeTruthy();
  const fixture = await seedAdminAppointments(1);
  const appointmentId = fixture.ids[0];
  const reason = 'Người bệnh xác nhận không thể đến khám.';
  try {
    await page.goto('/admin');
    await page.locator('.admin-login-form input[type="text"]').fill(account.email);
    await page.locator('.admin-login-form input[type="password"]').fill(account.password);
    await useTestClientIp(page);
    await page.locator('.admin-login-form button[type="submit"]').click();
    await expect(page.getByRole('heading', { name: 'Tổng quan hệ thống' })).toBeVisible({ timeout: 20_000 });
    await page.locator('.admin-primary-nav').getByRole('button', { name: 'Lịch hẹn' }).click();
    await page.getByRole('group', { name: 'Phạm vi ngày khám' }).getByRole('button', { name: 'Tất cả ngày' }).click();
    await page.getByRole('searchbox', { name: 'Tìm mã lịch, bệnh nhân hoặc số điện thoại' }).fill(fixture.prefix);
    await expect(page.locator('.admin-appointment-table tbody tr')).toHaveCount(1);
    await page.locator('.admin-appointment-table tbody tr').filter({ hasText: fixture.prefix })
      .getByRole('button', { name: /Xem chi tiết lịch/ }).click();
    const drawer = page.locator('.admin-appointment-drawer');
    await expect(drawer.getByRole('button', { name: 'Hủy lịch', exact: true })).toBeVisible();
    await drawer.getByRole('button', { name: 'Hủy lịch', exact: true }).click();

    const confirmation = page.locator('.admin-appointment-modal');
    await confirmation.getByLabel('Lý do').fill(reason);
    await confirmation.getByRole('button', { name: 'Xác nhận', exact: true }).click();
    await expect(page.locator('.admin-appointment-notice')).toContainText('lưu lý do vào nhật ký');

    const [{ data: appointment, error: appointmentError }, { data: events, error: eventError }] = await Promise.all([
      fixture.database.from('appointments').select('status').eq('id', appointmentId).single(),
      fixture.database.from('admin_events').select('metadata').eq('entity_type', 'appointment').eq('entity_id', appointmentId).eq('event_type', 'appointment_status_updated'),
    ]);
    expect(appointmentError).toBeFalsy();
    expect(eventError).toBeFalsy();
    expect(appointment.status).toBe('cancelled');
    expect(events).toHaveLength(1);
    expect(events[0].metadata).toMatchObject({ status_before: 'pending', status_after: 'cancelled', reason });
  } finally {
    await cleanupAdminAppointmentFixtures(fixture);
  }
});

