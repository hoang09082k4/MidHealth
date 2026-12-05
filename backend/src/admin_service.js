import { getClinic } from './clinic_service.js';
import crypto from 'node:crypto';
import { clinicDateTime, validDate } from './booking_policy.js';
import { hasSupabaseConfig, supabase } from './supabase.js';
import { logAdminEvent } from './admin_audit_service.js';
import { queryAdminAuditEvents } from './admin_audit_query.js';
import { APP_ROLES, requireRoles } from './authorization_service.js';
import { sumPaidRevenuePages } from './admin_revenue.js';
import { isFirebaseAdminConfigured, updateFirebaseUserPassword } from './firebase_admin_auth.js';

function clean(value) {
  return typeof value === 'string' ? value.trim() : value;
}

function todayDateValue() { return clinicDateTime().date; }

function normalizeKey(value = '') {
  return String(value || '').trim().toLowerCase();
}

async function countRows(table, queryBuilder = null, columns = 'id') {
  let query = supabase.from(table).select(columns, { count: 'exact', head: true });
  if (queryBuilder) query = queryBuilder(query);
  const { count, error } = await query;
  if (error) throw error;
  return count || 0;
}

async function countDemoRows(table) {
  try {
    return await countRows(table, query => query.not('demo_data_batch_id', 'is', null));
  } catch (error) {
    if (['42703', 'PGRST204', 'PGRST205'].includes(error?.code)) return null;
    throw error;
  }
}

async function fetchAdminUsers() {
  const pageSize = 200;
  const roles = ['patient', 'staff', 'doctor', 'head', 'admin'];
  let includeDemoBatch = true;
  const readPage = (start, includeDoctorId, includeBatch) => supabase.from('app_users')
    .select([
      'id', 'email', 'full_name', 'role', ...(includeDoctorId ? ['doctor_id'] : []),
      ...(includeBatch ? ['demo_data_batch_id'] : []),
      'firebase_uid', 'avatar_url', 'status', 'auth_provider', 'last_login_at', 'created_at', 'updated_at',
    ].join(', '))
    .in('role', roles)
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .range(start, start + pageSize - 1);

  let includeDoctorId = true;
  let page;
  let error;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    ({ data: page, error } = await readPage(0, includeDoctorId, includeDemoBatch));
    if (error?.code !== '42703') break;
    if (error.message.includes('doctor_id') && includeDoctorId) includeDoctorId = false;
    else if (error.message.includes('demo_data_batch_id') && includeDemoBatch) includeDemoBatch = false;
    else break;
  }
  if (error) return { data: null, error, doctorAccountsAvailable: false };

  const rows = [...(page || [])];
  let start = pageSize;
  while (page?.length === pageSize) {
    ({ data: page, error } = await readPage(start, includeDoctorId, includeDemoBatch));
    if (error) return { data: null, error, doctorAccountsAvailable: includeDoctorId };
    rows.push(...(page || []));
    start += pageSize;
  }
  return { data: rows, error: null, doctorAccountsAvailable: includeDoctorId };
}

async function sumPaidRevenue() {
  return sumPaidRevenuePages(async (lastId, pageSize) => {
    let query = supabase.from('payments').select('id,amount')
      .eq('status', 'paid').order('id', { ascending: true }).limit(pageSize);
    if (lastId) query = query.gt('id', lastId);
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  });
}

async function fetchAdminAccount(firebaseUser) {
  return requireRoles(firebaseUser, APP_ROLES.ADMIN, {
    message: 'Tài khoản không có quyền admin.',
  });
}

export async function requireAdmin(firebaseUser) {
  return fetchAdminAccount(firebaseUser);
}

