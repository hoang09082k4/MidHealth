import { APP_ROLES, requireRoles } from './authorization_service.js';
import { clinicReportSources, clinicReportWindow, validClinicReportId } from './clinic_report_service.js';
import { supabase } from './supabase.js';

const fail = (status, message) => ({ ok: false, status, data: { message } });
const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short' });
const inPeriod = (date, from, to) => date >= from && date <= to;

function sourceFilter(query, source, column = 'demo_data_batch_id') {
  if (source === 'regular') return query.is(column, null);
  if (source === 'synthetic') return query.not(column, 'is', null);
  return query;
}

async function readPages(buildQuery) {
  const rows = [];
  const size = 500;
  for (let start = 0; ; start += size) {
    const { data, error } = await buildQuery().order('id').range(start, start + size - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < size) return rows;
  }
}

function countUsers(accounts, visits, from, to, referenceFrom) {
  const currentAccounts = new Map(accounts.filter(account => account.day <= to).map(account => [account.id, account]));
  const roles = new Map();
  const current = { seen: new Set(), completed: new Set(), before: new Set() };
  const specialties = new Map();
  const dates = new Map();
  function dayRow(date) {
    if (!dates.has(date)) dates.set(date, { date, newAccounts: 0, patients: new Set() });
    return dates.get(date);
  }
  for (const account of currentAccounts.values()) {
    const role = roles.get(account.role) || { key: account.role, accounts: 0, newAccounts: 0 };
    role.accounts++;
    if (account.day >= from) {
      role.newAccounts++;
      dayRow(account.day).newAccounts++;
    }
    roles.set(account.role, role);
  }
  for (const visit of visits) {
    const account = currentAccounts.get(visit.patient_profiles?.app_user_id);
    if (!account || visit.appointment_date > to || visit.appointment_date < referenceFrom) continue;
    const within = visit.appointment_date >= from;
    const group = visit.specialty_id || 'unassigned';
    if (!specialties.has(group)) specialties.set(group, {
      key: group, name: visit.clinic_specialties?.name || 'Chưa phân chuyên khoa',
      seen: new Set(), completed: new Set(), before: new Set(),
    });
    const specialty = specialties.get(group);
    if (within) {
      dayRow(visit.appointment_date).patients.add(account.id);
      current.seen.add(account.id);
      specialty.seen.add(account.id);
      if (visit.status === 'completed') {
        current.completed.add(account.id);
        specialty.completed.add(account.id);
      }
    } else if (visit.status === 'completed') {
      current.before.add(account.id);
      specialty.before.add(account.id);
    }
  }
  function summarizeActivity({ seen, completed, before }) {
    const returning = [...completed].filter(id => before.has(id)).length;
    return {
      patients: seen.size, newPatients: [...seen].filter(id => currentAccounts.get(id).day >= from).length,
      completedPatients: completed.size, returning, returnRate: completed.size ? returning / completed.size * 100 : null,
    };
  }
  return {
    from, to, accounts: currentAccounts.size,
    newAccounts: [...roles.values()].reduce((sum, row) => sum + row.newAccounts, 0),
    ...summarizeActivity(current),
    byRole: [...roles.values()],
    bySpecialty: [...specialties.values()].filter(row => row.seen.size).map(row => ({ key: row.key, name: row.name, ...summarizeActivity(row) })),
    byDate: [...dates.values()].map(row => ({ date: row.date, newAccounts: row.newAccounts, patients: row.patients.size })),
  };
}

async function reportUsers(window, source) {
  const { from, to, previousFrom, previousTo, baselineFrom } = window;
  const [accounts, visits] = await Promise.all([
    readPages(() => sourceFilter(supabase.from('app_users').select('role,id,created_at')
      .neq('auth_provider', 'catalog').lt('created_at', new Date(Date.parse(`${to}T00:00:00+07:00`) + 86400000).toISOString()), source)),
    readPages(() => sourceFilter(supabase.from('appointments')
      .select('appointment_date,status,specialty_id,patient_profiles!appointments_owner_profile_id_fkey(app_user_id),clinic_specialties!appointments_specialty_id_fkey(name)')
      .gte('appointment_date', baselineFrom).lte('appointment_date', to).in('status', ['pending', 'confirmed', 'completed']), source)),
  ]);
  const users = accounts.map(account => ({ ...account, day: localDay.format(new Date(account.created_at)) }));
  return {
    current: countUsers(users, visits, from, to, previousFrom),
    previous: countUsers(users, visits, previousFrom, previousTo, baselineFrom),
  };
}

function countPayments(rows, from, to) {
  const byMethod = new Map();
  const byDate = new Map();
  const statuses = { paid: 0, pending: 0, unpaid: 0, failed: 0, refunded: 0 };
  let paidAmount = 0;
  let refundedAmount = 0;
  for (const payment of rows) {
    const date = payment.appointments?.appointment_date;
    if (!inPeriod(date, from, to)) continue;
    statuses[payment.status]++;
    const amount = Number(payment.amount || 0);
    const key = String(payment.method || payment.provider || 'other').toLowerCase();
    const method = byMethod.get(key) || { key, transactions: 0, paid: 0, pending: 0, refunded: 0, paidAmount: 0 };
    method.transactions++;
    if (payment.status === 'paid') {
      method.paid++;
      method.paidAmount += amount;
      paidAmount += amount;
      byDate.set(date, (byDate.get(date) || 0) + amount);
    }
    if (payment.status === 'pending') method.pending++;
    if (payment.status === 'refunded') {
      method.refunded++;
      refundedAmount += amount;
    }
    byMethod.set(key, method);
  }
  return {
    from, to, ...statuses, paidAmount, refundedAmount,
    byMethod: [...byMethod.values()], byDate: [...byDate].map(([date, amount]) => ({ date, paidAmount: amount })),
  };
}

async function reportPayments(window, query, source) {
  const { from, to, previousFrom, previousTo } = window;
  const rows = await readPages(() => {
    let paymentQuery = supabase.from('payments')
      .select('status,amount,method,provider,appointments!inner(appointment_date)')
      .gte('appointments.appointment_date', previousFrom).lte('appointments.appointment_date', to);
    if (query.specialtyId) paymentQuery = paymentQuery.eq('appointments.specialty_id', query.specialtyId);
    if (query.doctorId) paymentQuery = paymentQuery.eq('appointments.doctor_id', query.doctorId);
    return sourceFilter(paymentQuery, source, 'appointments.demo_data_batch_id');
  });
  return { current: countPayments(rows, from, to), previous: countPayments(rows, previousFrom, previousTo) };
}

export async function getAdminReportDetails(user, query = {}) {
  const access = await requireRoles(user, APP_ROLES.ADMIN);
  if (!access.ok) return access;
  const window = clinicReportWindow(query);
  const source = query.dataSource || 'all';
  if (!window || !clinicReportSources.includes(source) || !['users', 'payments'].includes(query.view)
    || (query.specialtyId && !validClinicReportId(query.specialtyId)) || (query.doctorId && !validClinicReportId(query.doctorId))) {
    return fail(400, 'Bộ lọc báo cáo không hợp lệ.');
  }
  try {
    const details = query.view === 'users' ? await reportUsers(window, source) : await reportPayments(window, query, source);
    return { ok: true, status: 200, data: { ...details, generatedAt: new Date().toISOString() } };
  } catch {
    return fail(503, 'Không thể tải số liệu báo cáo. Vui lòng thử lại.');
  }
}
