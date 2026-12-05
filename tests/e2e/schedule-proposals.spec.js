const { test, expect } = require('@playwright/test');
const { createClient } = require('@supabase/supabase-js');
const { useTestClientIp } = require('./test_client_ip.js');
const { randomUUID } = require('node:crypto');

const accounts = JSON.parse(process.env.MIDHEALTH_E2E_ACCOUNTS_JSON || '{}');
const apiBase = process.env.MIDHEALTH_E2E_API_URL;
const proposalApi = `${apiBase}/api/doctor/schedule-proposals`;
const dateAfter = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

async function loginAndGetToken(page, account) {
  let token = '';
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/doctor/workspace') {
      token = String(request.headers().authorization || '').replace(/^Bearer\s+/i, '');
    }
  });
  await page.goto('/danh-cho-bac-si');
  const email = page.getByRole('textbox', { name: 'Email' });
  await expect(email).toBeVisible({ timeout: 30_000 });
  await email.fill(account.email);
  await page.getByRole('textbox', { name: 'Mật khẩu' }).fill(account.password);
  await useTestClientIp(page);
  const signIn = page.locator('form').getByRole('button', { name: /Đăng nhập/ });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = page.waitForResponse(result => new URL(result.url()).pathname === '/api/auth/login' && result.request().method() === 'POST');
    await signIn.click();
    if ((await response).status() !== 503) break;
    await expect(page.getByRole('status').filter({ hasText: 'Không thể kết nối Firebase' })).toBeVisible();
  }
  await expect(page.getByRole('heading', { name: /Xin chào|Tổng quan/ })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => token).not.toBe('');
  return { Authorization: `Bearer ${token}` };
}

