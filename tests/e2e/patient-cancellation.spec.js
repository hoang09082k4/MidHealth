const crypto = require('node:crypto');
const { test, expect } = require('@playwright/test');
const { createClient } = require('@supabase/supabase-js');
const { useTestClientIp } = require('./test_client_ip.js');

const inbucketBase = process.env.MIDHEALTH_E2E_INBUCKET_URL;

async function readOtp(email) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const response = await fetch(`${inbucketBase}/api/v1/messages?start=0&limit=50`);
    if (response.ok) {
      const { messages = [] } = await response.json();
      for (const message of messages) {
        if (!String(message.Subject || '').includes('OTP')
          || !(message.To || []).some(recipient => String(recipient.Address || '').toLowerCase() === email.toLowerCase())) continue;
        const detailResponse = await fetch(`${inbucketBase}/api/v1/message/${encodeURIComponent(message.ID)}`);
        if (!detailResponse.ok) continue;
        const detail = await detailResponse.json();
        const match = `${detail.Text || ''} ${detail.HTML || ''}`.match(/\b\d{6}\b/);
        if (match) return match[0];
      }
    }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw new Error('Local test mailbox did not receive the registration OTP.');
}

async function registerPatient(page, email, password, name, phone) {
  await useTestClientIp(page);
  await page.goto('/dang-ky');
  await page.getByPlaceholder('Nhập email để nhận OTP').fill(email);
  await page.locator('.auth-form').getByRole('button', { name: 'Đăng ký', exact: true }).click();
  await expect(page.locator('.otp-boxes input')).toHaveCount(6);
  const otp = await readOtp(email);
  for (let index = 0; index < 6; index += 1) await page.locator('.otp-boxes input').nth(index).fill(otp[index]);
  await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  await page.locator('.signup-password-step input[type="password"]').fill(password);
  await page.locator('.signup-password-step button[type="submit"]').click();
  await expect(page.locator('.signup-profile-step input').first()).toBeVisible();
  const inputs = page.locator('.signup-profile-step input');
  await inputs.nth(0).fill(name);
  await inputs.nth(1).fill(phone);
  await inputs.nth(2).fill('1992-06-19');
  await page.locator('.gender-field button').first().click();
  await page.locator('.signup-profile-step select').nth(1).selectOption({ index: 1 });
  await inputs.nth(7).fill('Địa chỉ tổng hợp E2E');
  await page.locator('.signup-profile-step button[type="submit"]').click();
  await expect(page.locator('.signup-profile-step')).toBeHidden({ timeout: 20_000 });
}

