import { APP_ROLES, requireRoles } from './authorization_service.js';
import { checkInAppointmentAsAdmin, getClinicCounterPaymentSummary, normalizeClinicPhone } from './admin_service.js';
import { supabase } from './supabase.js';
import { getClinic } from './clinic_service.js';
import { logAdminEvent } from './admin_audit_service.js';
import crypto from 'node:crypto';
import { clinicDateTime, isFutureBooking, resolveConsultationFee, validDate } from './booking_policy.js';

const fail = (message, status = 400) => ({ ok: false, status, data: { message } });
const missingClinicalSchema = error => ['PGRST200', 'PGRST204', 'PGRST205', '42P01', '42703', '42883'].includes(error?.code);

function paymentMethod({ method, provider }) {
  if (method === 'paypal' || provider === 'paypal') return 'paypal';
  if (method === 'cash' || provider === 'counter') return 'cash';
  if (['transfer', 'bank_transfer'].includes(method)) return 'transfer';
  return 'other';
}

export async function listStaffAppointments(user, code = '', searchTerm = '', date = '', searchBy = '', includePaymentMethods = false) {
  const access = await requireRoles(user, [APP_ROLES.STAFF, APP_ROLES.ADMIN]);
  if (!access.ok) return access;
  const searchCode = String(code || '').trim().toUpperCase();
  if (searchCode && !/^MHA[0-9]{6}-[0-9]+$/.test(searchCode)) return fail('Mã hẹn không hợp lệ.');
  const searchValue = String(searchTerm || '').trim();
  if (searchValue.length > 80) return fail('Từ khóa tra cứu tối đa 80 ký tự.');
  if (searchBy && !['name', 'phone'].includes(searchBy)) return fail('Loại tra cứu không hợp lệ.');
  const phone = searchBy === 'phone' ? normalizeClinicPhone(searchValue) : '';
  if (searchBy === 'phone' && (!phone || !/^[+\d\s().-]+$/.test(searchValue))) return fail('Nhập đúng số điện thoại đã đăng ký lịch hẹn.');
  const day = String(date || '');
  if (day && !validDate(day)) return fail('Ngày khám không hợp lệ.');
  const safeSearch = searchValue.replace(/[^\p{L}\p{N}\s+().-]/gu, ' ').replace(/\s+/g, ' ').trim();
  const normalizedSearchCode = searchValue.toUpperCase();
  const exactAppointmentCode = !searchBy && /^MHA[0-9]{6}-[0-9]+$/.test(normalizedSearchCode);
  const exactPatientCode = !searchBy && /^MHP-[0-9A-F]{12}$/.test(normalizedSearchCode);
  const pageSize = 100;
  const allDayRows = day && !searchCode && !searchValue;
  const lookupByPatient = searchValue && !exactAppointmentCode && !exactPatientCode;
  const relation = day || lookupByPatient ? 'appointments!inner' : 'appointments';
  const paymentRelation = includePaymentMethods ? ',payments(method,provider)' : '';
  let query = supabase.from('queue_tickets')
    .select(`appointment_code,patient_code,queue_number,${relation}(id,created_at,patient_name,patient_phone,appointment_date,appointment_time,appointment_start_time,appointment_time_text,appointment_slot_id,doctor_id,specialty_id,specialty_text,follow_up_from_appointment_id,status,payment_status,final_amount,deposit_amount,clinician_absent,checked_in_at,checked_in_by,full_payment_confirmed_at,full_payment_confirmed_by,patient_medical_profiles(id,full_name,phone,date_of_birth,gender),clinic_specialties(name),doctors(full_name),clinical_encounters(status,doctor_id,stage,accepted_at,completed_at)${paymentRelation})`)
    .order('created_at', { ascending: false }).order('id');
  if (day) query = query.eq('appointments.appointment_date', day);
  if (!allDayRows) query = query.limit(searchCode ? 1 : pageSize);
  if (searchCode) query = query.eq('appointment_code', searchCode);
  else if (exactAppointmentCode) query = query.eq('appointment_code', normalizedSearchCode).limit(1);
  else if (exactPatientCode) query = query.eq('patient_code', normalizedSearchCode).limit(100);
  else if (searchValue) {
    const filters = [];
    if (searchBy !== 'phone' && safeSearch.length >= 2) filters.push(`patient_name.ilike.%${safeSearch}%`);
    if (phone) {
      const variants = [phone, `84${phone.slice(1)}`];
      filters.push(...variants.map(value => `patient_phone.ilike.%${value.split('').join('%')}%`));
    } else if (!searchBy) {
      const phoneDigits = searchValue.replace(/\D/g, '');
      if (phoneDigits.length >= 6) filters.push(`patient_phone.ilike.%${phoneDigits.slice(-10)}%`);
    }
    if (!filters.length) return { ok: true, status: 200, data: [] };
    query = query.or(filters.join(','), { referencedTable: 'appointments' });
  }
  const tickets = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await (allDayRows ? query.range(offset, offset + pageSize - 1) : query);
    if (error) return fail('Không thể tải lịch tiếp nhận.', 503);
    tickets.push(...(data || []));
    if (!allDayRows || !data || data.length < pageSize) break;
  }
  const appointments = tickets.map(row => ({
    code: row.appointment_code,
    patient_code: row.patient_code,
    queue_number: row.queue_number,
    ...(Array.isArray(row.appointments) ? row.appointments[0] : row.appointments),
  })).filter(row => row.id && (!phone || normalizeClinicPhone(row.patient_phone) === phone));
  for (let offset = 0; offset < appointments.length; offset += pageSize) {
    const batch = appointments.slice(offset, offset + pageSize);
    const { data: paymentSummary, error: paymentSummaryError } = await supabase.rpc('clinic_counter_payment_summary_v2', {
      appointment_ids_value: batch.map(row => row.id),
    });
    if (paymentSummaryError) return fail(missingClinicalSchema(paymentSummaryError)
      ? 'Database chưa có đối soát thanh toán tại quầy mới. Hãy chạy toàn bộ supabase/schema.sql trên đúng dự án Supabase.'
      : 'Không thể đối chiếu khoản đã thanh toán và số tiền còn thu.', 503);
    const summaryByAppointment = new Map((paymentSummary || []).map(item => [item.appointment_id, item]));
    for (const appointment of batch) {
      const summary = summaryByAppointment.get(appointment.id);
      appointment.patient = Array.isArray(appointment.patient_medical_profiles)
        ? appointment.patient_medical_profiles[0] || null : appointment.patient_medical_profiles || null;
      delete appointment.patient_medical_profiles;
      appointment.specialty_name = (Array.isArray(appointment.clinic_specialties)
        ? appointment.clinic_specialties[0] : appointment.clinic_specialties)?.name || appointment.specialty_text || '';
      delete appointment.clinic_specialties;
      appointment.amount_paid = Number(summary?.amount_paid || 0);
      appointment.amount_due = summary?.amount_due == null ? null : Number(summary.amount_due);
      appointment.deposit_paid = Number(summary?.deposit_paid || 0);
      appointment.pending_amount = Number(summary?.pending_amount || 0);
      appointment.refunded_amount = Number(summary?.refunded_amount || 0);
      appointment.payment_review_required = summary?.payment_review_required === true;
      if (includePaymentMethods) {
        appointment.payment_methods = [...new Set((appointment.payments || []).map(paymentMethod))];
        delete appointment.payments;
      }
    }
  }
  if (appointments.length && !allDayRows) {
    const { data: referrals, error: referralError } = await supabase.from('clinical_encounters')
      .select('id,appointment_id,status,referral_checked_in_at,appointment_slots!clinical_encounters_referred_slot_id_fkey!inner(id,slot_date,start_time,end_time,doctors(full_name),clinic_specialties(name))')
      .in('appointment_id', appointments.map(row => row.id)).eq('status', 'waiting').not('referred_slot_id', 'is', null)
      .eq('appointment_slots.slot_date', clinicDateTime().date);
    if (referralError) return fail(missingClinicalSchema(referralError)
      ? 'Database chưa có cấu trúc check-in chuyển khoa mới. Hãy chạy toàn bộ supabase/schema.sql trên đúng dự án Supabase.'
      : 'Không thể tải lượt chuyển khoa chờ check-in.', 503);
    const appointmentById = new Map(appointments.map(row => [row.id, row]));
    for (const encounter of referrals || []) {
      const parent = appointmentById.get(encounter.appointment_id);
      const slotValue = encounter.appointment_slots;
      const slot = Array.isArray(slotValue) ? slotValue[0] : slotValue;
      if (!parent || !slot || slot.slot_date <= parent.appointment_date) continue;
      parent.referral_checkins = [...(parent.referral_checkins || []), {
        id: encounter.id, referral_checked_in_at: encounter.referral_checked_in_at,
        date: slot.slot_date, start_time: slot.start_time, end_time: slot.end_time,
        doctor_name: (Array.isArray(slot.doctors) ? slot.doctors[0] : slot.doctors)?.full_name || '',
        specialty_name: (Array.isArray(slot.clinic_specialties) ? slot.clinic_specialties[0] : slot.clinic_specialties)?.name || '',
      }];
    }
  }
  return { ok: true, status: 200, data: appointments };
}