export async function getAdminDashboard(firebaseUser) {
  const admin = await requireAdmin(firebaseUser);
  if (!admin.ok) return admin;

  if (!hasSupabaseConfig) {
    return {
      ok: false,
      status: 503,
      data: {
        message: 'Backend chưa cấu hình Supabase. Hãy đặt SUPABASE_URL và SUPABASE_SERVICE_ROLE_KEY trong môi trường chạy server rồi khởi động lại.',
        code: 'SUPABASE_CONFIG_MISSING',
      },
    };
  }

  try {
    const today = todayDateValue();
    const [
      totalUsers,
      totalPatients,
      totalAppointments,
      todayAppointments,
      pendingAppointments,
      noShowAppointments,
      unpaidPayments,
      paidPayments,
      totalDoctors,
      totalSpecialties,
      completedAppointments,
      confirmedAppointments,
      cancelledAppointments,
      inProgressAppointments,
      upcomingAppointments,
    ] = await Promise.all([
      countRows('app_users', query => query.in('role', ['patient', 'staff', 'doctor', 'head', 'admin'])),
      countRows('patient_profiles'),
      countRows('appointments'),
      countRows('appointments', (query) => query.eq('appointment_date', today)),
      countRows('appointments', (query) => query.eq('status', 'pending')),
      countRows('appointments', (query) => query.eq('status', 'no_show')),
      countRows('payments', (query) => query.neq('status', 'paid')),
      countRows('payments', (query) => query.eq('status', 'paid')),
      countRows('doctors', query => query.eq('clinic_owned', true)),
      countRows('clinic_specialties', query => query.eq('clinic_owned', true)),
      countRows('appointments', query => query.eq('status', 'completed')),
      countRows('appointments', query => query.eq('status', 'confirmed')),
      countRows('appointments', query => query.eq('status', 'cancelled')),
      countRows('appointments', query => query.eq('status', 'confirmed').eq('active_encounters.status', 'in_progress'),
        'id,active_encounters:clinical_encounters!inner()'),
      countRows('appointments', query => query.gt('appointment_date', today).in('status', ['pending', 'confirmed'])),
    ]);

    const [demoUsers, demoPatientProfiles, demoAppointments, demoEncounters] = await Promise.all([
      countDemoRows('app_users'),
      countDemoRows('patient_profiles'),
      countDemoRows('appointments'),
      countDemoRows('clinical_encounters'),
    ]);

    const revenue = await sumPaidRevenue();

    const workflowProbe = await supabase.from('appointments')
      .select('checked_in_at, full_payment_confirmed_at, clinician_absent, delay_minutes').limit(0);
    const visitWorkflowAvailable = !workflowProbe.error;

    const { data: userRows, error: userError, doctorAccountsAvailable } = await fetchAdminUsers();
    if (userError) throw userError;
    const { data: doctorRows, error: doctorListError } = await supabase.from('doctors')
      .select('id, full_name, specialty_id, is_active').eq('clinic_owned', true).order('full_name');
    if (doctorListError) throw doctorListError;

    const clinic = await getClinic();

    return {
      ok: true,
      status: 200,
      data: {
        clinic,
        admin: {
          id: admin.data.id,
          email: admin.data.email,
          fullName: admin.data.full_name,
          role: admin.data.role,
        },
        metrics: {
          totalUsers,
          totalPatients,
          totalAppointments,
          todayAppointments,
          pendingAppointments,
          noShowAppointments,
          unpaidPayments,
          paidPayments,
          revenue,
          totalDoctors,
          totalSpecialties,
          completedAppointments,
          confirmedAppointments,
          cancelledAppointments,
          inProgressAppointments,
          upcomingAppointments,
        },
        demoData: {
          available: [demoUsers, demoPatientProfiles, demoAppointments, demoEncounters].every(value => value !== null),
          users: demoUsers ?? 0,
          patientProfiles: demoPatientProfiles ?? 0,
          appointments: demoAppointments ?? 0,
          encounters: demoEncounters ?? 0,
        },
        visitWorkflowAvailable,
        users: userRows || [],
        doctorAccountsAvailable,
        firebaseAdminConfigured: isFirebaseAdminConfigured(),
        doctors: doctorRows || [],
      },
    };
  } catch (error) {
    return { ok: false, status: 500, data: { message: error.message } };
  }
}

const adminAppointmentColumns = [
  'id', 'owner_profile_id', 'patient_medical_profile_id', 'appointment_slot_id', 'doctor_id', 'specialty_id',
  'appointment_date', 'appointment_time', 'appointment_start_time', 'appointment_end_time', 'appointment_time_text',
  'created_at', 'updated_at', 'patient_name', 'patient_phone', 'status', 'payment_status', 'final_amount', 'deposit_amount',
  'full_payment_confirmed_at', 'full_payment_confirmed_by', 'checked_in_at', 'checked_in_by', 'delay_minutes', 'delay_note',
  'clinician_absent', 'absence_source', 'demo_data_batch_id',
  'reason', 'note', 'appointment_type', 'patient_medical_profiles(full_name,phone,date_of_birth,gender,address)',
  'doctors(full_name,specialty_id,avatar_url)', 'clinic_specialties(name)', 'appointment_slots(start_time,end_time)',
  'queue_tickets(appointment_code,queue_number,status)',
  'payments(id,amount,currency,method,provider,status,transaction_code,receipt_number,paid_at,created_at)',
  'clinical_encounters(id,status,stage,created_at,accepted_at,completed_at)',
].join(',');

const adminAppointmentListColumns = [
  'id', 'doctor_id', 'specialty_id', 'appointment_date', 'appointment_time', 'appointment_start_time',
  'appointment_end_time', 'appointment_time_text', 'created_at', 'updated_at', 'patient_name', 'patient_phone',
  'status', 'payment_status', 'final_amount', 'deposit_amount', 'checked_in_at', 'delay_minutes', 'delay_note',
  'clinician_absent', 'reason', 'doctors(full_name,avatar_url)', 'clinic_specialties(name)',
  'appointment_slots(start_time,end_time)', 'queue_tickets(appointment_code,queue_number,status)',
  'payments(status,method,provider)', 'clinical_encounters(id,status,stage)',
].join(',');