test('bác sĩ gửi đề xuất và chỉ trưởng khoa được duyệt, lịch được công bố @p1 @schedule @authorization', async ({ browser }) => {
  test.setTimeout(90_000);
  const doctorContext = await browser.newContext();
  const headContext = await browser.newContext();
  const doctorPage = await doctorContext.newPage();
  const headPage = await headContext.newPage();
  const doctorHeaders = await loginAndGetToken(doctorPage, accounts.doctor);
  const headHeaders = await loginAndGetToken(headPage, accounts.head);
  const invalidPreviewMethod = await doctorPage.request.get(`${proposalApi}/preview`);
  expect(invalidPreviewMethod.status()).toBe(405);
  expect(invalidPreviewMethod.headers().allow).toBe('POST');
  const invalidCalendarMethod = await doctorPage.request.post(`${proposalApi}/calendar`, { data: {} });
  expect(invalidCalendarMethod.status()).toBe(405);
  expect(invalidCalendarMethod.headers().allow).toBe('GET');
  expect((await doctorPage.request.post(`${proposalApi}/preview`, {
    headers: { ...doctorHeaders, 'Content-Type': 'application/json' }, data: '[]',
  })).status()).toBe(400);

  const date = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const invalid = await doctorPage.request.post(`${apiBase}/api/doctor/schedule-proposals`, {
    headers: doctorHeaders,
    data: { date, startTime: '14:00', endTime: '13:00', capacity: 2 },
  });
  expect(invalid.status()).toBe(400);

  const submission = await doctorPage.request.post(`${apiBase}/api/doctor/schedule-proposals`, {
    headers: doctorHeaders,
    data: { date, startTime: '13:00', endTime: '13:30', capacity: 2 },
  });
  expect(submission.status()).toBe(201);
  const submittedBody = await submission.json();
  const proposalId = submittedBody.data.id;
  expect(submittedBody.data.status).toBe('pending');

  const forbiddenReview = await doctorPage.request.patch(`${apiBase}/api/doctor/schedule-proposals/${proposalId}`, {
    headers: doctorHeaders,
    data: { decision: 'approved', note: '' },
  });
  expect(forbiddenReview.status()).toBe(403);

  const review = await headPage.request.patch(`${apiBase}/api/doctor/schedule-proposals/${proposalId}`, {
    headers: headHeaders,
    data: { decision: 'approved', note: '' },
  });
  expect(review.status()).toBe(200);
  const reviewBody = await review.json();
  expect(reviewBody.data.status).toBe('approved');
  expect(reviewBody.data.published_slot_id).toBeTruthy();

  const database = createClient(
    process.env.MIDHEALTH_E2E_SUPABASE_URL,
    process.env.MIDHEALTH_E2E_SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const [proposal, slot, audit] = await Promise.all([
    database.from('doctor_schedule_proposals').select('status,decided_by,published_slot_id').eq('id', proposalId).single(),
    database.from('appointment_slots').select('doctor_id,specialty_id,slot_date,start_time,end_time,capacity,is_active').eq('id', reviewBody.data.published_slot_id).single(),
    database.from('admin_events').select('event_type,entity_id').eq('entity_id', proposalId).eq('event_type', 'schedule.proposal_approved').maybeSingle(),
  ]);
  expect(proposal.error).toBeNull();
  expect(proposal.data.status).toBe('approved');
  expect(proposal.data.decided_by).toBeTruthy();
  expect(slot.error).toBeNull();
  expect(slot.data).toMatchObject({ slot_date: date, start_time: '13:00:00', end_time: '13:30:00', capacity: 2, is_active: true });
  expect(audit.error).toBeNull();
  expect(audit.data.event_type).toBe('schedule.proposal_approved');

  const doctorAccount = await database.from('app_users').select('doctor_id').eq('email', accounts.doctor.email).single();
  expect(doctorAccount.error).toBeNull();
  const scheduleDoctor = await database.from('doctors').select('specialty_id').eq('id', doctorAccount.data.doctor_id).single();
  expect(scheduleDoctor.error).toBeNull();
  const slotUpdate = await doctorPage.request.post(`${apiBase}/api/doctor/schedule-proposals`, {
    headers: doctorHeaders,
    data: { slotId: reviewBody.data.published_slot_id, date, startTime: '13:30', endTime: '14:00', capacity: 3 },
  });
  expect(slotUpdate.status()).toBe(201);
  const slotUpdateProposal = (await slotUpdate.json()).data;
  expect(slotUpdateProposal).toMatchObject({ action: 'update', slot_id: reviewBody.data.published_slot_id });
  const slotUpdateReview = await headPage.request.patch(`${apiBase}/api/doctor/schedule-proposals/${slotUpdateProposal.id}`, {
    headers: headHeaders,
    data: { decision: 'approved', note: '' },
  });
  expect(slotUpdateReview.status()).toBe(200);
  const changedSlot = await database.from('appointment_slots').select('start_time,end_time,capacity').eq('id', reviewBody.data.published_slot_id).single();
  expect(changedSlot.error).toBeNull();
  expect(changedSlot.data).toMatchObject({ start_time: '13:30:00', end_time: '14:00:00', capacity: 3 });

  const overlapSlot = await database.from('appointment_slots').insert({
    doctor_id: doctorAccount.data.doctor_id, specialty_id: scheduleDoctor.data.specialty_id,
    slot_date: date, start_time: '20:00', end_time: '20:30', capacity: 2,
  }).select('id').single();
  expect(overlapSlot.error).toBeNull();
  const overlapRequest = await doctorPage.request.post(`${apiBase}/api/doctor/schedule-proposals`, {
    headers: doctorHeaders,
    data: { slotId: overlapSlot.data.id, date, startTime: '13:45', endTime: '14:15', capacity: 2 },
  });
  expect(overlapRequest.status()).toBe(201);
  const overlapProposal = (await overlapRequest.json()).data;
  const overlapReview = await headPage.request.patch(`${apiBase}/api/doctor/schedule-proposals/${overlapProposal.id}`, {
    headers: headHeaders,
    data: { decision: 'approved', note: '' },
  });
  expect(overlapReview.status()).toBe(400);
  const [overlapState, unchangedOverlapSlot] = await Promise.all([
    database.from('doctor_schedule_proposals').select('status,decided_by').eq('id', overlapProposal.id).single(),
    database.from('appointment_slots').select('start_time,end_time').eq('id', overlapSlot.data.id).single(),
  ]);
  expect(overlapState.data).toMatchObject({ status: 'pending', decided_by: null });
  expect(unchangedOverlapSlot.data).toMatchObject({ start_time: '20:00:00', end_time: '20:30:00' });

  const bookedSlot = await database.from('appointment_slots').insert({
    doctor_id: doctorAccount.data.doctor_id, specialty_id: scheduleDoctor.data.specialty_id,
    slot_date: date, start_time: '21:00', end_time: '21:30', capacity: 2,
  }).select('id').single();
  expect(bookedSlot.error).toBeNull();
  const reserve = await database.from('appointment_slots').update({ booked_count: 1 }).eq('id', bookedSlot.data.id);
  expect(reserve.error).toBeNull();
  const bookedRequest = await doctorPage.request.post(`${apiBase}/api/doctor/schedule-proposals`, {
    headers: doctorHeaders,
    data: { slotId: bookedSlot.data.id, date, startTime: '21:30', endTime: '22:00', capacity: 2 },
  });
  expect(bookedRequest.status()).toBe(201);
  const bookedProposal = (await bookedRequest.json()).data;
  const bookedReview = await headPage.request.patch(`${apiBase}/api/doctor/schedule-proposals/${bookedProposal.id}`, {
    headers: headHeaders,
    data: { decision: 'approved', note: '' },
  });
  expect(bookedReview.status()).toBe(400);
  const [bookedState, unchangedBookedSlot] = await Promise.all([
    database.from('doctor_schedule_proposals').select('status,decided_by').eq('id', bookedProposal.id).single(),
    database.from('appointment_slots').select('start_time,end_time,booked_count').eq('id', bookedSlot.data.id).single(),
  ]);
  expect(bookedState.data).toMatchObject({ status: 'pending', decided_by: null });
  expect(unchangedBookedSlot.data).toMatchObject({ start_time: '21:00:00', end_time: '21:30:00', booked_count: 1 });

  const returnedSubmission = await doctorPage.request.post(`${apiBase}/api/doctor/schedule-proposals`, {
    headers: doctorHeaders,
    data: { date, startTime: '14:30', endTime: '15:00', capacity: 2 },
  });
  expect(returnedSubmission.status()).toBe(201);
  const returnedProposal = (await returnedSubmission.json()).data;
  const returned = await headPage.request.patch(`${apiBase}/api/doctor/schedule-proposals/${returnedProposal.id}`, {
    headers: headHeaders,
    data: { decision: 'returned', note: 'Điều chỉnh khung giờ giúp tôi.' },
  });
  expect(returned.status()).toBe(200);
  expect((await returned.json()).data.status).toBe('returned');

  const resubmission = await doctorPage.request.post(`${apiBase}/api/doctor/schedule-proposals`, {
    headers: doctorHeaders,
    data: { date, startTime: '15:00', endTime: '15:30', capacity: 2, parentProposalId: returnedProposal.id },
  });
  expect(resubmission.status()).toBe(201);
  const rejectedProposal = (await resubmission.json()).data;
  const rejected = await headPage.request.patch(`${apiBase}/api/doctor/schedule-proposals/${rejectedProposal.id}`, {
    headers: headHeaders,
    data: { decision: 'rejected', note: 'Không phù hợp kế hoạch nhân sự.' },
  });
  expect(rejected.status()).toBe(200);
  expect((await rejected.json()).data.status).toBe('rejected');
  const lifecycle = await database.from('doctor_schedule_proposals')
    .select('id,status,parent_proposal_id').in('id', [returnedProposal.id, rejectedProposal.id]);
  expect(lifecycle.error).toBeNull();
  expect(lifecycle.data).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: returnedProposal.id, status: 'returned', parent_proposal_id: null }),
    expect.objectContaining({ id: rejectedProposal.id, status: 'rejected', parent_proposal_id: returnedProposal.id }),
  ]));

  await doctorPage.locator('.doctor-primary-nav').getByRole('button', { name: 'Lịch làm việc' }).click();
  await doctorPage.getByRole('navigation', { name: 'Nghiệp vụ lịch cá nhân' }).getByRole('button', { name: 'Đề xuất lịch khám' }).click();
  await expect(doctorPage.getByRole('heading', { name: 'Tạo đề xuất lịch khám', exact: true })).toBeVisible();
  const uiDate = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await doctorPage.getByRole('textbox', { name: 'Ngày khám' }).fill(uiDate);
  await doctorPage.getByLabel('Cấu hình Ca sáng').click();
  await doctorPage.getByRole('textbox', { name: 'Bắt đầu' }).fill('16:00');
  await doctorPage.getByRole('textbox', { name: 'Kết thúc' }).fill('16:30');
  await doctorPage.getByRole('spinbutton', { name: 'Chỗ mỗi khung' }).fill('2');
  const note = 'Bổ sung khung giờ để đáp ứng nhu cầu khám.';
  await doctorPage.getByLabel('Ghi chú').fill(note);
  await doctorPage.getByRole('button', { name: 'Gửi đề xuất lịch' }).click();
  await expect(doctorPage.getByRole('status').filter({ hasText: 'Đã gửi đề xuất lịch.' })).toBeVisible();
  await headPage.locator('.doctor-primary-nav').getByRole('button', { name: 'Lịch làm việc' }).click();
  await headPage.getByRole('navigation', { name: 'Nghiệp vụ lịch làm việc' }).getByRole('button', { name: 'Đề xuất chờ duyệt' }).click();
  await expect(headPage.getByRole('heading', { name: 'Danh sách đề xuất lịch' })).toBeVisible();
  await headPage.getByRole('table', { name: 'Danh sách đề xuất lịch' }).getByRole('row').filter({ hasText: uiDate.split('-').reverse().join('/') })
    .getByRole('button', { name: /^Chi tiết/ }).click();
  await expect(headPage.getByRole('region', { name: 'Chi tiết đề xuất được chọn' }).getByText(note, { exact: true })).toBeVisible();
  await headPage.getByRole('button', { name: 'Duyệt đề xuất', exact: true }).click();
  await headPage.getByRole('dialog').getByRole('button', { name: 'Xác nhận quyết định' }).click();
  await expect(headPage.getByRole('status').filter({ hasText: 'Đã duyệt và công bố khung giờ.' })).toBeVisible();

  const headAccount = await database.from('app_users').select('id,doctor_id').eq('email', accounts.head.email).single();
  expect(headAccount.error).toBeNull();
  const ownProposal = await database.from('doctor_schedule_proposals').insert({
    doctor_id: headAccount.data.doctor_id,
    requested_by: headAccount.data.id,
    action: 'create', slot_date: date, start_time: '17:00', end_time: '17:30', capacity: 1,
  }).select('id').single();
  expect(ownProposal.error).toBeNull();
  const selfReview = await headPage.request.patch(`${apiBase}/api/doctor/schedule-proposals/${ownProposal.data.id}`, {
    headers: headHeaders,
    data: { decision: 'approved', note: '' },
  });
  expect(selfReview.status()).toBe(403);
  const unchangedOwnProposal = await database.from('doctor_schedule_proposals').select('status,decided_by').eq('id', ownProposal.data.id).single();
  expect(unchangedOwnProposal.data).toMatchObject({ status: 'pending', decided_by: null });

  await Promise.all([doctorContext.close(), headContext.close()]);
});

