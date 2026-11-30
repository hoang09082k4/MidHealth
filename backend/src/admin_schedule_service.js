import { hasSupabaseConfig, supabase } from './supabase.js';
import { requireRoles, APP_ROLES } from './authorization_service.js';
import { clinicDateTime, validDate, isFutureBooking } from './booking_policy.js';
import { logAdminEvent } from './admin_audit_service.js';
const ok = (data, status = 200) => ({ ok: true, status, data });
const fail = (message, status = 400) => ({ ok: false, status, data: { message } });
const clockMinutes = value => {
  const match = String(value || '').match(/^(\d{2}):(\d{2})/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
};
export const scheduleTimesOverlap = (startA, endA, startB, endB) =>
  [startA, endA, startB, endB].every(value => Number.isFinite(clockMinutes(value)))
  && clockMinutes(startA) < clockMinutes(endB) && clockMinutes(endA) > clockMinutes(startB);
async function doctorAccess(user, doctorId) {
  const access = await requireRoles(user, [APP_ROLES.ADMIN, APP_ROLES.DOCTOR, APP_ROLES.HEAD]); if (!access.ok) return access;
  if (access.data.role === APP_ROLES.DOCTOR && access.data.doctor_id !== doctorId) return fail('Không thể truy cập lịch của bác sĩ khác.', 403);
  if (!hasSupabaseConfig) return fail('Chưa kết nối dữ liệu phòng khám.', 503);
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(doctorId || '')) return fail('Vui lòng chọn bác sĩ.');
  const { data, error } = await supabase.from('doctors').select('*').eq('id', doctorId).eq('clinic_owned', true).maybeSingle();
  if (error) return fail('Không thể đọc hồ sơ bác sĩ.', 503);
  if (!data) return fail('Không tìm thấy bác sĩ của phòng khám.', 404);
  if (access.data.role === APP_ROLES.HEAD) {
    const head = await supabase.from('doctors').select('specialty_id').eq('id', access.data.doctor_id).eq('clinic_owned', true).maybeSingle();
    if (head.error) return fail('Không thể xác minh chuyên khoa trưởng khoa.', 503);
    if (!head.data?.specialty_id || data.specialty_id !== head.data.specialty_id) return fail('Trưởng khoa chỉ được quản lý lịch bác sĩ thuộc chuyên khoa của mình.', 403);
  }
  return ok({ doctor: data });
}
export async function getDepartmentDoctors(user) {
  const access = await requireRoles(user, [APP_ROLES.HEAD]); if (!access.ok) return access;
  if (!hasSupabaseConfig || !access.data.doctor_id) return fail('Tài khoản Trưởng khoa chưa được liên kết hồ sơ bác sĩ.', 403);
  const head = await supabase.from('doctors').select('specialty_id').eq('id', access.data.doctor_id).eq('clinic_owned', true).maybeSingle();
  if (head.error) return fail('Không thể xác minh chuyên khoa trưởng khoa.', 503);
  if (!head.data?.specialty_id) return fail('Tài khoản trưởng khoa chưa được liên kết chuyên khoa.', 403);
  const { data, error } = await supabase.from('doctors').select('id,full_name,specialty_id,clinic_specialties(name)').eq('clinic_owned', true).eq('is_active', true).eq('specialty_id', head.data.specialty_id).order('full_name');
  return error ? fail('Không thể tải danh sách bác sĩ của chuyên khoa.', 503) : ok({ doctors: (data || []).map(doctor => ({ ...doctor, specialty_name: doctor.clinic_specialties?.name || '' })) });
}

export async function getReferralCountsBySlot(slotIds) {
  const counts = new Map();
  for (let offset = 0; offset < slotIds.length; offset += 100) {
    const batch = slotIds.slice(offset, offset + 100);
    const { data, error } = await supabase.from('clinical_encounters')
      .select('referred_slot_id').in('referred_slot_id', batch);
    if (error) return { error };
    for (const row of data || []) {
      counts.set(row.referred_slot_id, (counts.get(row.referred_slot_id) || 0) + 1);
    }
  }
  return { counts };
}

