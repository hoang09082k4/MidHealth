export const validDateValue = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))
  && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

export function normalizeTimeInput(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  let hour, minute;
  if (raw.includes(':')) {
    const parts = raw.split(':');
    if (parts.length !== 2 || !/^\d{1,2}$/.test(parts[0]) || !/^\d{1,2}$/.test(parts[1])) return raw;
    [hour, minute] = parts;
  } else {
    const digits = raw.replace(/\D/g, '');
    if (digits.length <= 2) { hour = digits; minute = '00'; }
    else if (digits.length === 3) { hour = digits.slice(0, 1); minute = digits.slice(1); }
    else if (digits.length === 4) { hour = digits.slice(0, 2); minute = digits.slice(2); }
    else return raw;
  }
  const hours = Number(hour), minutes = Number(minute);
  if (hours > 23 || minutes > 59) return raw;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export const validClock = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
export const formatScheduleDate = value => value ? value.split('-').reverse().join('/') : '';

export function parseScheduleDate(value) {
  const text = value.trim();
  if (validDateValue(text)) return text;
  const match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/) || text.match(/^(\d{2})(\d{2})(\d{4})$/);
  if (!match) return '';
  const [, day, month, year] = match;
  const date = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  return validDateValue(date) ? date : '';
}

export function parseScheduleTime(value) {
  const text = value.trim();
  if (!/^(?:\d{1,4}|\d{1,2}:\d{1,2})$/.test(text)) return '';
  const time = normalizeTimeInput(text);
  return validClock(time) ? time : '';
}