export async function getStaffAppointmentTimeline(user, appointmentId) {
  const access = await requireRoles(user, [APP_ROLES.STAFF, APP_ROLES.ADMIN]);
  if (!access.ok) return access;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(appointmentId)) return fail('Mã lịch hẹn không hợp lệ.');
  const { data: appointment, error: appointmentError } = await supabase.from('appointments').select('id').eq('id', appointmentId).maybeSingle();
  if (appointmentError) return fail('Không thể kiểm tra lịch hẹn.', 503);
  if (!appointment) return fail('Không tìm thấy lịch hẹn.', 404);

  const eventNames = {
    staff_appointment_confirm: 'confirmedAt', staff_appointment_cancel: 'cancelledAt',
    appointment_cancelled_by_patient: 'cancelledAt', appointment_cancelled_by_payment: 'cancelledAt',
    staff_appointment_reschedule: 'rescheduledAt', appointment_rescheduled: 'rescheduledAt',
    appointment_rescheduled_by_patient: 'rescheduledAt', appointment_reschedule_proposal_accepted: 'rescheduledAt',
  };
  const { data, error } = await supabase.from('admin_events')
    .select('event_type,created_at,status_after:metadata->>status_after').eq('entity_type', 'appointment').eq('entity_id', appointmentId)
    .in('event_type', [...Object.keys(eventNames), 'appointment_status_updated']).order('created_at', { ascending: false }).limit(50);
  if (error) return fail('Không thể tải các mốc xử lý lịch hẹn.', 503);
  const moments = {};
  for (const row of data || []) {
    const name = row.event_type === 'appointment_status_updated'
      ? { confirmed: 'confirmedAt', cancelled: 'cancelledAt' }[row.status_after]
      : eventNames[row.event_type];
    if (name && !moments[name]) moments[name] = row.created_at;
  }
  return { ok: true, status: 200, data: moments };
}