const adminAppointmentStatuses = new Set(['pending', 'confirmed', 'completed', 'cancelled', 'no_show']);
const adminPaymentStatuses = new Set(['unpaid', 'pending', 'paid', 'failed', 'refunded']);
const appointmentSortColumns = new Set(['created_at', 'appointment_date', 'patient_name']);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function getAdminAccountContacts(firebaseUser) {
  const admin = await requireAdmin(firebaseUser);
  if (!admin.ok) return admin;
  if (!hasSupabaseConfig) return { ok: false, status: 503, data: { message: 'Chưa kết nối cơ sở dữ liệu.' } };
  const patientContacts = [];
  const pageSize = 1000;
  for (let start = 0; ; start += pageSize) {
    const { data, error } = await supabase.from('patient_profiles')
      .select('app_user_id,phone').not('app_user_id', 'is', null)
      .order('app_user_id').order('id').range(start, start + pageSize - 1);
    if (error) return { ok: false, status: 503, data: { message: 'Không thể tải thông tin liên hệ tài khoản.' } };
    patientContacts.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return { ok: true, status: 200, data: { patientContacts } };
}

function adminSearchValue(value) {
  return String(value || '').normalize('NFC').replace(/[^\p{L}\p{N} @._+\-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
}

function maskAppointmentPhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.length < 7) return digits ? '••••' : '';
  return `${digits.slice(0, 3)}••••${digits.slice(-3)}`;
}

function filterDateIsValid(value) {
  return !value || validDate(value);
}

export async function getAdminAppointments(firebaseUser, filters = {}) {
  const admin = await requireAdmin(firebaseUser);
  if (!admin.ok) return admin;
  if (!hasSupabaseConfig) return { ok: false, status: 503, data: { message: 'Chưa kết nối cơ sở dữ liệu.' } };

  const page = Math.max(1, Math.min(10000, Number.parseInt(filters.page, 10) || 1));
  const allowedPageSizes = new Set([10, 20, 50]);
  const requestedPageSize = Number.parseInt(filters.pageSize, 10) || 10;
  const pageSize = allowedPageSizes.has(requestedPageSize) ? requestedPageSize : 10;
  const search = adminSearchValue(filters.search);
  const status = String(filters.status || '').trim();
  const paymentStatus = String(filters.paymentStatus || '').trim();
  const paymentMethod = String(filters.paymentMethod || '').trim();
  const paymentProvider = String(filters.paymentProvider || '').trim();
  const tab = String(filters.tab || 'all').trim();
  const exception = String(filters.exception || '').trim();
  const dateFrom = String(filters.dateFrom || '').trim();
  const dateTo = String(filters.dateTo || '').trim();
  const createdFrom = String(filters.createdFrom || '').trim();
  const createdTo = String(filters.createdTo || '').trim();
  const doctorId = String(filters.doctorId || '').trim();
  const specialtyId = String(filters.specialtyId || '').trim();
  const slotId = String(filters.slotId || '').trim();
  const sort = appointmentSortColumns.has(filters.sort) ? filters.sort : 'created_at';
  const ascending = filters.direction === 'asc';

  if (status && status !== 'in_progress' && !adminAppointmentStatuses.has(status)) return { ok: false, status: 400, data: { message: 'Trạng thái lịch hẹn không hợp lệ.' } };
  if (paymentStatus && !adminPaymentStatuses.has(paymentStatus)) return { ok: false, status: 400, data: { message: 'Trạng thái thanh toán không hợp lệ.' } };
  if (paymentMethod && !['cash', 'paypal'].includes(paymentMethod)) return { ok: false, status: 400, data: { message: 'Phương thức thanh toán không hợp lệ.' } };
  if (paymentProvider && !['counter', 'paypal'].includes(paymentProvider)) return { ok: false, status: 400, data: { message: 'Đơn vị thanh toán không hợp lệ.' } };
  if (exception && !['reconciliation', 'clinician'].includes(exception)) return { ok: false, status: 400, data: { message: 'Bộ lọc ngoại lệ không hợp lệ.' } };
  if (tab && !['all', 'active', 'action_required', 'today', 'upcoming', 'next_24_hours', 'completed', 'cancelled', 'no_show'].includes(tab)) return { ok: false, status: 400, data: { message: 'Nhóm lịch hẹn không hợp lệ.' } };
  if (![dateFrom, dateTo, createdFrom, createdTo].every(filterDateIsValid)
    || (dateFrom && dateTo && dateFrom > dateTo) || (createdFrom && createdTo && createdFrom > createdTo)) {
    return { ok: false, status: 400, data: { message: 'Khoảng ngày lọc không hợp lệ.' } };
  }
  if ((doctorId && !uuidPattern.test(doctorId)) || (specialtyId && !uuidPattern.test(specialtyId))) {
    return { ok: false, status: 400, data: { message: 'Bộ lọc bác sĩ hoặc chuyên khoa không hợp lệ.' } };
  }
  if (slotId && !uuidPattern.test(slotId)) return { ok: false, status: 400, data: { message: 'Mã khung giờ không hợp lệ.' } };

  const codeSearch = /^MH-[\p{L}\p{N}-]{1,30}$/iu.test(search);

  const usesPaymentRelationFilter = Boolean(paymentMethod || paymentProvider);
  const paymentSelection = usesPaymentRelationFilter
    ? 'payments!inner(id,method,provider,status)'
    : 'payments(status,method,provider)';
  const queueSelection = codeSearch
    ? 'queue_tickets!inner(appointment_code,queue_number,status)'
    : 'queue_tickets(appointment_code,queue_number,status)';
  const excludeInProgress = status === 'confirmed' && filters.excludeInProgress === 'true';
  const activeEncounterSelection = status === 'in_progress' ? ',active_encounters:clinical_encounters!inner()'
    : excludeInProgress ? ',active_encounters:clinical_encounters()' : '';
  const columns = adminAppointmentListColumns
    .replace(/payments\([^)]*\)/, paymentSelection)
    .replace(/queue_tickets\([^)]*\)/, queueSelection) + activeEncounterSelection;
  let query = supabase.from('appointments').select(columns, { count: 'exact' });

  if (search) {
    if (uuidPattern.test(search)) query = query.eq('id', search);
    else if (codeSearch) query = query.ilike('queue_tickets.appointment_code', `${search}%`);
    else {
      const namePattern = `%${search.replace(/[%_]/g, ' ')}%`;
      const phoneDigits = search.replace(/\D/g, '');
      const clauses = [`patient_name.ilike.${namePattern}`];
      if (phoneDigits.length >= 3) clauses.push(`patient_phone.like.%${phoneDigits}%`);
      query = query.or(clauses.join(','));
    }
  }
  if (status) query = query.eq('status', status === 'in_progress' ? 'confirmed' : status);
  if (activeEncounterSelection) query = query.eq('active_encounters.status', 'in_progress');
  if (excludeInProgress) query = query.is('active_encounters', null);
  if (paymentStatus) query = query.eq('payment_status', paymentStatus);
  if (paymentMethod) query = query.eq('payments.method', paymentMethod);
  if (paymentProvider) query = query.eq('payments.provider', paymentProvider);
  if (doctorId) query = query.eq('doctor_id', doctorId);
  if (specialtyId) query = query.eq('specialty_id', specialtyId);
  if (slotId) query = query.eq('appointment_slot_id', slotId);
  if (dateFrom) query = query.gte('appointment_date', dateFrom);
  if (dateTo) query = query.lte('appointment_date', dateTo);
  if (createdFrom) query = query.gte('created_at', `${createdFrom}T00:00:00+07:00`);
  if (createdTo) {
    const nextDate = new Date(`${createdTo}T00:00:00.000Z`);
    nextDate.setUTCDate(nextDate.getUTCDate() + 1);
    query = query.lt('created_at', `${nextDate.toISOString().slice(0, 10)}T00:00:00+07:00`);
  }
  if (tab === 'action_required') query = query.or('status.eq.pending,clinician_absent.eq.true,delay_minutes.gt.0');
  if (tab === 'active') query = query.in('status', ['pending', 'confirmed']);
  if (tab === 'today') query = query.eq('appointment_date', todayDateValue());
  if (tab === 'upcoming') query = query.gt('appointment_date', todayDateValue()).in('status', ['pending', 'confirmed']);
  if (tab === 'next_24_hours') {
    const now = new Date();
    const start = clinicDateTime(now);
    const end = clinicDateTime(new Date(now.getTime() + 86_400_000));
    query = query.in('status', ['pending', 'confirmed']).is('checked_in_at', null).or([
      `and(appointment_date.eq.${start.date},appointment_start_time.gte.${start.time})`,
      `and(appointment_date.eq.${end.date},appointment_start_time.lt.${end.time})`,
      `and(appointment_date.eq.${start.date},appointment_start_time.is.null,appointment_time.gte.${start.time})`,
      `and(appointment_date.eq.${end.date},appointment_start_time.is.null,appointment_time.lt.${end.time})`,
    ].join(','));
  }
  if (tab === 'completed') query = query.eq('status', 'completed');
  if (tab === 'cancelled') query = query.eq('status', 'cancelled');
  if (tab === 'no_show') query = query.eq('status', 'no_show');
  if (exception === 'reconciliation') query = query.eq('payment_status', 'pending');
  if (exception === 'clinician') query = query.or('clinician_absent.eq.true,delay_minutes.gt.0');

  const start = (page - 1) * pageSize;
  let sortedQuery = query.order(sort, { ascending, nullsFirst: false });
  if (sort === 'appointment_date') sortedQuery = sortedQuery.order('appointment_start_time', { ascending, nullsFirst: false });
  const { data, error, count } = await sortedQuery.order('id', { ascending: true }).range(start, start + pageSize - 1);
  if (error) return { ok: false, status: 503, data: { message: 'Không thể tải lịch hẹn theo bộ lọc đã chọn.' } };
  const total = Number(count || 0);
  const appointments = (data || []).map(row => ({ ...row, patient_phone: maskAppointmentPhone(row.patient_phone) }));
  return { ok: true, status: 200, data: {
    appointments,
    pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
  } };
}

