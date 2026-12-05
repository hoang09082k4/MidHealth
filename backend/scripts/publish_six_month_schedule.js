import { hasSupabaseConfig, supabase } from '../src/supabase.js';

const HORIZON_DAYS = 190;
const CAPACITY = 1;
const TIMES = [
  ...Array.from({ length: 8 }, (_, index) => 8 * 60 + index * 30),
  ...Array.from({ length: 8 }, (_, index) => 13 * 60 + index * 30),
];
const localDate = (date) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(date);
const dateAtOffset = (offset) => {
  const date = new Date(`${localDate(new Date())}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};
const clock = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:00`;

if (!hasSupabaseConfig) throw new Error('Missing Supabase service configuration.');

const { data: doctors, error: doctorError } = await supabase.from('doctors')
  .select('id,specialty_id,full_name,unavailable_from,unavailable_to')
  .eq('clinic_owned', true).eq('is_active', true);
if (doctorError) throw doctorError;

let inserted = 0;
for (const doctor of doctors || []) {
  const fromDate = dateAtOffset(1);
  const toDate = dateAtOffset(HORIZON_DAYS);
  const existing = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.from('appointment_slots')
      .select('slot_date,start_time,end_time,is_active')
      .eq('doctor_id', doctor.id).gte('slot_date', fromDate).lte('slot_date', toDate)
      .range(offset, offset + 999);
    if (error) throw error;
    existing.push(...(data || []));
    if (!data || data.length < 1000) break;
  }

  const busy = new Map();
  const existingStarts = new Set(existing.map((slot) => `${slot.slot_date}|${slot.start_time.slice(0, 5)}`));
  for (const slot of existing.filter((item) => item.is_active)) {
    const list = busy.get(slot.slot_date) || [];
    list.push([slot.start_time.slice(0, 5), (slot.end_time || slot.start_time).slice(0, 5)]);
    busy.set(slot.slot_date, list);
  }

  const rows = [];
  for (let offset = 1; offset <= HORIZON_DAYS; offset += 1) {
    const slotDate = dateAtOffset(offset);
    const weekday = new Date(`${slotDate}T00:00:00Z`).getUTCDay();
    if (weekday === 0) continue;
    if (doctor.unavailable_from && slotDate >= doctor.unavailable_from && slotDate <= doctor.unavailable_to) continue;
    for (const startMinutes of TIMES) {
      const start = clock(startMinutes);
      const end = clock(startMinutes + 30);
      if (existingStarts.has(`${slotDate}|${start.slice(0, 5)}`)) continue;
      if ((busy.get(slotDate) || []).some(([otherStart, otherEnd]) => start.slice(0, 5) < otherEnd && end.slice(0, 5) > otherStart)) continue;
      rows.push({ doctor_id: doctor.id, specialty_id: doctor.specialty_id, slot_date: slotDate,
        start_time: start, end_time: end, capacity: CAPACITY, booked_count: 0, is_active: true });
    }
  }

  for (let offset = 0; offset < rows.length; offset += 500) {
    const { error } = await supabase.from('appointment_slots').insert(rows.slice(offset, offset + 500));
    if (error) throw error;
    inserted += Math.min(500, rows.length - offset);
  }
  console.log(`${doctor.full_name}: ${rows.length} khung giờ đủ điều kiện`);
}

console.log(`Đã xử lý ${doctors?.length || 0} bác sĩ; gửi tối đa ${inserted} khung giờ mới. Không sửa khung giờ đã có.`);