export async function manageStaffAppointment(user, appointmentId, payload = {}) {
  const access = await requireRoles(user, [APP_ROLES.STAFF]);
  if (!access.ok) return access;
  const uuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
  const action = String(payload.action || '');
  const reason = typeof payload.reason === 'string' ? payload.reason.trim() : '';
  if (!uuid(appointmentId) || !['confirm', 'cancel', 'reschedule'].includes(action)
    || reason.length < 5 || reason.length > 500
    || (['cancel', 'reschedule'].includes(action) && payload.patientConfirmed !== true)
    || (action === 'reschedule' && !uuid(payload.newSlotId))) {
    return fail('Cần chọn thao tác hợp lệ, ghi lý do từ 5 đến 500 ký tự và xác nhận với người bệnh khi đổi hoặc hủy lịch.');
  }
  const { data, error } = await supabase.rpc('staff_manage_appointment', {
    actor_id_value: access.data.id,
    appointment_id_value: appointmentId,
    action_value: action,
    reason_value: reason,
    new_slot_id_value: payload.newSlotId || null,
    patient_confirmed_value: payload.patientConfirmed === true,
  });
  if (error) {
    const messages = {
      'Staff access required': 'Tài khoản không có quyền quản lý lịch tại quầy.',
      'Reason must contain 5 to 500 characters': 'Lý do cần có từ 5 đến 500 ký tự.',
      'Patient confirmation is required': 'Cần xác nhận đã trao đổi và được người bệnh đồng ý trước khi đổi hoặc hủy lịch.',
      'Required payment must be confirmed before appointment confirmation': 'Cần đối chiếu khoản cọc bắt buộc trước khi xác nhận lịch.',
      'Payment review is required before confirmation': 'Giao dịch đang chờ hoặc đã hoàn tiền; cần đối soát trước khi xác nhận lịch.',
      'Payment review is required before cancellation': 'Lịch có khoản đã thu hoặc giao dịch cần đối soát; xử lý thanh toán trước khi hủy.',
      'Payment review is required before rescheduling': 'Giao dịch đang chờ hoặc đã hoàn tiền; cần đối soát trước khi đổi lịch.',
      'Appointment cannot be rescheduled': 'Lịch đã tiếp nhận, đang khám hoặc đã kết thúc nên không thể đổi giờ.',
      'Appointment transition is not allowed after check-in': 'Lịch đã tiếp nhận hoặc đang khám nên không thể đổi trạng thái tại quầy.',
      'Appointment transition is not allowed': 'Trạng thái hiện tại không cho phép thao tác này.',
      'Appointment is closed': 'Lịch đã đóng và không thể thay đổi.',
      'New slot is unavailable': 'Khung giờ vừa chọn không còn chỗ. Hãy tải lại danh sách khung giờ.',
      'New doctor must have the same specialty': 'Chỉ có thể chuyển sang khung giờ thuộc cùng chuyên khoa.',
      'Choose a different appointment slot': 'Hãy chọn khung giờ khác với lịch hiện tại.',
      'A new appointment slot is required': 'Cần chọn khung giờ mới để đổi lịch.',
      'Follow-up appointment must be on or after the recommended date': 'Lịch tái khám phải từ ngày bác sĩ đã đề xuất trở đi.',
      'Appointment action failed': 'Không thể cập nhật lịch. Hãy tải lại và thử lại.',
    };
    return fail(messages[error.message] || (missingClinicalSchema(error)
      ? 'Cơ sở dữ liệu chưa có thao tác quản lý lịch của Lễ tân. Cần triển khai migration staff appointment actions.'
      : 'Không thể cập nhật lịch. Hãy tải lại và thử lại.'), error.code === 'PGRST116' ? 404 : 409);
  }
  const appointment = Array.isArray(data) ? data[0] : data;
  if (!appointment) return fail('Không tìm thấy lịch hẹn.', 404);
  return { ok: true, status: 200, data: appointment };
}