export async function getAdminAppointmentDetail(firebaseUser, appointmentId) {
  const admin = await requireAdmin(firebaseUser);
  if (!admin.ok) return admin;
  if (!hasSupabaseConfig) return { ok: false, status: 503, data: { message: 'Chưa kết nối cơ sở dữ liệu.' } };
  if (!uuidPattern.test(appointmentId || '')) return { ok: false, status: 400, data: { message: 'Mã lịch hẹn không hợp lệ.' } };

  const [appointmentResult, eventsResult] = await Promise.all([
    supabase.from('appointments').select(adminAppointmentColumns).eq('id', appointmentId).maybeSingle(),
    supabase.from('admin_events').select('id,actor_email,actor_role,event_type,message,metadata,created_at')
      .eq('entity_type', 'appointment').eq('entity_id', appointmentId).order('created_at', { ascending: true }).limit(100),
  ]);
  if (appointmentResult.error || eventsResult.error) return { ok: false, status: 503, data: { message: 'Không thể tải chi tiết lịch hẹn.' } };
  if (!appointmentResult.data) return { ok: false, status: 404, data: { message: 'Không tìm thấy lịch hẹn.' } };
  const timeline = (eventsResult.data || []).map(event => ({
    id: event.id, actor_email: event.actor_email, actor_role: event.actor_role,
    event_type: event.event_type, message: event.message, created_at: event.created_at,
    reason: typeof event.metadata?.reason === 'string' ? event.metadata.reason : '',
    status_before: typeof event.metadata?.status_before === 'string' ? event.metadata.status_before : '',
    status_after: typeof event.metadata?.status_after === 'string' ? event.metadata.status_after : '',
  }));
  return { ok: true, status: 200, data: { appointment: appointmentResult.data, timeline } };
}

