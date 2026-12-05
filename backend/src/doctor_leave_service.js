import { hasSupabaseConfig, supabase } from './supabase.js';
import { requireRoles, APP_ROLES } from './authorization_service.js';
import { notifyDepartmentHeads, notifyDoctorProfile } from './doctor_notification_service.js';
import { logAdminEvent } from './admin_audit_service.js';
import { clinicDateTime, isFutureBooking } from './booking_policy.js';

const ok = (data, status = 200) => ({ ok: true, status, data });
const fail = (message, status = 400) => ({ ok: false, status, data: { message } });
const uuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const validDate = value => {
  if (!datePattern.test(String(value || ''))) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const today = () => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date()).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const leaveTypes = new Set(['annual', 'sick', 'personal', 'emergency']);
const decisions = new Set(['approved', 'rejected', 'revision_required']);
const messageFor = (error, fallback) => {
  const messages = {
    'Leave conflicts with active appointments': 'Còn lịch hẹn đang chờ hoặc đã xác nhận trong thời gian nghỉ. Hãy phối hợp đổi lịch/điều phối trước; hệ thống không tự hủy lịch.',
    'Leave conflicts with reserved appointment or referral slots': 'Còn khung giờ hoặc lượt chuyển khoa đang giữ chỗ. Hãy xử lý các lượt bị ảnh hưởng trước khi duyệt.',
    'Leave request is no longer pending': 'Yêu cầu đã được xử lý hoặc không còn chờ duyệt.',
    'A department head cannot review their own leave request': 'Trưởng khoa không thể tự duyệt yêu cầu nghỉ của chính mình.',
    'Leave request is outside the reviewer specialty': 'Yêu cầu này không thuộc chuyên khoa của trưởng khoa đang đăng nhập.',
    'Only a pending leave request can be withdrawn': 'Chỉ có thể rút yêu cầu đang chờ duyệt.',
    'Leave overlaps another active leave request': 'Khoảng nghỉ bị trùng với yêu cầu nghỉ khác đang chờ hoặc đã duyệt.',
    'Invalid leave dates': 'Ngày nghỉ không hợp lệ. Chỉ có thể đăng ký từ hôm nay đến tối đa một năm tới.',
  };
  return messages[error?.message] || error?.message || fallback;
};

async function activeDoctorFor(user, roles = [APP_ROLES.DOCTOR, APP_ROLES.HEAD]) {
  const access = await requireRoles(user, roles);
  if (!access.ok) return access;
  if (!hasSupabaseConfig || !access.data.doctor_id) return fail('Tài khoản chưa liên kết hồ sơ bác sĩ.', 403);
  const result = await supabase.from('doctors').select('id,full_name,specialty_id,is_active,clinic_specialties(name)')
    .eq('id', access.data.doctor_id).eq('clinic_owned', true).maybeSingle();
  if (result.error) return fail('Không thể xác minh hồ sơ bác sĩ.', 503);
  if (!result.data?.specialty_id) return fail('Hồ sơ bác sĩ chưa được gán chuyên khoa.', 403);
  return ok({ account: access.data, doctor: result.data });
}

async function readImpactRows(ids, buildQuery) {
  const rows = [];
  const unique = [...new Set(ids)];
  const pageSize = 500;
  for (let start = 0; start < unique.length; start += 100) {
    const batch = unique.slice(start, start + 100);
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await buildQuery(batch).order('id').range(offset, offset + pageSize - 1);
      if (error) return { error };
      rows.push(...(data || []));
      if ((data?.length || 0) < pageSize) break;
      if (rows.length >= 50000) return { error: true };
    }
  }
  return { data: rows };
}