export async function checkInByCode(user, payload = {}) {
  const code = String(payload.code || '').trim().toUpperCase();
  if (!/^MHA[0-9]{6}-[0-9]+$/.test(code)) return fail('Cần nhập mã hẹn hợp lệ.');
  const found = await listStaffAppointments(user, code);
  if (!found.ok) return found;
  const appointment = found.data[0];
  if (!appointment) return fail('Không tìm thấy mã hẹn.', 404);
  return checkInAppointmentAsAdmin(user, appointment.id, payload);
}

export async function checkInReferredVisitByCode(user, payload = {}) {
  const access = await requireRoles(user, [APP_ROLES.STAFF, APP_ROLES.ADMIN]);
  if (!access.ok) return access;
  const code = String(payload.code || '').trim().toUpperCase();
  const encounterId = String(payload.encounterId || '');
  const phone = normalizeClinicPhone(payload.phone);
  const amountReceived = Number(payload.cashReceived ?? payload.amountReceived);
  const idempotencyKey = String(payload.idempotencyKey || crypto.randomUUID());
  if (!/^MHA[0-9]{6}-[0-9]+$/.test(code) || !/^[0-9a-f-]{36}$/i.test(encounterId)
    || typeof payload.patientName !== 'string' || !payload.patientName.trim()
    || !phone || !Number.isSafeInteger(amountReceived) || amountReceived < 0
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey))
    return fail('Cần nhập mã hẹn, lượt chuyển, họ tên, số điện thoại và xác nhận số tiền còn thu.');
  const found = await listStaffAppointments(user, code);
  if (!found.ok) return found;
  const appointment = found.data.find(row => row.code === code);
  if (!appointment || !(appointment.referral_checkins || []).some(referral => referral.id === encounterId))
    return fail('Không tìm thấy lượt chuyển đến trong ngày hôm nay cho mã hẹn này.', 404);
  const referral = appointment.referral_checkins.find(item => item.id === encounterId);
  const { data, error } = await supabase.rpc('check_in_clinic_referral_v2', {
    encounter_id_value: encounterId,
    patient_name_value: payload.patientName.trim(),
    phone_value: phone,
    actor_id_value: access.data.id,
    cash_tendered_value: amountReceived,
    confirm_full_payment_value: payload.confirmFullPayment === true,
    idempotency_key_value: idempotencyKey,
  });
  if (error) return fail(error.message === 'Patient identity does not match'
    ? 'Họ tên hoặc số điện thoại không khớp hồ sơ. Không tiếp nhận; kiểm tra lại với người bệnh.'
    : error.message === 'Counter must explicitly confirm full payment'
      ? 'Cần xác nhận đã đối chiếu và thu đủ phí khám tại quầy trước khi check-in.'
      : error.message === 'Outstanding amount does not match the consultation balance'
        ? 'Số tiền xác nhận không khớp số còn phải thu. Tải lại lịch để đối chiếu số dư mới nhất.'
        : error.message === 'Payment review is required before counter settlement'
          ? 'Có giao dịch thanh toán đang chờ hoặc khoản đã hoàn. Hãy đối soát trước khi thu thêm tại quầy.'
          : error.message === 'Recorded payments exceed consultation fee'
            ? 'Số tiền đã ghi nhận vượt phí khám. Tạm dừng check-in và nhờ quản trị viên đối soát.'
          : error.message, 409);
  const responseData = data && typeof data === 'object' ? data : {};
  const encounter = responseData.encounter || data?.[0];
  if (!encounter) return fail('Không tìm thấy lượt chuyển đến.', 404);
  await logAdminEvent({ actor: user, actorRole: access.data.role, eventType: 'clinical.referral_checked_in', entityType: 'clinical_encounter', entityId: encounterId,
    message: 'Tiếp tân đối soát thu đủ phí khám và check-in lượt chuyển khoa.',
    metadata: { appointmentId: appointment.id, specialtyId: encounter.specialty_id, ...responseData.payment, fullPaymentConfirmed: true } });
  const checkIn = { ...encounter, payment: responseData.payment || null };
  delete checkIn.referral_reason;
  delete checkIn.referral_discussed_at;
  return { ok: true, status: 200, data: checkIn };
}

