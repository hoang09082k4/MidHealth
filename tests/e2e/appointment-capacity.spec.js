const crypto = require('node:crypto');
const { test, expect } = require('@playwright/test');
const { createClient } = require('@supabase/supabase-js');

function localClinicDateTime(date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map(part => [part.type, part.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}:00`,
  };
}

test('mười yêu cầu đồng thời chỉ giữ được một suất lịch capacity 1 @p0 @capacity', async () => {
  const database = createClient(
    process.env.MIDHEALTH_E2E_SUPABASE_URL,
    process.env.MIDHEALTH_E2E_SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const suffix = crypto.randomUUID();
  const patientEmail = `capacity-${suffix}@midhealth.test`;
  const patientPhone = `09${String(Math.floor(Math.random() * 90_000_000) + 10_000_000)}`;
  const patient = await database.from('patient_profiles').insert({
    firebase_uid: `capacity-${suffix}`,
    email: patientEmail,
    full_name: `Bệnh nhân concurrency ${suffix.slice(0, 8)}`,
    phone: patientPhone,
    date_of_birth: '1990-03-14',
    gender: 'female',
    role: 'patient',
    status: 'active',
    email_verified: true,
  }).select('id').single();
  expect(patient.error).toBeNull();

  const medicalProfile = await database.from('patient_medical_profiles').insert({
    owner_profile_id: patient.data.id,
    relationship: 'Tôi',
    full_name: `Bệnh nhân concurrency ${suffix.slice(0, 8)}`,
    phone: patientPhone,
    date_of_birth: '1990-03-14',
    gender: 'female',
    is_primary: true,
  }).select('id').single();
  expect(medicalProfile.error).toBeNull();

  const doctorId = process.env.MIDHEALTH_E2E_DOCTOR_ID;
  const specialtyId = process.env.MIDHEALTH_E2E_SPECIALTY_ID;
  const doctor = await database.from('doctors').select('consultation_fee').eq('id', doctorId).single();
  expect(doctor.error).toBeNull();
  const fee = Number(doctor.data.consultation_fee || 180000);

  const start = localClinicDateTime(new Date(Date.now() + 90 * 60_000));
  const end = localClinicDateTime(new Date(Date.now() + 120 * 60_000));
  expect(end.date).toBe(start.date);
  const slot = await database.from('appointment_slots').insert({
    doctor_id: doctorId,
    specialty_id: specialtyId,
    slot_date: start.date,
    start_time: start.time,
    end_time: end.time,
    capacity: 1,
    is_active: true,
  }).select('id').single();
  expect(slot.error).toBeNull();

  const booking = {
    owner_profile_id: patient.data.id,
    patient_medical_profile_id: medicalProfile.data.id,
    appointment_slot_id: slot.data.id,
    follow_up_from_appointment_id: null,
    appointment_type: 'doctor',
    workplace_text: 'MidHealth E2E concurrency',
    clinic_snapshot: { name: 'MidHealth E2E' },
    doctor_id: doctorId,
    specialty_id: specialtyId,
    appointment_date: start.date,
    appointment_time: start.time,
    appointment_start_time: start.time,
    appointment_end_time: end.time,
    appointment_time_text: `${start.time.slice(0, 5)}-${end.time.slice(0, 5)}`,
    patient_name: `Bệnh nhân concurrency ${suffix.slice(0, 8)}`,
    patient_phone: patientPhone,
    reason: 'Synthetic simultaneous capacity test.',
    note: null,
    status: 'pending',
    insurance_used: false,
    insurance_rate: 0,
    original_amount: fee,
    insurance_discount: 0,
    final_amount: fee,
    payment_status: 'unpaid',
  };

  const results = await Promise.all(Array.from({ length: 10 }, () =>
    database.rpc('create_clinic_booking', { booking }),
  ));
  const created = results.filter(result => !result.error && result.data?.appointment?.id);
  const rejected = results.filter(result => result.error);
  expect(created, JSON.stringify(results.map(result => result.error?.message || result.data))).toHaveLength(1);
  expect(rejected).toHaveLength(9);

  const persistedSlot = await database.from('appointment_slots').select('booked_count,capacity').eq('id', slot.data.id).single();
  expect(persistedSlot.error).toBeNull();
  expect(persistedSlot.data.capacity).toBe(1);
  expect(persistedSlot.data.booked_count).toBe(1);

  const persistedAppointments = await database.from('appointments').select('id', { count: 'exact', head: true }).eq('appointment_slot_id', slot.data.id);
  expect(persistedAppointments.error).toBeNull();
  expect(persistedAppointments.count).toBe(1);
  const persistedTickets = await database.from('queue_tickets').select('id', { count: 'exact', head: true }).eq('appointment_id', created[0].data.appointment.id);
  expect(persistedTickets.error).toBeNull();
  expect(persistedTickets.count).toBe(1);
});