export async function getAdminSchedule(user, doctorId, fromDate, toDate) {
  const access = await doctorAccess(user, doctorId); if (!access.ok) return access;
  const from = fromDate || clinicDateTime().date;
  const to = toDate || new Date(new Date(from + 'T00:00:00Z').getTime() + 30 * 86400000).toISOString().slice(0, 10);
  if (!validDate(from) || !validDate(to) || to < from || (new Date(to) - new Date(from)) / 86400000 > 93) return fail('Chọn khoảng ngày tối đa 93 ngày.');
  const { data, error } = await supabase.from('appointment_slots').select('*').eq('doctor_id', doctorId).gte('slot_date', from).lte('slot_date', to).order('slot_date').order('start_time').limit(1000);
  if (error) return fail('Không thể tải khung giờ.', 503);
  const ids = (data || []).map(slot => slot.id);
  const referrals = await getReferralCountsBySlot(ids);
  if (referrals.error) return fail('Không thể kiểm tra lượt chuyển đang giữ chỗ.', 503);
  const mappedSlots = (data || []).map(slot => ({
    ...slot,
    referral_count: referrals.counts.get(slot.id) || 0,
    total_booked_count: slot.booked_count + (referrals.counts.get(slot.id) || 0),
  }));
  return ok({ doctor: access.data.doctor, slots: mappedSlots });
}
export async function saveAdminSlot(user, payload = {}) {
  return writeSlot(user, payload.doctorId, null, payload);
}
export async function updateAdminSlot(user, doctorId, slotId, payload = {}) {
  return writeSlot(user, doctorId, slotId, payload);
}
async function writeSlot(user, doctorId, slotId, payload) {
  const role = await requireRoles(user, [APP_ROLES.ADMIN, APP_ROLES.HEAD]); if (!role.ok) return role;
  const access = await doctorAccess(user, doctorId); if (!access.ok) return access;
  const doctor = access.data.doctor;
  let existing;
  if (slotId) {
    const result = await supabase.from('appointment_slots').select('*').eq('id', slotId).eq('doctor_id', doctor.id).maybeSingle();
    if (result.error) return fail(result.error.message, 500);
    existing = result.data; if (!existing) return fail('Không tìm thấy khung giờ.', 404);
  }
  let referralCount = 0;
  if (existing) {
    const referrals = await supabase.from('clinical_encounters').select('id', { count: 'exact', head: true }).eq('referred_slot_id', existing.id);
    if (referrals.error) return fail('Không thể kiểm tra lượt chuyển đang giữ chỗ.', 503);
    referralCount = referrals.count || 0;
  }
  const usedCapacity = (existing?.booked_count || 0) + referralCount;
  if (existing && payload.isActive === false && Object.keys(payload).length === 1) {
    if (usedCapacity > 0) return fail(`Khung giờ còn ${usedCapacity} lịch/lượt chuyển. Hãy liên hệ từng người bệnh và xử lý các lịch bị ảnh hưởng trước khi đóng.`, 409);
    const { data, error } = await supabase.from('appointment_slots').update({ is_active: false }).eq('id', slotId).eq('doctor_id', doctor.id).select().single();
    if (error) return fail('Không thể đóng khung giờ.', 409);
    await logAdminEvent({ actor: user, actorRole: role.data.role, eventType: 'schedule.slot_closed', entityType: 'appointment_slot', entityId: slotId, message: 'Đóng khung giờ nhận đặt khám.', metadata: { doctorId: doctor.id, specialtyId: doctor.specialty_id, slotDate: data.slot_date } });
    return ok(data);
  }
  if (!doctor.is_active) return fail('Không thể mở hoặc chỉnh sửa lịch cho bác sĩ đang tạm ẩn.', 409);
  const date = payload.date || existing?.slot_date;
  const start = String(payload.startTime || existing?.start_time || '').slice(0, 5);
  const end = String(payload.endTime || existing?.end_time || '').slice(0, 5);
  const capacity = Number(payload.capacity ?? existing?.capacity ?? 1);
  if (!isFutureBooking(date, start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end) || end <= start || !Number.isInteger(capacity) || capacity < 1 || capacity > 100) return fail('Ngày, giờ hoặc sức chứa không hợp lệ.');
  if (doctor.unavailable_from && date >= doctor.unavailable_from && date <= doctor.unavailable_to) return fail('Bác sĩ nghỉ trong ngày này.');
  if (existing && usedCapacity > 0 && (date !== existing.slot_date || start !== existing.start_time.slice(0, 5) || end !== existing.end_time?.slice(0, 5) || capacity < usedCapacity)) return fail('Khung giờ có lịch hẹn hoặc lượt chuyển, không thể đổi thời gian hoặc giảm sức chứa dưới số đang giữ chỗ.', 409);
  if (payload.isActive !== false) {
    let overlapQuery = supabase.from('appointment_slots').select('id,slot_date,start_time,end_time')
      .eq('doctor_id', doctor.id).eq('slot_date', date).eq('is_active', true)
      .lt('start_time', end).gt('end_time', start).limit(1);
    if (slotId) overlapQuery = overlapQuery.neq('id', slotId);
    const overlap = await overlapQuery;
    if (overlap.error) return fail('Không thể kiểm tra giờ làm việc bị trùng.', 503);
    if (overlap.data?.length) return fail('Khung giờ này bị chồng lấn với lịch đang mở của bác sĩ.', 409);
  }
  const row = { doctor_id: doctor.id, specialty_id: doctor.specialty_id, slot_date: date, start_time: start, end_time: end, capacity, is_active: payload.isActive ?? existing?.is_active ?? true };
  const result = slotId ? await supabase.from('appointment_slots').update(row).eq('id', slotId).eq('doctor_id', doctor.id).select().single()
    : await supabase.from('appointment_slots').insert(row).select().single();
  if (result.error) return fail(String(result.error.message || '').includes('Overlapping active clinic schedule')
    ? 'Khung giờ bị chồng lấn với lịch đang mở của bác sĩ.'
    : result.error.message, 409);
  await logAdminEvent({ actor: user, actorRole: role.data.role, eventType: slotId ? 'schedule.slot_updated' : 'schedule.slot_created', entityType: 'appointment_slot', entityId: result.data.id, message: slotId ? 'Cập nhật khung giờ làm việc.' : 'Mở khung giờ nhận đặt khám.', metadata: { doctorId: doctor.id, specialtyId: doctor.specialty_id, slotDate: date, capacity } });
  return ok(result.data);
}

