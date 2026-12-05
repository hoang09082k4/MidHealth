import { APP_ROLES, requireRoles } from './authorization_service.js';
import { clinicDateTime, validDate } from './booking_policy.js';
import { supabase } from './supabase.js';

const fail = (message, status = 400) => ({ ok: false, status, data: { message } });
const dayMs = 86400000;
const shiftDay = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * dayMs).toISOString().slice(0, 10);

export function clinicReportWindow(query = {}) {
  const to = query.to || clinicDateTime().date;
  if (!validDate(to)) return null;
  const from = query.from || shiftDay(to, -29);
  const days = (Date.parse(to) - Date.parse(from)) / dayMs + 1;
  if (!validDate(from) || days < 1 || days > 366) return null;
  return { from, to, previousFrom: shiftDay(from, -days), previousTo: shiftDay(from, -1), baselineFrom: shiftDay(from, -days * 2) };
}

export const validClinicReportId = value => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(String(value || ''));
export const clinicReportSources = ['all', 'regular', 'synthetic'];

export async function getClinicActivityReport(user, query = {}) {
  const access = await requireRoles(user, [APP_ROLES.ADMIN, APP_ROLES.HEAD]);
  if (!access.ok) return access;
  const window = clinicReportWindow(query);
  if (!window) return fail('Khoảng báo cáo không hợp lệ.');
  const { from, to } = window;
  if ((query.specialtyId && !validClinicReportId(query.specialtyId)) || (query.doctorId && !validClinicReportId(query.doctorId))) return fail('Bộ lọc báo cáo không hợp lệ.');
  const dataSource = query.dataSource || 'all';
  if (!clinicReportSources.includes(dataSource)) return fail('Nguồn dữ liệu báo cáo không hợp lệ.');
  let specialtyId = query.specialtyId || null;
  if (access.data.role === APP_ROLES.HEAD) {
    const doctor = await supabase.from('doctors').select('id,full_name,specialty_id').eq('id', access.data.doctor_id).eq('clinic_owned', true).maybeSingle();
    if (doctor.error || !doctor.data?.specialty_id) return fail('Không xác định được khoa của trưởng khoa.', 403);
    if (specialtyId && specialtyId !== doctor.data.specialty_id) return fail('Không thể xem báo cáo khoa khác.', 403);
    specialtyId = doctor.data.specialty_id;
  }
  if (specialtyId) {
    const specialty = await supabase.from('clinic_specialties').select('id').eq('id', specialtyId).eq('clinic_owned', true).maybeSingle();
    if (specialty.error) return fail('Không thể xác minh bộ lọc chuyên khoa.', 503);
    if (!specialty.data) return fail('Không tìm thấy chuyên khoa thuộc phòng khám.', 404);
  }
  if (query.doctorId) {
    const doctor = await supabase.from('doctors').select('id,specialty_id').eq('id', query.doctorId).eq('clinic_owned', true).maybeSingle();
    if (doctor.error) return fail('Không thể xác minh bộ lọc bác sĩ.', 503);
    if (!doctor.data) return fail('Không tìm thấy bác sĩ thuộc phòng khám.', 404);
    if (specialtyId && doctor.data.specialty_id !== specialtyId) {
      return fail(access.data.role === APP_ROLES.HEAD ? 'Không thể xem báo cáo bác sĩ thuộc khoa khác.' : 'Bác sĩ không thuộc chuyên khoa đã chọn.');
    }
  }
  const statuses = ['pending', 'confirmed', 'completed', 'cancelled', 'no_show'];
  const statusCounts = status => {
    let request = supabase.from('appointments').select('id', { count: 'exact', head: true })
      .eq('status', status).gte('appointment_date', from).lte('appointment_date', to);
    if (specialtyId) request = request.eq('specialty_id', specialtyId);
    if (query.doctorId) request = request.eq('doctor_id', query.doctorId);
    if (dataSource === 'synthetic') request = request.not('demo_data_batch_id', 'is', null);
    if (dataSource === 'regular') request = request.is('demo_data_batch_id', null);
    return request;
  };
  const [reportResult, ...statusResults] = await Promise.all([
    supabase.rpc('clinic_activity_report', {
      from_date_value: from, to_date_value: to,
      specialty_id_value: specialtyId, doctor_id_value: query.doctorId || null,
      data_source_value: dataSource,
    }),
    ...statuses.map(statusCounts),
  ]);
  if (reportResult.error || statusResults.some(result => result.error)) return fail('Không thể tải báo cáo hoạt động.', 503);
  const appointmentStatuses = Object.fromEntries(statuses.map((status, index) => [status, statusResults[index].count || 0]));
  const appointmentTotal = Object.values(appointmentStatuses).reduce((sum, value) => sum + value, 0);
  const rate = value => appointmentTotal ? Math.round(value * 1000 / appointmentTotal) / 10 : null;
  const qualityMetrics = {
    appointments: appointmentTotal,
    completed: appointmentStatuses.completed,
    completionRate: rate(appointmentStatuses.completed),
    cancellationRate: rate(appointmentStatuses.cancelled),
    noShowRate: rate(appointmentStatuses.no_show),
  };
  let waitingReferrals = supabase.from('clinical_encounters').select('id', { count: 'exact', head: true }).eq('status', 'waiting');
  let oldestReferral = supabase.from('clinical_encounters').select('created_at').eq('status', 'waiting').order('created_at', { ascending: true }).limit(1).maybeSingle();
  if (specialtyId) { waitingReferrals = waitingReferrals.eq('specialty_id', specialtyId); oldestReferral = oldestReferral.eq('specialty_id', specialtyId); }
  if (query.doctorId) { waitingReferrals = waitingReferrals.eq('doctor_id', query.doctorId); oldestReferral = oldestReferral.eq('doctor_id', query.doctorId); }
  if (dataSource === 'synthetic') { waitingReferrals = waitingReferrals.not('demo_data_batch_id', 'is', null); oldestReferral = oldestReferral.not('demo_data_batch_id', 'is', null); }
  if (dataSource === 'regular') { waitingReferrals = waitingReferrals.is('demo_data_batch_id', null); oldestReferral = oldestReferral.is('demo_data_batch_id', null); }
  const [referralCount, oldestResult] = await Promise.all([waitingReferrals, oldestReferral]);
  if (referralCount.error || oldestResult.error) return fail('Không thể tải tình trạng chuyển khám đang chờ.', 503);
  const oldestHours = oldestResult.data?.created_at ? Math.max(0, Math.floor((Date.now() - Date.parse(oldestResult.data.created_at)) / 3600000)) : null;
  const referralMetrics = { waiting: referralCount.count || 0, oldestHours };
  const report = { ...reportResult.data, appointmentStatuses, qualityMetrics, referralMetrics, from, to, dataSource };
  if (access.data.role === APP_ROLES.HEAD) delete report.revenue;
  return { ok: true, status: 200, data: report };
}