test('người bệnh hủy lịch unpaid và không thể thao tác appointment thuộc patient khác @p0 @patient @security', async ({ browser, page }) => {
  test.setTimeout(90_000);
  const email = `e2e-cancel-${Date.now()}-${crypto.randomBytes(3).toString('hex')}@example.test`;
  const password = `${crypto.randomBytes(16).toString('base64url')}A9!`;
  const name = `Bệnh nhân hủy lịch E2E ${Date.now()}`;
  const phone = '0900000002';
  await registerPatient(page, email, password, name, phone);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol) && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return route.abort();
    return route.continue();
  });
  await page.goto(`/dat-kham/bac-si/${process.env.MIDHEALTH_E2E_DOCTOR_SLUG}`);
  await expect(page.getByRole('heading').filter({ hasText: 'E2E MidHealth' }).first()).toBeVisible();
  const slotButton = page.getByRole('button', { name: new RegExp(process.env.MIDHEALTH_E2E_SLOT_START) }).first();
  await expect(slotButton).toBeVisible({ timeout: 20_000 });
  await slotButton.click();
  await page.getByRole('button', { name: 'ĐẶT KHÁM NGAY', exact: true }).click();
  await expect(page.locator('.doctor-patient-section')).toBeVisible({ timeout: 20_000 });
  const patientCard = page.locator('.doctor-patient-card').filter({ hasText: name });
  await expect(patientCard).toBeVisible();
  await patientCard.locator('button').first().click();
  await page.locator('.doctor-patient-section textarea').first().fill('Kiểm thử tổng hợp hủy lịch.');
  const bookingResponsePromise = page.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/appointments' && response.request().method() === 'POST');
  await page.locator('.booking-side-card > button').last().click();
  const bookingResponse = await bookingResponsePromise;
  expect(bookingResponse.status()).toBe(503);
  await expect(page.locator('.booking-message')).toContainText(/liên hệ phòng khám|tại quầy/i);

  const database = createClient(
    process.env.MIDHEALTH_E2E_SUPABASE_URL,
    process.env.MIDHEALTH_E2E_SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const owner = await database.from('patient_profiles').select('id').eq('email', email).single();
  expect(owner.error).toBeNull();
  const profile = await database.from('patient_medical_profiles')
    .select('id').eq('owner_profile_id', owner.data.id).eq('phone', phone).single();
  expect(profile.error).toBeNull();

  const [slotYear, slotMonth, slotDay] = process.env.MIDHEALTH_E2E_SLOT_DATE.split('-').map(Number);
  const targetSlotDate = new Date(Date.UTC(slotYear, slotMonth - 1, slotDay + 1)).toISOString().slice(0, 10);
  const targetSlot = await database.from('appointment_slots').insert({
    doctor_id: process.env.MIDHEALTH_E2E_DOCTOR_ID,
    specialty_id: process.env.MIDHEALTH_E2E_SPECIALTY_ID,
    slot_date: targetSlotDate,
    start_time: '09:00:00',
    end_time: '09:30:00',
    capacity: 2,
    is_active: true,
  }).select('id').single();
  expect(targetSlot.error).toBeNull();

  const booking = await database.rpc('create_clinic_booking', { booking: {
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
    appointment_time_text: `${process.env.MIDHEALTH_E2E_SLOT_START}-${process.env.MIDHEALTH_E2E_SLOT_END_VALUE.slice(0, 5)}`,
    patient_name: name,
    patient_phone: phone,
    reason: 'Hủy lịch tổng hợp để kiểm tra trạng thái E2E.',
    note: null,
    status: 'pending',
    insurance_used: false,
    insurance_rate: 0,
    original_amount: 180000,
    insurance_discount: 0,
    final_amount: 180000,
    payment_status: 'unpaid',
  } });
  expect(booking.error).toBeNull();
  const appointmentId = booking.data.appointment.id;
  const appointmentCode = booking.data.ticket.appointment_code;

  let patientToken = '';
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/appointments') {
      patientToken = String(request.headers().authorization || '').replace(/^Bearer\s+/i, '');
    }
  });
  const appointmentListResponsePromise = page.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/appointments' && response.request().method() === 'GET');
  await page.goto('/tai-khoan/lich-kham');
  const appointmentListResponse = await appointmentListResponsePromise;
  expect(appointmentListResponse.status(), 'patient appointment list API should load for the signed-in owner').toBe(200);
  const appointmentListPayload = await appointmentListResponse.json();
  expect(appointmentListPayload.data?.some(item => item.id === appointmentId), 'the authenticated owner API should include the new appointment').toBe(true);
  expect(patientToken, 'the account page should send its Firebase session token').toBeTruthy();
  const item = page.locator('.appointment-list-item').filter({ hasText: name });
  await expect(item).toBeVisible({ timeout: 20_000 });
  await item.click();

  await page.getByRole('button', { name: 'Đổi giờ khám', exact: true }).click();
  const rescheduleDialog = page.getByRole('dialog', { name: 'Chọn giờ khám mới' });
  await expect(rescheduleDialog).toBeVisible();
  await rescheduleDialog.getByLabel('Khung giờ mới').selectOption(targetSlot.data.id);
  const rescheduleResponsePromise = page.waitForResponse(response =>
    new URL(response.url()).pathname === `/api/appointments/${appointmentId}/reschedule`
      && response.request().method() === 'PATCH');
  await rescheduleDialog.getByRole('button', { name: 'Xác nhận đổi giờ', exact: true }).click();
  const rescheduleResponse = await rescheduleResponsePromise;
  expect(rescheduleResponse.status()).toBe(200);
  await expect(rescheduleDialog).toBeHidden();
  const rescheduledAppointment = await database.from('appointments')
    .select('id,appointment_slot_id,appointment_date,status,payment_status').eq('id', appointmentId).single();
  expect(rescheduledAppointment.error).toBeNull();
  expect(rescheduledAppointment.data).toMatchObject({
    id: appointmentId,
    appointment_slot_id: targetSlot.data.id,
    appointment_date: targetSlotDate,
    status: 'pending',
    payment_status: 'unpaid',
  });
  const [releasedOldSlot, heldNewSlot] = await Promise.all([
    database.from('appointment_slots').select('booked_count').eq('id', process.env.MIDHEALTH_E2E_SLOT_ID).single(),
    database.from('appointment_slots').select('booked_count').eq('id', targetSlot.data.id).single(),
  ]);
  expect(releasedOldSlot.error).toBeNull();
  expect(heldNewSlot.error).toBeNull();
  expect(releasedOldSlot.data.booked_count).toBe(0);
  expect(heldNewSlot.data.booked_count).toBe(1);

  await page.getByRole('button', { name: 'Hủy lịch', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Hủy lịch khám' });
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole('button', { name: 'Hủy lịch', exact: true }).click();
  await expect(item.getByText('Đã hủy', { exact: true })).toBeVisible();

  const [appointment, ticket, slot] = await Promise.all([
    database.from('appointments').select('status,checked_in_at,payment_status').eq('id', appointmentId).single(),
    database.from('queue_tickets').select('status').eq('appointment_id', appointmentId).single(),
    database.from('appointment_slots').select('booked_count').eq('id', process.env.MIDHEALTH_E2E_SLOT_ID).single(),
  ]);
  expect(appointment.error).toBeNull();
  expect(appointment.data).toMatchObject({ status: 'cancelled', checked_in_at: null, payment_status: 'unpaid' });
  expect(ticket.error).toBeNull();
  expect(ticket.data.status).toBe('cancelled');
  expect(slot.error).toBeNull();
  expect(Number.isInteger(slot.data.booked_count)).toBe(true);
  const releasedTargetSlot = await database.from('appointment_slots').select('booked_count').eq('id', targetSlot.data.id).single();
  expect(releasedTargetSlot.error).toBeNull();
  expect(releasedTargetSlot.data.booked_count).toBe(0);
  expect(appointmentCode).toMatch(/^MHA\d{6}-\d+$/);

  const otherContext = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' });
  const otherPage = await otherContext.newPage();
  const otherEmail = `e2e-other-${Date.now()}-${crypto.randomBytes(3).toString('hex')}@example.test`;
  const otherPassword = `${crypto.randomBytes(16).toString('base64url')}A9!`;
  const otherName = `Bệnh nhân B E2E ${Date.now()}`;
  const otherPhone = '0900000003';
  await registerPatient(otherPage, otherEmail, otherPassword, otherName, otherPhone);
  await otherPage.route('**/*', route => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol) && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return route.abort();
    return route.continue();
  });
  await otherPage.goto(`/dat-kham/bac-si/${process.env.MIDHEALTH_E2E_DOCTOR_SLUG}`);
  const otherSlotButton = otherPage.getByRole('button', { name: new RegExp(process.env.MIDHEALTH_E2E_SLOT_START) }).first();
  await expect(otherSlotButton).toBeVisible({ timeout: 20_000 });
  await otherSlotButton.click();
  await otherPage.getByRole('button', { name: 'ĐẶT KHÁM NGAY', exact: true }).click();
  const otherPatientCard = otherPage.locator('.doctor-patient-card').filter({ hasText: otherName });
  await expect(otherPatientCard).toBeVisible({ timeout: 20_000 });
  await otherPatientCard.locator('button').first().click();
  await otherPage.locator('.doctor-patient-section textarea').first().fill('Hồ sơ B tổng hợp cho kiểm thử quyền sở hữu.');
  const otherBookingResponsePromise = otherPage.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/appointments' && response.request().method() === 'POST');
  await otherPage.locator('.booking-side-card > button').last().click();
  expect((await otherBookingResponsePromise).status()).toBe(503);

  const otherOwner = await database.from('patient_profiles').select('id').eq('email', otherEmail).single();
  expect(otherOwner.error).toBeNull();
  expect(otherOwner.data.id).not.toBe(owner.data.id);
  const otherProfile = await database.from('patient_medical_profiles')
    .select('id,full_name,phone,date_of_birth').eq('owner_profile_id', otherOwner.data.id).eq('phone', otherPhone).single();
  expect(otherProfile.error).toBeNull();
  const otherBooking = await database.rpc('create_clinic_booking', { booking: {
    owner_profile_id: otherOwner.data.id,
    patient_medical_profile_id: otherProfile.data.id,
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
    appointment_time_text: `${process.env.MIDHEALTH_E2E_SLOT_START}-${process.env.MIDHEALTH_E2E_SLOT_END_VALUE.slice(0, 5)}`,
    patient_name: otherName,
    patient_phone: otherPhone,
    reason: 'Fixture B để xác minh quyền sở hữu lịch.',
    note: null,
    status: 'pending',
    insurance_used: false,
    insurance_rate: 0,
    original_amount: 180000,
    insurance_discount: 0,
    final_amount: 180000,
    payment_status: 'unpaid',
  } });
  expect(otherBooking.error).toBeNull();
  const doctorUser = await database.from('app_users').select('id')
    .eq('doctor_id', process.env.MIDHEALTH_E2E_DOCTOR_ID).single();
  expect(doctorUser.error).toBeNull();
  const privateClinicalMarker = `Kết quả lâm sàng riêng của ${otherName}`;
  const otherClinicalNote = await database.from('appointment_clinical_notes').insert({
    appointment_id: otherBooking.data.appointment.id,
    clinician_name: 'Bác sĩ tổng hợp E2E',
    summary: `${privateClinicalMarker}; chỉ thuộc Patient B.`,
    diagnosis: 'Dữ liệu chẩn đoán tổng hợp riêng của Patient B.',
    care_plan: 'Kế hoạch giả lập không áp dụng cho người bệnh thật.',
    entered_by: doctorUser.data.id,
  }).select('appointment_id').single();
  expect(otherClinicalNote.error).toBeNull();
  expect(patientToken).toBeTruthy();

  const ownerAppointmentsResponse = await page.request.get(`${process.env.MIDHEALTH_E2E_API_URL}/api/appointments`, {
    headers: { Authorization: `Bearer ${patientToken}` },
  });
  expect(ownerAppointmentsResponse.status()).toBe(200);
  const ownerAppointments = (await ownerAppointmentsResponse.json()).data;
  expect(Array.isArray(ownerAppointments)).toBe(true);
  expect(ownerAppointments.some(appointment => appointment.id === otherBooking.data.appointment.id)).toBe(false);
  expect(ownerAppointments.some(appointment => appointment.patient_name === otherName)).toBe(false);
  expect(JSON.stringify(ownerAppointments)).not.toContain(privateClinicalMarker);
  expect(JSON.stringify(ownerAppointments)).not.toContain('Dữ liệu chẩn đoán tổng hợp riêng của Patient B.');

  const ownerProfilesResponse = await page.request.get(`${process.env.MIDHEALTH_E2E_API_URL}/api/patient/profiles`, {
    headers: { Authorization: `Bearer ${patientToken}` },
  });
  expect(ownerProfilesResponse.status()).toBe(200);
  const ownerProfiles = (await ownerProfilesResponse.json()).data;
  expect(Array.isArray(ownerProfiles)).toBe(true);
  expect(ownerProfiles.some(profile => profile.id === otherProfile.data.id)).toBe(false);
  expect(ownerProfiles.some(profile => profile.phone === otherPhone)).toBe(false);
  const crossOwnerProfileUpdate = await page.request.patch(`${process.env.MIDHEALTH_E2E_API_URL}/api/patient/profiles/${otherProfile.data.id}`, {
    headers: { Authorization: `Bearer ${patientToken}` },
    data: { fullName: otherProfile.data.full_name, phone: otherProfile.data.phone, dateOfBirth: otherProfile.data.date_of_birth, relationship: 'Tôi' },
  });
  expect(crossOwnerProfileUpdate.status()).toBe(404);
  const otherProfileAfter = await database.from('patient_medical_profiles')
    .select('owner_profile_id,full_name,phone').eq('id', otherProfile.data.id).single();
  expect(otherProfileAfter.error).toBeNull();
  expect(otherProfileAfter.data).toMatchObject({
    owner_profile_id: otherOwner.data.id,
    full_name: otherName,
    phone: otherPhone,
  });

  const crossOwnerCancel = await page.request.patch(`${process.env.MIDHEALTH_E2E_API_URL}/api/appointments/${otherBooking.data.appointment.id}/cancel`, {
    headers: { Authorization: `Bearer ${patientToken}` },
  });
  expect(crossOwnerCancel.status()).toBe(404);
  const otherAppointmentAfter = await database.from('appointments')
    .select('owner_profile_id,status,checked_in_at').eq('id', otherBooking.data.appointment.id).single();
  expect(otherAppointmentAfter.error).toBeNull();
  expect(otherAppointmentAfter.data).toMatchObject({ owner_profile_id: otherOwner.data.id, status: 'pending', checked_in_at: null });
  await otherContext.close();
});