export async function updateAdminUnavailability(user, doctorId, payload = {}) {
  const admin = await requireRoles(user, [APP_ROLES.ADMIN]); if (!admin.ok) return admin;
  const access = await doctorAccess(user, doctorId); if (!access.ok) return access;
  const enabled = payload.enabled !== false;
  if (enabled && (!validDate(payload.startDate) || !validDate(payload.endDate) || payload.endDate < payload.startDate)) return fail('Khoảng ngày nghỉ không hợp lệ.');
  if (enabled && payload.startDate < clinicDateTime().date) return fail('Ngày bắt đầu nghỉ không được ở quá khứ.');
  if (enabled && typeof payload.reason !== 'string') return fail('Ghi chú ngày nghỉ không hợp lệ.');
  if (enabled && payload.reason.length > 500) return fail('Ghi chú ngày nghỉ tối đa 500 ký tự.');
  const note = enabled ? 'Nghỉ từ ' + payload.startDate + ' đến ' + payload.endDate + '. ' + String(payload.reason || '') : '';
  const { data, error } = await supabase.rpc('set_clinic_doctor_absence', {
    doctor_id_value: access.data.doctor.id, enabled_value: enabled,
    start_date_value: enabled ? payload.startDate : null, end_date_value: enabled ? payload.endDate : null,
    reason_value: note,
  });
  return error ? fail(error.message, 500) : ok(data?.[0]);
}

