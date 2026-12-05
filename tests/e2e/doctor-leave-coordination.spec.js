const { test, expect } = require('@playwright/test');
const { createClient } = require('@supabase/supabase-js');
const { useTestClientIp } = require('./test_client_ip.js');

const accounts = JSON.parse(process.env.MIDHEALTH_E2E_ACCOUNTS_JSON || '{}');
const clinicDate = (date = new Date()) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const addClinicDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const displayDate = date => date.split('-').reverse().join('/');

async function loginDoctor(page, account) {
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
}

async function loginPatient(page, account) {
  await page.goto('/dang-nhap');
  await page.getByRole('textbox', { name: 'Email' }).fill(account.email);
  await page.getByRole('textbox', { name: 'Mật khẩu' }).fill(account.password);
  await useTestClientIp(page);
  const loginResponsePromise = page.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/login');
  await page.locator('form').getByRole('button', { name: /Đăng nhập/ }).click();
  const loginResponse = await loginResponsePromise;
  const loginPayload = await loginResponse.json();
  if (!loginResponse.ok()) throw new Error(`Patient E2E login failed (${loginResponse.status()}): ${loginPayload.message || loginPayload.data?.message || 'unknown error'}`);
  await expect.poll(() => new URL(page.url()).pathname).not.toBe('/dang-nhap');
}