async function loadImpacts(doctorIds, from, to) {
  if (!doctorIds.length || !from || !to) return new Map();
  const [appointmentsResult, slotsResult] = await Promise.all([
    readImpactRows(doctorIds, ids => supabase.from('appointments').select('id,doctor_id,appointment_date,appointment_time,status')
      .in('doctor_id', ids).in('status', ['pending', 'confirmed']).gte('appointment_date', from).lte('appointment_date', to)),
    readImpactRows(doctorIds, ids => supabase.from('appointment_slots').select('id,doctor_id,slot_date,start_time,booked_count,is_active')
      .in('doctor_id', ids).gte('slot_date', from).lte('slot_date', to)),
  ]);
  if (appointmentsResult.error || slotsResult.error) return { error: true };
  const slots = slotsResult.data || [];
  const encountersResult = await readImpactRows(slots.map(slot => slot.id), ids => supabase.from('clinical_encounters')
    .select('id,appointment_id,doctor_id,specialty_id,status,referral_checked_in_at,referred_slot_id')
    .in('status', ['waiting', 'in_progress']).in('referred_slot_id', ids));
  if (encountersResult.error) return { error: true };
  const slotById = new Map(slots.map(slot => [slot.id, slot]));
  const appointments = appointmentsResult.data || [];
  const referrals = (encountersResult.data || []).map(encounter => {
    const slot = slotById.get(encounter.referred_slot_id);
    return slot ? {
      id: encounter.id, encounterId: encounter.id, appointmentId: encounter.appointment_id,
      doctorId: encounter.doctor_id, specialtyId: encounter.specialty_id,
      status: encounter.status, referralCheckedInAt: encounter.referral_checked_in_at,
      date: slot.slot_date, time: String(slot.start_time || '').slice(0, 5), kind: 'referral',
    } : null;
  }).filter(Boolean);
  const result = new Map();
  for (const doctorId of doctorIds) result.set(doctorId, { appointments: [], referrals: [] });
  for (const appointment of appointments) {
    const item = result.get(appointment.doctor_id);
    if (item) item.appointments.push({ id: appointment.id, date: appointment.appointment_date, time: String(appointment.appointment_time || '').slice(0, 5), status: appointment.status });
  }
  const referredSlotIds = new Set((encountersResult.data || []).map(row => row.referred_slot_id));
  for (const referral of referrals) {
    const item = result.get(referral.doctorId);
    if (item) item.referrals.push(referral);
  }
  for (const [doctorId, item] of result) {
    const appointmentTimes = new Set(item.appointments.map(row => `${row.date}:${row.time}`));
    const referralTimes = new Set(item.referrals.map(row => `${row.date}:${row.time}`));
    const additionalReservations = slots.filter(slot => slot.doctor_id === doctorId && slot.booked_count > 0 && !referredSlotIds.has(slot.id)
      && !appointmentTimes.has(`${slot.slot_date}:${String(slot.start_time || '').slice(0, 5)}`)
      && !referralTimes.has(`${slot.slot_date}:${String(slot.start_time || '').slice(0, 5)}`))
      .map(slot => ({ id: slot.id, date: slot.slot_date, time: String(slot.start_time || '').slice(0, 5), kind: 'reserved_slot' }));
    item.referrals = [...item.referrals, ...additionalReservations];
    item.reservedCount = item.referrals.length;
    item.total = item.appointments.length + item.referrals.length;
    result.set(doctorId, item);
  }
  return result;
}