export async function getDoctorScheduleProposals(user) {
  const access = await requireRoles(user, [APP_ROLES.DOCTOR, APP_ROLES.HEAD]);
  if (!access.ok) return access;
  if (!hasSupabaseConfig || !access.data.doctor_id) return fail('Tài khoản chưa được liên kết hồ sơ bác sĩ.', 403);
  const { data: ownDoctor, error: doctorError } = await supabase.from('doctors')
    .select('id,specialty_id').eq('id', access.data.doctor_id).eq('clinic_owned', true).maybeSingle();
  if (doctorError) return fail('Không thể xác minh chuyên khoa của tài khoản.', 503);
  if (!ownDoctor) return fail('Không tìm thấy hồ sơ bác sĩ.', 404);
  let doctorIds = [ownDoctor.id];
  if (access.data.role === APP_ROLES.HEAD) {
    const { data: doctors, error } = await supabase.from('doctors').select('id')
      .eq('clinic_owned', true).eq('specialty_id', ownDoctor.specialty_id);
    if (error) return fail('Không thể tải bác sĩ trong chuyên khoa.', 503);
    doctorIds = (doctors || []).map(doctor => doctor.id);
  }
  if (!doctorIds.length) return ok({ proposals: [] });
  const { data, error } = await supabase.from('doctor_schedule_proposals').select('*')
    .in('doctor_id', doctorIds).order('submitted_at', { ascending: false }).limit(200);
  if (error) return fail('Chưa áp dụng migration duyệt lịch bác sĩ trên cơ sở dữ liệu.', 503);
  const uniqueDoctorIds = [...new Set((data || []).map(row => row.doctor_id))];
  const { data: doctors, error: namesError } = uniqueDoctorIds.length
    ? await supabase.from('doctors').select('id,full_name,specialty_id').in('id', uniqueDoctorIds)
    : { data: [], error: null };
  if (namesError) return fail('Không thể tải tên bác sĩ trong đề xuất.', 503);
  const names = new Map((doctors || []).map(doctor => [doctor.id, doctor]));
  return ok({ proposals: (data || []).map(proposal => ({ ...proposal, doctor: names.get(proposal.doctor_id) || null })) });
}

export async function submitDoctorScheduleProposal(user, payload = {}) {
  const access = await requireRoles(user, [APP_ROLES.DOCTOR]);
  if (!access.ok) return access;
  if (!hasSupabaseConfig || !access.data.doctor_id) return fail('Tài khoản bác sĩ chưa được liên kết hồ sơ.', 403);
  const doctorId = access.data.doctor_id;
  const date = String(payload.date || '');
  const start = String(payload.startTime || '').slice(0, 5);
  const end = String(payload.endTime || '').slice(0, 5);
  const capacity = Number(payload.capacity);
  const slotId = payload.slotId || null;
  if (!isFutureBooking(date, start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end) || end <= start
    || !Number.isInteger(capacity) || capacity < 1 || capacity > 100) return fail('Ngày, giờ và sức chứa đề xuất chưa hợp lệ.');
  const { data: doctor, error: doctorError } = await supabase.from('doctors')
    .select('id,specialty_id,is_active,unavailable_from,unavailable_to').eq('id', doctorId).eq('clinic_owned', true).maybeSingle();
  if (doctorError) return fail('Không thể tải hồ sơ bác sĩ.', 503);
  if (!doctor?.is_active) return fail('Hồ sơ bác sĩ không hoạt động.', 403);
  if (doctor.unavailable_from && date >= doctor.unavailable_from && date <= doctor.unavailable_to) return fail('Ngày đề xuất nằm trong khoảng bác sĩ đã báo nghỉ.');
  if (slotId && !/^[0-9a-f-]{36}$/i.test(slotId)) return fail('Khung giờ cần điều chỉnh không hợp lệ.');
  if (slotId) {
    const { data: slot, error } = await supabase.from('appointment_slots').select('id,booked_count,capacity')
      .eq('id', slotId).eq('doctor_id', doctorId).maybeSingle();
    if (error) return fail('Không thể đọc khung giờ cần điều chỉnh.', 503);
    if (!slot) return fail('Khung giờ không thuộc lịch bác sĩ.', 404);
    const { count, error: referralError } = await supabase.from('clinical_encounters')
      .select('id', { count: 'exact', head: true }).eq('referred_slot_id', slotId);
    if (referralError) return fail('Không thể kiểm tra lượt chuyển đang giữ chỗ.', 503);
    if (capacity < slot.booked_count + (count || 0)) return fail('Sức chứa đề xuất thấp hơn số lịch/lượt đã giữ chỗ.', 409);
  }
  let parentProposalId = payload.parentProposalId || null;
  if (parentProposalId) {
    const { data: parent, error } = await supabase.from('doctor_schedule_proposals').select('id,status,doctor_id')
      .eq('id', parentProposalId).maybeSingle();
    if (error) return fail('Không thể tải đề xuất cần sửa.', 503);
    if (!parent || parent.doctor_id !== doctorId || parent.status !== 'returned') return fail('Chỉ có thể gửi lại đề xuất được trưởng khoa trả sửa.', 409);
  }
  const { data, error } = await supabase.from('doctor_schedule_proposals').insert({
    doctor_id: doctorId, requested_by: access.data.id, slot_id: slotId,
    parent_proposal_id: parentProposalId, action: slotId ? 'update' : 'create',
    slot_date: date, start_time: start, end_time: end, capacity,
  }).select().single();
  if (error) return fail('Không thể gửi đề xuất lịch. Hãy cập nhật migration duyệt lịch nếu database chưa có bảng này.', 503);
  await logAdminEvent({ actor: user, actorRole: access.data.role, eventType: 'schedule.proposal_submitted',
    entityType: 'doctor_schedule_proposal', entityId: data.id, message: 'Bác sĩ gửi đề xuất lịch làm việc.',
    metadata: { doctorId, slotDate: date, startTime: start, endTime: end, action: data.action } });
  return ok(data, 201);
}

