import { makeSchedulePlan, maxPlanShifts, planModeLabels } from '../../shared/schedule_proposal_plan.mjs';
import { APP_ROLES, requireRoles } from './authorization_service.js';
import { clinicDateTime, validDate } from './booking_policy.js';
import { supabase } from './supabase.js';

const ok = (data, status = 200) => ({ ok: true, status, data });
const fail = (message, status = 400, conflicts) => ({ ok: false, status, data: { message, ...(conflicts ? { conflicts } : {}) } });
export const scheduleUuid = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);

const errorStatuses = { '42501': 403, P0002: 404, '22023': 400, '23505': 409, '23P01': 409, '40001': 409 };
function planFailure(error) {
  if (['PGRST202', '42883', '42703', '42P01'].includes(error.code)) {
    return { ok: false, status: 503, data: {
      code: 'SCHEDULE_SCHEMA_MISSING',
      message: 'Cơ sở dữ liệu chưa cập nhật chức năng đề xuất lịch. Áp dụng migration 202612050002_doctor_schedule_plans.sql rồi tải lại.',
    } };
  }
  if (error.code === '23505') return fail('Đề xuất hoặc bản chỉnh sửa đã tồn tại. Hãy tải lại lịch sử.', 409);
  const status = errorStatuses[error.code];
  let conflicts;
  if (error.code === '23P01' && error.details) {
    try { conflicts = JSON.parse(error.details); } catch { /* PostgreSQL may return a plain-text detail. */ }
  }
  if (status) return fail(error.message, status, conflicts);
  console.error('Schedule plan database operation failed', error.code, error.message);
  return fail('Không thể xử lý đề xuất lịch. Vui lòng thử lại.', 503);
}

function compilePlan(plan) {
  const result = makeSchedulePlan(plan, clinicDateTime().date);
  const invalid = result.error || result.slots.find(slot => slot.error)?.error;
  return { invalid, slots: invalid ? [] : result.slots.map(slot => ({
    slot_key: slot.key, shift_key: slot.shiftId, shift_name: slot.shiftName,
    slot_date: slot.date, start_time: slot.startTime, end_time: slot.endTime, capacity: slot.capacity,
  })) };
}

const validPlan = plan => plan && typeof plan === 'object' && !Array.isArray(plan) && Object.hasOwn(planModeLabels, plan.mode)
  && typeof plan.startDate === 'string' && typeof plan.endDate === 'string'
  && Array.isArray(plan.weekdays) && plan.weekdays.length <= 7
  && plan.weekdays.every(day => Number.isInteger(day) && day >= 0 && day <= 6)
  && Array.isArray(plan.shifts) && plan.shifts.length > 0 && plan.shifts.length <= maxPlanShifts
  && plan.shifts.every(shift => shift && typeof shift.id === 'string' && typeof shift.name === 'string'
    && typeof shift.startTime === 'string' && typeof shift.endTime === 'string'
    && ['string', 'number'].includes(typeof shift.duration) && ['string', 'number'].includes(typeof shift.capacity))
  && plan.overrides && typeof plan.overrides === 'object' && !Array.isArray(plan.overrides)
  && Buffer.byteLength(JSON.stringify(plan)) <= 500_000;

export async function saveSchedulePlan(user, payload) {
  const access = await requireRoles(user, [APP_ROLES.DOCTOR]);
  if (!access.ok) return access;
  const { id, version, plan, mode, parentProposalId, note = '' } = payload;
  if (!scheduleUuid(id) || !Number.isInteger(version) || version < 0 || version > 2147483647
    || !['draft', 'submit'].includes(mode) || !validPlan(plan) || typeof note !== 'string' || note.trim().length > 200
    || (parentProposalId != null && !scheduleUuid(parentProposalId))) return fail('Dữ liệu đề xuất không hợp lệ.');
  const { invalid, slots } = compilePlan(plan);
  if (mode === 'submit' && (invalid || !slots.length)) return fail(invalid || 'Chọn ít nhất một khung giờ để gửi duyệt.');
  const { data, error } = await supabase.rpc('save_doctor_schedule_plan', {
    actor_id_value: access.data.id, proposal_id_value: id, version_value: version,
    submit_value: mode === 'submit', plan_value: plan, slots_value: slots,
    note_value: note.trim(), parent_value: parentProposalId ?? null,
  });
  return error ? planFailure(error) : ok(data, version ? 200 : 201);
}

export async function previewSchedulePlan(user, payload) {
  const access = await requireRoles(user, [APP_ROLES.DOCTOR]);
  if (!access.ok) return access;
  if (!access.data.doctor_id) return fail('Tài khoản chưa được liên kết hồ sơ bác sĩ.', 403);
  if (!validPlan(payload.plan)) return fail('Dữ liệu xem trước không hợp lệ.');
  const { invalid, slots } = compilePlan(payload.plan);
  if (invalid || !slots.length) return fail(invalid || 'Chọn ít nhất một khung giờ để xem trước.');
  const { data, error } = await supabase.rpc('doctor_schedule_plan_conflicts', {
    doctor_value: access.data.doctor_id, slots_value: slots, exclude_proposal_value: null,
  });
  return error ? planFailure(error) : ok({ conflicts: data || {} });
}

export async function getSchedulePlanCalendar(user, { from, to }) {
  const access = await requireRoles(user, [APP_ROLES.DOCTOR]);
  if (!access.ok) return access;
  if (!access.data.doctor_id) return fail('Tài khoản chưa được liên kết hồ sơ bác sĩ.', 403);
  if (!validDate(from) || !validDate(to) || to < from || Date.parse(to) - Date.parse(from) > 6 * 86400000) {
    return fail('Chọn khoảng lịch tối đa 7 ngày.');
  }
  const { data, error } = await supabase.rpc('get_doctor_schedule_plan_calendar', {
    doctor_value: access.data.doctor_id, from_value: from, to_value: to,
  });
  return error ? planFailure(error) : ok(data);
}

export async function getSchedulePlanDetail(user, id) {
  const access = await requireRoles(user, [APP_ROLES.DOCTOR, APP_ROLES.HEAD]);
  if (!access.ok) return access;
  if (!scheduleUuid(id)) return fail('Mã đề xuất không hợp lệ.');
  const { data, error } = await supabase.rpc('get_doctor_schedule_plan_detail', { actor_id_value: access.data.id, proposal_id_value: id });
  if (error) return planFailure(error);
  return data ? ok(data) : fail('Không tìm thấy đề xuất lịch.', 404);
}

export async function reviewSchedulePlan(actor, id, { decision, note, slotIds }) {
  if (decision === 'partially_approved' && (!Array.isArray(slotIds) || !slotIds.length || slotIds.length > 4500
    || !slotIds.every(scheduleUuid) || new Set(slotIds).size !== slotIds.length)) return fail('Danh sách khung giờ được chọn không hợp lệ.');
  const { data, error } = await supabase.rpc('review_doctor_schedule_plan', {
    actor_id_value: actor.id, proposal_id_value: id, decision_value: decision,
    note_value: note, selected_value: decision === 'partially_approved' ? slotIds : null,
  });
  return error ? planFailure(error) : ok(data);
}