export async function getDoctorLeaveImpact(user, from, to) {
  const context = await activeDoctorFor(user, [APP_ROLES.DOCTOR]);
  if (!context.ok) return context;
  if (!validDate(from) || !validDate(to) || from > to || to < today() || (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000 > 365) {
    return fail('Chọn khoảng ngày hợp lệ, tối đa 366 ngày và không bắt đầu trong quá khứ.');
  }
  const impact = await loadImpacts([context.data.doctor.id], from, to);
  if (impact.error) return fail('Không thể kiểm tra lịch hẹn bị ảnh hưởng.', 503);
  return ok(impact.get(context.data.doctor.id) || { appointments: [], referrals: [], reservedCount: 0, total: 0 });
}

export async function getDoctorLeaveRequests(user, { from, to, requestId, summary = false, includeImpact = true } = {}) {
  const context = await activeDoctorFor(user);
  if (!context.ok) return context;
  const { account, doctor } = context.data;
  if ((from || to) && (!validDate(from) || !validDate(to) || from > to)) return fail('Khoảng ngày xem yêu cầu nghỉ không hợp lệ.');
  if (requestId && !uuid(requestId)) return fail('Mã yêu cầu nghỉ không hợp lệ.');
  let doctorIds = [doctor.id];
  if (account.role === APP_ROLES.HEAD) {
    const roster = await supabase.from('doctors').select('id,full_name').eq('clinic_owned', true).eq('specialty_id', doctor.specialty_id);
    if (roster.error) return fail('Không thể tải danh sách bác sĩ trong khoa.', 503);
    doctorIds = (roster.data || []).map(item => item.id);
  }
  if (!doctorIds.length) return requestId ? fail('Không tìm thấy yêu cầu nghỉ trong phạm vi phụ trách.', 404) : ok({ requests: [], total: 0, pending: 0 });
  const head = account.role === APP_ROLES.HEAD;
  if (summary) {
    const pending = await supabase.from('doctor_leave_requests').select('id', { count: 'exact', head: true })
      .in('doctor_id', doctorIds).neq('doctor_id', doctor.id).eq('status', 'pending');
    if (pending.error) return fail('Không thể tải số yêu cầu nghỉ đang chờ duyệt.', 503);
    return ok({ pending: head ? pending.count : 0 });
  }
  let requestsQuery = supabase.from('doctor_leave_requests').select('*', { count: 'exact' }).in('doctor_id', doctorIds)
    .order('created_at', { ascending: false }).order('id').limit(requestId ? 1 : 200);
  if (requestId) requestsQuery = requestsQuery.eq('id', requestId);
  if (from && to) requestsQuery = requestsQuery.lte('start_date', to).gte('end_date', from);
  const [requestsResult, pending] = await Promise.all([
    requestsQuery,
    head && !requestId ? supabase.from('doctor_leave_requests').select('id', { count: 'exact', head: true })
      .in('doctor_id', doctorIds).neq('doctor_id', doctor.id).eq('status', 'pending') : null,
  ]);
  if (requestsResult.error) return fail('Database chưa có quy trình nghỉ phép. Hãy cập nhật supabase/schema.sql.', 503);
  if (pending?.error) return fail('Không thể tải số yêu cầu nghỉ đang chờ duyệt.', 503);
  const requests = requestsResult.data || [];
  if (requestId && !requests.length) return fail('Không tìm thấy yêu cầu nghỉ trong phạm vi phụ trách.', 404);
  const meta = { scope: head ? 'department' : 'own', total: requestsResult.count, pending: pending?.count };
  if (!requests.length) return ok({ requests: [], ...meta });
  const requestDoctorIds = [...new Set(requests.map(row => row.doctor_id))];
  const doctorsResult = await supabase.from('doctors').select('id,full_name,title,avatar_url').in('id', requestDoctorIds);
  if (doctorsResult.error) return fail('Không thể tải tên bác sĩ trong yêu cầu nghỉ.', 503);
  const doctors = new Map((doctorsResult.data || []).map(row => [row.id, row]));
  const withDoctor = requests.map(row => ({ ...row, doctor_name: doctors.get(row.doctor_id)?.full_name || 'Bác sĩ', doctor: doctors.get(row.doctor_id) || null }));
  if (!includeImpact && !requestId) return ok({ requests: withDoctor, ...meta });
  const impactFrom = requests.reduce((min, row) => row.start_date < min ? row.start_date : min, requests[0].start_date);
  const impactTo = requests.reduce((max, row) => row.end_date > max ? row.end_date : max, requests[0].end_date);
  const impacts = await loadImpacts(requestDoctorIds, impactFrom, impactTo);
  if (impacts.error) return fail('Không thể kiểm tra lịch bị ảnh hưởng trong các yêu cầu nghỉ.', 503);
  const enriched = withDoctor.map(row => {
    const impact = impacts.get(row.doctor_id) || { appointments: [], referrals: [], total: 0, reservedCount: 0 };
    const affectedAppointments = impact.appointments.filter(item => item.date >= row.start_date && item.date <= row.end_date);
    return { ...row, impact: {
      appointments: affectedAppointments,
      referrals: impact.referrals.filter(item => item.date >= row.start_date && item.date <= row.end_date),
      total: affectedAppointments.length + impact.referrals.filter(item => item.date >= row.start_date && item.date <= row.end_date).length,
    } };
  });
  const appointmentIds = enriched.flatMap(row => row.impact.appointments.map(item => item.id));
  const encounterIds = enriched.flatMap(row => row.impact.referrals.filter(item => item.kind === 'referral').map(item => item.encounterId));
  const pendingProposals = new Map();
  if (appointmentIds.length) {
    const proposalsResult = await readImpactRows(appointmentIds, ids => supabase.from('doctor_appointment_reschedule_proposals')
      .select('id,appointment_id,target_slot_id,status,reason,created_at').in('appointment_id', ids)
      .eq('status', 'pending').is('encounter_id', null));
    if (proposalsResult.error && !['PGRST202', 'PGRST205', '42P01'].includes(proposalsResult.error.code)) return fail('Không thể tải trạng thái đề xuất đổi lịch.', 503);
    for (const proposal of proposalsResult.data || []) pendingProposals.set(`appointment:${proposal.appointment_id}`, proposal);
  }
  if (encounterIds.length) {
    const proposalsResult = await readImpactRows(encounterIds, ids => supabase.from('doctor_appointment_reschedule_proposals')
      .select('id,appointment_id,encounter_id,target_slot_id,status,reason,created_at').in('encounter_id', ids).eq('status', 'pending'));
    if (proposalsResult.error && !['PGRST202', 'PGRST205', '42P01'].includes(proposalsResult.error.code)) return fail('Không thể tải trạng thái đề xuất điều phối lượt chuyển khoa.', 503);
    for (const proposal of proposalsResult.data || []) pendingProposals.set(`encounter:${proposal.encounter_id}`, proposal);
  }
  for (const row of enriched) {
    row.impact.appointments = row.impact.appointments.map(item => ({
      ...item, coordinationProposal: pendingProposals.get(`appointment:${item.id}`) || null,
    }));
    row.impact.referrals = row.impact.referrals.map(item => item.kind === 'referral' ? ({
      ...item, coordinationProposal: pendingProposals.get(`encounter:${item.encounterId}`) || null,
    }) : item);
  }
  return ok({ requests: enriched, ...meta });
}

export async function getDoctorLeaveRescheduleAlternatives(user, requestId, appointmentId) {
  const context = await activeDoctorFor(user, [APP_ROLES.HEAD]);
  if (!context.ok) return context;
  if (!uuid(requestId) || !uuid(appointmentId)) return fail('Mã yêu cầu hoặc lịch hẹn không hợp lệ.');
  const { doctor: head } = context.data;
  const leaveResult = await supabase.from('doctor_leave_requests').select('id,doctor_id,specialty_id,start_date,end_date,status')
    .eq('id', requestId).maybeSingle();
  if (leaveResult.error) return fail('Không thể tải yêu cầu nghỉ phép.', 503);
  const leave = leaveResult.data;
  if (!leave || leave.status !== 'pending') return fail('Yêu cầu nghỉ không còn chờ xử lý.', 409);
  if (leave.specialty_id !== head.specialty_id) return fail('Yêu cầu không thuộc chuyên khoa của trưởng khoa.', 403);
  if (leave.doctor_id === head.id) return fail('Trưởng khoa không thể tự điều phối yêu cầu nghỉ của mình.', 403);
  const appointmentResult = await supabase.from('appointments')
    .select('id,doctor_id,specialty_id,appointment_date,appointment_time,status,payment_status,checked_in_at,appointment_slot_id,follow_up_from_appointment_id')
    .eq('id', appointmentId).maybeSingle();
  if (appointmentResult.error) return fail('Không thể tải lịch hẹn bị ảnh hưởng.', 503);
  const appointment = appointmentResult.data;
  if (!appointment || appointment.doctor_id !== leave.doctor_id || appointment.specialty_id !== leave.specialty_id
    || appointment.appointment_date < leave.start_date || appointment.appointment_date > leave.end_date
    || !['pending', 'confirmed'].includes(appointment.status) || appointment.checked_in_at) {
    return fail('Lịch hẹn không còn bị ảnh hưởng bởi yêu cầu nghỉ này.', 409);
  }
  if (appointment.payment_status === 'pending') return fail('Thanh toán đang được đối soát; chưa thể đề xuất đổi lịch.', 409);
  const pendingPayment = await supabase.from('payments').select('id', { count: 'exact', head: true })
    .eq('appointment_id', appointment.id).eq('provider', 'paypal').eq('status', 'pending');
  if (pendingPayment.error) return fail('Không thể xác minh trạng thái thanh toán.', 503);
  if ((pendingPayment.count || 0) > 0) return fail('Thanh toán đang được đối soát; chưa thể đề xuất đổi lịch.', 409);

  let followUpDate = null;
  if (appointment.follow_up_from_appointment_id) {
    const source = await supabase.from('appointment_clinical_notes').select('follow_up_date')
      .eq('appointment_id', appointment.follow_up_from_appointment_id).maybeSingle();
    if (source.error) return fail('Không thể xác minh ngày tái khám.', 503);
    followUpDate = source.data?.follow_up_date || null;
    if (!followUpDate) return fail('Lần khám gốc không còn ngày tái khám hợp lệ.', 409);
  }
  const doctorsResult = await supabase.from('doctors').select('id,full_name,unavailable_from,unavailable_to')
    .eq('clinic_owned', true).eq('is_active', true).eq('specialty_id', appointment.specialty_id);
  if (doctorsResult.error) return fail('Không thể tải bác sĩ đang làm việc trong chuyên khoa.', 503);
  const doctors = doctorsResult.data || [];
  if (!doctors.length) return ok({ alternatives: [] });
  const doctorById = new Map(doctors.map(item => [item.id, item]));
  const from = clinicDateTime().date;
  const endBase = new Date(`${leave.end_date}T00:00:00Z`);
  endBase.setUTCDate(endBase.getUTCDate() + 90);
  const to = endBase.toISOString().slice(0, 10);
  const slotsResult = await supabase.from('appointment_slots')
    .select('id,doctor_id,specialty_id,slot_date,start_time,end_time,capacity,booked_count,is_active')
    .in('doctor_id', doctors.map(item => item.id)).eq('is_active', true).gte('slot_date', from).lte('slot_date', to)
    .order('slot_date').order('start_time').limit(1500);
  if (slotsResult.error) return fail('Không thể tải khung giờ phù hợp.', 503);
  const candidates = (slotsResult.data || []).filter(slot => {
    const doctor = doctorById.get(slot.doctor_id);
    return doctor && isFutureBooking(slot.slot_date, String(slot.start_time).slice(0, 5))
      && !(slot.slot_date >= leave.start_date && slot.slot_date <= leave.end_date)
      && (!followUpDate || slot.slot_date >= followUpDate)
      && !(doctor.unavailable_from && slot.slot_date >= doctor.unavailable_from && slot.slot_date <= doctor.unavailable_to);
  });
  if (!candidates.length) return ok({ alternatives: [] });
  const candidateIds = candidates.map(slot => slot.id);
  const [referralsResult, approvedLeavesResult] = await Promise.all([
    supabase.from('clinical_encounters').select('referred_slot_id').in('referred_slot_id', candidateIds),
    supabase.from('doctor_leave_requests').select('doctor_id,start_date,end_date').in('doctor_id', doctors.map(item => item.id)).eq('status', 'approved'),
  ]);
  if (referralsResult.error || approvedLeavesResult.error) return fail('Không thể xác minh sức chứa hoặc ngày nghỉ của bác sĩ.', 503);
  const referralCounts = new Map();
  for (const row of referralsResult.data || []) referralCounts.set(row.referred_slot_id, (referralCounts.get(row.referred_slot_id) || 0) + 1);
  const approvedLeaves = approvedLeavesResult.data || [];
  return ok({ alternatives: candidates.filter(slot => {
    const doctor = doctorById.get(slot.doctor_id);
    const hasApprovedLeave = approvedLeaves.some(item => item.doctor_id === doctor.id && slot.slot_date >= item.start_date && slot.slot_date <= item.end_date);
    return !hasApprovedLeave && slot.id !== appointment.appointment_slot_id
      && slot.booked_count + (referralCounts.get(slot.id) || 0) < slot.capacity;
  }).map(slot => ({
    id: slot.id, doctorId: slot.doctor_id, doctorName: doctorById.get(slot.doctor_id).full_name,
    date: slot.slot_date, startTime: String(slot.start_time).slice(0, 5), endTime: String(slot.end_time).slice(0, 5),
    remaining: slot.capacity - slot.booked_count - (referralCounts.get(slot.id) || 0),
  })) });
}

export async function createDoctorLeaveRescheduleProposal(user, requestId, payload = {}) {
  const context = await activeDoctorFor(user, [APP_ROLES.HEAD]);
  if (!context.ok) return context;
  if (!uuid(requestId) || !uuid(payload.appointmentId) || !uuid(payload.slotId)) return fail('Mã yêu cầu, lịch hẹn hoặc khung giờ không hợp lệ.');
  const reason = typeof payload.reason === 'string' ? payload.reason.trim() : '';
  if (reason.length < 10 || reason.length > 500) return fail('Nhập lý do điều phối từ 10 đến 500 ký tự.');
  const { data, error } = await supabase.rpc('create_doctor_appointment_reschedule_proposal', {
    actor_id_value: context.data.account.id, leave_request_id_value: requestId,
    appointment_id_value: payload.appointmentId, target_slot_id_value: payload.slotId, reason_value: reason,
  });
  if (error) {
    const status = error.message?.includes('outside the reviewer specialty') || error.message?.includes('cannot coordinate their own leave') ? 403
      : error.message?.includes('pending') || error.message?.includes('unavailable') || error.message?.includes('full') || error.message?.includes('payment') ? 409 : 400;
    return fail(error.message || 'Không thể gửi đề xuất đổi lịch.', status);
  }
  const row = Array.isArray(data) ? data[0] : data;
  await logAdminEvent({ actor: user, actorRole: 'head', eventType: 'doctor.leave_reschedule_proposed', entityType: 'appointment', entityId: row.appointment_id,
    message: 'Trưởng khoa đề xuất đổi lịch cho bệnh nhân để điều phối yêu cầu nghỉ.', metadata: { leaveRequestId: requestId, targetSlotId: row.target_slot_id } });
  return ok(row, 201);
}

export async function getDoctorLeaveReferralRescheduleAlternatives(user, requestId, encounterId) {
  const context = await activeDoctorFor(user, [APP_ROLES.HEAD]);
  if (!context.ok) return context;
  if (!uuid(requestId) || !uuid(encounterId)) return fail('Mã yêu cầu hoặc lượt chuyển khoa không hợp lệ.');
  const { doctor: head } = context.data;
  const leaveResult = await supabase.from('doctor_leave_requests').select('id,doctor_id,specialty_id,start_date,end_date,status')
    .eq('id', requestId).maybeSingle();
  if (leaveResult.error) return fail('Không thể tải yêu cầu nghỉ phép.', 503);
  const leave = leaveResult.data;
  if (!leave || leave.status !== 'pending') return fail('Yêu cầu nghỉ không còn chờ xử lý.', 409);
  if (leave.specialty_id !== head.specialty_id) return fail('Yêu cầu không thuộc chuyên khoa của trưởng khoa.', 403);
  if (leave.doctor_id === head.id) return fail('Trưởng khoa không thể tự điều phối yêu cầu nghỉ của mình.', 403);
  const encounterResult = await supabase.from('clinical_encounters')
    .select('id,appointment_id,doctor_id,specialty_id,status,referral_checked_in_at,referred_slot_id,appointments!inner(status,checked_in_at,appointment_date,clinician_absent)')
    .eq('id', encounterId).maybeSingle();
  if (encounterResult.error) return fail('Không thể tải lượt chuyển khoa bị ảnh hưởng.', 503);
  const encounter = encounterResult.data;
  const appointment = Array.isArray(encounter?.appointments) ? encounter.appointments[0] : encounter?.appointments;
  if (!encounter || encounter.doctor_id !== leave.doctor_id || encounter.specialty_id !== leave.specialty_id
    || encounter.status !== 'waiting' || encounter.referral_checked_in_at || !encounter.referred_slot_id
    || appointment?.status !== 'confirmed' || !appointment.checked_in_at || appointment.clinician_absent) {
    return fail('Lượt chuyển khoa không còn đủ điều kiện điều phối.', 409);
  }
  const sourceResult = await supabase.from('appointment_slots').select('id,doctor_id,specialty_id,slot_date')
    .eq('id', encounter.referred_slot_id).maybeSingle();
  if (sourceResult.error) return fail('Không thể xác minh khung giờ chuyển khoa.', 503);
  if (!sourceResult.data || sourceResult.data.doctor_id !== leave.doctor_id || sourceResult.data.slot_date < leave.start_date
    || sourceResult.data.slot_date > leave.end_date) return fail('Lượt chuyển khoa không bị ảnh hưởng bởi yêu cầu nghỉ này.', 409);
  const doctorsResult = await supabase.from('doctors').select('id,full_name,unavailable_from,unavailable_to')
    .eq('clinic_owned', true).eq('is_active', true).eq('specialty_id', encounter.specialty_id);
  if (doctorsResult.error) return fail('Không thể tải bác sĩ trong chuyên khoa.', 503);
  const doctors = doctorsResult.data || [];
  if (!doctors.length) return ok({ alternatives: [] });
  const doctorById = new Map(doctors.map(item => [item.id, item]));
  const from = clinicDateTime().date;
  const endBase = new Date(`${leave.end_date}T00:00:00Z`);
  endBase.setUTCDate(endBase.getUTCDate() + 90);
  const slotsResult = await supabase.from('appointment_slots')
    .select('id,doctor_id,specialty_id,slot_date,start_time,end_time,capacity,booked_count')
    .in('doctor_id', doctors.map(item => item.id)).eq('is_active', true).gte('slot_date', from)
    .lte('slot_date', endBase.toISOString().slice(0, 10)).order('slot_date').order('start_time').limit(1500);
  if (slotsResult.error) return fail('Không thể tải khung giờ thay thế.', 503);
  const candidates = (slotsResult.data || []).filter(slot => {
    const doctor = doctorById.get(slot.doctor_id);
    return doctor && slot.id !== encounter.referred_slot_id && slot.slot_date > appointment.appointment_date
      && !(slot.slot_date >= leave.start_date && slot.slot_date <= leave.end_date)
      && isFutureBooking(slot.slot_date, String(slot.start_time).slice(0, 5))
      && !(doctor.unavailable_from && slot.slot_date >= doctor.unavailable_from && slot.slot_date <= doctor.unavailable_to);
  });
  if (!candidates.length) return ok({ alternatives: [] });
  const candidateIds = candidates.map(slot => slot.id);
  const [referralsResult, approvedLeavesResult] = await Promise.all([
    supabase.from('clinical_encounters').select('referred_slot_id').in('referred_slot_id', candidateIds),
    supabase.from('doctor_leave_requests').select('doctor_id,start_date,end_date').in('doctor_id', doctors.map(item => item.id)).eq('status', 'approved'),
  ]);
  if (referralsResult.error || approvedLeavesResult.error) return fail('Không thể xác minh sức chứa hoặc ngày nghỉ của bác sĩ.', 503);
  const referralCounts = new Map();
  for (const item of referralsResult.data || []) referralCounts.set(item.referred_slot_id, (referralCounts.get(item.referred_slot_id) || 0) + 1);
  const approvedLeaves = approvedLeavesResult.data || [];
  return ok({ alternatives: candidates.filter(slot => {
    const doctor = doctorById.get(slot.doctor_id);
    const hasApprovedLeave = approvedLeaves.some(item => item.doctor_id === doctor.id && slot.slot_date >= item.start_date && slot.slot_date <= item.end_date);
    return !hasApprovedLeave && slot.booked_count + (referralCounts.get(slot.id) || 0) < slot.capacity;
  }).map(slot => ({
    id: slot.id, doctorId: slot.doctor_id, doctorName: doctorById.get(slot.doctor_id).full_name,
    date: slot.slot_date, startTime: String(slot.start_time).slice(0, 5), endTime: String(slot.end_time).slice(0, 5),
    remaining: slot.capacity - slot.booked_count - (referralCounts.get(slot.id) || 0),
  })) });
}

export async function createDoctorLeaveReferralRescheduleProposal(user, requestId, payload = {}) {
  const context = await activeDoctorFor(user, [APP_ROLES.HEAD]);
  if (!context.ok) return context;
  if (!uuid(requestId) || !uuid(payload.encounterId) || !uuid(payload.slotId)) return fail('Mã yêu cầu, lượt chuyển khoa hoặc khung giờ không hợp lệ.');
  const reason = typeof payload.reason === 'string' ? payload.reason.trim() : '';
  if (reason.length < 10 || reason.length > 500) return fail('Nhập lý do điều phối từ 10 đến 500 ký tự.');
  const { data, error } = await supabase.rpc('create_doctor_referral_reschedule_proposal', {
    actor_id_value: context.data.account.id, leave_request_id_value: requestId,
    encounter_id_value: payload.encounterId, target_slot_id_value: payload.slotId, reason_value: reason,
  });
  if (error) {
    const status = error.message?.includes('outside the reviewer specialty') || error.message?.includes('cannot coordinate their own leave') ? 403
      : error.message?.includes('pending') || error.message?.includes('unavailable') || error.message?.includes('full') || error.message?.includes('eligible') || error.message?.includes('affected') ? 409 : 400;
    return fail(error.message || 'Không thể gửi đề xuất điều phối lượt chuyển khoa.', status);
  }
  const row = Array.isArray(data) ? data[0] : data;
  await logAdminEvent({ actor: user, actorRole: 'head', eventType: 'doctor.leave_referral_reschedule_proposed', entityType: 'clinical_encounter', entityId: row.encounter_id,
    message: 'Trưởng khoa đề xuất đổi khung giờ chuyển khoa để phối hợp yêu cầu nghỉ.', metadata: { leaveRequestId: requestId, appointmentId: row.appointment_id, targetSlotId: row.target_slot_id } });
  return ok(row, 201);
}

export async function createDoctorLeaveRequest(user, payload = {}) {
  const context = await activeDoctorFor(user, [APP_ROLES.DOCTOR]);
  if (!context.ok) return context;
  const leaveType = String(payload.leaveType || '');
  const from = String(payload.startDate || '');
  const to = String(payload.endDate || '');
  const reason = typeof payload.reason === 'string' ? payload.reason.trim() : '';
  if (!leaveTypes.has(leaveType) || !validDate(from) || !validDate(to) || from > to || reason.length < 10 || reason.length > 1000) {
    return fail('Chọn loại nghỉ, khoảng ngày hợp lệ và nhập lý do từ 10 đến 1.000 ký tự.');
  }
  const { data, error } = await supabase.rpc('create_doctor_leave_request', {
    actor_id_value: context.data.account.id, leave_type_value: leaveType,
    start_date_value: from, end_date_value: to, reason_value: reason,
  });
  if (error) return fail(messageFor(error, 'Không thể gửi yêu cầu nghỉ phép.'), error.message?.includes('overlap') ? 409 : 400);
  const row = Array.isArray(data) ? data[0] : data;
  const notification = await notifyDepartmentHeads(context.data.doctor.specialty_id, {
    event_type: 'doctor_leave_requested', event_key: `doctor_leave_requested:${row.id}`,
    title: 'Bác sĩ gửi yêu cầu nghỉ phép',
    message: `${context.data.doctor.full_name} gửi yêu cầu nghỉ ${from} – ${to}.`,
    metadata: { leaveRequestId: row.id, doctorId: context.data.doctor.id, specialtyId: context.data.doctor.specialty_id },
  });
  if (!notification.ok) console.error('Could not notify department head about leave request:', notification.error?.message || notification.error);
  await logAdminEvent({ actor: user, actorRole: 'doctor', eventType: 'doctor.leave_requested', entityType: 'doctor_leave_request', entityId: row.id, message: 'Bác sĩ gửi yêu cầu nghỉ phép.', metadata: { doctorId: row.doctor_id, specialtyId: row.specialty_id, startDate: from, endDate: to, leaveType } });
  return ok(row, 201);
}

export async function resubmitDoctorLeaveRequest(user, requestId, payload = {}) {
  const context = await activeDoctorFor(user, [APP_ROLES.DOCTOR]);
  if (!context.ok) return context;
  if (!uuid(requestId)) return fail('Mã yêu cầu nghỉ không hợp lệ.');
  const leaveType = String(payload.leaveType || '');
  const from = String(payload.startDate || '');
  const to = String(payload.endDate || '');
  const reason = typeof payload.reason === 'string' ? payload.reason.trim() : '';
  if (!leaveTypes.has(leaveType) || !validDate(from) || !validDate(to) || from > to || reason.length < 10 || reason.length > 1000) {
    return fail('Chọn loại nghỉ, khoảng ngày hợp lệ và nhập lý do từ 10 đến 1.000 ký tự.');
  }
  const { data, error } = await supabase.rpc('resubmit_doctor_leave_request', {
    actor_id_value: context.data.account.id, request_id_value: requestId, leave_type_value: leaveType,
    start_date_value: from, end_date_value: to, reason_value: reason,
  });
  if (error) return fail(messageFor(error, 'Không thể gửi lại yêu cầu nghỉ phép.'), error.message?.includes('overlap') ? 409 : 400);
  const row = Array.isArray(data) ? data[0] : data;
  const notification = await notifyDepartmentHeads(context.data.doctor.specialty_id, {
    event_type: 'doctor_leave_requested', event_key: `doctor_leave_resubmitted:${row.id}:${row.updated_at}`,
    title: 'Bác sĩ gửi lại yêu cầu nghỉ phép',
    message: `${context.data.doctor.full_name} đã chỉnh sửa yêu cầu nghỉ ${from} – ${to}.`,
    metadata: { leaveRequestId: row.id, doctorId: context.data.doctor.id, specialtyId: context.data.doctor.specialty_id },
  });
  if (!notification.ok) console.error('Could not notify department head about resubmitted leave:', notification.error?.message || notification.error);
  await logAdminEvent({ actor: user, actorRole: 'doctor', eventType: 'doctor.leave_resubmitted', entityType: 'doctor_leave_request', entityId: row.id, message: 'Bác sĩ gửi lại yêu cầu nghỉ đã chỉnh sửa.', metadata: { doctorId: row.doctor_id, specialtyId: row.specialty_id, startDate: from, endDate: to, leaveType } });
  return ok(row);
}

export async function reviewDoctorLeaveRequest(user, requestId, payload = {}) {
  const context = await activeDoctorFor(user, [APP_ROLES.HEAD]);
  if (!context.ok) return context;
  if (!uuid(requestId)) return fail('Mã yêu cầu nghỉ không hợp lệ.');
  const decision = String(payload.decision || '');
  const note = typeof payload.note === 'string' ? payload.note.trim() : '';
  if (!decisions.has(decision) || (decision !== 'approved' && note.length < 5) || note.length > 1000) return fail('Chọn quyết định hợp lệ; khi từ chối hoặc yêu cầu chỉnh sửa cần ghi lý do từ 5 đến 1.000 ký tự.');
  const { data, error } = await supabase.rpc('review_doctor_leave_request', {
    actor_id_value: context.data.account.id, request_id_value: requestId, decision_value: decision, note_value: note,
  });
  if (error) {
    const status = error.message?.includes('cannot review their own') ? 403
      : error.message?.includes('outside the reviewer specialty') ? 403
        : error.message?.includes('conflicts with') ? 409 : 400;
    return fail(messageFor(error, 'Không thể xử lý yêu cầu nghỉ.'), status);
  }
  const row = Array.isArray(data) ? data[0] : data;
  const notification = await notifyDoctorProfile(row.doctor_id, {
    event_type: 'doctor_leave_reviewed', event_key: `doctor_leave_reviewed:${row.id}:${row.status}`,
    title: row.status === 'approved' ? 'Yêu cầu nghỉ phép đã được duyệt' : row.status === 'rejected' ? 'Yêu cầu nghỉ phép đã bị từ chối' : 'Yêu cầu nghỉ phép cần chỉnh sửa',
    message: row.status === 'approved' ? `Yêu cầu nghỉ ${row.start_date} – ${row.end_date} đã được duyệt; khung giờ chưa có người đặt đã được khóa.` : `Trưởng khoa phản hồi yêu cầu nghỉ ${row.start_date} – ${row.end_date}: ${row.decision_note}`,
    metadata: { leaveRequestId: row.id, specialtyId: row.specialty_id, status: row.status },
  });
  if (!notification.ok) console.error('Could not notify doctor about leave review:', notification.error?.message || notification.error);
  await logAdminEvent({ actor: user, actorRole: 'head', eventType: `doctor.leave_${row.status}`, entityType: 'doctor_leave_request', entityId: row.id, message: 'Trưởng khoa xử lý yêu cầu nghỉ phép.', metadata: { doctorId: row.doctor_id, specialtyId: row.specialty_id, status: row.status, note: row.decision_note || null } });
  return ok(row);
}

export async function withdrawDoctorLeaveRequest(user, requestId) {
  const context = await activeDoctorFor(user, [APP_ROLES.DOCTOR]);
  if (!context.ok) return context;
  if (!uuid(requestId)) return fail('Mã yêu cầu nghỉ không hợp lệ.');
  const { data, error } = await supabase.rpc('withdraw_doctor_leave_request', {
    actor_id_value: context.data.account.id, request_id_value: requestId,
  });
  if (error) return fail(messageFor(error, 'Không thể rút yêu cầu nghỉ.'), error.message?.includes('outside this doctor') ? 403 : 409);
  const row = Array.isArray(data) ? data[0] : data;
  await logAdminEvent({ actor: user, actorRole: 'doctor', eventType: 'doctor.leave_withdrawn', entityType: 'doctor_leave_request', entityId: row.id, message: 'Bác sĩ rút yêu cầu nghỉ phép đang chờ.', metadata: { doctorId: row.doctor_id, specialtyId: row.specialty_id } });
  const notification = await notifyDepartmentHeads(row.specialty_id, {
    event_type: 'doctor_leave_withdrawn', event_key: `doctor_leave_withdrawn:${row.id}`,
    title: 'Bác sĩ đã rút yêu cầu nghỉ phép', message: `Yêu cầu nghỉ ${row.start_date} – ${row.end_date} đã được bác sĩ rút.`,
    metadata: { leaveRequestId: row.id, doctorId: row.doctor_id, specialtyId: row.specialty_id },
  });
  if (!notification.ok) console.error('Could not notify department head about withdrawn leave:', notification.error?.message || notification.error);
  return ok(row);
}
