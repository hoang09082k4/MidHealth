const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { test, expect } = require('@playwright/test');
const { createClient } = require('@supabase/supabase-js');
const { useTestClientIp } = require('./test_client_ip.js');

const accounts = JSON.parse(process.env.MIDHEALTH_E2E_ACCOUNTS_JSON || '{}');
const requestCount = 10;

function addMinutes(value, amount) {
  const [hour, minute] = String(value).slice(0, 5).split(':').map(Number);
  const total = hour * 60 + minute + amount;
  if (!Number.isInteger(total) || total < 0 || total >= 24 * 60) throw new Error('The concurrency slot must end on the same clinic day.');
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}:00`;
}

function percentile(values, fraction) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)] || 0;
}

test('mười bệnh nhân tổng hợp đặt chỗ và check-in đồng thời, không mất tiền hay encounter @p1 @capacity @performance-local', async ({ browser }) => {
  test.setTimeout(120_000);
  expect(accounts.staff, 'an active synthetic reception account must be provisioned').toBeTruthy();

  const database = createClient(
    process.env.MIDHEALTH_E2E_SUPABASE_URL,
    process.env.MIDHEALTH_E2E_SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const doctorId = process.env.MIDHEALTH_E2E_DOCTOR_ID;
  const specialtyId = process.env.MIDHEALTH_E2E_SPECIALTY_ID;
  const baseSlotStart = process.env.MIDHEALTH_E2E_SLOT_START_VALUE;
  const slotDate = process.env.MIDHEALTH_E2E_SLOT_DATE;
  const slotStart = addMinutes(baseSlotStart, 30);
  const slotEnd = addMinutes(slotStart, 30);
  const slotStartsAt = Number(process.env.MIDHEALTH_E2E_SLOT_START_AT) + 30 * 60_000;
  expect(slotStartsAt).toBeGreaterThan(Date.now());

  const doctorResult = await database.from('doctors').select('consultation_fee').eq('id', doctorId).single();
  expect(doctorResult.error).toBeNull();
  const fee = Number(doctorResult.data.consultation_fee || 180000);
  const suffix = crypto.randomUUID();
  const ownersInput = Array.from({ length: requestCount }, (_, index) => ({
    firebase_uid: `load-${suffix}-${index}`,
    email: `load-${suffix}-${index}@midhealth.test`,
    full_name: `Bệnh nhân tải ${suffix.slice(0, 8)}-${index + 1}`,
    phone: `091${String(1000000 + index).padStart(7, '0')}`,
    date_of_birth: '1990-03-14',
    gender: 'other',
    role: 'patient',
    status: 'active',
    email_verified: true,
  }));
  const ownersResult = await database.from('patient_profiles').insert(ownersInput).select('id,firebase_uid,email,full_name,phone');
  expect(ownersResult.error).toBeNull();
  expect(ownersResult.data).toHaveLength(requestCount);

  const medicalProfilesResult = await database.from('patient_medical_profiles').insert(ownersResult.data.map(owner => ({
    owner_profile_id: owner.id,
    relationship: 'Tôi',
    full_name: owner.full_name,
    phone: owner.phone,
    date_of_birth: '1990-03-14',
    gender: 'other',
    is_primary: true,
  }))).select('id,owner_profile_id,full_name,phone');
  expect(medicalProfilesResult.error).toBeNull();
  expect(medicalProfilesResult.data).toHaveLength(requestCount);

  const slotResult = await database.from('appointment_slots').insert({
    doctor_id: doctorId,
    specialty_id: specialtyId,
    slot_date: slotDate,
    start_time: slotStart,
    end_time: slotEnd,
    capacity: requestCount,
    is_active: true,
  }).select('id').single();
  expect(slotResult.error).toBeNull();

  const bookings = medicalProfilesResult.data.map((patient, index) => ({
    owner_profile_id: patient.owner_profile_id,
    patient_medical_profile_id: patient.id,
    appointment_slot_id: slotResult.data.id,
    follow_up_from_appointment_id: null,
    appointment_type: 'doctor',
    workplace_text: 'MidHealth controlled E2E',
    clinic_snapshot: { name: 'MidHealth E2E' },
    doctor_id: doctorId,
    specialty_id: specialtyId,
    appointment_date: slotDate,
    appointment_time: slotStart,
    appointment_start_time: slotStart,
    appointment_end_time: slotEnd,
    appointment_time_text: `${slotStart.slice(0, 5)}-${slotEnd.slice(0, 5)}`,
    patient_name: patient.full_name,
    patient_phone: patient.phone,
    reason: `Synthetic concurrent booking ${index + 1}; no real patient data.`,
    note: null,
    status: 'pending',
    insurance_used: false,
    insurance_rate: 0,
    original_amount: fee,
    insurance_discount: 0,
    final_amount: fee,
    payment_status: 'unpaid',
  }));

  const bookingStarted = performance.now();
  const bookingResults = await Promise.all(bookings.map(async booking => {
    const requestStarted = performance.now();
    const result = await database.rpc('create_clinic_booking', { booking });
    return { result, elapsedMs: performance.now() - requestStarted };
  }));
  const bookingElapsedMs = performance.now() - bookingStarted;
  const successfulBookings = bookingResults.filter(item => !item.result.error && item.result.data?.appointment?.id);
  expect(successfulBookings, JSON.stringify(bookingResults.map(item => item.result.error?.message || item.result.data)))
    .toHaveLength(requestCount);

  const context = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' });
  const page = await context.newPage();
  const nonLocalRequests = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol) && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
      nonLocalRequests.push(url.origin);
      return route.abort();
    }
    return route.continue();
  });

  let staffToken = '';
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/staff/appointments') {
      staffToken = String(request.headers().authorization || '').replace(/^Bearer\s+/i, '');
    }
  });
  await page.goto('/nhan-vien/tiep-nhan');
  await page.getByRole('textbox', { name: 'Email' }).fill(accounts.staff.email);
  await page.getByRole('textbox', { name: 'Mật khẩu' }).fill(accounts.staff.password);
  await useTestClientIp(page);
  await page.locator('form').getByRole('button', { name: /Đăng nhập/ }).click();
  await page.locator('.staff-sidebar-nav').getByRole('button', { name: 'Tiếp nhận bệnh nhân', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tiếp nhận bệnh nhân' })).toBeVisible();
  await expect.poll(() => staffToken).not.toBe('');

  const checkinStarted = performance.now();
  const checkinResults = await Promise.all(successfulBookings.map(async ({ result }) => {
    const started = performance.now();
    const response = await page.request.post(`${process.env.MIDHEALTH_E2E_API_URL}/api/staff/check-in`, {
      headers: { Authorization: `Bearer ${staffToken}` },
      data: {
        code: result.data.ticket.appointment_code,
        patientName: result.data.appointment.patient_name,
        phone: result.data.appointment.patient_phone,
        amountReceived: fee,
        confirmFullPayment: true,
      },
    });
    return { response, elapsedMs: performance.now() - started };
  }));
  const checkinElapsedMs = performance.now() - checkinStarted;
  const responseStatuses = checkinResults.map(item => item.response.status());
  const performanceSummary = {
    scope: 'controlled local E2E with a disposable Supabase database; synthetic patients; external requests blocked; not staging or an SLA',
    requests: requestCount,
    bookings: {
      successful: successfulBookings.length,
      failed: bookingResults.length - successfulBookings.length,
      elapsedMs: Number(bookingElapsedMs.toFixed(1)),
      requestsPerSecond: Number((requestCount / (bookingElapsedMs / 1000)).toFixed(2)),
      p50Ms: Number(percentile(bookingResults.map(item => item.elapsedMs), 0.5).toFixed(1)),
      p95Ms: Number(percentile(bookingResults.map(item => item.elapsedMs), 0.95).toFixed(1)),
    },
    checkins: {
      successful: responseStatuses.filter(status => status === 200).length,
      failed: responseStatuses.filter(status => status !== 200).length,
      statusCounts: Object.fromEntries([...new Set(responseStatuses)].map(status => [status, responseStatuses.filter(value => value === status).length])),
      elapsedMs: Number(checkinElapsedMs.toFixed(1)),
      requestsPerSecond: Number((requestCount / (checkinElapsedMs / 1000)).toFixed(2)),
      p50Ms: Number(percentile(checkinResults.map(item => item.elapsedMs), 0.5).toFixed(1)),
      p95Ms: Number(percentile(checkinResults.map(item => item.elapsedMs), 0.95).toFixed(1)),
    },
    resources: 'Not sampled; this result does not claim production or staging capacity.',
    generatedAt: new Date().toISOString(),
  };
  const reportPath = path.resolve(__dirname, '../../artifacts/e2e-booking-checkin-concurrency-20261203.json');
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, `${JSON.stringify(performanceSummary, null, 2)}\n`, 'utf8');

  expect(nonLocalRequests).toEqual([]);
  expect(responseStatuses, JSON.stringify(performanceSummary)).toEqual(Array(requestCount).fill(200));

  const appointmentIds = successfulBookings.map(item => item.result.data.appointment.id);
  const [slotRow, appointmentsResult, paymentsResult, encountersResult, ticketsResult] = await Promise.all([
    database.from('appointment_slots').select('booked_count,capacity').eq('id', slotResult.data.id).single(),
    database.from('appointments').select('id,status,checked_in_at,full_payment_confirmed_at,payment_status').in('id', appointmentIds),
    database.from('payments').select('id,appointment_id,amount,provider,status').in('appointment_id', appointmentIds).eq('provider', 'counter').eq('status', 'paid'),
    database.from('clinical_encounters').select('id,appointment_id,stage').in('appointment_id', appointmentIds).eq('stage', 1),
    database.from('queue_tickets').select('id,appointment_id').in('appointment_id', appointmentIds),
  ]);
  expect(slotRow.error).toBeNull();
  expect(slotRow.data).toEqual({ booked_count: requestCount, capacity: requestCount });
  expect(appointmentsResult.error).toBeNull();
  expect(appointmentsResult.data).toHaveLength(requestCount);
  expect(appointmentsResult.data.every(appointment => appointment.status === 'confirmed'
    && appointment.payment_status === 'paid' && appointment.checked_in_at && appointment.full_payment_confirmed_at)).toBe(true);
  expect(paymentsResult.error).toBeNull();
  expect(paymentsResult.data).toHaveLength(requestCount);
  expect(paymentsResult.data.every(payment => Number(payment.amount) === fee)).toBe(true);
  expect(encountersResult.error).toBeNull();
  expect(encountersResult.data).toHaveLength(requestCount);
  expect(new Set(encountersResult.data.map(encounter => encounter.appointment_id)).size).toBe(requestCount);
  expect(ticketsResult.error).toBeNull();
  expect(ticketsResult.data).toHaveLength(requestCount);
  await context.close();
});
