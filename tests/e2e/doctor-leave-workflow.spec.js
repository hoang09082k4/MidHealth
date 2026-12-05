const { test, expect } = require('@playwright/test');
const { createClient } = require('@supabase/supabase-js');
const { useTestClientIp } = require('./test_client_ip.js');

const accounts = JSON.parse(process.env.MIDHEALTH_E2E_ACCOUNTS_JSON || '{}');
const apiBase = process.env.MIDHEALTH_E2E_API_URL;

async function login(page, account) {
  let token = '';
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/doctor/workspace') token = String(request.headers().authorization || '').replace(/^Bearer\s+/i, '');
  });
  await page.goto('/danh-cho-bac-si');
  await page.getByRole('textbox', { name: 'Email' }).fill(account.email);
  await page.getByRole('textbox', { name: 'Mật khẩu' }).fill(account.password);
  await useTestClientIp(page);
  await page.locator('form').getByRole('button', { name: /Đăng nhập/ }).click();
  await expect(page.getByRole('heading', { name: /Xin chào|Tổng quan/ })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => token).not.toBe('');
  return { Authorization: `Bearer ${token}` };
}

const clinicDate = (date = new Date()) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const addClinicDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const displayDate = date => date.split('-').reverse().join('/');

test('bác sĩ gửi yêu cầu nghỉ và trưởng khoa duyệt, khóa khung giờ an toàn @p1 @leave @ui @authorization', async ({ browser }) => {
  const doctorContext = await browser.newContext();
  const headContext = await browser.newContext();
  const doctorPage = await doctorContext.newPage();
  const headPage = await headContext.newPage();
  const doctorHeaders = await login(doctorPage, accounts.doctor);
  const headHeaders = await login(headPage, accounts.head);
  const date = addClinicDays(clinicDate(), 300 + Math.floor(Math.random() * 20));
  const dateText = displayDate(date);

  await doctorPage.locator('.doctor-primary-nav').getByRole('button', { name: 'Lịch làm việc' }).click();
  await doctorPage.getByRole('navigation', { name: 'Nghiệp vụ lịch cá nhân' }).getByRole('button', { name: 'Yêu cầu thay đổi & nghỉ' }).click();
  await expect(doctorPage.getByRole('heading', { name: 'Tạo yêu cầu thay đổi & nghỉ' })).toBeVisible();
  await doctorPage.getByLabel('Loại yêu cầu').selectOption('annual');
  await doctorPage.getByLabel('Từ ngày').fill(date);
  await doctorPage.getByLabel('Đến ngày').fill(date);
  await doctorPage.getByLabel('Lý do').fill('Annual leave requested for family matters.');
  await expect(doctorPage.getByText('Không có lịch hẹn đã xác nhận hoặc lượt giữ chỗ bị ảnh hưởng.')).toBeVisible();
  const createResponse = doctorPage.waitForResponse(response => response.url().endsWith('/api/doctor/leave-requests') && response.request().method() === 'POST');
  await doctorPage.getByRole('button', { name: 'Gửi yêu cầu nghỉ' }).click();
  const submitted = await createResponse;
  expect(submitted.status()).toBe(201);
  const requestId = (await submitted.json()).data.id;
  const doctorRequest = doctorPage.getByRole('table', { name: 'Lịch sử yêu cầu gần đây' }).getByRole('row').filter({ hasText: dateText });
  await expect(doctorRequest.getByText('Chờ duyệt')).toBeVisible();

  await headPage.locator('.doctor-primary-nav').getByRole('button', { name: 'Lịch làm việc' }).click();
  await headPage.getByRole('navigation', { name: 'Nghiệp vụ lịch làm việc' }).getByRole('button', { name: 'Yêu cầu thay đổi & nghỉ' }).click();
  await expect(headPage.getByRole('heading', { name: 'Danh sách yêu cầu thay đổi & nghỉ' })).toBeVisible();
  const headRequest = headPage.getByRole('table', { name: 'Danh sách yêu cầu thay đổi và nghỉ' }).getByRole('row').filter({ hasText: dateText });
  await headRequest.getByRole('button', { name: /^Chi tiết/ }).click();
  await headPage.getByRole('button', { name: 'Phê duyệt yêu cầu', exact: true }).click();
  await headPage.getByRole('dialog').getByRole('button', { name: 'Xác nhận quyết định' }).click();
  await expect(headRequest.getByText('Đã duyệt')).toBeVisible();

  const database = createClient(process.env.MIDHEALTH_E2E_SUPABASE_URL, process.env.MIDHEALTH_E2E_SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } });
  const [requestRow, audit, notification] = await Promise.all([
    database.from('doctor_leave_requests').select('status,doctor_id,start_date,end_date').eq('id', requestId).single(),
    database.from('admin_events').select('event_type,entity_id').eq('entity_id', requestId).eq('event_type', 'doctor.leave_approved').maybeSingle(),
    database.from('clinic_notifications').select('event_type,metadata').contains('metadata', { leaveRequestId: requestId }).eq('event_type', 'doctor_leave_reviewed').maybeSingle(),
  ]);
  expect(requestRow.error).toBeNull();
  expect(requestRow.data).toMatchObject({ status: 'approved', start_date: date, end_date: date });
  expect(audit.error).toBeNull();
  expect(audit.data.event_type).toBe('doctor.leave_approved');
  expect(notification.error).toBeNull();
  expect(notification.data.event_type).toBe('doctor_leave_reviewed');
  await doctorContext.close();
  await headContext.close();
});
