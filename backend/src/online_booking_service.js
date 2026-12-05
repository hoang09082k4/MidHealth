import { onlineBookingTimeError } from './booking_policy.js';
import { getClinic } from './clinic_service.js';
import { supabase } from './supabase.js';

const activeStatuses = ['pending', 'confirmed', 'completed'];
const pendingDates = new Map();
const usesRules = policy => !policy.enabled || policy.minLeadMinutes > 0 || policy.maxAdvanceDays !== null
  || policy.gapMinutes > 0 || policy.dailyLimit !== null;
const toMinutes = value => {
  const [hour, minute] = String(value || '').split(':').map(Number);
  return hour * 60 + minute;
};

// The database RPC coordinates multiple instances. Older installations share
// this queue for the checks and booking operation within one Node process.
async function serializeDate(date, work) {
  const previous = pendingDates.get(date) || Promise.resolve();
  const operation = previous.then(work);
  const settled = operation.then(() => {}, () => {});
  pendingDates.set(date, settled);
  try { return await operation; }
  finally { if (pendingDates.get(date) === settled) pendingDates.delete(date); }
}

export async function bookingRuleRows(policy, doctorId, from, to, exceptId) {
  if (policy.dailyLimit === null && !policy.gapMinutes) return new Map();
  const groups = new Map();
  let lastId;
  for (;;) {
    let query = supabase.from('appointments')
      .select('id,doctor_id,appointment_date,appointment_time,appointment_start_time,appointment_slot_id')
      .gte('appointment_date', from).lte('appointment_date', to).in('status', activeStatuses)
      .order('id').limit(500);
    if (lastId) query = query.gt('id', lastId);
    if (exceptId) query = query.neq('id', exceptId);
    if (policy.dailyLimit === null) query = query.eq('doctor_id', doctorId);
    const result = await query;
    if (result.error) throw result.error;
    const rows = result.data || [];
    for (const row of rows) {
      const group = groups.get(row.appointment_date) || [];
      group.push(row);
      groups.set(row.appointment_date, group);
    }
    if (rows.length < 500) return groups;
    lastId = rows.at(-1).id;
  }
}

export function bookingRuleError(policy, slot, rows = []) {
  if (policy.dailyLimit !== null && rows.length >= policy.dailyLimit) return 'Ngày khám đã đạt giới hạn đặt lịch.';
  if (policy.gapMinutes > 0) {
    const start = toMinutes(slot.start_time);
    const close = rows.some(row => row.doctor_id === slot.doctor_id && row.appointment_slot_id !== slot.id
      && Math.abs(toMinutes(row.appointment_start_time || row.appointment_time) - start) < policy.gapMinutes);
    if (close) return 'Khung giờ quá gần một lịch hẹn khác của bác sĩ.';
  }
  return '';
}

const ruleMessages = {
  'Online booking is paused': 'Phòng khám đang tạm dừng đặt lịch trực tuyến. Vui lòng liên hệ phòng khám.',
  'Booking lead time not met': 'Khung giờ chưa đủ thời gian đặt trước tối thiểu.',
  'Outside booking horizon': 'Ngày khám nằm ngoài khoảng được phép đặt trước.',
  'Clinic daily booking limit reached': 'Ngày khám đã đạt giới hạn đặt lịch.',
  'Doctor booking interval not met': 'Khung giờ quá gần một lịch hẹn khác của bác sĩ.',
};

export async function runOnlineBooking({ slot, rpc, params, legacyRpc, exceptId }) {
  return serializeDate(slot.slot_date, async () => {
    const policy = (await getClinic()).onlineBooking;
    const timeMessage = onlineBookingTimeError(policy, slot.slot_date, String(slot.start_time).slice(0, 8));
    if (timeMessage) return { ruleMessage: timeMessage };
    if (usesRules(policy)) {
      const result = await supabase.rpc(rpc, params);
      if (ruleMessages[result.error?.message]) return { ruleMessage: ruleMessages[result.error.message] };
      if (!['PGRST202', '42883'].includes(result.error?.code)) return result;
      const day = await bookingRuleRows(policy, slot.doctor_id, slot.slot_date, slot.slot_date, exceptId);
      const legacyMessage = bookingRuleError(policy, slot, day.get(slot.slot_date));
      if (legacyMessage) return { ruleMessage: legacyMessage };
    }
    return supabase.rpc(legacyRpc, params);
  });
}