export async function getStaffCounterPaymentDetail(user, appointmentId) {
  const balance = await getClinicCounterPaymentSummary(user, appointmentId);
  if (!balance.ok) return balance;
  const [appointment, payments] = await Promise.all([
    supabase.from('appointments').select('status,payment_status,final_amount,full_payment_confirmed_at').eq('id', appointmentId).maybeSingle(),
    supabase.from('payments').select('id,amount,currency,method,provider,status,receipt_number,paid_at,created_at')
      .eq('appointment_id', appointmentId).order('created_at', { ascending: false }).order('id').limit(12),
  ]);
  if (appointment.error || payments.error) return fail('Không thể tải chi tiết thu phí. Hãy thử đối soát lại.', 503);
  if (!appointment.data) return fail('Không tìm thấy lịch khám để thu phí.', 404);
  const transactions = (payments.data || []).map(({ provider, ...record }) => ({ ...record, method: paymentMethod({ method: record.method, provider }) }));
  return { ok: true, status: 200, data: { ...appointment.data, ...balance.data, transactions } };
}

export async function settleCounterPayment(user, appointmentId, payload = {}) {
  const access = await requireRoles(user, [APP_ROLES.STAFF, APP_ROLES.ADMIN]);
  if (!access.ok) return access;
  const uuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
  const cashReceived = Number(payload.cashReceived);
  const idempotencyKey = String(payload.idempotencyKey || '');
  if (!uuid(appointmentId) || !uuid(idempotencyKey) || !Number.isSafeInteger(cashReceived) || cashReceived < 0
    || payload.confirmFullPayment !== true) {
    return fail('Cần xác nhận đã nhận tiền mặt, nhập số tiền hợp lệ và gửi mã giao dịch chống thu trùng.');
  }
  const { data, error } = await supabase.rpc('settle_clinic_appointment_at_counter_v2', {
    appointment_id_value: appointmentId,
    actor_id_value: access.data.id,
    cash_tendered_value: cashReceived,
    confirm_full_payment_value: true,
    idempotency_key_value: idempotencyKey,
  });
  if (error) return fail(mapCounterPaymentError(error.message), 409);
  if (!data?.appointment) return fail('Không tìm thấy lịch hẹn để thu phí.', 404);
  await logAdminEvent({ actor: user, actorRole: access.data.role, eventType: 'appointment_counter_payment_settled',
    entityType: 'appointment', entityId: appointmentId, message: 'Reception recorded the outstanding appointment balance in cash.',
    metadata: { ...data, appointment: undefined, idempotencyKey } });
  return { ok: true, status: 200, data };
}

function mapCounterPaymentError(message) {
  const messages = {
    'Only reception staff can confirm payment': 'Tài khoản không có quyền thu phí tại quầy.',
    'Counter must explicitly confirm full payment': 'Cần xác nhận đã nhận tiền mặt trước khi ghi nhận khoản thu.',
    'A valid idempotency key is required': 'Yêu cầu thu phí thiếu mã chống thu trùng. Tải lại trang rồi thử lại.',
    'Idempotency key does not match this counter payment': 'Mã giao dịch đã dùng cho khoản thu khác. Tải lại dữ liệu và đối soát.',
    'Appointment is not open for counter settlement': 'Lịch không còn mở để thu phí tại quầy.',
    'Payment review is required before counter settlement': 'Có giao dịch đang chờ hoặc đã hoàn. Cần đối soát trước khi thu thêm.',
    'Recorded payments exceed consultation fee': 'Các khoản đã ghi nhận vượt phí khám. Tạm dừng và nhờ quản trị viên đối soát.',
    'Cash tendered is less than the outstanding amount': 'Tiền nhận tại quầy chưa đủ khoản còn phải thu.',
    'Cash tendered must be a whole VND amount': 'Số tiền nhận phải là số nguyên đồng Việt Nam.',
    'No counter payment is due': 'Lịch này không còn khoản phí phải thu tại quầy.',
  };
  return messages[message] || 'Không thể ghi nhận khoản thu. Hãy tải lại dữ liệu và đối soát trước khi thử lại.';
}

function normalizeSearchPhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits.startsWith('84') && digits.length >= 11 ? `0${digits.slice(2)}` : digits;
}