export async function getAdminAuditEvents(firebaseUser, filters = {}, dependencies = {}) {
  const checkAdmin = dependencies.requireAdmin || requireAdmin;
  const client = dependencies.client || supabase;
  const admin = await checkAdmin(firebaseUser);
  if (!admin.ok) return admin;
  if (!hasSupabaseConfig && !dependencies.client) {
    return { ok: false, status: 503, data: { message: 'Chưa cấu hình cơ sở dữ liệu.' } };
  }

  return queryAdminAuditEvents(client, filters);
}

export async function updateUserAsAdmin(firebaseUser, userId, payload = {}) {
  const admin = await requireAdmin(firebaseUser);
  if (!admin.ok) return admin;

  const reason = clean(payload.reason);
  if (typeof reason !== 'string' || reason.length < 5 || reason.length > 500) {
    return { ok: false, status: 422, data: { message: 'Lý do thay đổi cần có từ 5 đến 500 ký tự.' } };
  }

  const { data: targetUser, error: targetError } = await supabase
    .from('app_users')
    .select('id, auth_provider, role')
    .eq('id', userId)
    .single();
  if (targetError) return { ok: false, status: 500, data: { message: targetError.message } };
  if (targetUser.auth_provider === 'catalog') {
    return {
      ok: false,
      status: 409,
      data: { message: 'Hồ sơ catalog nội bộ không phải tài khoản đăng nhập. Hãy quản lý trạng thái tại Danh mục y tế.' },
    };
  }
  if (['doctor', 'head'].includes(targetUser.role) && payload.role !== undefined && !['doctor', 'head'].includes(payload.role)) return { ok: false, status: 409, data: { message: 'Không đổi tài khoản bác sĩ sang vai trò khác tại đây.' } };
  if (['doctor', 'head'].includes(payload.role) && !['doctor', 'head'].includes(targetUser.role)) return { ok: false, status: 409, data: { message: 'Tài khoản bác sĩ phải liên kết hồ sơ bác sĩ.' } };

  if (userId === admin.data.id && (payload.role !== undefined || payload.status !== undefined)) return { ok: false, status: 409, data: { message: 'Không thể thay đổi vai trò hoặc trạng thái của tài khoản đang đăng nhập.' } };
  const patch = {};
  if (payload.role !== undefined && !['patient', 'staff', 'doctor', 'head', 'admin'].includes(payload.role)) return { ok: false, status: 400, data: { message: 'Vai trò không hợp lệ.' } };
  if (['patient', 'staff', 'doctor', 'head', 'admin'].includes(payload.role)) patch.role = payload.role;
  if (['active', 'disabled', 'pending'].includes(payload.status)) patch.status = payload.status;
  if (!Object.keys(patch).length) {
    return { ok: false, status: 400, data: { message: 'Không có dữ liệu cập nhật hợp lệ.' } };
  }

  const { data, error } = await supabase.rpc('admin_update_user', {
    actor_id_value: admin.data.id,
    target_user_id_value: userId,
    role_value: patch.role ?? null,
    status_value: patch.status ?? null,
    reason_value: reason,
  });
  if (error) {
    const message = String(error.message || '');
    const conflict = /last active administrator|cannot change the signed-in administrator|target account is not available/i.test(message);
    const invalid = /invalid account role|invalid account status|reason must|no account changes/i.test(message);
    const missingFunction = /admin_update_user|function .* does not exist/i.test(message);
    return { ok: false, status: missingFunction ? 503 : conflict ? 409 : invalid ? 422 : 503, data: {
      message: missingFunction
        ? 'Cơ sở dữ liệu chưa có migration bảo vệ thay đổi tài khoản quản trị. Hãy áp dụng migration Admin account guard rồi thử lại.'
        : conflict ? 'Không thể thay đổi tài khoản này vì cần bảo toàn ít nhất một quản trị viên đang hoạt động.'
          : invalid ? 'Thông tin thay đổi tài khoản hoặc lý do chưa hợp lệ.'
            : 'Không thể cập nhật tài khoản. Vui lòng thử lại sau.',
    } };
  }
  const updated = Array.isArray(data) ? data[0] : data;
  if (!updated) return { ok: false, status: 503, data: { message: 'Cơ sở dữ liệu không xác nhận kết quả thay đổi tài khoản.' } };
  return { ok: true, status: 200, data: updated };
}