export async function reviewDoctorScheduleProposal(user, proposalId, payload = {}) {
  const access = await requireRoles(user, [APP_ROLES.HEAD]);
  if (!access.ok) return access;
  if (!/^[0-9a-f-]{36}$/i.test(String(proposalId || ''))) return fail('Mã đề xuất không hợp lệ.');
  const decision = String(payload.decision || '');
  const note = typeof payload.note === 'string' ? payload.note.trim() : '';
  if (!['approved','returned','rejected'].includes(decision)) return fail('Chọn duyệt, trả sửa hoặc từ chối đề xuất.');
  if (['returned','rejected'].includes(decision) && note.length < 5) return fail('Nhập lý do ít nhất 5 ký tự khi trả sửa hoặc từ chối.');
  if (note.length > 1000) return fail('Lý do tối đa 1.000 ký tự.');
  const { data, error } = await supabase.rpc('review_doctor_schedule_proposal', {
    proposal_id_value: proposalId, actor_id_value: access.data.id,
    decision_value: decision, note_value: note,
  });
  if (error) return fail(error.message === 'Overlapping active clinic schedule'
    ? 'Không thể duyệt: giờ đề xuất bị chồng với lịch đang mở.'
    : error.message || 'Không thể xử lý đề xuất lịch.', error.message === 'Schedule proposal is no longer pending' ? 409 : 400);
  const proposal = Array.isArray(data) ? data[0] : data;
  if (!proposal) return fail('Không tìm thấy đề xuất.', 404);
  const eventType = decision === 'approved' ? 'schedule.proposal_approved' : decision === 'returned' ? 'schedule.proposal_returned' : 'schedule.proposal_rejected';
  await logAdminEvent({ actor: user, actorRole: access.data.role, eventType, entityType: 'doctor_schedule_proposal',
    entityId: proposal.id, message: decision === 'approved' ? 'Trưởng khoa duyệt và công bố khung giờ.' : decision === 'returned' ? 'Trưởng khoa trả đề xuất lịch để bác sĩ sửa.' : 'Trưởng khoa từ chối đề xuất lịch.',
    metadata: { doctorId: proposal.doctor_id, slotId: proposal.published_slot_id, noteLength: note.length } });
  return ok(proposal);
}