export async function listCounterPatients(user, query = '') {
  const access = await requireRoles(user, [APP_ROLES.STAFF, APP_ROLES.ADMIN]);
  if (!access.ok) return access;
  const term = String(query || '').replace(/[%_*]/g, '').trim();
  if (term.length < 2 || term.length > 80) return fail('Nhập ít nhất 2 ký tự để tìm bệnh nhân.');
  const fields = ['full_name', 'phone', 'email'];
  const pattern = `%${term}%`;
  const rawPhoneDigits = term.replace(/\D/g, '');
  const phoneDigits = rawPhoneDigits.startsWith('84') && rawPhoneDigits.length >= 11
    ? `0${rawPhoneDigits.slice(2)}`
    : rawPhoneDigits;
  const phoneSearch = /^[+\d\s().-]+$/.test(term) && phoneDigits.length >= 7;
  const phonePatterns = phoneSearch
    ? [phoneDigits, phoneDigits.startsWith('0') ? `84${phoneDigits.slice(1)}` : phoneDigits]
      .map(value => `%${value.split('').join('%')}%`)
    : [];
  const searchFields = phoneSearch ? ['phone'] : fields;
  const [profileResults, ownerResults, profilePhoneResults, ownerPhoneResults] = await Promise.all([
    Promise.all(searchFields.map(field => supabase.from('patient_medical_profiles')
      .select('id,owner_profile_id,full_name,date_of_birth,phone,gender,email,health_insurance_number,medical_history,blood_group,allergies')
      .ilike(field, pattern).limit(30))),
    Promise.all(searchFields.map(field => supabase.from('patient_profiles')
      .select('id,full_name,email,phone').ilike(field, pattern).limit(30))),
    Promise.all(phonePatterns.map(phonePattern => supabase.from('patient_medical_profiles')
      .select('id,owner_profile_id,full_name,date_of_birth,phone,gender,email,health_insurance_number,medical_history,blood_group,allergies')
      .ilike('phone', phonePattern).limit(100))),
    Promise.all(phonePatterns.map(phonePattern => supabase.from('patient_profiles')
      .select('id,full_name,email,phone').ilike('phone', phonePattern).limit(100))),
  ]);
  const allSearchResults = [...profileResults, ...ownerResults, ...profilePhoneResults, ...ownerPhoneResults];
  if (allSearchResults.some(result => result.error)) return fail('Kh\u00f4ng th\u1ec3 t\u00ecm h\u1ed3 s\u01a1 b\u1ec7nh nh\u00e2n.', 503);
  const owners = new Map();
  for (const result of ownerResults) for (const owner of result.data || []) owners.set(owner.id, owner);
  const matchesPhone = value => normalizeSearchPhone(value).includes(phoneDigits);
  if (phoneSearch) {
    for (const result of ownerPhoneResults) for (const owner of result.data || []) {
      if (matchesPhone(owner.phone)) owners.set(owner.id, owner);
    }
  }
  const ownerIds = [...owners.keys()];
  const linkedProfiles = ownerIds.length
    ? await supabase.from('patient_medical_profiles')
      .select('id,owner_profile_id,full_name,date_of_birth,phone,gender,email,health_insurance_number,medical_history,blood_group,allergies')
      .in('owner_profile_id', ownerIds).limit(100)
    : { data: [], error: null };
  if (linkedProfiles.error) return fail('Kh\u00f4ng th\u1ec3 t\u00ecm h\u1ed3 s\u01a1 b\u1ec7nh nh\u00e2n.', 503);
  const unique = new Map();
  for (const result of profileResults) for (const patient of result.data || []) unique.set(patient.id, patient);
  if (phoneSearch) for (const result of profilePhoneResults) for (const patient of result.data || []) {
    if (matchesPhone(patient.phone)) unique.set(patient.id, patient);
  }
  for (const patient of linkedProfiles.data || []) {
    const owner = owners.get(patient.owner_profile_id);
    const ownerEmail = String(owner?.email || '');
    const safeOwnerEmail = ownerEmail.toLowerCase().endsWith('.invalid') ? '' : ownerEmail;
    const merged = { ...patient, full_name: patient.full_name || owner?.full_name, email: patient.email || safeOwnerEmail, phone: patient.phone || owner?.phone };
    if (!phoneSearch || matchesPhone(merged.phone) || profileResults.some(result => (result.data || []).some(row => row.id === patient.id))) unique.set(patient.id, merged);
  }
  const candidates = [...unique.values()];
  const candidateOwnerIds = [...new Set(candidates.map(patient => patient.owner_profile_id).filter(Boolean))];
  const archivedOwners = candidateOwnerIds.length
    ? await supabase.from('patient_profiles').select('id,email').in('id', candidateOwnerIds)
    : { data: [], error: null };
  if (archivedOwners.error) return fail('Không thể tìm hồ sơ bệnh nhân.', 503);
  const archivedOwnerIds = new Set((archivedOwners.data || [])
    .filter(owner => String(owner.email || '').toLowerCase().startsWith('archived-'))
    .map(owner => owner.id));
  return {
    ok: true,
    status: 200,
    data: candidates.filter(patient => !archivedOwnerIds.has(patient.owner_profile_id)).slice(0, 50),
  };
}