test('đề xuất định kỳ, lưu nháp, duyệt từng giờ và công bố cho bệnh nhân @p1 @schedule @ui', async ({ browser }) => {
  test.setTimeout(120_000);
  const doctorContext = await browser.newContext();
  const headContext = await browser.newContext();
  const doctorPage = await doctorContext.newPage();
  const headPage = await headContext.newPage();
  const doctorHeaders = await loginAndGetToken(doctorPage, accounts.doctor);
  const headHeaders = await loginAndGetToken(headPage, accounts.head);
  const date = dateAfter(35);
  const secondDate = dateAfter(42);
  const weekday = new Date(date).getUTCDay();
  const dayLabels = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const doctorId = process.env.MIDHEALTH_E2E_DOCTOR_ID;
  const note = 'Kế hoạch khám định kỳ kiểm thử';
  const bookingSlots = () => doctorPage.request.get(`${apiBase}/api/doctors/${doctorId}/slots?from=${date}&days=8`).then(res => res.json());
  const openEditor = async () => {
    await doctorPage.locator('.doctor-primary-nav').getByRole('button', { name: 'Lịch làm việc' }).click();
    await doctorPage.getByRole('navigation', { name: 'Nghiệp vụ lịch cá nhân' }).getByRole('button', { name: 'Đề xuất lịch khám' }).click();
  };
  const apiPreview = doctorPage.waitForResponse(res => res.url() === `${proposalApi}/preview` && res.request().method() === 'POST');
  const apiCalendar = doctorPage.waitForResponse(res => res.url().startsWith(`${proposalApi}/calendar?`) && res.request().method() === 'GET');
  await openEditor();
  expect((await apiPreview).status()).toBe(200);
  const calendarResponse = await apiCalendar;
  expect(calendarResponse.status()).toBe(200);
  expect((await calendarResponse.json()).data).toEqual(expect.objectContaining({
    published: expect.any(Array), pending: expect.any(Array), leaves: expect.any(Array),
  }));
  expect((await headPage.request.get(calendarResponse.url(), { headers: headHeaders })).status()).toBe(403);
  const editor = doctorPage.locator('form.proposal-editor');
  const preview = doctorPage.getByRole('region', { name: 'Xem trước đề xuất' });
  await editor.getByRole('radio', { name: 'Nhiều ngày' }).check();
  await editor.getByRole('textbox', { name: 'Từ ngày' }).fill(date);
  await editor.getByRole('textbox', { name: 'Đến ngày' }).fill(secondDate);
  await expect(preview.locator('dl > div').filter({ hasText: 'Ngày khám' }).locator('dd')).toHaveText('8');
  await editor.getByLabel('Thêm ca khám').selectOption('custom');
  const custom = editor.locator('details').filter({ hasText: 'Ca tùy chỉnh' });
  await custom.locator('summary').click();
  await custom.getByRole('textbox', { name: 'Bắt đầu' }).fill('20:00');
  await custom.getByRole('textbox', { name: 'Kết thúc' }).fill('21:00');
  await expect(preview.locator('dl > div').filter({ hasText: 'Ca khám' }).locator('dd')).toHaveText('16');
  await custom.getByRole('button', { name: 'Bỏ ca khỏi mẫu' }).click();
  await editor.getByRole('radio', { name: 'Định kỳ' }).check();
  for (const label of dayLabels) await editor.getByRole('checkbox', { name: label, exact: true }).setChecked(label === dayLabels[weekday]);
  await editor.getByLabel('Cấu hình Ca sáng').click();
  await editor.locator('details[open]').getByRole('textbox', { name: 'Kết thúc' }).fill('08:30');
  await editor.getByLabel('Thêm ca khám').selectOption('afternoon');
  const afternoon = editor.locator('details').filter({ hasText: 'Ca chiều' });
  await afternoon.locator('summary').click();
  await afternoon.getByRole('textbox', { name: 'Bắt đầu' }).fill('15:00');
  await afternoon.getByRole('textbox', { name: 'Kết thúc' }).fill('16:00');
  await editor.getByLabel('Ghi chú').fill(note);
  await expect(editor.getByRole('textbox', { name: 'Từ ngày' })).toHaveValue(date.split('-').reverse().join('/'));
  const secondDay = preview.getByRole('button', { name: new RegExp(secondDate.split('-').reverse().join('/')) });
  await expect(secondDay).toHaveAttribute('aria-expanded', 'false');
  await secondDay.click();
  await preview.getByRole('checkbox', { name: 'Giữ ngày khám' }).uncheck();
  await expect(preview.locator('dl > div').filter({ hasText: 'Ngày khám' }).locator('dd')).toHaveText('1');
  await preview.getByRole('checkbox', { name: 'Giữ ngày khám' }).check();
  await preview.getByRole('button', { name: new RegExp(date.split('-').reverse().join('/')) }).click();
  const dayCapacity = preview.getByRole('spinbutton', { name: 'Sức chứa mặc định' });
  const totalCapacity = preview.locator('dl > div').filter({ hasText: 'Tổng số chỗ' }).locator('dd');
  await expect(dayCapacity).toHaveAttribute('placeholder', 'Theo ca');
  await dayCapacity.fill('3');
  await preview.getByRole('button', { name: 'Áp dụng', exact: true }).click();
  await expect(totalCapacity).toHaveText('16');
  await preview.getByRole('button', { name: 'Theo ca', exact: true }).click();
  await expect(totalCapacity).toHaveText('8');
  await expect(preview.getByRole('checkbox', { name: 'Giữ khung 08:00' })).toBeHidden();
  await preview.locator('summary').filter({ hasText: 'Ca sáng' }).click();
  await preview.getByRole('checkbox', { name: 'Giữ ca khám' }).uncheck();
  await expect(preview.locator('dl > div').filter({ hasText: 'Ca khám' }).locator('dd')).toHaveText('3');
  await preview.getByRole('checkbox', { name: 'Giữ ca khám' }).check();
  await preview.getByRole('checkbox', { name: 'Giữ khung 08:00' }).uncheck();
  await preview.getByRole('button', { name: 'Sửa khung 07:30' }).click();
  await preview.getByRole('spinbutton', { name: 'Sức chứa khung giờ' }).fill('2');
  await expect(preview.locator('dl > div').filter({ hasText: 'Tổng số chỗ' }).locator('dd')).toHaveText('8');
  await expect(preview.getByRole('status')).toContainText('Không phát hiện xung đột');
  const draftResult = doctorPage.waitForResponse(res => res.url() === proposalApi && res.request().method() === 'POST');
  await editor.getByRole('button', { name: 'Lưu nháp' }).click();
  const draftResponse = await draftResult;
  expect(draftResponse.status()).toBe(201);
  const draft = (await draftResponse.json()).data;
  expect(draft).toMatchObject({ status: 'draft', day_count: 2, shift_count: 4, slot_count: 7 });
  expect((await headPage.request.get(`${proposalApi}/${draft.id}`, { headers: headHeaders })).status()).toBe(404);
  expect((await bookingSlots()).data.filter(slot => slot.startTime === '07:30')).toHaveLength(0);

  await doctorPage.reload({ waitUntil: 'domcontentloaded' });
  await expect(doctorPage.getByRole('heading', { name: 'Tạo đề xuất lịch khám' })).toBeVisible({ timeout: 30_000 });
  await doctorPage.getByRole('table', { name: 'Lịch sử đề xuất lịch khám' }).getByRole('row').filter({ hasText: 'Bản nháp' })
    .getByRole('button', { name: /Xem chi tiết/ }).click();
  await doctorPage.getByRole('button', { name: 'Mở bản nháp' }).click();
  await expect(editor.getByLabel('Ghi chú')).toHaveValue(note);
  await editor.getByRole('button', { name: 'Gửi đề xuất lịch' }).click();
  await expect(doctorPage.getByRole('status').filter({ hasText: 'Đã gửi đề xuất lịch.' })).toBeVisible();
  expect((await bookingSlots()).data.filter(slot => slot.startTime === '07:30')).toHaveLength(0);
  const overlap = await doctorPage.request.post(proposalApi, { headers: doctorHeaders, data: {
    id: randomUUID(), version: 0, mode: 'submit', plan: draft.plan,
  } });
  expect(overlap.status()).toBe(409);
  expect(Object.values((await overlap.json()).conflicts)).toContain('pending');

  await headPage.locator('.doctor-primary-nav').getByRole('button', { name: 'Lịch làm việc' }).click();
  await headPage.getByRole('navigation', { name: 'Nghiệp vụ lịch làm việc' }).getByRole('button', { name: 'Đề xuất chờ duyệt' }).click();
  await headPage.getByRole('row').filter({ hasText: note }).getByRole('button', { name: /^Chi tiết/ }).click();
  await headPage.getByRole('button', { name: 'Duyệt một phần', exact: true }).click();
  const dialog = headPage.getByRole('dialog');
  await dialog.getByRole('checkbox', { name: '07:30 – 08:00 · 2 chỗ', exact: true }).check();
  await dialog.getByLabel('Lý do xử lý').fill('Duyệt khung phù hợp nhân sự.');
  await dialog.getByRole('button', { name: 'Xác nhận quyết định' }).click();
  await expect(headPage.getByRole('status').filter({ hasText: 'Đã công bố 1/7' })).toBeVisible();
  const visible = (await bookingSlots()).data.filter(slot => ['07:30', '08:00', '15:00', '15:30'].includes(slot.startTime));
  expect(visible).toEqual([expect.objectContaining({ date, startTime: '07:30', endTime: '08:00', capacity: 2 })]);
  const patientContext = await browser.newContext();
  const patientPage = await patientContext.newPage();
  await patientPage.goto(`/dat-kham/bac-si/${process.env.MIDHEALTH_E2E_DOCTOR_SLUG}`);
  const nextDates = patientPage.getByRole('button', { name: 'Xem các ngày tiếp theo' });
  await expect(nextDates).toBeVisible();
  const patientSlot = patientPage.locator('.time-slot-grid').getByRole('button', { name: /07:30/ });
  for (let window = 0; window < 7 && !await patientSlot.isVisible(); window += 1) {
    const response = patientPage.waitForResponse(result => new URL(result.url()).pathname === `/api/doctors/${doctorId}/slots`);
    await nextDates.click();
    await response;
    await expect(patientPage.getByText('Đang tải lịch khám', { exact: true })).toBeHidden();
  }
  await patientSlot.click();
  await expect(patientSlot).toHaveAttribute('aria-pressed', 'true');
  const result = await doctorPage.request.get(`${proposalApi}/${draft.id}`, { headers: doctorHeaders }).then(res => res.json());
  expect(result.data).toMatchObject({ status: 'partially_approved', approved_slot_count: 1 });
  expect(result.data.slots.filter(slot => slot.status === 'rejected')).toHaveLength(6);
  await doctorPage.setViewportSize({ width: 390, height: 844 });
  await expect(doctorPage.getByRole('region', { name: 'Lịch tuần của bác sĩ' })).toBeVisible();
  await expect.poll(() => doctorPage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  const notification = await doctorPage.request.get(`${apiBase}/api/doctor/notifications`, { headers: doctorHeaders }).then(res => res.json());
  expect(notification.data.notifications).toContainEqual(expect.objectContaining({
    event_type: 'doctor_schedule_reviewed', metadata: expect.objectContaining({ proposalId: draft.id, approvedSlotCount: 1 }),
  }));
  const competingDate = dateAfter(60);
  const competingPlan = { ...draft.plan, mode: 'single', startDate: competingDate, endDate: competingDate, overrides: {} };
  const race = await Promise.all([randomUUID(), randomUUID()].map(id => doctorPage.request.post(proposalApi, {
    headers: doctorHeaders, data: { id, version: 0, mode: 'submit', plan: competingPlan },
  })));
  expect(race.map(response => response.status()).sort()).toEqual([201, 409]);
  await Promise.all([doctorContext.close(), headContext.close(), patientContext.close()]);
});