export async function resetClinicUserPasswordAsAdmin(firebaseUser, userId, payload = {}, dependencies = {}) {
  const client = dependencies.client || supabase;
  const checkAdmin = dependencies.requireAdmin || requireAdmin;
  const updatePassword = dependencies.updateFirebaseUserPassword || updateFirebaseUserPassword;
  const writeAudit = dependencies.logAdminEvent || logAdminEvent;
  const admin = await checkAdmin(firebaseUser);
  if (!admin.ok) return admin;
  if (!client) return { ok: false, status: 503, data: { message: 'Backend chưa kết nối cơ sở dữ liệu.' } };
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId || '')) {
    return { ok: false, status: 400, data: { message: 'Mã tài khoản không hợp lệ.' } };
  }
  const { data: account, error } = await client.from('app_users')
    .select('id,firebase_uid,email,role,auth_provider,status').eq('id', userId).maybeSingle();
  if (error) return { ok: false, status: 503, data: { message: 'Không thể đọc tài khoản cần cấp lại mật khẩu.' } };
  if (!account) return { ok: false, status: 404, data: { message: 'Không tìm thấy tài khoản.' } };
  if (!['doctor', 'head', 'staff'].includes(account.role) || account.auth_provider !== 'password') {
    return { ok: false, status: 409, data: { message: 'Chỉ hỗ trợ cấp lại mật khẩu cho tài khoản bác sĩ và nhân viên dùng email/mật khẩu.' } };
  }
  if (account.status !== 'active') {
    return { ok: false, status: 409, data: { message: 'Tài khoản đang bị khóa. Hãy xác minh và mở khóa tài khoản trước khi cấp lại mật khẩu.' } };
  }
  if (typeof account.firebase_uid !== 'string' || !account.firebase_uid.trim()) {
    return { ok: false, status: 409, data: { message: 'Tài khoản chưa được liên kết với Firebase UID. Không thể đổi mật khẩu.' } };
  }
  if (typeof account.email !== 'string' || !account.email.trim()) {
    return { ok: false, status: 409, data: { message: 'Tài khoản chưa có email đăng nhập. Không thể cấp lại mật khẩu.' } };
  }

  const password = typeof payload.password === 'string' ? payload.password : '';
  if (password.length < 8 || password.length > 128) {
    return { ok: false, status: 422, data: { message: 'Mật khẩu cần có từ 8 đến 128 ký tự.' } };
  }
  let updated;
  try {
    updated = await updatePassword(account.firebase_uid, password, { expectedEmail: account.email });
  } catch {
    return { ok: false, status: 502, data: { message: 'Backend không thể xác nhận kết quả cập nhật mật khẩu từ Firebase. Hãy kiểm tra trạng thái tài khoản trước khi thử lại.' } };
  }
  if (!updated || typeof updated.ok !== 'boolean') {
    return { ok: false, status: 502, data: { message: 'Firebase không trả kết quả cập nhật mật khẩu hợp lệ.' } };
  }
  if (!updated.ok) {
    return { ok: false, status: updated.status, data: {
      ...(updated.code ? { code: updated.code } : {}),
      ...(updated.passwordUpdated ? { passwordUpdated: true } : {}),
      ...(updated.sessionsRevoked === false ? { sessionsRevoked: false } : {}),
      message: updated.message,
    } };
  }
  try {
    await writeAudit({ actor: firebaseUser, actorRole: 'admin', eventType: 'user_password_reset',
      entityType: 'app_user', entityId: account.id, message: 'Admin reset a clinic account password.',
      metadata: { role: account.role } });
  } catch {
    console.warn('Password changed in Firebase, but the admin audit event could not be recorded.');
  }
  return { ok: true, status: 200, data: {
    email: account.email, status: account.status, sessionsRevoked: true,
    message: account.status === 'active'
      ? 'Mật khẩu đã được cập nhật trên Firebase và các phiên đăng nhập cũ đã bị thu hồi. Hãy chuyển mật khẩu mới cho đúng người dùng qua kênh riêng.'
      : 'Mật khẩu đã được cập nhật.',
  } };
}

export async function updateAppointmentAsAdmin(user, appointmentId, payload = {}) {
  const access = await requireRoles(user, [APP_ROLES.ADMIN]);
  if (!access.ok) return access;
  if (!hasSupabaseConfig) return { ok: false, status: 503, data: { message: 'Chưa kết nối cơ sở dữ liệu.' } };
  const reason = clean(payload.reason);
  if (!uuidPattern.test(appointmentId || '') || !['confirmed', 'cancelled', 'no_show'].includes(payload.status)) {
    return { ok: false, status: 400, data: { message: 'Hành động lịch hẹn không hợp lệ.' } };
  }
  if (typeof reason !== 'string' || reason.length < 5 || reason.length > 500) {
    return { ok: false, status: 422, data: { message: 'Lý do cần có từ 5 đến 500 ký tự.' } };
  }
  const { data, error } = await supabase.rpc('admin_transition_appointment', {
    actor_id_value: access.data.id,
    appointment_id_value: appointmentId,
    status_value: payload.status,
    reason_value: reason,
  });
  if (error) {
    const message = String(error.message || '');
    const lowerMessage = message.toLowerCase();
    const conflict = /payment review|required payment|appointment is closed|already checked in|not ready|has not started|transition is not allowed|start time is unavailable/i.test(message);
    const missingFunction = /admin_transition_appointment|function .* does not exist/i.test(message);
    return { ok: false, status: missingFunction ? 503 : conflict ? 409 : 503, data: { message: missingFunction
      ? 'Cơ sở dữ liệu chưa có migration kiểm soát thao tác lịch hẹn Admin.'
      : lowerMessage.includes('payment review') || lowerMessage.includes('required payment')
        ? 'Lịch có khoản thanh toán cần xác minh. Đối soát trước khi xác nhận hoặc hủy.'
        : lowerMessage.includes('has not started') || lowerMessage.includes('start time is unavailable') ? 'Chỉ có thể ghi nhận không đến sau giờ hẹn ít nhất 15 phút.'
          : lowerMessage.includes('already checked in') ? 'Lịch đã tiếp nhận; không thể chuyển thành không đến.'
            : lowerMessage.includes('appointment is closed') ? 'Lịch đã đóng và không thể thay đổi trạng thái.'
              : lowerMessage.includes('not ready') || lowerMessage.includes('transition is not allowed') ? 'Lịch chưa ở trạng thái phù hợp cho thao tác này.'
                  : 'Không thể cập nhật lịch hẹn. Vui lòng thử lại sau.' } };
  }
  if (!data?.length) return { ok: false, status: 404, data: { message: 'Không tìm thấy lịch hẹn.' } };
  return { ok: true, status: 200, data: data[0] };
}