export async function listCounterSlots(user, date) {
  const access = await requireRoles(user, [APP_ROLES.STAFF, APP_ROLES.ADMIN]);
  if (!access.ok) return access;
  if (!validDate(String(date || '')) || date < clinicDateTime().date) return fail('Ngày khám không hợp lệ hoặc đã qua.');
  const [slots, leaves] = await Promise.all([
    supabase.from('appointment_slots')
      .select('id,doctor_id,specialty_id,slot_date,start_time,end_time,capacity,booked_count,doctors!inner(full_name,consultation_fee),clinic_specialties(name,consultation_fee)')
      .eq('slot_date', date).eq('is_active', true).eq('doctors.clinic_owned', true).eq('doctors.is_active', true)
      .or(`unavailable_from.is.null,unavailable_from.gt.${date},unavailable_to.lt.${date}`, { referencedTable: 'doctors' })
      .order('start_time').limit(200),
    supabase.from('doctor_leave_requests').select('doctor_id').lte('start_date', date).gte('end_date', date)
      .or('status.eq.approved,and(status.eq.pending,leave_type.eq.emergency)'),
  ]);
  if (slots.error || leaves.error) return fail('Không thể tải khung giờ khám.', 503);
  const blocked = new Set((leaves.data || []).map(leave => leave.doctor_id));
  const clinic = await getClinic();
  return { ok: true, status: 200, data: (slots.data || []).filter(slot => !blocked.has(slot.doctor_id)
    && slot.booked_count < slot.capacity && isFutureBooking(slot.slot_date, slot.start_time)).map(slot => {
    const consultationFee = resolveConsultationFee(slot.doctors?.consultation_fee, slot.clinic_specialties?.consultation_fee) ?? 0;
    return { ...slot, consultation_fee: consultationFee,
      deposit_amount: Math.ceil(consultationFee * Number(clinic.depositPercent || 30) / 100) };
  }) };
}

export async function createCounterBooking(user, payload = {}) {
  const access = await requireRoles(user, [APP_ROLES.STAFF, APP_ROLES.ADMIN]);
  if (!access.ok) return access;
  const uuid = value => /^[0-9a-f-]{36}$/i.test(String(value || ''));
  if (!uuid(payload.patientId) || !uuid(payload.slotId)) return fail('Chọn bệnh nhân và khung giờ khám.');
  if (payload.reason != null && (typeof payload.reason !== 'string' || payload.reason.length > 2000)) return fail('Lý do khám tối đa 2.000 ký tự.');
  const { data, error } = await supabase.rpc('create_clinic_walkin_booking', {
    patient_id_value: payload.patientId, slot_id_value: payload.slotId,
    actor_id_value: access.data.id, cash_deposit_received: payload.cashDepositReceived === true,
    reason_value: String(payload.reason || '').trim(),
  });
  if (error) return fail(error.message, 409);
  return { ok: true, status: 201, data };
}

function validateCounterPatient(payload) {
  const fullName = String(payload.fullName || '').trim();
  const email = String(payload.email || '').trim().toLowerCase();
  const phone = String(payload.phone || '').trim();
  const birthDate = String(payload.birthDate || '');
  const gender = String(payload.gender || '');
  const address = String(payload.address || '').trim();
  const medicalHistory = String(payload.medicalHistory || '').trim();
  const bloodGroup = String(payload.bloodGroup || '').trim();
  const allergies = String(payload.allergies || '').trim();
  const healthInsuranceNumber = String(payload.healthInsuranceNumber || '').trim().replace(/[\s-]/g, '').toUpperCase();
  if (fullName.length < 2 || fullName.length > 120 || !/^0\d{9}$/.test(phone)
    || !validDate(birthDate) || birthDate > clinicDateTime().date
    || !['male','female','other'].includes(gender)
    || address.length > 300 || medicalHistory.length > 4000 || allergies.length > 2000
    || (bloodGroup && !['A+','A-','B+','B-','AB+','AB-','O+','O-'].includes(bloodGroup))
    || healthInsuranceNumber.length > 20 || (healthInsuranceNumber && !/^[A-Z0-9]{5,20}$/.test(healthInsuranceNumber))
    || (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254))) return null;
  return { fullName, email, phone, birthDate, gender, address, medicalHistory, bloodGroup, allergies, healthInsuranceNumber };
}

