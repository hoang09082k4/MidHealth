import { APP_ROLES, requireRoles } from './authorization_service.js';
import { clinicDateTime } from './booking_policy.js';
import { supabase } from './supabase.js';

const roles = [APP_ROLES.STAFF, APP_ROLES.ADMIN];
const failure = (message, status = 400) => ({ ok: false, status, data: { message } });
const success = data => ({ ok: true, status: 200, data });
const loadError = 'Không thể tải hồ sơ bệnh nhân. Vui lòng thử lại.';
const todayRelation = 'today_visits:appointments!appointments_patient_medical_profile_id_fkey!inner()';
const appointmentFields = 'id,appointment_date,appointment_time,appointment_time_text,status,checked_in_at,specialty_text,clinic_specialties(name),queue_tickets(appointment_code)';
const patientFields = 'id,full_name,date_of_birth,gender,phone,created_at';
const missingInfo = 'full_name.eq.,phone.eq.';
const directory = (select, options) => supabase.from('patient_medical_profiles')
  .select(`${select},owner:patient_profiles!inner()`, options).not('owner.email', 'ilike', 'archived-%');

function withAppointmentsToday(query, day) {
  return query.eq('today_visits.appointment_date', day).in('today_visits.status', ['pending', 'confirmed', 'completed']);
}

function withSearch(query, term) {
  const prefix = term.match(/^MHP-([0-9a-f]{1,12})$/i)?.[1];
  if (prefix) {
    const uuid = (fill, end) => `${fill.slice(0, 8)}-${fill.slice(8)}-${end.repeat(4)}-${end.repeat(4)}-${end.repeat(12)}`;
    return query.gte('id', uuid(prefix.padEnd(12, '0'), '0')).lte('id', uuid(prefix.padEnd(12, 'f'), 'f'));
  }
  const number = term.replace(/\D/g, '');
  if (number && /^[+\d\s.-]+$/.test(term)) {
    const local = number.startsWith('84') && number.length >= 10 ? `0${number.slice(2)}` : number;
    const forms = local.startsWith('0') ? [local, `84${local.slice(1)}`] : [local];
    return query.or(forms.map(part => `phone.ilike.%${[...part].join('%')}%`).join(','));
  }
  return query.or(`full_name.ilike.%${term}%,email.ilike.%${term}%`);
}

function mapAppointment({ clinic_specialties, queue_tickets, ...record }) {
  return { ...record, specialty_name: clinic_specialties?.name || record.specialty_text || '',
    code: (Array.isArray(queue_tickets) ? queue_tickets[0] : queue_tickets)?.appointment_code || '' };
}

function orderAppointments(query, relation) {
  const order = { ascending: false, referencedTable: relation };
  return query.order('appointment_date', order).order('appointment_time', { ...order, nullsFirst: false }).order('id', order);
}

export async function getStaffPatientDirectory(user, params) {
  const access = await requireRoles(user, roles);
  if (!access.ok) return access;
  const raw = (params.get('query') || '').trim();
  const term = raw.replace(/[^\p{L}\p{M}\p{N}\s@.+-]/gu, ' ').replace(/\s+/g, ' ').trim();
  const gender = params.get('gender') || 'all';
  const state = params.get('state') || 'all';
  const created = params.get('created') || 'all';
  const page = Number(params.get('page') || '1');
  const size = Number(params.get('size') || '10');
  if (raw.length > 80 || (raw && !term) || !['all', 'male', 'female', 'other'].includes(gender)
    || !['all', 'complete', 'incomplete', 'today'].includes(state) || !['all', 'today', 'month'].includes(created)
    || !Number.isInteger(page) || page < 1 || page > 100000 || ![10, 20, 50].includes(size)) return failure('Bộ lọc hồ sơ không hợp lệ.');

  const { date } = clinicDateTime();
  const todayFilter = state === 'today' ? `,${todayRelation}` : '';
  let query = directory(`${patientFields},latest:appointments!appointments_patient_medical_profile_id_fkey(${appointmentFields})${todayFilter}`, { count: 'exact' });
  if (term) query = withSearch(query, term);
  if (gender !== 'all') query = query.eq('gender', gender);
  if (state === 'incomplete') query = query.or(missingInfo);
  if (state === 'complete') query = query.neq('full_name', '').neq('phone', '');
  if (state === 'today') query = withAppointmentsToday(query, date);
  if (created !== 'all') query = query.gte('created_at', `${created === 'month' ? date.slice(0, 7) + '-01' : date}T00:00:00+07:00`);

  const offset = (page - 1) * size;
  const { data, count, error } = await orderAppointments(query, 'latest').limit(1, { referencedTable: 'latest' })
    .order('created_at', { ascending: false }).order('id').range(offset, offset + size - 1);
  if (error) return failure(loadError, 503);
  const rows = (data || []).map(({ latest, today_visits, ...row }) => ({ ...row, latest: latest?.[0] ? mapAppointment(latest[0]) : null }));
  return success({ rows, total: count || 0 });
}

export async function getStaffPatientDirectorySummary(user) {
  const access = await requireRoles(user, roles);
  if (!access.ok) return access;
  const { date } = clinicDateTime();
  const count = { head: true, count: 'exact' };
  const results = await Promise.all([
    directory('id', count),
    directory('id', count).gte('created_at', `${date.slice(0, 7)}-01T00:00:00+07:00`),
    directory('id', count).or(missingInfo),
    withAppointmentsToday(directory(`id,${todayRelation}`, count), date),
  ]);
  if (results.some(result => result.error)) return failure('Không thể tải tổng hợp hồ sơ.', 503);
  const [total, newThisMonth, incomplete, today] = results.map(result => result.count || 0);
  return success({ total, newThisMonth, incomplete, today });
}

export async function getStaffPatientDirectoryDetail(user, id, historyPage) {
  const access = await requireRoles(user, roles);
  if (!access.ok) return access;
  const page = Number(historyPage || 1);
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id) || !Number.isInteger(page) || page < 1 || page > 100000)
    return failure('Mã hồ sơ hoặc trang lịch hẹn không hợp lệ.');
  const offset = (page - 1) * 5;
  const [profile, visits] = await Promise.all([
    directory(`${patientFields},updated_at,email,address,ward,district,province,health_insurance_number,patient_guardians(full_name,phone,relationship)`)
      .eq('id', id).order('created_at', { referencedTable: 'patient_guardians' }).limit(5, { referencedTable: 'patient_guardians' }).maybeSingle(),
    orderAppointments(supabase.from('appointments').select(appointmentFields, { count: 'exact' }).eq('patient_medical_profile_id', id))
      .range(offset, offset + 4),
  ]);
  if (profile.error || visits.error) return failure(loadError, 503);
  if (!profile.data) return failure('Không tìm thấy hồ sơ bệnh nhân.', 404);
  return success({ profile: profile.data, visits: (visits.data || []).map(mapAppointment), total: visits.count || 0 });
}
