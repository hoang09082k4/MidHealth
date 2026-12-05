export const maxPlanDays = 93;
export const maxAdvanceDays = 180;
export const maxPlanSlots = 4500;
export const maxPlanShifts = 8;
export const planModeLabels = { single: 'Một ngày', range: 'Nhiều ngày liên tiếp', weekly: 'Định kỳ theo tuần' };

export const scheduleDate = (date, days = 0) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
const dateValid = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && scheduleDate(value) === value;
const minute = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
  ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : NaN;
const time = value => [Math.floor(value / 60), value % 60].map(part => String(part).padStart(2, '0')).join(':');
const integerIn = (value, min, max) => ['number', 'string'].includes(typeof value)
  && Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max;
const object = value => value && typeof value === 'object' && !Array.isArray(value);

export function makeSchedulePlan(plan, today) {
  const error = message => ({ error: message, days: [], slots: [] });
  if (!object(plan) || !Object.hasOwn(planModeLabels, plan.mode)) return error('Chọn hình thức đề xuất lịch.');
  const { mode, startDate, shifts } = plan;
  const endDate = mode === 'single' ? startDate : plan.endDate;
  if (!dateValid(startDate) || !dateValid(endDate) || endDate < startDate) return error('Chọn khoảng ngày áp dụng hợp lệ.');
  if (scheduleDate(startDate, maxPlanDays - 1) < endDate || endDate > scheduleDate(today, maxAdvanceDays)) {
    return error(`Chọn tối đa ${maxPlanDays} ngày áp dụng và trong vòng ${maxAdvanceDays} ngày tới.`);
  }
  const weekdays = mode === 'weekly' ? plan.weekdays : [0, 1, 2, 3, 4, 5, 6];
  if (!Array.isArray(weekdays) || !weekdays.length || weekdays.some(day => !Number.isInteger(day) || day < 0 || day > 6)) {
    return error('Chọn ít nhất một ngày làm việc trong tuần.');
  }
  if (!Array.isArray(shifts) || !shifts.length || shifts.length > maxPlanShifts
    || shifts.some(shift => !object(shift) || typeof shift.id !== 'string' || !/^[a-zA-Z0-9-]{1,40}$/.test(shift.id))
    || new Set(shifts.map(shift => shift.id)).size !== shifts.length) {
    return error(`Cấu hình từ 1 đến ${maxPlanShifts} ca khám.`);
  }

  const days = [];
  const slots = [];
  let previewCount = 0;
  for (let date = startDate; date <= endDate; date = scheduleDate(date, 1)) {
    if (!weekdays.includes(new Date(date).getUTCDay())) continue;
    const dayOverride = plan.overrides?.[date];
    const day = { date, excluded: dayOverride?.excluded === true, shifts: [] };
    for (const [shiftIndex, template] of shifts.entries()) {
      const override = dayOverride?.shifts?.[template.id];
      const shift = { ...template, capacity: dayOverride?.capacity ?? template.capacity, ...override, id: template.id, slots: [] };
      shift.name = String(shift.name || '').trim() || `Ca ${shiftIndex + 1}`;
      shift.excluded = override?.excluded === true;
      if (shift.name.length > 50) return error('Tên ca khám tối đa 50 ký tự.');
      const start = minute(shift.startTime);
      const end = minute(shift.endTime);
      const duration = Number(shift.duration);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start
        || !integerIn(shift.duration, 5, 1440) || end - start < duration
        || !integerIn(shift.capacity, 1, 100)) {
        return error(`${date.split('-').reverse().join('/')} · ${shift.name}: kiểm tra giờ, thời lượng từ 5 phút và sức chứa từ 1 đến 100.`);
      }
      shift.remainder = (end - start) % duration;
      previewCount += Math.floor((end - start) / duration);
      if (previewCount > maxPlanSlots * 2) return error('Bản xem trước có quá nhiều khung giờ. Hãy thu hẹp khoảng ngày hoặc tăng thời lượng khám.');
      for (let cursor = start, index = 0; cursor + duration <= end; cursor += duration, index += 1) {
        const change = override?.slots?.[index];
        const startTime = change?.startTime ?? time(cursor);
        const endTime = change?.endTime ?? time(cursor + duration);
        const capacity = change?.capacity ?? shift.capacity;
        const excluded = change?.excluded === true;
        const slot = { key: `${date}/${shift.id}/${index}`, index, date, shiftId: shift.id, shiftName: shift.name, startTime, endTime, capacity: Number(capacity), excluded };
        shift.slots.push(slot);
        if (day.excluded || shift.excluded || excluded) continue;
        if (!(minute(startTime) >= start && minute(endTime) <= end && minute(endTime) - minute(startTime) >= 5)
          || !integerIn(capacity, 1, 100)) {
          slot.error = 'Khung giờ phải nằm trong ca, dài ít nhất 5 phút và có sức chứa từ 1 đến 100.';
        }
        slots.push(slot);
        if (slots.length > maxPlanSlots) return error(`Mỗi đề xuất tối đa ${maxPlanSlots} khung giờ. Hãy thu hẹp khoảng ngày hoặc tăng thời lượng khám.`);
      }
      day.shifts.push(shift);
    }
    const ordered = day.shifts.flatMap(shift => day.excluded || shift.excluded ? [] : shift.slots)
      .filter(slot => !slot.excluded && !slot.error)
      .sort((left, right) => left.startTime.localeCompare(right.startTime));
    let previous;
    for (const slot of ordered) {
      if (previous && slot.startTime < previous.endTime) {
        previous.error = 'Khung giờ bị chồng lấn trong đề xuất.';
        slot.error = previous.error;
      }
      if (!previous || previous.endTime < slot.endTime) previous = slot;
    }
    days.push(day);
  }
  return { days, slots, error: days.length ? '' : 'Khoảng ngày này không có ngày làm việc đã chọn.' };
}
