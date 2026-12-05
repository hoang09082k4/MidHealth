import { defaultClinic } from '../../lib/clinic';

export const weekdays = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật'];
export const clinicScales = { small: 'Nhỏ (dưới 5 bác sĩ)', medium: 'Vừa (5–20 bác sĩ)', large: 'Lớn (trên 20 bác sĩ)' };
export const newHoursPeriod = () => ({ start: '08:00', end: '17:00' });

function dayIndex(value) {
  const text = value.toLocaleLowerCase('vi').normalize('NFD').replace(/\p{M}/gu, '')
    .trim().replace(/^(?:thu\s*|t\s*)/, '');
  const index = ['hai', 'ba', 'tu', 'nam', 'sau', 'bay', 'chu nhat'].indexOf(text);
  if (index !== -1) return index;
  if (/^[2-7]$/.test(text)) return Number(text) - 2;
  return text === 'cn' ? 6 : -1;
}

function minutes(time, end = false) {
  const match = String(time).trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return NaN;
  const hour = Number(match[1]), minute = Number(match[2]);
  return minute < 60 && (hour < 24 || (end && hour === 24 && minute === 0)) ? hour * 60 + minute : NaN;
}
const padTime = time => time.trim().padStart(5, '0');

function validPeriods(periods) {
  if (!periods.length) return false;
  const sorted = periods.map(period => ({ start: minutes(period.start), end: minutes(period.end, true) })).sort((a, b) => a.start - b.start);
  return sorted.every(({ start, end }, index) => Number.isFinite(start) && Number.isFinite(end) && start < end
    && (index === 0 || start >= sorted[index - 1].end));
}

function parsePeriods(value) {
  const text = value.trim();
  if (/^(nghỉ|đóng cửa)$/iu.test(text)) return { open: false, periods: [newHoursPeriod()] };
  if (/^24\s*\/\s*7$/.test(text)) return { open: true, periods: [{ start: '00:00', end: '24:00' }] };
  const periods = text.split(/\s*[,;/]\s*/).map(range => {
    const [, start = '', end = ''] = range.match(/^(\d{1,2}:\d{2})\s*[-–—]\s*(\d{1,2}:\d{2})$/) || [];
    return { start, end };
  });
  return validPeriods(periods) ? { open: true, periods: periods.map(({ start, end }) => ({ start: padTime(start), end: padTime(end) })) } : null;
}

export function openClinicDraft(profile) {
  const form = { ...defaultClinic, ...profile, onlineBooking: { ...defaultClinic.onlineBooking, ...profile?.onlineBooking } };
  for (const key of ['name', 'intro', 'shortDescription', 'address', 'phone', 'email', 'website', 'logo', 'cover', 'type', 'scale']) {
    if (typeof form[key] !== 'string') form[key] = defaultClinic[key];
  }
  form.hours = Array.isArray(form.hours) ? form.hours.map(item => ({ label: String(item?.label || ''), time: String(item?.time || '') })) : [];
  form.socialLinks = Array.isArray(form.socialLinks) ? form.socialLinks.map(item => ({ label: String(item?.label || ''), url: String(item?.url || '') })) : [];
  const week = weekdays.map(() => null);
  const extraHours = [];
  for (const item of form.hours) {
    const parts = item.label.split(/\s*(?:[-–—]|\s+đến\s+)\s*/i).map(dayIndex);
    const start = parts[0], end = parts[1] ?? start;
    const hours = parsePeriods(item.time);
    if (parts.length > 2 || start < 0 || end < start || !hours || week.slice(start, end + 1).some(Boolean)) {
      extraHours.push(item);
    } else {
      for (let day = start; day <= end; day++) week[day] = hours;
    }
  }
  return { form, week, extraHours };
}

export function clinicHours(week, extraHours) {
  const rows = [];
  week.forEach((day, index) => {
    if (!day) return;
    const time = !day.open ? 'Đóng cửa'
      : day.periods.map(period => padTime(period.start) + ' – ' + padTime(period.end)).join(', ');
    const last = rows.at(-1);
    if (last && last.time === time && last.end === index - 1) last.end = index;
    else rows.push({ start: index, end: index, time });
  });
  return [...rows.map(({ start, end, time }) => ({ label: weekdays[start] + (end === start ? '' : ' – ' + weekdays[end]), time })), ...extraHours];
}

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
export function clinicOpenNow(week, now = new Date()) {
  const values = Object.fromEntries(clock.formatToParts(now).map(part => [part.type, part.value]));
  const day = week[['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(values.weekday)];
  if (!day) return null;
  const current = Number(values.hour) * 60 + Number(values.minute);
  return day.open && day.periods.some(period => current >= minutes(period.start) && current < minutes(period.end, true));
}

function secureUrl(value) {
  try {
    if (!/^https:\/\//i.test(value)) return false;
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}

export function validateClinicDraft(draft, hours) {
  const { form, week, extraHours } = draft;
  if (!form.name.trim()) return 'Nhập tên phòng khám.';
  const phone = form.phone.trim();
  if (phone && (!/^\+?[\d\s().-]{9,20}$/.test(phone) || !/^\d{9,15}$/.test(phone.replace(/\D/g, '')))) return 'Số điện thoại phòng khám chưa hợp lệ.';
  if (form.website.trim() && !secureUrl(form.website.trim())) return 'Nhập địa chỉ website HTTPS hợp lệ.';
  const invalidDay = week.findIndex(day => day?.open && !validPeriods(day.periods));
  if (invalidDay !== -1) return `${weekdays[invalidDay]} cần có giờ hợp lệ. Giờ đóng phải sau giờ mở và các ca không được chồng nhau.`;
  if (hours.length > 14 || new Set(hours.map(item => item.label.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi'))).size !== hours.length
    || extraHours.some(item => !item.label.trim() || !parsePeriods(item.time))) return 'Kiểm tra tên ngày và khung giờ mở cửa bổ sung.';
  if (form.socialLinks.some(item => !item.label.trim() || !secureUrl(item.url.trim()))) return 'Mỗi liên kết mạng xã hội cần có tên và địa chỉ HTTPS hợp lệ.';
  return '';
}