export async function createPatientAtCounter(user, payload = {}) {
  const access = await requireRoles(user, [APP_ROLES.STAFF, APP_ROLES.ADMIN]);
  if (!access.ok) return access;
  const data = validateCounterPatient(payload);
  if (!data) return fail('Hồ sơ bệnh nhân không hợp lệ.');
  const { data: possibleDuplicates, error: duplicateError } = await supabase
    .from('patient_medical_profiles')
    .select('id,full_name,date_of_birth')
    .eq('date_of_birth', data.birthDate)
    .limit(500);
  if (duplicateError) return fail('Không thể kiểm tra hồ sơ trùng trước khi tạo.', 503);
  const normalizeName = value => String(value || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
  if ((possibleDuplicates || []).some(patient => normalizeName(patient.full_name) === normalizeName(data.fullName))) {
    return fail('Đã có hồ sơ cùng họ tên và ngày sinh. Hãy tìm và chọn hồ sơ đó để tránh tạo trùng.', 409);
  }

  // Walk-in patients need a medical profile and visit, not a Firebase login.
  // The existing schema requires a unique firebase_uid and email on patient_profiles,
  // so use a non-deliverable sentinel there; the patient's actual contact email is
  // stored only on the medical profile and is optional.
  const walkInId = crypto.randomUUID();
  const ownerEmail = `walkin-${walkInId}@midhealth.invalid`;
  const { data: owner, error: ownerError } = await supabase.from('patient_profiles').insert({
    firebase_uid: `walkin-${walkInId}`,
    app_user_id: null,
    email: ownerEmail,
    full_name: data.fullName,
    phone: data.phone,
    date_of_birth: data.birthDate,
    gender: data.gender,
    role: 'patient',
    status: 'active',
    email_verified: false,
  }).select('id').single();
  if (ownerError || !owner?.id) return fail('Không thể tạo hồ sơ người bệnh tại quầy.', 503);

  const { data: patient, error: patientError } = await supabase.from('patient_medical_profiles').insert({
    owner_profile_id: owner.id,
    full_name: data.fullName,
    phone: data.phone,
    date_of_birth: data.birthDate,
    gender: data.gender,
    email: data.email || null,
    address: data.address || null,
    health_insurance_number: data.healthInsuranceNumber || null,
    is_primary: true,
    medical_history: data.medicalHistory || null,
    blood_group: data.bloodGroup || null,
    allergies: data.allergies || null,
  }).select('id,full_name,date_of_birth,phone,gender,email,address,health_insurance_number,medical_history,blood_group,allergies').single();
  if (patientError || !patient?.id) {
    await supabase.from('patient_profiles').delete().eq('id', owner.id);
    return fail('Không thể lưu hồ sơ người bệnh; chưa tạo tài khoản đăng nhập.', 503);
  }
  return { ok: true, status: 201, data: patient };
}

export async function updatePatientAtCounter(user, patientId, payload = {}) {
  const access = await requireRoles(user, [APP_ROLES.STAFF, APP_ROLES.ADMIN]);
  if (!access.ok) return access;
  if (!/^[0-9a-f-]{36}$/i.test(String(patientId || ''))) return fail('Mã hồ sơ không hợp lệ.');
  const data = validateCounterPatient(payload);
  if (!data) return fail('Hồ sơ bệnh nhân không hợp lệ.');
  const expectedUpdatedAt = payload.expectedUpdatedAt;
  if (expectedUpdatedAt != null && (typeof expectedUpdatedAt !== 'string' || !Number.isFinite(Date.parse(expectedUpdatedAt))))
    return fail('Thời điểm cập nhật hồ sơ không hợp lệ.');
  let update = supabase.from('patient_medical_profiles').update({
    full_name: data.fullName, phone: data.phone, date_of_birth: data.birthDate, gender: data.gender,
    email: data.email || null,
    ...(Object.hasOwn(payload, 'address') && { address: data.address || null }),
    ...(Object.hasOwn(payload, 'healthInsuranceNumber') && { health_insurance_number: data.healthInsuranceNumber || null }),
    ...(Object.hasOwn(payload, 'medicalHistory') && { medical_history: data.medicalHistory || null }),
    ...(Object.hasOwn(payload, 'bloodGroup') && { blood_group: data.bloodGroup || null }),
    ...(Object.hasOwn(payload, 'allergies') && { allergies: data.allergies || null }),
  }).eq('id', patientId);
  if (expectedUpdatedAt) update = update.eq('updated_at', expectedUpdatedAt);
  const fields = 'id,full_name,date_of_birth,phone,gender,email,address,health_insurance_number';
  const { data: updated, error } = await update.select(expectedUpdatedAt ? fields : `${fields},medical_history,blood_group,allergies`).maybeSingle();
  if (error) return fail('Không thể cập nhật hồ sơ.', 503);
  if (!updated && expectedUpdatedAt) return fail('Hồ sơ đã thay đổi. Đóng biểu mẫu và làm mới hồ sơ trước khi sửa lại.', 409);
  return updated ? { ok: true, status: 200, data: updated } : fail('Không tìm thấy hồ sơ.', 404);
}