test('trưởng khoa đề xuất đổi lịch, điều phối referral, bệnh nhân xác nhận và hồ sơ nghỉ được duyệt @p1 @leave @patient-consent @ui', async ({ browser }) => {
  test.setTimeout(90_000);
  expect(accounts.doctor && accounts.head && accounts.patient, 'doctor, head and patient E2E accounts must be provisioned').toBeTruthy();
  const database = createClient(process.env.MIDHEALTH_E2E_SUPABASE_URL, process.env.MIDHEALTH_E2E_SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } });
  const [doctorRow, headRow, patientRow] = await Promise.all([
    database.from('doctors').select('id,specialty_id,full_name').eq('slug', process.env.MIDHEALTH_E2E_DOCTOR_SLUG).single(),
    database.from('app_users').select('id,doctor_id').eq('firebase_uid', accounts.head.uid).single(),
    database.from('app_users').select('id').eq('firebase_uid', accounts.patient.uid).single(),
  ]);
  expect(doctorRow.error).toBeNull(); expect(headRow.error).toBeNull(); expect(patientRow.error).toBeNull();
  const patientProfile = await database.from('patient_profiles').insert({
    firebase_uid: accounts.patient.uid, app_user_id: patientRow.data.id, email: accounts.patient.email,
    full_name: 'Bệnh nhân E2E điều phối', phone: '0900000101', date_of_birth: '1990-01-01', gender: 'other',
  }).select('id').single();
  expect(patientProfile.error).toBeNull();
  const medicalProfile = await database.from('patient_medical_profiles').insert({
    owner_profile_id: patientProfile.data.id, full_name: 'Bệnh nhân E2E điều phối', phone: '0900000101',
    date_of_birth: '1990-01-01', gender: 'other', relationship: 'Tôi',
  }).select('id').single();
  expect(medicalProfile.error).toBeNull();

  const leaveDate = addClinicDays(clinicDate(), 8);
  const targetDate = addClinicDays(clinicDate(), 10);
  const referralTargetDate = addClinicDays(clinicDate(), 12);
  const referralParentDate = addClinicDays(clinicDate(), 1);
  const slots = await database.from('appointment_slots').insert([
    { doctor_id: doctorRow.data.id, specialty_id: doctorRow.data.specialty_id, slot_date: leaveDate, start_time: '09:00', end_time: '09:30', capacity: 3, booked_count: 1, is_active: true },
    { doctor_id: headRow.data.doctor_id, specialty_id: doctorRow.data.specialty_id, slot_date: targetDate, start_time: '10:00', end_time: '10:30', capacity: 3, booked_count: 0, is_active: true },
    { doctor_id: headRow.data.doctor_id, specialty_id: doctorRow.data.specialty_id, slot_date: referralTargetDate, start_time: '14:00', end_time: '14:30', capacity: 3, booked_count: 0, is_active: true },
    { doctor_id: headRow.data.doctor_id, specialty_id: doctorRow.data.specialty_id, slot_date: referralParentDate, start_time: '23:00', end_time: '23:30', capacity: 1, booked_count: 1, is_active: true },
  ]).select('id,doctor_id,slot_date,start_time,end_time');
  expect(slots.error).toBeNull(); expect(slots.data).toHaveLength(4);
  const sourceSlot = slots.data.find(slot => slot.slot_date === leaveDate);
  const targetSlot = slots.data.find(slot => slot.slot_date === targetDate);
  const referralTargetSlot = slots.data.find(slot => slot.slot_date === referralTargetDate);
  const referralParentSlot = slots.data.find(slot => slot.slot_date === referralParentDate);
  const booking = await database.from('appointments').insert({
    owner_profile_id: patientProfile.data.id, patient_medical_profile_id: medicalProfile.data.id,
    appointment_slot_id: sourceSlot.id, appointment_type: 'doctor', doctor_id: doctorRow.data.id,
    specialty_id: doctorRow.data.specialty_id, appointment_date: leaveDate, appointment_time: '09:00',
    appointment_time_text: '09:00-09:30', appointment_start_time: '09:00', appointment_end_time: '09:30',
    patient_name: 'Bệnh nhân E2E điều phối', patient_phone: '0900000101', reason: 'Synthetic leave coordination E2E.',
    status: 'confirmed', payment_status: 'paid', original_amount: 250000, final_amount: 250000, deposit_amount: 75000,
  }).select('id').single();
  expect(booking.error).toBeNull();

  const referralParent = await database.from('appointments').insert({
    owner_profile_id: patientProfile.data.id, patient_medical_profile_id: medicalProfile.data.id,
    appointment_slot_id: referralParentSlot.id, appointment_type: 'doctor', doctor_id: headRow.data.doctor_id, specialty_id: doctorRow.data.specialty_id,
    appointment_date: referralParentDate, appointment_time: '23:00', appointment_time_text: '23:00-23:30',
    appointment_start_time: '23:00', appointment_end_time: '23:30', patient_name: 'Bệnh nhân E2E điều phối',
    patient_phone: '0900000101', reason: 'Synthetic checked-in parent visit for referral coordination E2E.',
    status: 'confirmed', checked_in_at: new Date().toISOString(), checked_in_by: headRow.data.id,
    payment_status: 'paid', original_amount: 250000, final_amount: 250000, deposit_amount: 75000,
  }).select('id,doctor_id,appointment_slot_id,appointment_date,payment_status,final_amount,deposit_amount').single();
  expect(referralParent.error).toBeNull();
  const referral = await database.from('clinical_encounters').insert({
    appointment_id: referralParent.data.id, stage: 2, specialty_id: doctorRow.data.specialty_id,
    doctor_id: doctorRow.data.id, referred_slot_id: sourceSlot.id, status: 'waiting', symptoms: 'Synthetic referral for leave coordination E2E.',
  }).select('id,appointment_id,doctor_id,specialty_id,referred_slot_id,status').single();
  expect(referral.error).toBeNull();

  const doctorContext = await browser.newContext();
  const headContext = await browser.newContext();
  const patientContext = await browser.newContext();
  const doctorPage = await doctorContext.newPage();
  const headPage = await headContext.newPage();
  const patientPage = await patientContext.newPage();
  await loginDoctor(doctorPage, accounts.doctor);
  await loginDoctor(headPage, accounts.head);
  await doctorPage.locator('.doctor-primary-nav').getByRole('button', { name: 'Lịch làm việc' }).click();
  await doctorPage.getByRole('navigation', { name: 'Nghiệp vụ lịch cá nhân' }).getByRole('button', { name: 'Yêu cầu thay đổi & nghỉ' }).click();
  await doctorPage.getByLabel('Từ ngày').fill(leaveDate);
  await doctorPage.getByLabel('Đến ngày').fill(leaveDate);
  await doctorPage.getByLabel('Lý do').fill('Annual leave requested; appointment coverage needs coordination.');
  await expect(doctorPage.getByText('Có 2 lịch hẹn hoặc lượt giữ chỗ cần phối hợp xử lý.')).toBeVisible();
  const submitLeave = doctorPage.waitForResponse(response => response.url().endsWith('/api/doctor/leave-requests') && response.request().method() === 'POST');
  await doctorPage.getByRole('button', { name: 'Gửi yêu cầu nghỉ' }).click();
  const leaveResponse = await submitLeave;
  expect(leaveResponse.status()).toBe(201);
  const leaveId = (await leaveResponse.json()).data.id;

  await headPage.locator('.doctor-primary-nav').getByRole('button', { name: 'Lịch làm việc' }).click();
  await headPage.getByRole('navigation', { name: 'Nghiệp vụ lịch làm việc' }).getByRole('button', { name: 'Yêu cầu thay đổi & nghỉ' }).click();
  await headPage.getByRole('table', { name: 'Danh sách yêu cầu thay đổi và nghỉ' }).getByRole('row').filter({ hasText: displayDate(leaveDate) })
    .getByRole('button', { name: /^Chi tiết/ }).click();
  const headRequest = headPage.getByRole('region', { name: 'Chi tiết yêu cầu được chọn' });
  await headRequest.getByRole('button', { name: 'Đề xuất đổi lịch', exact: true }).click();
  const slotSelect = headRequest.getByRole('combobox', { name: 'Khung giờ thay thế' });
  await expect(slotSelect.locator(`option[value="${targetSlot.id}"]`)).toBeAttached({ timeout: 10_000 });
  await slotSelect.selectOption(targetSlot.id);
  const proposeResponse = headPage.waitForResponse(response => response.url().endsWith(`/api/doctor/leave-requests/${leaveId}/reschedule-proposals`) && response.request().method() === 'POST');
  await headRequest.getByRole('button', { name: 'Gửi bệnh nhân xác nhận' }).click();
  const proposalResponse = await proposeResponse;
  expect(proposalResponse.status()).toBe(201);
  const proposalId = (await proposalResponse.json()).data.id;
  await expect(headRequest.getByText('Đã gửi đề xuất · đang chờ bệnh nhân xác nhận')).toBeVisible();
  expect((await database.from('clinic_notifications').select('id').eq('event_type', 'patient_reschedule_proposed').eq('appointment_id', booking.data.id).single()).error).toBeNull();

  await loginPatient(patientPage, accounts.patient);
  await patientPage.goto('/tai-khoan/lich-kham');
  await expect(patientPage.getByRole('heading', { name: 'Lịch khám' })).toBeVisible({ timeout: 20_000 });
  await patientPage.locator('.appointment-list-item').filter({ hasText: displayDate(leaveDate) }).click();
  await expect(patientPage.getByRole('heading', { name: 'Đề xuất đổi lịch khám' })).toBeVisible({ timeout: 20_000 });
  await patientPage.getByRole('button', { name: 'Thông báo' }).click();
  await expect(patientPage.getByText('Có đề xuất đổi lịch cần xác nhận')).toBeVisible();
  await patientPage.getByRole('button', { name: 'Xem lịch khám' }).click();
  await expect(patientPage.getByRole('heading', { name: 'Đề xuất đổi lịch khám' })).toBeVisible();
  const declineResponse = patientPage.waitForResponse(response => response.url().endsWith(`/api/appointments/${booking.data.id}/coordination-proposals/${proposalId}`) && response.request().method() === 'PATCH');
  await patientPage.getByRole('button', { name: 'Không đồng ý' }).click();
  expect((await declineResponse).status()).toBe(200);
  await expect(patientPage.getByRole('heading', { name: 'Đề xuất đổi lịch khám' })).toHaveCount(0);
  expect((await database.from('doctor_appointment_reschedule_proposals').select('status').eq('id', proposalId).single()).data.status).toBe('declined');
  const unchanged = await database.from('appointments').select('id,appointment_slot_id,doctor_id,appointment_date,payment_status,final_amount,deposit_amount')
    .eq('id', booking.data.id).single();
  expect(unchanged.error).toBeNull();
  expect(unchanged.data).toMatchObject({ id: booking.data.id, appointment_slot_id: sourceSlot.id, doctor_id: doctorRow.data.id,
    appointment_date: leaveDate, payment_status: 'paid', final_amount: 250000, deposit_amount: 75000 });

  await headPage.getByRole('button', { name: 'Làm mới lịch làm việc' }).click();
  await expect(headRequest.locator('.head-impact-waiting')).toHaveCount(0);
  await headRequest.getByRole('button', { name: 'Đề xuất đổi lịch', exact: true }).click();
  const secondSlotSelect = headRequest.getByRole('combobox', { name: 'Khung giờ thay thế' });
  await expect(secondSlotSelect.locator(`option[value="${targetSlot.id}"]`)).toBeAttached({ timeout: 10_000 });
  await secondSlotSelect.selectOption(targetSlot.id);
  const secondProposalResponse = headPage.waitForResponse(response => response.url().endsWith(`/api/doctor/leave-requests/${leaveId}/reschedule-proposals`) && response.request().method() === 'POST');
  await headRequest.getByRole('button', { name: 'Gửi bệnh nhân xác nhận' }).click();
  expect((await secondProposalResponse).status()).toBe(201);
  const acceptedProposalId = (await secondProposalResponse.then(response => response.json())).data.id;
  await patientPage.reload();
  await patientPage.locator('.appointment-list-item').filter({ hasText: displayDate(leaveDate) }).click();
  await expect(patientPage.getByRole('heading', { name: 'Đề xuất đổi lịch khám' })).toBeVisible({ timeout: 20_000 });
  const acceptResponse = patientPage.waitForResponse(response => response.url().endsWith(`/api/appointments/${booking.data.id}/coordination-proposals/${acceptedProposalId}`) && response.request().method() === 'PATCH');
  await patientPage.getByRole('button', { name: 'Đồng ý đổi lịch' }).click();
  expect((await acceptResponse).status()).toBe(200);
  const moved = await database.from('appointments').select('id,appointment_slot_id,doctor_id,appointment_date,payment_status,final_amount,deposit_amount')
    .eq('id', booking.data.id).single();
  expect(moved.error).toBeNull();
  expect(moved.data).toMatchObject({ id: booking.data.id, appointment_slot_id: targetSlot.id, doctor_id: headRow.data.doctor_id,
    appointment_date: targetDate, payment_status: 'paid', final_amount: 250000, deposit_amount: 75000 });
  expect((await database.from('doctor_appointment_reschedule_proposals').select('status').eq('id', acceptedProposalId).single()).data.status).toBe('accepted');

  await headPage.getByRole('button', { name: 'Làm mới' }).click();
  await expect(headRequest.getByText('Lượt chuyển khoa', { exact: true })).toBeVisible();
  await headRequest.getByRole('button', { name: 'Đề xuất đổi lịch chuyển khoa' }).click();
  const referralSlotSelect = headRequest.getByRole('combobox', { name: 'Khung giờ thay thế' });
  await expect(referralSlotSelect.locator(`option[value="${referralTargetSlot.id}"]`)).toBeAttached({ timeout: 10_000 });
  await referralSlotSelect.selectOption(referralTargetSlot.id);
  const referralDeclineProposalResponse = headPage.waitForResponse(response => response.url().endsWith(`/api/doctor/leave-requests/${leaveId}/referral-reschedule-proposals`) && response.request().method() === 'POST');
  await headRequest.getByRole('button', { name: 'Gửi bệnh nhân xác nhận' }).click();
  const referralDeclineProposalBody = await (await referralDeclineProposalResponse).json();
  const referralDeclineProposalId = referralDeclineProposalBody.data.id;
  await patientPage.reload();
  await patientPage.locator('.appointment-list-item').filter({ hasText: displayDate(referralParentDate) }).click();
  await expect(patientPage.getByRole('heading', { name: 'Đề xuất đổi lịch chuyển khoa' })).toBeVisible({ timeout: 20_000 });
  const referralDeclineResponse = patientPage.waitForResponse(response => response.url().endsWith(`/api/appointments/${referralParent.data.id}/coordination-proposals/${referralDeclineProposalId}`) && response.request().method() === 'PATCH');
  await patientPage.getByRole('button', { name: 'Không đồng ý' }).click();
  expect((await referralDeclineResponse).status()).toBe(200);
  expect((await database.from('doctor_appointment_reschedule_proposals').select('status').eq('id', referralDeclineProposalId).single()).data.status).toBe('declined');
  const referralUnchanged = await database.from('clinical_encounters').select('doctor_id,referred_slot_id,status').eq('id', referral.data.id).single();
  expect(referralUnchanged.error).toBeNull();
  expect(referralUnchanged.data).toMatchObject({ doctor_id: doctorRow.data.id, referred_slot_id: sourceSlot.id, status: 'waiting' });

  await headPage.getByRole('button', { name: 'Làm mới lịch làm việc' }).click();
  await expect(headRequest.locator('.head-impact-waiting')).toHaveCount(0);
  await headRequest.getByRole('button', { name: 'Đề xuất đổi lịch chuyển khoa' }).click();
  const secondReferralSlotSelect = headRequest.getByRole('combobox', { name: 'Khung giờ thay thế' });
  await expect(secondReferralSlotSelect.locator(`option[value="${referralTargetSlot.id}"]`)).toBeAttached({ timeout: 10_000 });
  await secondReferralSlotSelect.selectOption(referralTargetSlot.id);
  const referralAcceptProposalResponse = headPage.waitForResponse(response => response.url().endsWith(`/api/doctor/leave-requests/${leaveId}/referral-reschedule-proposals`) && response.request().method() === 'POST');
  await headRequest.getByRole('button', { name: 'Gửi bệnh nhân xác nhận' }).click();
  const referralAcceptProposalBody = await (await referralAcceptProposalResponse).json();
  const referralAcceptProposalId = referralAcceptProposalBody.data.id;
  await patientPage.reload();
  await patientPage.locator('.appointment-list-item').filter({ hasText: displayDate(referralParentDate) }).click();
  await expect(patientPage.getByRole('heading', { name: 'Đề xuất đổi lịch chuyển khoa' })).toBeVisible({ timeout: 20_000 });
  const referralAcceptResponse = patientPage.waitForResponse(response => response.url().endsWith(`/api/appointments/${referralParent.data.id}/coordination-proposals/${referralAcceptProposalId}`) && response.request().method() === 'PATCH');
  await patientPage.getByRole('button', { name: 'Đồng ý điều phối' }).click();
  expect((await referralAcceptResponse).status()).toBe(200);
  const movedReferral = await database.from('clinical_encounters').select('appointment_id,doctor_id,specialty_id,referred_slot_id,status,provisional_diagnosis')
    .eq('id', referral.data.id).single();
  expect(movedReferral.error).toBeNull();
  expect(movedReferral.data).toMatchObject({ appointment_id: referralParent.data.id, doctor_id: headRow.data.doctor_id,
    specialty_id: doctorRow.data.specialty_id, referred_slot_id: referralTargetSlot.id, status: 'waiting', provisional_diagnosis: null });
  const parentUnchanged = await database.from('appointments').select('doctor_id,appointment_slot_id,appointment_date,payment_status,final_amount,deposit_amount')
    .eq('id', referralParent.data.id).single();
  expect(parentUnchanged.error).toBeNull();
  expect(parentUnchanged.data).toMatchObject({ doctor_id: headRow.data.doctor_id, appointment_slot_id: referralParentSlot.id,
    appointment_date: referralParentDate, payment_status: 'paid', final_amount: 250000, deposit_amount: 75000 });
  expect((await database.from('doctor_appointment_reschedule_proposals').select('status').eq('id', referralAcceptProposalId).single()).data.status).toBe('accepted');

  await headPage.getByRole('button', { name: 'Làm mới lịch làm việc' }).click();
  await expect(headRequest.getByText('Không có lịch hẹn hoặc lượt giữ chỗ bị ảnh hưởng.')).toBeVisible();
  await headRequest.getByRole('button', { name: 'Phê duyệt yêu cầu' }).click();
  await headPage.getByRole('dialog').getByRole('button', { name: 'Xác nhận quyết định' }).click();
  await expect(headRequest.getByText('Đã duyệt')).toBeVisible();
  expect((await database.from('doctor_leave_requests').select('status').eq('id', leaveId).single()).data.status).toBe('approved');
  await doctorContext.close(); await headContext.close(); await patientContext.close();
});
