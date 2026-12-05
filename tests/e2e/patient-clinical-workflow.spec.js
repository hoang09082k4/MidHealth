const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { createClient } = require('@supabase/supabase-js');
const { useTestClientIp } = require('./test_client_ip.js');

const accounts = JSON.parse(process.env.MIDHEALTH_E2E_ACCOUNTS_JSON || '{}');
const localOrigins = new Set(['127.0.0.1', 'localhost', '[::1]']);
const inbucketBase = process.env.MIDHEALTH_E2E_INBUCKET_URL;

async function blockNonLocalRequests(page, externalRequests) {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol) && !localOrigins.has(url.hostname)) {
      externalRequests.push(url.origin);
      return route.abort();
    }
    return route.fallback();
  });
}

async function login(page, account) {
  await page.getByRole('textbox', { name: 'Email' }).fill(account.email);
  await page.getByRole('textbox', { name: 'Mật khẩu' }).fill(account.password);
  await useTestClientIp(page);
  await page.locator('form').getByRole('button', { name: /\u0110\u0103ng nh\u1eadp/, exact: true }).click();
}

async function waitForOtp(email) {
  const deadline = Date.now() + 20_000;
  let lastStatus = 'no response';
  let lastCount = 0;
  let lastSubjects = [];
  while (Date.now() < deadline) {
    const response = await fetch(`${inbucketBase}/api/v1/messages?start=0&limit=50`);
    lastStatus = String(response.status);
    if (response.ok) {
      const summary = await response.json();
      const messages = summary.messages || [];
      lastCount = Array.isArray(messages) ? messages.length : 0;
      lastSubjects = Array.isArray(messages) ? messages.map(item => String(item.Subject || '')).slice(0, 3) : [];
      for (const item of messages) {
        if (!String(item.Subject || '').includes('OTP')) continue;
        if (!(item.To || []).some(recipient => String(recipient.Address || '').toLowerCase() === email.toLowerCase())) continue;
        const detailResponse = await fetch(`${inbucketBase}/api/v1/message/${encodeURIComponent(item.ID)}`);
        if (!detailResponse.ok) continue;
        const detail = await detailResponse.json();
        const content = `${detail.Text || ''} ${detail.HTML || ''}`;
        const otp = content.match(/\b\d{6}\b/);
        if (otp) return otp[0];
      }
    }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw new Error(`No OTP email arrived in the local Inbucket mailbox (HTTP ${lastStatus}; messages=${lastCount}; subjects=${lastSubjects.join('|') || 'none'}).`);
}

function getDatabase() {
  return createClient(
    process.env.MIDHEALTH_E2E_SUPABASE_URL,
    process.env.MIDHEALTH_E2E_SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

test('người bệnh đăng ký, đặt khám, quầy thu đủ và bác sĩ trưởng hoàn tất hồ sơ có đơn thuốc @p0 @workflow', async ({ browser }) => {
  test.setTimeout(480_000);
  const externalRequests = [];
  const patientName = process.env.MIDHEALTH_E2E_PATIENT_NAME;
  const patientPhone = process.env.MIDHEALTH_E2E_PATIENT_PHONE;
  const doctorSlug = process.env.MIDHEALTH_E2E_DOCTOR_SLUG;
  const slotStart = process.env.MIDHEALTH_E2E_SLOT_START;
  const account = accounts.head;
  expect(account && accounts.staff, 'synthetic staff and head accounts must be provisioned').toBeTruthy();

  const patientContext = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' });
  const patientPage = await patientContext.newPage();
  await blockNonLocalRequests(patientPage, externalRequests);
  let patientHistoryToken = '';
  patientPage.on('request', request => {
    if (new URL(request.url()).pathname === '/api/appointments' && request.method() === 'GET') {
      patientHistoryToken = String(request.headers().authorization || '').replace(/^Bearer\s+/i, '');
    }
  });
  await useTestClientIp(patientPage);

  const email = `e2e-${Date.now()}-${crypto.randomBytes(3).toString('hex')}@example.test`;
  const password = `${crypto.randomBytes(16).toString('base64url')}A9!`;
  await patientPage.goto('/dang-ky');
  await patientPage.getByPlaceholder('Nhập email để nhận OTP').fill(email);
  await patientPage.locator('.auth-form').getByRole('button', { name: 'Đăng ký', exact: true }).click();
  await expect(patientPage.locator('.otp-boxes input')).toHaveCount(6);
  const otp = await waitForOtp(email);
  const otpFields = patientPage.locator('.otp-boxes input');
  for (let index = 0; index < 6; index += 1) await otpFields.nth(index).fill(otp[index]);
  await patientPage.getByRole('button', { name: 'Ti\u1ebfp t\u1ee5c', exact: true }).click();
  await expect(patientPage.locator('.signup-password-step input[type="password"]')).toBeVisible();
  await patientPage.locator('.signup-password-step input[type="password"]').fill(password);
  await patientPage.locator('.signup-password-step button[type="submit"]').click();
  await expect(patientPage.locator('.signup-profile-step input').first()).toBeVisible();
  const profileInputs = patientPage.locator('.signup-profile-step input');
  await profileInputs.nth(0).fill(patientName);
  await profileInputs.nth(1).fill(patientPhone);
  await profileInputs.nth(2).fill('1990-03-14');
  await patientPage.locator('.gender-field button').first().click();
  await patientPage.locator('.signup-profile-step select').nth(1).selectOption({ index: 1 });
  await profileInputs.nth(7).fill('Synthetic E2E address');
  await patientPage.locator('.signup-profile-step button[type="submit"]').click();
  await expect(patientPage.locator('.signup-profile-step')).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => new URL(patientPage.url()).pathname).toBe('/');

  await patientPage.goto('/dat-kham/bac-si/' + doctorSlug);
  await expect(patientPage.getByRole('heading').filter({ hasText: 'E2E MidHealth' }).first()).toBeVisible();
  const slotButton = patientPage.getByRole('button', { name: new RegExp(slotStart) }).first();
  await expect(slotButton).toBeVisible({ timeout: 20_000 });
  await slotButton.click();
  await patientPage.getByRole('button', { name: '\u0110\u1eb6T KH\u00c1M NGAY', exact: true }).click();
  await expect(patientPage.locator('.doctor-patient-section')).toBeVisible({ timeout: 20_000 });
  const patientCard = patientPage.locator('.doctor-patient-card').filter({ hasText: patientName });
  await expect(patientCard).toBeVisible();
  await patientCard.locator('button').first().click();
  await patientPage.locator('.doctor-patient-section textarea').first().fill('Synthetic E2E workflow; no real patient data.');
  const database = getDatabase();
  const createBookingResponse = patientPage.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/appointments' && response.request().method() === 'POST');
  await patientPage.locator('.booking-side-card > button').last().click();
  const bookingResponse = await createBookingResponse;
  expect(bookingResponse.status()).toBe(503);
  await expect(patientPage.locator('.booking-message')).toContainText(/li\u00ean h\u1ec7 ph\u00f2ng kh\u00e1m|t\u1ea1i qu\u1ea7y/i);

  // PayPal has no sandbox credentials in this isolated environment. Verify
  // the real patient UI blocks clearly, then seed a synthetic clinic-arrival
  // ticket through the transactional database RPC for staff and doctor E2E.
  const owner = await database.from('patient_profiles').select('id').eq('email', email).single();
  expect(owner.error).toBeNull();
  const profile = await database.from('patient_medical_profiles')
    .select('id,full_name,phone').eq('owner_profile_id', owner.data.id).eq('phone', patientPhone).single();
  expect(profile.error).toBeNull();
  const syntheticBooking = await database.rpc('create_clinic_booking', { booking: {
    owner_profile_id: owner.data.id,
    patient_medical_profile_id: profile.data.id,
    appointment_slot_id: process.env.MIDHEALTH_E2E_SLOT_ID,
    follow_up_from_appointment_id: null,
    appointment_type: 'doctor',
    workplace_text: 'MidHealth E2E',
    clinic_snapshot: { name: 'MidHealth E2E' },
    doctor_id: process.env.MIDHEALTH_E2E_DOCTOR_ID,
    specialty_id: process.env.MIDHEALTH_E2E_SPECIALTY_ID,
    appointment_date: process.env.MIDHEALTH_E2E_SLOT_DATE,
    appointment_time: process.env.MIDHEALTH_E2E_SLOT_START_VALUE,
    appointment_start_time: process.env.MIDHEALTH_E2E_SLOT_START_VALUE,
    appointment_end_time: process.env.MIDHEALTH_E2E_SLOT_END_VALUE,
    appointment_time_text: process.env.MIDHEALTH_E2E_SLOT_START + '-' + process.env.MIDHEALTH_E2E_SLOT_END_VALUE.slice(0, 5),
    patient_name: patientName,
    patient_phone: patientPhone,
    reason: 'Synthetic E2E workflow only; no real patient data.',
    note: null,
    status: 'pending',
    insurance_used: false,
    insurance_rate: 0,
    original_amount: 180000,
    insurance_discount: 0,
    final_amount: 180000,
    payment_status: 'unpaid',
  } });
  expect(syntheticBooking.error).toBeNull();
  const appointmentId = syntheticBooking.data.appointment.id;
  const appointmentCode = syntheticBooking.data.ticket.appointment_code;
  expect(syntheticBooking.data.appointment.status).toBe('pending');
  expect(syntheticBooking.data.appointment.payment_status).toBe('unpaid');
  const [slotYear, slotMonth, slotDay] = process.env.MIDHEALTH_E2E_SLOT_DATE.split('-').map(Number);
  const followUpDate = new Date(Date.UTC(slotYear, slotMonth - 1, slotDay + 1)).toISOString().slice(0, 10);
  const followUpSlotResult = await database.from('appointment_slots').insert({
    doctor_id: process.env.MIDHEALTH_E2E_DOCTOR_ID,
    specialty_id: process.env.MIDHEALTH_E2E_SPECIALTY_ID,
    slot_date: followUpDate,
    start_time: '10:30:00',
    end_time: '11:00:00',
    capacity: 2,
    is_active: true,
  }).select('id').single();
  expect(followUpSlotResult.error).toBeNull();

  const staffContext = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' });
  const staffPage = await staffContext.newPage();
  await blockNonLocalRequests(staffPage, externalRequests);
  let staffToken = '';
  staffPage.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/staff/')) {
      staffToken = String(request.headers().authorization || '').replace(/^Bearer\s+/i, '');
    }
  });
  await staffPage.goto('/nhan-vien');
  await login(staffPage, accounts.staff);
  await staffPage.locator('.staff-sidebar-nav').getByRole('button', { name: 'Tiếp nhận bệnh nhân', exact: true }).click();
  await expect(staffPage.getByRole('heading', { name: 'Tiếp nhận bệnh nhân', exact: true })).toBeVisible();
  expect(appointmentCode).toMatch(/^MHA\d{6}-\d+$/);
  await staffPage.getByLabel('Mã lịch, mã bệnh nhân, họ tên hoặc số điện thoại').fill(appointmentCode);
  await staffPage.getByRole('button', { name: 'Tra cứu', exact: true }).click();
  await expect(staffPage.getByRole('heading', { name: patientName })).toBeVisible();
  await expect.poll(() => staffToken).toBeTruthy();
  const identityMismatch = await staffPage.request.post(`${process.env.MIDHEALTH_E2E_API_URL}/api/staff/check-in`, {
    headers: { Authorization: `Bearer ${staffToken}` },
    data: { code: appointmentCode, patientName, phone: '0000000000', cashReceived: 0, confirmFullPayment: true, idempotencyKey: crypto.randomUUID() },
  });
  expect(identityMismatch.status()).toBe(409);
  expect((await identityMismatch.json()).message).toMatch(/không khớp hồ sơ/i);
  const ticketLookup = await database.from('queue_tickets').select('appointment_id').eq('appointment_code', appointmentCode).single();
  expect(ticketLookup.error).toBeNull();
  expect(ticketLookup.data.appointment_id).toBe(appointmentId);
  let record = await database.from('appointments').select('id,status,checked_in_at,payment_status,full_payment_confirmed_at').eq('id', appointmentId).single();
  expect(record.error).toBeNull();
  expect(record.data.checked_in_at).toBeNull();

  await expect(staffPage.locator('.staff-reception-footer .staff-button-primary')).toBeDisabled();
  await staffPage.locator('.staff-identity-confirm input[type="checkbox"]').check();
  await staffPage.getByLabel('Tiền mặt nhận').fill('200000');
  await expect(staffPage.locator('.staff-reception-footer .staff-button-primary')).toBeDisabled();
  await staffPage.locator('.staff-payment-confirm input[type="checkbox"]').check();
  const receptionVisualDirectory = path.join(process.env.MIDHEALTH_E2E_ARTIFACT_DIR || process.cwd(), 'workflow-visual-qa');
  await fs.mkdir(receptionVisualDirectory, { recursive: true });
  await staffPage.screenshot({ path: path.join(receptionVisualDirectory, 'r03-before-check-in.png'), fullPage: true, animations: 'disabled' });
  await staffPage.locator('.staff-reception-footer .staff-button-primary').click();
  await expect(staffPage.locator('.staff-reception-success')).toContainText('Tiếp nhận thành công', { timeout: 15_000 });
  await staffPage.screenshot({ path: path.join(receptionVisualDirectory, 'r03-after-check-in.png'), fullPage: true, animations: 'disabled' });
  record = await database.from('appointments').select('id,status,checked_in_at,payment_status,full_payment_confirmed_at').eq('id', appointmentId).single();
  expect(record.error).toBeNull();
  expect(record.data.checked_in_at).toBeTruthy();
  expect(record.data.full_payment_confirmed_at).toBeTruthy();
  expect(record.data.payment_status).toBe('paid');
  const counterReceipt = await database.from('payments').select('amount,raw_payload,idempotency_key').eq('appointment_id', appointmentId).eq('provider', 'counter').single();
  expect(counterReceipt.error).toBeNull();
  expect(counterReceipt.data.amount).toBe(180000);
  expect(counterReceipt.data.raw_payload.cash_received).toBe(200000);
  expect(counterReceipt.data.raw_payload.change_due).toBe(20000);
  expect(counterReceipt.data.idempotency_key).toBeTruthy();
  const doctorQueue = await database.from('clinical_encounters').select('doctor_id,status').eq('appointment_id', appointmentId).eq('stage', 1).single();
  expect(doctorQueue.error).toBeNull();
  expect(doctorQueue.data).toMatchObject({ doctor_id: process.env.MIDHEALTH_E2E_DOCTOR_ID, status: 'waiting' });

  const unauthorizedDoctorContext = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' });
  const unauthorizedDoctorPage = await unauthorizedDoctorContext.newPage();
  await blockNonLocalRequests(unauthorizedDoctorPage, externalRequests);
  let unauthorizedDoctorToken = '';
  unauthorizedDoctorPage.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/doctor/')) {
      unauthorizedDoctorToken = String(request.headers().authorization || '').replace(/^Bearer\s+/i, '');
    }
  });
  await unauthorizedDoctorPage.goto('/danh-cho-bac-si');
  await login(unauthorizedDoctorPage, accounts.disabledDoctor);
  await expect(unauthorizedDoctorPage.getByRole('heading', { name: /Xin chào|Tổng quan/ })).toBeVisible({ timeout: 20_000 });
  expect(unauthorizedDoctorToken).toBeTruthy();
  const unauthorizedHistoryResponse = await unauthorizedDoctorPage.request.get(
    `${process.env.MIDHEALTH_E2E_API_URL}/api/doctor/appointments/${appointmentId}/history`,
    { headers: { Authorization: `Bearer ${unauthorizedDoctorToken}` } },
  );
  expect(unauthorizedHistoryResponse.status()).toBe(403);
  await unauthorizedDoctorContext.close();

  const headContext = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' });
  const headPage = await headContext.newPage();
  await blockNonLocalRequests(headPage, externalRequests);
  let headToken = '';
  headPage.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/doctor/')) {
      headToken = String(request.headers().authorization || '').replace(/^Bearer\s+/i, '');
    }
  });
  await headPage.goto('/danh-cho-bac-si');
  await login(headPage, account);
  await expect(headPage.getByRole('heading', { name: /Xin chào|Tổng quan/ })).toBeVisible({ timeout: 20_000 });
  const doctorContext = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' });
  const doctorPage = await doctorContext.newPage();
  let doctorToken = '';
  doctorPage.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/doctor/')) {
      doctorToken = String(request.headers().authorization || '').replace(/^Bearer\s+/i, '');
    }
  });
  await doctorPage.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    window.__midhealthClinicalResponseLost = false;
    window.fetch = async (input, init = {}) => {
      const requestUrl = new URL(typeof input === 'string' ? input : input.url, window.location.href);
      const method = String(init.method || (typeof input === 'string' ? 'GET' : input.method)).toUpperCase();
      const response = await originalFetch(input, init);
      if (requestUrl.pathname.endsWith('/result') && method === 'POST' && response.ok && !window.__midhealthClinicalResponseLost) {
        await response.arrayBuffer();
        window.__midhealthClinicalResponseLost = true;
        throw new Error('Synthetic network failure after the clinical transaction committed.');
      }
      return response;
    };
  });
  await blockNonLocalRequests(doctorPage, externalRequests);
  await doctorPage.goto('/danh-cho-bac-si');
  await login(doctorPage, accounts.doctor);
  await expect(doctorPage.getByRole('heading', { name: /Xin chào|Tổng quan/ })).toBeVisible({ timeout: 20_000 });
  await doctorPage.getByRole('button', { name: /Khám bệnh/ }).click();
  const patientVisit = doctorPage.locator('.doctor-appointment-card').filter({ hasText: patientName });
  await expect(patientVisit).toBeVisible({ timeout: 20_000 });
  await expect(patientVisit.getByRole('button', { name: 'Xác nhận tiếp nhận vào khám', exact: true })).toBeVisible();
  const waitingEncounter = await database.from('clinical_encounters').select('status,doctor_id').eq('appointment_id', appointmentId).eq('stage', 1).single();
  expect(waitingEncounter.error).toBeNull();
  expect(waitingEncounter.data).toMatchObject({ status: 'waiting', doctor_id: process.env.MIDHEALTH_E2E_DOCTOR_ID });
  await patientVisit.getByRole('button', { name: 'Xác nhận tiếp nhận vào khám', exact: true }).click();
  const visitDialog = doctorPage.locator('.personal-inline-visit');
  await expect(visitDialog).toBeVisible();
  await expect(visitDialog.getByRole('tabpanel', { name: 'Thăm khám' })).toBeVisible();
  const initialEncounter = await database.from('clinical_encounters').select('id').eq('appointment_id', appointmentId).eq('stage', 1).single();
  expect(initialEncounter.error).toBeNull();
  await visitDialog.getByRole('tab', { name: 'Thăm khám' }).click();
  for (const field of [
    ['Lý do đến khám', 'Mục kiểm tra E2E'],
    ['Triệu chứng và diễn biến', 'Dữ liệu tổng hợp giả lập cho kiểm thử E2E.'],
  ]) {
    const label = visitDialog.getByLabel(field[0], { exact: false }).first();
    await label.fill(field[1]);
  }
  await visitDialog.getByRole('tabpanel', { name: 'Thăm khám' }).locator('textarea[required]').last().fill('Synthetic exam findings for E2E only.');
  const workflowSteps = visitDialog.locator('select[aria-label^="Trạng thái bước"]');
  const workflowCount = await workflowSteps.count();
  expect(workflowCount).toBeGreaterThan(0);
  for (let index = 0; index < workflowCount; index += 1) await workflowSteps.nth(index).selectOption('not_applicable');
  await visitDialog.getByRole('tab', { name: 'Chẩn đoán' }).click();
  await visitDialog.getByLabel('Chẩn đoán sơ bộ').fill('Kịch bản kiểm thử E2E, không phải chẩn đoán y khoa.');
  await visitDialog.getByLabel('Nhận định chuyên môn').fill('Nội dung giả lập để xác minh lưu trữ kết quả E2E.');
  await visitDialog.getByRole('tab', { name: 'Điều trị & đơn thuốc' }).click();
  await visitDialog.getByLabel('Kế hoạch xử trí / điều trị').fill('Kế hoạch giả lập trong môi trường kiểm thử, không áp dụng điều trị.');
  await visitDialog.getByRole('button', { name: '+ Ghi chỉ định đã quyết định', exact: true }).click();
  const pendingInvestigation = visitDialog.locator('.doctor-investigation-row').last();
  await pendingInvestigation.getByLabel('Tên xét nghiệm / thăm dò').fill('Synthetic blood test E2E');
  await pendingInvestigation.getByLabel('Lý do lâm sàng').fill('Xác minh điều kiện chờ kết quả trong E2E.');
  await expect(pendingInvestigation.getByLabel('Trạng thái')).toHaveValue('pending');
  await visitDialog.getByRole('tab', { name: 'Chẩn đoán' }).click();
  const diagnosisPanel = visitDialog.getByRole('tabpanel', { name: 'Chẩn đoán' });
  await diagnosisPanel.getByLabel('Khoa tiếp nhận').selectOption(process.env.MIDHEALTH_E2E_REFERRAL_SPECIALTY_ID);
  const referralSlotSelect = diagnosisPanel.getByLabel('Bác sĩ và giờ tiếp nhận');
  await expect(referralSlotSelect.locator(`option[value="${process.env.MIDHEALTH_E2E_REFERRAL_SLOT_ID}"]`)).toHaveCount(1, { timeout: 15_000 });
  await referralSlotSelect.selectOption(process.env.MIDHEALTH_E2E_REFERRAL_SLOT_ID);
  expect(await referralSlotSelect.inputValue()).toBe(process.env.MIDHEALTH_E2E_REFERRAL_SLOT_ID);
  const referralReason = 'Cần đánh giá chuyên khoa tiếp theo trong tình huống kiểm thử.';
  await diagnosisPanel.getByLabel('Lý do chuyển khám', { exact: true }).fill(referralReason);
  await diagnosisPanel.getByRole('checkbox', { name: 'Đã trao đổi lý do chuyển và giờ tiếp nhận với người bệnh' }).check();
  const referralResultResponse = doctorPage.waitForResponse(response =>
    new URL(response.url()).pathname === `/api/doctor/encounters/${initialEncounter.data.id}/result`
      && response.request().method() === 'POST');
  await visitDialog.getByRole('tab', { name: 'Tổng kết' }).click();
  await visitDialog.getByRole('button', { name: 'Lưu kết quả và chuyển khoa', exact: true }).click();
  const referralResult = await referralResultResponse;
  expect(referralResult.status()).toBe(200);
  await expect.poll(() => doctorPage.evaluate(() => window.__midhealthClinicalResponseLost)).toBe(true);
  await expect(visitDialog.getByRole('alert')).toContainText('Không kết nối được máy chủ');
  const committed = await database.from('clinical_note_addenda').select('content').eq('appointment_id', appointmentId);
  expect(committed.error).toBeNull();
  expect(committed.data.filter(row => row.content.includes(initialEncounter.data.id))).toHaveLength(1);
  const retryResultResponse = doctorPage.waitForResponse(response =>
    new URL(response.url()).pathname === `/api/doctor/encounters/${initialEncounter.data.id}/result`
      && response.request().method() === 'POST');
  await visitDialog.getByRole('button', { name: 'Lưu kết quả và chuyển khoa', exact: true }).click();
  const retryResult = await retryResultResponse;
  expect(retryResult.status()).toBe(200);
  await expect(visitDialog).toBeHidden({ timeout: 20_000 });
  await expect(doctorPage.getByRole('complementary', { name: 'Thông tin bệnh nhân' })
    .getByText(process.env.MIDHEALTH_E2E_REFERRAL_SPECIALTY_NAME, { exact: true })).toBeVisible();
  await expect(patientVisit.getByRole('button', { name: 'Kết luận lượt khám', exact: true })).toHaveCount(0);
  const retriedEncounterDetails = await database.from('clinical_note_addenda')
    .select('content').eq('appointment_id', appointmentId);
  expect(retriedEncounterDetails.error).toBeNull();
  expect(retriedEncounterDetails.data.filter(row => String(row.content || '').includes(initialEncounter.data.id)))
    .toHaveLength(1);

  const referralContext = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' });
  const referralDoctorPage = await referralContext.newPage();
  await blockNonLocalRequests(referralDoctorPage, externalRequests);
  await referralDoctorPage.goto('/danh-cho-bac-si');
  await login(referralDoctorPage, accounts.referralDoctor);
  await expect(referralDoctorPage.getByRole('heading', { name: /Xin chào|Tổng quan/ })).toBeVisible({ timeout: 20_000 });
  await referralDoctorPage.getByRole('button', { name: /Khám bệnh/ }).click();
  const referredVisit = referralDoctorPage.locator('.doctor-appointment-card').filter({ hasText: patientName });
  await expect(referredVisit.locator('.doctor-incoming-referral')).toContainText(process.env.MIDHEALTH_E2E_REFERRAL_SPECIALTY_NAME, { timeout: 20_000 });
  await expect(referralDoctorPage.getByRole('complementary', { name: 'Thông tin bệnh nhân' }).getByText(referralReason)).toBeVisible();
  await referredVisit.getByRole('button', { name: 'Tiếp nhận lượt chuyển đến', exact: true }).click();
  const referralDialog = referralDoctorPage.locator('.personal-inline-visit');
  await expect(referralDialog.getByRole('tabpanel', { name: 'Thăm khám' })).toBeVisible({ timeout: 15_000 });
  for (const [label, value] of [
    ['Lý do đến khám', 'Tiếp nhận chuyên khoa E2E'],
    ['Triệu chứng và diễn biến', 'Dữ liệu chuyển khoa tổng hợp cho E2E.'],
  ]) await referralDialog.getByLabel(label, { exact: false }).first().fill(value);
  await referralDialog.getByRole('tabpanel', { name: 'Thăm khám' }).locator('textarea[required]').last().fill('Synthetic referral exam findings for E2E only.');
  const referralSteps = referralDialog.locator('select[aria-label^="Trạng thái bước"]');
  const referralStepCount = await referralSteps.count();
  expect(referralStepCount).toBeGreaterThan(0);
  for (let index = 0; index < referralStepCount; index += 1) await referralSteps.nth(index).selectOption('not_applicable');
  await referralDialog.getByRole('tab', { name: 'Chẩn đoán' }).click();
  await referralDialog.getByLabel('Chẩn đoán sơ bộ').fill('Kiểm thử chuyển khoa E2E, không phải chẩn đoán y khoa.');
  await referralDialog.getByLabel('Nhận định chuyên môn').fill('Nhận định giả lập để kiểm tra liên vai trò.');
  await referralDialog.getByRole('tab', { name: 'Điều trị & đơn thuốc' }).click();
  await referralDialog.getByLabel('Kế hoạch xử trí / điều trị').fill('Kế hoạch giả lập chỉ dùng trong database kiểm thử.');
  await referralDialog.getByRole('tab', { name: 'Tổng kết' }).click();
  await referralDialog.getByRole('button', { name: 'Lưu kết quả khám', exact: true }).click();
  await expect(referralDialog).toBeHidden({ timeout: 20_000 });
  const referralAccount = await database.from('app_users').select('id').eq('doctor_id', process.env.MIDHEALTH_E2E_REFERRAL_DOCTOR_ID).single();
  expect(referralAccount.error).toBeNull();
  const encountersAfterReferral = await database.from('clinical_encounters')
    .select('id,stage,doctor_id,specialty_id,status,accepted_by,referral_checked_in_at')
    .eq('appointment_id', appointmentId).order('stage');
  expect(encountersAfterReferral.error).toBeNull();
  expect(encountersAfterReferral.data).toHaveLength(2);
  expect(encountersAfterReferral.data[0].status).toBe('completed');
  expect(encountersAfterReferral.data[1].stage).toBe(2);
  expect(encountersAfterReferral.data[1].doctor_id).toBe(process.env.MIDHEALTH_E2E_REFERRAL_DOCTOR_ID);
  expect(encountersAfterReferral.data[1].accepted_by).toBe(referralAccount.data.id);
  expect(encountersAfterReferral.data[1].status).toBe('completed');
  expect(encountersAfterReferral.data[1].referral_checked_in_at).toBeNull();
  const referralNotification = await database.from('clinic_notifications')
    .select('recipient_user_id,event_type,title,message,metadata')
    .eq('event_key', `encounter_assigned:${encountersAfterReferral.data[1].id}`).single();
  expect(referralNotification.error).toBeNull();
  expect(referralNotification.data.recipient_user_id).toBe(referralAccount.data.id);
  expect(referralNotification.data.event_type).toBe('encounter_assigned');
  expect(referralNotification.data.metadata.referredSlotId).toBe(process.env.MIDHEALTH_E2E_REFERRAL_SLOT_ID);
  expect(referralNotification.data.metadata.referralStartTime).toBe(process.env.MIDHEALTH_E2E_SLOT_START_VALUE);
  expect(referralNotification.data.message).toContain(process.env.MIDHEALTH_E2E_SLOT_START);

  expect(doctorToken).toBeTruthy();
  expect(headToken).toBeTruthy();
  for (const path of ['consultations', 'medical-record-reviews', 'medical-record-reviews/reviewable']) {
    const response = await headPage.request.get(`${process.env.MIDHEALTH_E2E_API_URL}/api/doctor/${path}`, {
      headers: { Authorization: `Bearer ${headToken}` },
    });
    expect(response.status()).toBe(404);
  }
  const initialEncounterDetails = await database.from('clinical_note_addenda')
    .select('content,created_at').eq('appointment_id', appointmentId).order('created_at', { ascending: true });
  expect(initialEncounterDetails.error).toBeNull();
  const initialDetailsMarker = `Kết quả khám chuyên khoa [${initialEncounter.data.id}]: `;
  const pendingDetailsRow = initialEncounterDetails.data.find(row => String(row.content || '').startsWith(initialDetailsMarker));
  expect(pendingDetailsRow).toBeTruthy();
  const pendingDetails = JSON.parse(pendingDetailsRow.content.slice(initialDetailsMarker.length));
  expect(pendingDetails.investigations).toContainEqual(expect.objectContaining({
    name: 'Synthetic blood test E2E', status: 'pending',
  }));
  const testMedicine = {
    name: 'Thuốc kiểm thử tổng hợp E2E', dosage: 'Thông số kiểm thử', frequency: 'Tần suất kiểm thử',
    duration: 'Thời gian kiểm thử', route: 'Đường dùng kiểm thử', quantity: 1,
  };
  const pendingPrescriptionResponse = await headPage.request.put(
    `${process.env.MIDHEALTH_E2E_API_URL}/api/doctor/prescriptions/${appointmentId}`,
    { headers: { Authorization: `Bearer ${headToken}` }, data: { medicines: [testMedicine], allergiesReviewed: true } },
  );
  expect(pendingPrescriptionResponse.status()).toBe(409);
  expect((await pendingPrescriptionResponse.json()).message).toContain('kết quả cận lâm sàng');
  const orderWhileLabPending = await database.from('doctor_prescription_orders')
    .select('id').eq('appointment_id', appointmentId).maybeSingle();
  expect(orderWhileLabPending.error).toBeNull();
  expect(orderWhileLabPending.data).toBeNull();

  const reviewedDetails = {
    ...pendingDetails,
    investigations: pendingDetails.investigations.map(item => item.name === 'Synthetic blood test E2E'
      ? { ...item, status: 'result_reviewed', result: 'Kết quả tổng hợp đã được bác sĩ xem trong E2E.' }
      : item),
    expectedUpdatedAt: pendingDetailsRow.created_at,
    editMode: true,
  };
  const reviewedResultResponse = await doctorPage.request.post(
    `${process.env.MIDHEALTH_E2E_API_URL}/api/doctor/encounters/${initialEncounter.data.id}/result-details`,
    { headers: { Authorization: `Bearer ${doctorToken}` }, data: reviewedDetails },
  );
  expect(reviewedResultResponse.status(), await reviewedResultResponse.text()).toBe(200);
  const invalidDoseResponse = await headPage.request.put(
    `${process.env.MIDHEALTH_E2E_API_URL}/api/doctor/prescriptions/${appointmentId}`,
    { headers: { Authorization: `Bearer ${headToken}` }, data: {
      medicines: [{ ...testMedicine, quantity: 1001 }], allergiesReviewed: true,
    } },
  );
  expect(invalidDoseResponse.status()).toBe(400);
  const orderAfterInvalidDose = await database.from('doctor_prescription_orders')
    .select('id').eq('appointment_id', appointmentId).maybeSingle();
  expect(orderAfterInvalidDose.error).toBeNull();
  expect(orderAfterInvalidDose.data).toBeNull();

  await doctorPage.getByRole('button', { name: /Khám bệnh/ }).click();
  await doctorPage.getByRole('button', { name: 'Làm mới', exact: true }).click();
  const doctorPatientVisit = doctorPage.locator('.doctor-appointment-card').filter({ hasText: patientName });
  await expect(doctorPatientVisit.getByRole('button', { name: 'Kê đơn', exact: true })).toBeVisible({ timeout: 20_000 });
  const prescriptionCard = doctorPatientVisit;
  await prescriptionCard.getByRole('button', { name: 'Kê đơn', exact: true }).click();
  const prescriptionDialog = doctorPage.getByRole('dialog', { name: /Kê đơn thuốc/ });
  await expect(prescriptionDialog).toBeVisible();
  await prescriptionDialog.getByRole('button', { name: '+ Thêm thuốc', exact: true }).click();
  const medicineValues = [
    ['Tên thuốc, hàm lượng', 'Thuốc kiểm thử tổng hợp E2E'],
    ['Liều dùng', 'Thông số kiểm thử'],
    ['Số lần dùng', 'Tần suất kiểm thử'],
    ['Đường dùng', 'Đường dùng kiểm thử'],
    ['Thời gian dùng', 'Thời gian kiểm thử'],
  ];
  for (const [label, value] of medicineValues) await prescriptionDialog.getByLabel(label, { exact: false }).first().fill(value);
  await prescriptionDialog.getByLabel(/Tôi đã đối chiếu dị ứng và tiền sử thuốc/).check();
  await prescriptionDialog.getByRole('button', { name: 'Lưu đơn thuốc vào hồ sơ', exact: true }).click();
  await expect(prescriptionDialog).toBeHidden({ timeout: 20_000 });
  const savedPrescription = await database.from('prescription_items').select('medicine_name').eq('appointment_id', appointmentId);
  expect(savedPrescription.error).toBeNull();
  expect(savedPrescription.data).toHaveLength(1);

  await prescriptionCard.getByRole('button', { name: 'Cập nhật đơn thuốc', exact: true }).click();
  const updatePrescriptionDialog = doctorPage.getByRole('dialog', { name: /Cập nhật đơn thuốc/ });
  await expect(updatePrescriptionDialog).toBeVisible();
  await updatePrescriptionDialog.getByLabel('Liều dùng', { exact: false }).first().fill('Thông số kiểm thử đã chỉnh sửa');
  await updatePrescriptionDialog.getByLabel(/Tôi đã đối chiếu dị ứng và tiền sử thuốc/).check();
  await updatePrescriptionDialog.getByRole('button', { name: 'Lưu đơn thuốc vào hồ sơ', exact: true }).click();
  await expect(updatePrescriptionDialog).toBeHidden({ timeout: 20_000 });
  const updatedPrescription = await database.from('prescription_items')
    .select('medicine_name,dosage').eq('appointment_id', appointmentId).single();
  expect(updatedPrescription.error).toBeNull();
  expect(updatedPrescription.data.dosage).toBe('Thông số kiểm thử đã chỉnh sửa');

  const noPrescriptionResponse = await headPage.request.post(
    `${process.env.MIDHEALTH_E2E_API_URL}/api/doctor/prescriptions/${appointmentId}/no-medication`,
    { headers: { Authorization: `Bearer ${headToken}` }, data: {
      decisionNote: 'Không có chỉ định dùng thuốc theo kết luận lượt khám E2E.',
      confirmPrescriptionWithdrawal: true,
    } },
  );
  expect(noPrescriptionResponse.status()).toBe(200);
  await doctorPage.getByRole('button', { name: 'Làm mới', exact: true }).click();
  await expect(prescriptionCard).toContainText('Đã ghi nhận quyết định không kê thuốc.');
  const noPrescriptionOrder = await database.from('doctor_prescription_orders')
    .select('id,prescription_status,decision_note').eq('appointment_id', appointmentId).single();
  expect(noPrescriptionOrder.error).toBeNull();
  expect(noPrescriptionOrder.data.prescription_status).toBe('not_indicated');
  expect(noPrescriptionOrder.data.decision_note).toContain('Không có chỉ định');
  const withdrawnPrescription = await database.from('prescription_items').select('id').eq('appointment_id', appointmentId);
  expect(withdrawnPrescription.error).toBeNull();
  expect(withdrawnPrescription.data).toHaveLength(0);
  const prescriptionRevisions = await database.from('doctor_prescription_order_revisions')
    .select('prescription_status,medicines').eq('prescription_order_id', noPrescriptionOrder.data.id).order('saved_at', { ascending: true });
  expect(prescriptionRevisions.error).toBeNull();
  expect(prescriptionRevisions.data).toHaveLength(2);
  expect(prescriptionRevisions.data[0].prescription_status).toBe('prescribed');
  expect(prescriptionRevisions.data[0].medicines).toHaveLength(1);
  expect(prescriptionRevisions.data[0].medicines[0].dosage).toBe('Thông số kiểm thử');
  expect(prescriptionRevisions.data[1].prescription_status).toBe('prescribed');
  expect(prescriptionRevisions.data[1].medicines[0].dosage).toBe('Thông số kiểm thử đã chỉnh sửa');

  await doctorPage.getByRole('button', { name: /Khám bệnh/ }).click();
  await expect(doctorPage.locator('.doctor-appointment-card').filter({ hasText: patientName })).toBeVisible();
  const finalVisit = doctorPage.locator('.doctor-appointment-card').filter({ hasText: patientName });
  await expect(finalVisit.getByRole('button', { name: 'Kết luận lượt khám', exact: true })).toBeEnabled({ timeout: 15_000 });
  await finalVisit.getByRole('button', { name: 'Kết luận lượt khám', exact: true }).click();
  const finalDialog = doctorPage.getByRole('region', { name: /Kết luận lượt khám/ });
  await finalDialog.getByLabel('Tóm tắt lần khám').fill('Tóm tắt kịch bản kiểm thử E2E giả lập.');
  await finalDialog.getByLabel('Chẩn đoán cuối').fill('Kịch bản E2E tổng hợp, không phải kết luận y khoa.');
  await finalDialog.getByLabel('Điều trị và hướng dẫn chăm sóc').fill('Hướng dẫn giả lập chỉ để kiểm tra lưu hồ sơ trên database tạm.');
  await finalDialog.getByLabel('Ngày dự kiến').fill(followUpDate);
  await finalDialog.getByLabel('Mục đích tái khám').fill('Theo dõi kết quả sau lần khám E2E.');
  await finalDialog.getByLabel('Hướng dẫn người bệnh').fill('Tái khám theo ngày đã hẹn và mang theo kết quả liên quan.');
  const finalizeButton = finalDialog.getByRole('button', { name: 'Hoàn tất hồ sơ', exact: true });
  await finalizeButton.click();
  await expect(finalDialog.getByRole('alert')).toContainText('Appointment has not started');
  record = await database.from('appointments').select('status').eq('id', appointmentId).single();
  expect(record.error).toBeNull();
  expect(record.data.status).toBe('confirmed');
  // Keep the business check above real: the application must reject a visit
  // before its start time. Then advance only this disposable E2E appointment
  // fixture so the finalization workflow does not wait several wall-clock
  // minutes for a scheduled slot.
  const advanceIsolatedAppointment = await database.from('appointments')
    .update({ appointment_time: '00:00:00', appointment_start_time: '00:00:00' })
    .eq('id', appointmentId).select('id').single();
  expect(advanceIsolatedAppointment.error).toBeNull();
  await finalizeButton.click();
  await expect(finalDialog).toBeHidden({ timeout: 20_000 });
  await expect(finalVisit.locator('.personal-visit-identity').getByText('Hoàn thành', { exact: true })).toBeVisible({ timeout: 15_000 });

  record = await database.from('appointments').select('id,status,checked_in_at,full_payment_confirmed_at').eq('id', appointmentId).single();
  expect(record.error).toBeNull();
  expect(record.data.status).toBe('completed');
  const clinicalNote = await database.from('appointment_clinical_notes').select('summary,diagnosis,care_plan').eq('appointment_id', appointmentId).single();
  expect(clinicalNote.error).toBeNull();
  expect(clinicalNote.data.diagnosis).toContain('Kịch bản E2E');
  const followUpRecommendation = await database.from('appointment_clinical_notes')
    .select('follow_up_date,follow_up_purpose,follow_up_instructions').eq('appointment_id', appointmentId).single();
  expect(followUpRecommendation.error).toBeNull();
  expect(followUpRecommendation.data).toMatchObject({
    follow_up_date: followUpDate,
    follow_up_purpose: 'Theo dõi kết quả sau lần khám E2E.',
    follow_up_instructions: 'Tái khám theo ngày đã hẹn và mang theo kết quả liên quan.',
  });
  const order = await database.from('doctor_prescription_orders').select('prescription_status').eq('appointment_id', appointmentId).single();
  expect(order.error).toBeNull();
  expect(order.data.prescription_status).toBe('not_indicated');
  const medicines = await database.from('prescription_items').select('medicine_name,quantity').eq('appointment_id', appointmentId);
  expect(medicines.error).toBeNull();
  expect(medicines.data).toHaveLength(0);

  await patientPage.goto('/dat-kham');
  const followUpCard = patientPage.locator('.booking-personal-followups article').filter({ hasText: patientName });
  await expect(followUpCard).toContainText('Theo dõi kết quả sau lần khám E2E.', { timeout: 20_000 });
  await expect(followUpCard).toContainText('Tái khám theo ngày đã hẹn và mang theo kết quả liên quan.');
  expect(patientHistoryToken).toBeTruthy();
  const ownClinicalHistoryResponse = await patientPage.request.get(
    `${process.env.MIDHEALTH_E2E_API_URL}/api/appointments`,
    { headers: { Authorization: `Bearer ${patientHistoryToken}` } },
  );
  expect(ownClinicalHistoryResponse.status()).toBe(200);
  const ownClinicalHistory = (await ownClinicalHistoryResponse.json()).data;
  const ownCompletedVisit = ownClinicalHistory.find(visit => visit.id === appointmentId);
  expect(ownCompletedVisit).toBeTruthy();
  expect(ownCompletedVisit.visitResult.diagnosis).toContain('Kịch bản E2E');
  expect(ownCompletedVisit.prescriptionStatus).toBe('not_indicated');
  expect(ownCompletedVisit.specialtyResults).toHaveLength(2);
  await followUpCard.getByRole('button', { name: 'Đặt lịch với bác sĩ cũ', exact: true }).click();
  await expect(patientPage.locator('.booking-followup-context')).toContainText(followUpDate.split('-').reverse().join('/'));
  const [, followUpMonth, followUpDay] = followUpDate.split('-');
  const followUpDateLabel = `${followUpDay}-${followUpMonth}`;
  const availableFollowUpDate = patientPage.locator('.booking-date-row button').filter({ hasText: followUpDateLabel });
  await expect(availableFollowUpDate).toHaveCount(1);
  await availableFollowUpDate.click();
  await patientPage.getByRole('button', { name: /10:30/ }).click();
  await patientPage.getByRole('button', { name: 'ĐẶT KHÁM NGAY', exact: true }).click();
  await expect(patientPage.locator('.doctor-patient-section')).toBeVisible();
  await expect(patientPage.locator('.booking-followup-context-note')).toContainText('không thể đổi người bệnh');
  const linkedPatientCards = patientPage.locator('.doctor-patient-section .doctor-patient-card');
  await expect(linkedPatientCards).toHaveCount(1);
  await expect(linkedPatientCards.first()).toContainText(patientName);
  const followUpBookingResponsePromise = patientPage.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/appointments' && response.request().method() === 'POST');
  await patientPage.locator('.booking-side-card > button').last().click();
  const followUpBookingResponse = await followUpBookingResponsePromise;
  expect(followUpBookingResponse.status()).toBe(503);
  await expect(patientPage.locator('.booking-message')).toContainText(/liên hệ phòng khám|tại quầy/i);

  const linkedFollowUpResult = await database.rpc('create_clinic_booking', { booking: {
    owner_profile_id: owner.data.id,
    patient_medical_profile_id: profile.data.id,
    appointment_slot_id: followUpSlotResult.data.id,
    follow_up_from_appointment_id: appointmentId,
    appointment_type: 'doctor',
    workplace_text: 'MidHealth E2E',
    clinic_snapshot: { name: 'MidHealth E2E' },
    doctor_id: process.env.MIDHEALTH_E2E_DOCTOR_ID,
    specialty_id: process.env.MIDHEALTH_E2E_SPECIALTY_ID,
    appointment_date: followUpDate,
    appointment_time: '10:30:00',
    appointment_start_time: '10:30:00',
    appointment_end_time: '11:00:00',
    appointment_time_text: '10:30-11:00',
    patient_name: patientName,
    patient_phone: patientPhone,
    reason: 'Tái khám theo dặn dò trong E2E tổng hợp.',
    note: null,
    status: 'pending',
    insurance_used: false,
    insurance_rate: 0,
    original_amount: 180000,
    insurance_discount: 0,
    final_amount: 180000,
    payment_status: 'unpaid',
  } });
  expect(linkedFollowUpResult.error).toBeNull();
  expect(linkedFollowUpResult.data.appointment).toMatchObject({
    owner_profile_id: owner.data.id,
    patient_medical_profile_id: profile.data.id,
    follow_up_from_appointment_id: appointmentId,
    appointment_slot_id: followUpSlotResult.data.id,
    appointment_date: followUpDate,
  });

  await headPage.getByRole('button', { name: /Báo cáo/ }).click();
  const reportDownloadButton = headPage.getByRole('button', { name: 'Xuất báo cáo CSV', exact: true });
  await expect(reportDownloadButton).toBeEnabled({ timeout: 20_000 });
  const [reportDownload] = await Promise.all([
    headPage.waitForEvent('download'),
    reportDownloadButton.click(),
  ]);
  expect(reportDownload.suggestedFilename()).toMatch(/^midhealth-bao-cao-khoa-/);
  const reportCsvPath = await reportDownload.path();
  const reportCsv = (await fs.readFile(reportCsvPath, 'utf8')).replace(/^\uFEFF/, '');
  expect(reportCsv).toContain('"Bác sĩ","Chức danh","Lượt khám"');
  expect(reportCsv).not.toContain(patientName);

  // Model a prior visit from yesterday with today's referred slot. This uses
  // the real clinic date and the isolated database; it does not alter the clock.
  const [year, month, day] = process.env.MIDHEALTH_E2E_SLOT_DATE.split('-').map(Number);
  const historicalDate = new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
  const historicalTime = '10:00:00';
  const historicalEndTime = '10:30:00';
  const historicalAt = `${historicalDate}T10:30:00+07:00`;
  const referralPatientName = `${patientName} — lượt chuyển khác ngày`;
  const referralPatientPhone = `09${crypto.randomInt(10000000, 99999999)}`;
  const [staffUser, headUser] = await Promise.all([
    database.from('app_users').select('id').eq('firebase_uid', accounts.staff.uid).single(),
    database.from('app_users').select('id,doctor_id').eq('firebase_uid', accounts.head.uid).single(),
  ]);
  expect(staffUser.error).toBeNull();
  expect(headUser.error).toBeNull();

  const referralPatientResult = await database.from('patient_medical_profiles').insert({
    owner_profile_id: owner.data.id,
    relationship: 'Người thân',
    full_name: referralPatientName,
    phone: referralPatientPhone,
    date_of_birth: '2012-05-17',
    gender: 'other',
    is_primary: false,
    medical_history: 'Synthetic E2E referral check-in fixture.',
  }).select('id').single();
  expect(referralPatientResult.error).toBeNull();

  const sourceSlotDate = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
  const sourceSlotResult = await database.from('appointment_slots').insert({
    doctor_id: process.env.MIDHEALTH_E2E_DOCTOR_ID,
    specialty_id: process.env.MIDHEALTH_E2E_SPECIALTY_ID,
    slot_date: sourceSlotDate,
    start_time: historicalTime,
    end_time: historicalEndTime,
    capacity: 1,
    is_active: true,
  }).select('id').single();
  expect(sourceSlotResult.error).toBeNull();
  const sourceBookingResult = await database.rpc('create_clinic_booking', { booking: {
    owner_profile_id: owner.data.id,
    patient_medical_profile_id: referralPatientResult.data.id,
    appointment_slot_id: sourceSlotResult.data.id,
    follow_up_from_appointment_id: null,
    appointment_type: 'doctor',
    workplace_text: 'MidHealth E2E',
    clinic_snapshot: { name: 'MidHealth E2E' },
    doctor_id: process.env.MIDHEALTH_E2E_DOCTOR_ID,
    specialty_id: process.env.MIDHEALTH_E2E_SPECIALTY_ID,
    appointment_date: sourceSlotDate,
    appointment_time: historicalTime,
    appointment_start_time: historicalTime,
    appointment_end_time: historicalEndTime,
    appointment_time_text: '10:00-10:30',
    patient_name: referralPatientName,
    patient_phone: referralPatientPhone,
    reason: 'Synthetic prior visit for cross-day referral check-in.',
    note: null,
    status: 'pending',
    insurance_used: false,
    insurance_rate: 0,
    original_amount: 180000,
    insurance_discount: 0,
    final_amount: 180000,
    payment_status: 'unpaid',
  } });
  expect(sourceBookingResult.error).toBeNull();
  const historicalAppointmentId = sourceBookingResult.data.appointment.id;
  const crossDayAppointmentCode = sourceBookingResult.data.ticket.appointment_code;

  const historicalSlotResult = await database.from('appointment_slots').insert({
    doctor_id: process.env.MIDHEALTH_E2E_DOCTOR_ID,
    specialty_id: process.env.MIDHEALTH_E2E_SPECIALTY_ID,
    slot_date: historicalDate,
    start_time: historicalTime,
    end_time: historicalEndTime,
    capacity: 1,
    is_active: true,
  }).select('id').single();
  expect(historicalSlotResult.error).toBeNull();
  const historicalSlotBookingResult = await database.from('appointment_slots')
    .update({ booked_count: 1 }).eq('id', historicalSlotResult.data.id);
  expect(historicalSlotBookingResult.error).toBeNull();

  const historicalAppointmentResult = await database.from('appointments').update({
    appointment_slot_id: historicalSlotResult.data.id,
    appointment_date: historicalDate,
    appointment_time: historicalTime,
    appointment_time_text: '10:00-10:30',
    appointment_start_time: historicalTime,
    appointment_end_time: historicalEndTime,
    status: 'confirmed',
    payment_status: 'paid',
    full_payment_confirmed_at: historicalAt,
    full_payment_confirmed_by: staffUser.data.id,
    checked_in_at: historicalAt,
    checked_in_by: staffUser.data.id,
  }).eq('id', historicalAppointmentId).select('id').single();
  expect(historicalAppointmentResult.error).toBeNull();
  const ticketResult = await database.from('queue_tickets').update({ status: 'done' }).eq('appointment_id', historicalAppointmentId);
  expect(ticketResult.error).toBeNull();
  const paidRecordResult = await database.from('payments').insert({
    appointment_id: historicalAppointmentId,
    owner_profile_id: owner.data.id,
    amount: 180000,
    currency: 'VND',
    method: 'cash',
    provider: 'counter',
    status: 'paid',
    transaction_code: `E2E-REFERRAL-PAID-${crypto.randomUUID()}`,
    receipt_number: `E2E-REFERRAL-${historicalAppointmentId.slice(0, 8)}`,
    raw_payload: { purpose: 'synthetic historical visit' },
    paid_at: historicalAt,
  });
  expect(paidRecordResult.error).toBeNull();

  const crossDayEncountersResult = await database.from('clinical_encounters').insert([
    {
      appointment_id: historicalAppointmentId,
      stage: 1,
      specialty_id: process.env.MIDHEALTH_E2E_SPECIALTY_ID,
      doctor_id: headUser.data.doctor_id,
      status: 'completed',
      accepted_by: headUser.data.id,
      accepted_at: historicalAt,
      symptoms: 'Synthetic prior visit for referral E2E.',
      provisional_diagnosis: 'Synthetic test fixture; not a medical diagnosis.',
      completed_by: headUser.data.id,
      completed_at: historicalAt,
    },
    {
      appointment_id: historicalAppointmentId,
      stage: 2,
      specialty_id: process.env.MIDHEALTH_E2E_REFERRAL_SPECIALTY_ID,
      doctor_id: process.env.MIDHEALTH_E2E_REFERRAL_DOCTOR_ID,
      status: 'waiting',
      referred_slot_id: process.env.MIDHEALTH_E2E_REFERRAL_SLOT_ID,
    },
  ]).select('id,stage,status,referral_checked_in_at');
  expect(crossDayEncountersResult.error).toBeNull();
  expect(crossDayEncountersResult.data).toHaveLength(2);
  const crossDayReferral = crossDayEncountersResult.data.find(encounter => encounter.stage === 2);
  expect(crossDayReferral?.status).toBe('waiting');

  await referralDoctorPage.getByRole('button', { name: /Khám bệnh/ }).click();
  await referralDoctorPage.getByRole('button', { name: 'Làm mới', exact: true }).click();
  await referralDoctorPage.locator('.personal-exam-queue').getByRole('button')
    .filter({ hasText: referralPatientName }).click({ timeout: 20_000 });
  const crossDayDoctorVisit = referralDoctorPage.locator('.doctor-appointment-card').filter({ hasText: referralPatientName });
  await expect(crossDayDoctorVisit.locator('.doctor-incoming-referral')).toContainText(process.env.MIDHEALTH_E2E_REFERRAL_SPECIALTY_NAME, { timeout: 20_000 });
  await expect(crossDayDoctorVisit.getByRole('button', { name: 'Tiếp nhận lượt chuyển đến', exact: true })).toHaveCount(0);
  await expect(crossDayDoctorVisit).toContainText('Chờ quầy xác minh và check-in lượt chuyển đến bằng mã phiếu gốc.');

  await staffPage.getByLabel('Mã lịch, mã bệnh nhân, họ tên hoặc số điện thoại').fill(crossDayAppointmentCode);
  await staffPage.getByRole('button', { name: 'Tra cứu', exact: true }).click();
  const referralSelect = staffPage.getByRole('combobox', { name: 'Lượt khám chuyển khoa hôm nay' });
  await expect(referralSelect).toHaveValue(crossDayReferral.id);
  const referralIdentityMismatch = await staffPage.request.post(`${process.env.MIDHEALTH_E2E_API_URL}/api/staff/referral-check-in`, {
    headers: { Authorization: `Bearer ${staffToken}` },
    data: { code: crossDayAppointmentCode, encounterId: crossDayReferral.id, patientName: referralPatientName,
      phone: '0000000000', cashReceived: 0, confirmFullPayment: true, idempotencyKey: crypto.randomUUID() },
  });
  expect(referralIdentityMismatch.status()).toBe(409);
  expect((await referralIdentityMismatch.json()).message).toMatch(/không khớp hồ sơ/i);
  let crossDayState = await database.from('clinical_encounters')
    .select('id,status,referral_checked_in_at,referral_checked_in_by')
    .eq('id', crossDayReferral.id).single();
  expect(crossDayState.error).toBeNull();
  expect(crossDayState.data.referral_checked_in_at).toBeNull();

  await staffPage.locator('.staff-identity-confirm input[type="checkbox"]').check();
  await staffPage.locator('.staff-payment-confirm input[type="checkbox"]').check();
  await staffPage.locator('.staff-reception-footer .staff-button-primary').click();
  const referralCheckInConfirmation = staffPage.getByRole('status').filter({ hasText: referralPatientName });
  await expect(referralCheckInConfirmation).toContainText('Tiếp nhận thành công', { timeout: 15_000 });
  await expect(referralCheckInConfirmation).toContainText('Check-in');
  crossDayState = await database.from('clinical_encounters')
    .select('id,status,referral_checked_in_at,referral_checked_in_by')
    .eq('id', crossDayReferral.id).single();
  expect(crossDayState.error).toBeNull();
  expect(crossDayState.data.referral_checked_in_at).toBeTruthy();
  expect(crossDayState.data.referral_checked_in_by).toBe(staffUser.data.id);

  await referralDoctorPage.getByRole('button', { name: 'Làm mới', exact: true }).click();
  await expect(crossDayDoctorVisit.getByRole('button', { name: 'Tiếp nhận lượt chuyển đến', exact: true })).toBeVisible({ timeout: 15_000 });
  await crossDayDoctorVisit.getByRole('button', { name: 'Tiếp nhận lượt chuyển đến', exact: true }).click();
  const crossDayVisitForm = referralDoctorPage.locator('.personal-inline-visit');
  await expect(crossDayVisitForm.getByRole('tabpanel', { name: 'Thăm khám' })).toBeVisible();
  await expect(crossDayVisitForm.getByRole('heading', { name: referralPatientName, exact: true })).toBeVisible();
  crossDayState = await database.from('clinical_encounters')
    .select('status,accepted_by,referral_checked_in_at')
    .eq('id', crossDayReferral.id).single();
  expect(crossDayState.error).toBeNull();
  expect(crossDayState.data.status).toBe('in_progress');
  expect(crossDayState.data.accepted_by).toBe(referralAccount.data.id);
  expect(crossDayState.data.referral_checked_in_at).toBeTruthy();

  await patientPage.goto('/tai-khoan/lich-kham');
  await expect(patientPage.getByText(patientName, { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  const patientNav = patientPage.locator('.account-sidebar');
  const patientContent = patientPage.locator('.account-content');
  for (const width of [1366, 820, 390]) {
    await patientPage.setViewportSize({ width, height: 844 });
    for (const title of ['Lịch khám', 'Lịch sử thanh toán', 'Hồ sơ khám điện tử', 'Thông báo', 'Tài khoản']) {
      await patientNav.getByRole('button', { name: title, exact: title !== 'Thông báo' }).click();
      await expect(patientContent.getByRole('heading', { level: 2, name: title, exact: true })).toBeVisible();
      expect(await patientPage.evaluate(() => document.documentElement.scrollWidth), `${title} at ${width}px`).toBeLessThanOrEqual(width);
      if (title === 'Lịch khám') {
        await expect(patientContent.locator('.schedule-layout').getByRole('textbox', { name: 'Tìm lịch khám' })).toBeVisible();
        await expect(patientContent.locator('.schedule-layout .ticket-detail-card')).toBeVisible();
      }
      const columns = await patientPage.locator('.account-page').evaluate(element => {
        const site = element.closest('.patient-site-shell');
        const current = getComputedStyle(element).gridTemplateColumns;
        site.classList.remove('patient-site-shell');
        try {
          return { current, original: getComputedStyle(element).gridTemplateColumns };
        } finally {
          site.classList.add('patient-site-shell');
        }
      });
      expect(columns.current).toBe(columns.original);
    }
  }
  expect(externalRequests).toEqual([]);
  await Promise.all([patientContext.close(), staffContext.close(), headContext.close(), doctorContext.close(), referralContext.close()]);
});