export async function checkInAppointmentAsAdmin(user, appointmentId, payload = {}) {
  const access = await requireRoles(user, [APP_ROLES.ADMIN, APP_ROLES.STAFF]);
  if (!access.ok) return access;
  const phone = normalizeClinicPhone(payload.phone);
  if (payload.emergencyTransfer === true) {
    const emergencyReason = typeof payload.emergencyReason === 'string' ? payload.emergencyReason.trim() : '';
    if (!/^[0-9a-f-]{36}$/i.test(appointmentId) || typeof payload.patientName !== 'string' || !payload.patientName.trim()
      || !phone || emergencyReason.length < 10 || emergencyReason.length > 500) {
      return { ok: false, status: 400, data: { message: 'Cần xác minh bệnh nhân và ghi lý do bàn giao khẩn cấp từ 10 đến 500 ký tự.' } };
    }
    const { data, error } = await supabase.rpc('check_in_clinic_emergency_v2', {
      appointment_id_value: appointmentId, patient_name_value: payload.patientName.trim(), phone_value: phone,
      actor_id_value: access.data.id, handoff_reason_value: emergencyReason,
    });
    if (error) return { ok: false, status: 409, data: { message: mapCounterCheckInError(error.message) } };
    const appointment = data?.appointment;
    if (!appointment) return { ok: false, status: 404, data: { message: 'Không tìm thấy lịch khám.' } };
    return { ok: true, status: 200, data: { ...appointment, payment: data.payment || null, emergency_transfer: true } };
  }
  const amountReceived = Number(payload.cashReceived ?? payload.cashReceivedAmount ?? payload.amountReceived);
  const idempotencyKey = String(payload.idempotencyKey || crypto.randomUUID());
  if (!/^[0-9a-f-]{36}$/i.test(appointmentId) || typeof payload.patientName !== 'string' || !payload.patientName.trim()
    || !phone || !Number.isSafeInteger(amountReceived) || amountReceived < 0
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey))
    return { ok: false, status: 400, data: { message: 'Cần đối chiếu họ tên, số điện thoại và tiền mặt nhận tại quầy.' } };
  const { data, error } = await supabase.rpc('check_in_clinic_appointment_v2', {
    appointment_id_value: appointmentId, patient_name_value: payload.patientName.trim(), phone_value: phone,
    actor_id_value: access.data.id, cash_tendered_value: amountReceived,
    confirm_full_payment_value: payload.confirmFullPayment === true,
    idempotency_key_value: idempotencyKey,
  });
  if (error) return { ok: false, status: 409, data: { message: mapCounterCheckInError(error.message) } };
  const appointment = data?.appointment || data?.[0];
  const payment = data?.payment || null;
  if (!appointment) return { ok: false, status: 404, data: { message: 'Không tìm thấy lịch khám.' } };
  await logAdminEvent({ actor: user, actorRole: access.data.role, eventType: 'appointment_checked_in', entityType: 'appointment', entityId: appointmentId,
    message: 'Clinic staff confirmed full payment and checked in an appointment.', metadata: { ...payment, fullPaymentConfirmed: true, idempotencyKey } });
  return { ok: true, status: 200, data: { ...appointment, payment } };
}

export function normalizeClinicPhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  const normalized = digits.startsWith('84') && digits.length === 11 ? `0${digits.slice(2)}` : digits;
  return /^0\d{9}$/.test(normalized) ? normalized : '';
}

function mapCounterCheckInError(message) {
  const messages = {
    'Patient identity does not match': 'Họ tên hoặc số điện thoại không khớp hồ sơ. Dừng tiếp nhận và kiểm tra lại thông tin với người bệnh.',
    'Counter must explicitly confirm full payment': 'Cần xác nhận đã đối chiếu và thu đủ phí khám tại quầy trước khi check-in.',
    'Outstanding amount does not match the consultation balance': 'Số tiền xác nhận không khớp số còn phải thu. Tải lại lịch để đối chiếu số dư mới nhất.',
    'Payment review is required before counter settlement': 'Có giao dịch thanh toán đang chờ hoặc khoản đã hoàn. Hãy đối soát giao dịch trước khi thu thêm tại quầy.',
    'Recorded payments exceed consultation fee': 'Số tiền đã ghi nhận vượt phí khám. Tạm dừng check-in và nhờ quản trị viên đối soát.',
    'Cash tendered is less than the outstanding amount': 'Tiền mặt nhận tại quầy chưa đủ khoản còn phải thu.',
    'Cash tendered must be a whole VND amount': 'Số tiền nhận phải là số nguyên đồng Việt Nam.',
    'No counter payment is due': 'Lịch này không còn khoản phí phải thu tại quầy.',
    'Assigned doctor is not available for check-in': 'Bác sĩ được phân công hiện không khả dụng; liên hệ trưởng khoa để xử lý trước khi tiếp nhận.',
    'Appointment is not open for counter check-in': 'Lịch không còn ở trạng thái được phép tiếp nhận hoặc bác sĩ đang báo vắng.',
    'Check-in is only available on appointment day': 'Chỉ check-in vào đúng ngày khám đã hẹn.',
    'Emergency handoff reason must contain 10 to 500 characters': 'Lý do bàn giao khẩn cấp cần có từ 10 đến 500 ký tự.',
    'Appointment is not open for emergency handoff': 'Lịch không còn hiệu lực để bàn giao khẩn cấp tại quầy.',
    'Emergency handoff is unavailable after the doctor starts the examination': 'Bác sĩ đã bắt đầu lượt khám; không thể tạo bàn giao khẩn cấp mới.',
    'No active department head is configured for this specialty': 'Chuyên khoa chưa có bác sĩ trưởng khoa đang hoạt động; chưa thể tiếp nhận lịch này.',
  };
  return messages[message] || message;
}

export async function getClinicCounterPaymentSummary(user, appointmentId) {
  const access = await requireRoles(user, [APP_ROLES.ADMIN, APP_ROLES.STAFF]);
  if (!access.ok) return access;
  if (!/^[0-9a-f-]{36}$/i.test(appointmentId)) return { ok: false, status: 400, data: { message: 'Mã lịch khám không hợp lệ.' } };
  const { data, error } = await supabase.rpc('clinic_counter_payment_summary_v2', { appointment_ids_value: [appointmentId] });
  if (error) return { ok: false, status: 503, data: { message: 'Không thể đối chiếu số tiền đã thanh toán. Hãy tải lại hoặc liên hệ quản trị viên.' } };
  if (!data?.length) return { ok: false, status: 404, data: { message: 'Không tìm thấy lịch khám.' } };
  return { ok: true, status: 200, data: data[0] };
}

export async function updateVisitDisruptionAsAdmin(user, appointmentId, payload = {}) {
  const access = await requireRoles(user, [APP_ROLES.ADMIN]);
  if (!access.ok) return access;
  const reason = clean(payload.reason);
  if (!uuidPattern.test(appointmentId || '') || !['delay', 'absent'].includes(payload.kind))
    return { ok: false, status: 400, data: { message: 'Yêu cầu thay đổi lịch không hợp lệ.' } };
  const minutes = Number(payload.minutes);
  if (payload.kind === 'delay' && (!Number.isInteger(minutes) || minutes < 1 || minutes > 240))
    return { ok: false, status: 400, data: { message: 'Số phút trễ phải trong khoảng 1 đến 240.' } };
  if (typeof reason !== 'string' || reason.length < 5 || reason.length > 500) {
    return { ok: false, status: 422, data: { message: 'Lý do xử lý cần có từ 5 đến 500 ký tự.' } };
  }
  const { data, error } = await supabase.rpc('admin_update_appointment_disruption', {
    actor_id_value: access.data.id,
    appointment_id_value: appointmentId,
    kind_value: payload.kind,
    minutes_value: payload.kind === 'delay' ? minutes : null,
    reason_value: reason,
  });
  if (error) {
    const message = String(error.message || '');
    if (/admin_update_appointment_disruption|function .* does not exist/i.test(message)) {
      return { ok: false, status: 503, data: { message: 'Cơ sở dữ liệu chưa có migration xử lý ngoại lệ lịch hẹn Admin.' } };
    }
    if (/Appointment is not open/i.test(message)) return { ok: false, status: 409, data: { message: 'Lịch đã đóng hoặc đã ghi nhận bác sĩ vắng.' } };
    return { ok: false, status: 409, data: { message: 'Không thể lưu ngoại lệ lịch hẹn. Hãy tải lại và kiểm tra trạng thái mới nhất.' } };
  }
  if (!data?.length) return { ok: false, status: 404, data: { message: 'Không tìm thấy lịch hẹn.' } };
  return { ok: true, status: 200, data: data[0] };
}

export async function rescheduleAppointmentAsAdmin(user, appointmentId, payload = {}) {
  const access = await requireRoles(user, [APP_ROLES.ADMIN]);
  if (!access.ok) return access;
  if (!/^[0-9a-f-]{36}$/i.test(appointmentId) || !/^[0-9a-f-]{36}$/i.test(payload.slotId || ''))
    return { ok: false, status: 400, data: { message: 'Vui lòng chọn khung giờ mới hợp lệ.' } };
  const { data, error } = await supabase.rpc('reschedule_clinic_appointment', {
    appointment_id_value: appointmentId, new_slot_id_value: payload.slotId,
  });
  if (error) return { ok: false, status: 409, data: { message: error.message === 'New slot is unavailable'
    ? 'Khung giờ mới vừa hết chỗ hoặc bác sĩ không nhận khám. Vui lòng chọn lại.' : error.message } };
  if (!data?.length) return { ok: false, status: 404, data: { message: 'Không tìm thấy lịch khám.' } };
  await logAdminEvent({ actor: user, eventType: 'appointment_rescheduled', entityType: 'appointment', entityId: appointmentId,
    message: 'Quản trị viên đã chuyển lịch khám.', metadata: { after: {
      slotId: payload.slotId, appointmentDate: data[0].appointment_date,
      appointmentStartTime: data[0].appointment_start_time || data[0].appointment_time,
    } } });
  return { ok: true, status: 200, data: data[0] };
}
