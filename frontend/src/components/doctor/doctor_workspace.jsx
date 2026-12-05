import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MidHealthBrandMark } from '../dung_chung/bieu_tuong_logo';
import { apiBaseUrl } from '../../lib/api_base';
import { catalogCacheKey } from '../../lib/catalog';
import { useClinic } from '../../lib/clinic';
import { getSpecialtyDocumentation, getSpecialtyWorkflow, workflowProgress } from '../../lib/specialty_workflows';
import { getSpecialtyClinicalGuidance } from '../../lib/specialty_clinical_guidance';
import { ConfirmDialog, ContentCard, DataTable, EmptyState, FormField, WorkspacePageHeader } from './clinical_workspace_components';
import DepartmentOverview from './department_overview';
import DepartmentDirectory from './department_directory';
import DepartmentAppointments from './department_appointments';
import DepartmentReport, { downloadReportRows } from './department_report';
import { PersonalDoctorAppointments, PersonalDoctorHome } from './personal_doctor_workspace';
import PersonalSchedule, { PersonalScheduleHeader } from './personal_schedule';
import PersonalPatientRecords from './personal_patient_records';
import DoctorPersonalProfile from './personal_profile';
import { LeaveRequestSidebar, RequestDateInput, RequestHistory, RequestSlotField, RequestStatus, requestDateRange, requestSlotTime, useRequestSchedule } from './personal_schedule_requests';
import { PersonalClinicalContext, PersonalClinicalHeader, PersonalClinicalQueue, PersonalVisitIdentity, UrgentHandoff, VisitEditor, clinicalAllergy, personalEncounter } from './personal_clinical';
import { PersonalDiagnosticFields, PersonalVisitOverview, PersonalVisitPlaceholder, PersonalVisitReview, PersonalVisitSummary, PersonalVisitTabs, VisitPrescription, VisitReferralFields, VisitSection, visitTabs } from './personal_visit_sections';
import DepartmentSchedule from './department_schedule';
import DepartmentRequests from './department_requests';
import PersonalScheduleProposals from './personal_schedule_proposals';
import TimeField from './schedule_time_field';
import { proposalStatuses } from './schedule_proposal_details';
import { parseScheduleTime, validClock, validDateValue } from './schedule_input_format';
import './doctor_workspace.css';
import './clinical_workspace_system.css';

async function request(user, path, options = {}) {
  let tokenTimer;
  let token;
  try {
    token = await Promise.race([
      user.getIdToken(),
      new Promise((_, reject) => { tokenTimer = window.setTimeout(() => reject(new Error('Xác thực đang phản hồi chậm. Hãy thử tải lại.')), 20000); }),
    ]);
  } finally { window.clearTimeout(tokenTimer); }
  const controller = new AbortController();
  const fetchTimer = window.setTimeout(() => controller.abort(), 20000);
  let response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      ...options,
      signal: controller.signal,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...options.headers },
    });
  } catch (cause) {
    throw new Error(controller.signal.aborted
      ? 'Máy chủ phản hồi quá lâu. Hãy kiểm tra kết nối rồi thử tải lại.'
      : 'Không kết nối được máy chủ. Hãy kiểm tra mạng rồi thử tải lại.');
  } finally { window.clearTimeout(fetchTimer); }
  const payload = await response.json().catch(() => ({}));
  if (response.status === 404 && path.startsWith('/api/doctor/department/')) {
    throw new Error('Backend đang chạy chưa có API điều phối khoa. Cần cập nhật và khởi động lại backend cùng phiên bản với giao diện.');
  }
  if (!response.ok) {
    const error = new Error(payload.message || 'Không thể kết nối phòng khám.');
    error.status = response.status;
    error.code = payload.code;
    error.section = payload.section;
    error.conflicts = payload.conflicts;
    throw error;
  }
  return payload.data;
}

const today = () => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const clinicTime = () => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date());
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const displayDate = date => date?.split('-').reverse().join('/') || '—';
const displayDateTime = value => value ? new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)) : '—';
const displayFee = fee => fee == null ? 'Chưa cập nhật' : new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(fee);
const time = value => String(value || '').slice(0, 5);
const patientAge = value => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return '';
  const [year, month, day] = value.split('-').map(Number);
  const now = new Date();
  let age = now.getFullYear() - year;
  if (now.getMonth() + 1 < month || (now.getMonth() + 1 === month && now.getDate() < day)) age -= 1;
  return age >= 0 && age < 125 ? age : '';
};
const statusLabels = { pending: 'Chờ thanh toán cọc', confirmed: 'Đã xác nhận', completed: 'Đã khám', cancelled: 'Đã hủy', no_show: 'Không đến' };
const leaveStatusLabels = { pending: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Đã từ chối', revision_required: 'Cần chỉnh sửa', withdrawn: 'Đã rút' };
const leaveTypeLabels = { annual: 'Nghỉ phép năm', sick: 'Nghỉ ốm', personal: 'Việc cá nhân', emergency: 'Nghỉ đột xuất' };
const newScheduleProposal = () => ({ date: '', startTime: '', endTime: '', capacity: 1, slotId: '', slotLabel: '', parentProposalId: '', note: '' });
const newLeaveRequest = () => ({ leaveType: 'annual', startDate: addDays(today(), 1), endDate: addDays(today(), 1), reason: '' });
const tabs = [
  ['overview', 'Tổng quan', 'tong-quan'],
  ['notifications', 'Thông báo', 'thong-bao'],
  ['appointments', 'Lịch hẹn', 'lich-hen'],
  ['clinical', 'Khám bệnh', 'kham-benh'],
  ['patients', 'Hồ sơ bệnh nhân', 'ho-so-benh-nhan'],
  ['department-doctors', 'Bác sĩ trong khoa', 'bac-si-trong-khoa'],
  ['prescriptions', 'Đơn thuốc', 'don-thuoc'],
  ['schedule', 'Khung giờ', 'lich-lam-viec'],
  ['proposals', 'Đề xuất lịch', 'de-xuat-lich'],
  ['leave', 'Nghỉ phép', 'nghi-phep'],
  ['clinical-catalog', 'Thư viện thuốc', 'thu-vien-thuoc'],
  ['coordination', 'Bàn giao công việc', 'ban-giao-cong-viec'],
  ['services', 'Dịch vụ', 'dich-vu'],
  ['profile', 'Hồ sơ', 'ho-so'],
  ['reports', 'Báo cáo', 'bao-cao'],
];
const retiredClinicalPath = /\/(hoi-chan|ra-soat-ho-so)\/?$/;
const tabFromPath = () => {
  const path = window.location.pathname.replace(/\/+$/, '');
  const legacyRouteTargets = { prescriptions: 'appointments', 'clinical-catalog': 'appointments', coordination: 'appointments', services: 'profile' };
  const matchedTab = tabs.find(([, , slug]) => path.endsWith(`/${slug}`))?.[0];
  return (matchedTab && (legacyRouteTargets[matchedTab] || matchedTab))
    || (retiredClinicalPath.test(path) ? 'appointments' : null)
    || (path.endsWith('/thuoc-vat-tu') ? 'appointments' : null)
    || (path.endsWith('/dieu-phoi') ? 'appointments' : 'overview');
};
const doctorNavigation = [
  ['overview', 'Tổng quan', 'overview'],
  ['schedule', 'Lịch làm việc', 'schedule'],
  ['appointments', 'Lịch hẹn', 'appointments'],
  ['clinical', 'Khám bệnh', 'stethoscope'],
  ['patients', 'Hồ sơ bệnh nhân', 'folder'],
];
const headNavigation = [
  ['overview', 'Tổng quan khoa', 'overview'],
  ['department-doctors', 'Bác sĩ trong khoa', 'patients'],
  ['schedule', 'Lịch làm việc', 'schedule'],
  ['appointments', 'Lịch hẹn của khoa', 'appointments'],
  ['reports', 'Báo cáo chuyên khoa', 'reports'],
];
const doctorNavigationGroups = [
  { label: 'TỔNG QUAN', items: [doctorNavigation[0]] },
  { label: 'VẬN HÀNH KHÁM', items: doctorNavigation.slice(1, 4) },
  { label: 'HỒ SƠ Y TẾ', items: [doctorNavigation[4]] },
];
const headNavigationGroups = [
  { label: 'TỔNG QUAN', items: [headNavigation[0]] },
  { label: 'QUẢN LÝ CHUYÊN KHOA', items: [headNavigation[1]] },
  { label: 'VẬN HÀNH KHÁM', items: headNavigation.slice(2, 4) },
  { label: 'THỐNG KÊ & BÁO CÁO', items: [headNavigation[4]] },
];
const primaryTabFor = (tab, role) => {
  if (role === 'head') {
    if (['proposals', 'leave', 'schedule'].includes(tab)) return 'schedule';
    if (['appointments', 'clinical', 'coordination'].includes(tab)) return 'appointments';
    if (tab === 'department-doctors') return 'department-doctors';
    if (tab === 'reports') return 'reports';
    if (tab === 'notifications' || tab === 'profile' || tab === 'services') return '';
    return 'overview';
  }
  if (['proposals', 'leave', 'schedule'].includes(tab)) return 'schedule';
  if (['prescriptions', 'clinical-catalog'].includes(tab)) return 'clinical';
  if (doctorNavigation.some(([key]) => key === tab)) return tab;
  if (['notifications', 'profile', 'services', 'schedule', 'proposals', 'leave', 'reports'].includes(tab)) return '';
  return 'overview';
};
function WorkspaceIcon({ name }) {
  const shared = { width: 19, height: 19, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  const paths = {
    pill: <><path d="M8.5 20.5a4.25 4.25 0 0 1-6-6l12-12a4.25 4.25 0 0 1 6 6Z" /><path d="m8.5 8.5 6 6" /></>,
    'check-square': <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="m8 12 2.5 2.5L16 9" /></>,
    activity: <path d="M2 12h4l3-7 4 14 3-7h6" />,
    alert: <><path d="M10.5 4.5 2.6 18a1.3 1.3 0 0 0 1.1 2h16.6a1.3 1.3 0 0 0 1.1-2L13.5 4.5a1.7 1.7 0 0 0-3 0Z" /><path d="M12 9v4m0 3h.01" /></>,
    phone: <path d="M6 3H4a1 1 0 0 0-1 1 17 17 0 0 0 17 17 1 1 0 0 0 1-1v-2l-5-2-1.5 1.5a13 13 0 0 1-8-8L8 8Z" />,
    pin: <><path d="M19 10c0 5-7 11-7 11s-7-6-7-11a7 7 0 1 1 14 0Z" /><circle cx="12" cy="10" r="2.5" /></>,
    shield: <><path d="M12 22s7-3 7-9V6l-7-3-7 3v7c0 6 7 9 7 9Z" /><path d="m9 12 2 2 4-4" /></>,
    save: <><path d="M4 3h13l4 4v14H3V3h1ZM7 3v6h10V3M7 21v-8h10v8" /></>,
    overview: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.2"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.2"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.2"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.2"/></>,
    schedule: <><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M7.5 3v4M16.5 3v4M3.5 9.5h17M8 13h3M13 13h3M8 16.5h3"/></>,
    appointments: <><rect x="4" y="4.5" width="16" height="16" rx="2"/><path d="M8 2.5v4M16 2.5v4M4 9h16M8 13h3M8 16h7"/></>,
    clinical: <><path d="M8 4.5h8M10 2.5h4a2 2 0 0 1 2 2v2H8v-2a2 2 0 0 1 2-2Z"/><rect x="5" y="5.5" width="14" height="16" rx="2"/><path d="M9 12h6M9 16h6"/></>,
    patients: <><circle cx="9" cy="8" r="3.2"/><path d="M3.5 20v-1.2a5.5 5.5 0 0 1 11 0V20M16 5.5a3 3 0 0 1 0 5.8M18 14a4 4 0 0 1 2.5 3.7V20"/></>,
    doctors: <><circle cx="9" cy="8" r="3.1"/><path d="M3.5 20v-1.1a5.5 5.5 0 0 1 11 0V20M17 7h4M19 5v4"/></>,
    reports: <><path d="M4 20V11M10 20V5M16 20v-8M22 20H2"/><path d="m3 8 5-4 5 3 7-5"/></>,
    bell: <><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></>,
    profile: <><circle cx="12" cy="8" r="3.5"/><path d="M4.5 21a7.5 7.5 0 0 1 15 0"/></>,
    'profile-id': <><rect x="4" y="3.5" width="16" height="17" rx="2"/><circle cx="12" cy="9" r="2.5"/><path d="M8 17v-.5a4 4 0 0 1 8 0v.5"/></>,
    'profile-education': <><path d="m2 9 10-5 10 5-10 5-10-5Zm4 2v5a11 11 0 0 0 12 0v-5m4-2v6"/></>,
    'profile-edit': <><path d="m12 7 5-5 4 4-9 9-5 1 1-5 4-4ZM4 6H2v15h15v-4"/></>,
    'profile-save': <><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12l4 4v12a2 2 0 0 1-2 2ZM7 3v6h10V3M7 21v-8h10v8"/></>,
    logout: <path d="M10 4H4v16h6m5-13 5 5-5 5m5-5H9"/>,
    stethoscope: <><path d="M6 3H4v6a5 5 0 1 0 10 0V3h-2M9 14v2a4 4 0 0 0 8 0v-3"/><circle cx="17" cy="10" r="2.5"/></>,
    check: <><circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5 5.5-5.5"/></>,
    swap: <><path d="M4 8h15l-4-4M20 16H5l4 4"/></>,
    refresh: <><path d="M20 10a8 8 0 0 0-14-4L3.5 9M3.5 4.5V9H8M4 14a8 8 0 0 0 14 4l2.5-3M16 15h4.5v4.5"/></>,
    'chevron-down': <path d="m7 10 5 5 5-5"/>,
    'chevron-left': <path d="m14 6-6 6 6 6"/>,
    'chevron-right': <path d="m10 6 6 6-6 6"/>,
    search: <><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></>,
    eye: <><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.5"/></>,
    close: <path d="m6 6 12 12M18 6 6 18"/>,
    plus: <path d="M6 12h12M12 6v12"/>,
    list: <path d="M7 6h13M7 12h13M7 18h13M3 6h.1M3 12h.1M3 18h.1"/>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    info: <><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.8h.01"/></>,
    building: <><path d="M4 20h16M6 20V5h12v15M9 9h6m-3-3v6M10 20v-5h4v5"/></>,
    download: <><path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/></>,
    payment: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/></>,
    folder: <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>,
  };
  return <svg {...shared}>{paths[name] || paths.overview}</svg>;
}
const newNote = () => ({ symptoms: '', summary: '', diagnosis: '', carePlan: '', followUp: '', followUpDate: '', followUpPurpose: '', followUpInstructions: '', nextSpecialtyId: '', nextDate: '', nextSlotId: '', referralReason: '', referralDiscussed: false,
  chiefComplaint: '', history: '', bloodPressure: '', pulse: '', temperature: '', respiratoryRate: '', oxygenSaturation: '', heightCm: '', weightKg: '', specialtyMeasurements: '', examination: '', assessment: '', patientInstructions: '', workflowChecklist: {}, investigations: [], expectedUpdatedAt: null,
  healthProfile: { medicalHistory: '', allergyStatus: '', allergies: '', bloodGroup: '', bloodGroupSource: '', bloodGroupEvidence: '' },
});
const newPrescriptionDraft = () => ({ medicines: [], allergiesReviewed: false });
const specialtyNoteFromEncounter = encounter => ({ ...newNote(), ...(encounter.specialtyResult?.details || {}), symptoms: encounter.specialtyResult?.details?.symptoms || encounter.symptoms || '', diagnosis: encounter.specialtyResult?.details?.diagnosis || encounter.provisional_diagnosis || '', expectedUpdatedAt: encounter.specialtyResult?.createdAt || null });
const diagnosticLabels = { diagnosisText: 'Chẩn đoán xác định', icd10: 'Mã ICD-10', differential: 'Chẩn đoán phân biệt', severity: 'Mức độ bệnh', risks: 'Yếu tố nguy cơ' };
function SavedDiagnosticDetails({ value }) {
  return Object.entries(diagnosticLabels).map(([key, label]) => value?.[key] && <p key={key}><strong>{label}</strong> · {value[key]}</p>);
}
function canWritePersonalPrescription(item, encounter, workspace) {
  const order = Array.isArray(item.doctor_prescription_orders) ? item.doctor_prescription_orders[0] : item.doctor_prescription_orders;
  return Boolean(workspace?.prescriptionSchemaReady && workspace.doctor?.specialty_id === item.specialty_id && item.checked_in_at
    && item.status === 'confirmed' && encounter?.status === 'completed'
    && item.clinical_encounters?.length && item.clinical_encounters.every(row => row.status === 'completed' && row.specialtyResult?.details
      && (row.specialtyResult.details.investigations || []).every(test => ['result_reviewed', 'cancelled'].includes(test.status)))
    && order?.prescription_status !== 'not_indicated' && (!order || order.created_by === workspace.accountId));
}
const doctorForm = doctor => ({
  title: doctor.title || '', intro: doctor.intro || '', shortDescription: doctor.short_description || '',
  workplace: doctor.workplace_text || '', yearsExperience: String(doctor.years_experience ?? ''),
  contactEmail: doctor.contact_email || '', contactPhone: doctor.contact_phone || '',
  education: doctor.education || '', expertise: doctor.expertise || '', image: doctor.avatar_url || '',
  clinicalWorkflowNotes: doctor.clinical_workflow_notes || '',
});
const validRange = (from, to, maxDays) => from && to && from <= to && (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000 <= maxDays;

function downloadActivityReport(data) {
  downloadReportRows([
    ['MidHealth · Báo cáo hoạt động khám bệnh'],
    ['Vai trò', 'Bác sĩ'],
    ['Từ ngày', data.from],
    ['Đến ngày', data.to],
    [],
    ['Chỉ số', 'Giá trị'],
    ['Tổng lịch hẹn', data.total ?? 0], ['Đã tiếp nhận', data.checkedIn ?? 0], ['Đã khám', data.byStatus?.completed ?? 0],
    ['Chờ xác nhận', data.byStatus?.pending ?? 0], ['Đã xác nhận', data.byStatus?.confirmed ?? 0],
    ['Đã hủy', data.byStatus?.cancelled ?? 0], ['Không đến', data.byStatus?.no_show ?? 0],
  ], `midhealth-bao-cao-bac-si-${data.from}-${data.to}.csv`);
}

const clinicVisitStages = [
  ['appointment', 'Lịch hẹn'],
  ['checkin', 'Tiếp nhận'],
  ['assessment', 'Đánh giá ban đầu / khám chuyên khoa'],
  ['investigation', 'Xét nghiệm / thăm dò'],
  ['conclusion', 'Kết luận & kế hoạch theo dõi'],
  ['prescription', 'Đơn thuốc và kết thúc hồ sơ'],
];

function ClinicalGuidanceCard({ guidance }) {
  return <aside className="doctor-clinical-guidance" aria-label="Gợi ý tham khảo lâm sàng">
    <div className="doctor-clinical-guidance-heading"><strong>{guidance.title}</strong><span>{guidance.matched ? 'Khớp triệu chứng đã nhập' : 'Gợi ý chung theo chuyên khoa'}</span></div>
    <p className="doctor-clinical-guidance-disclaimer">{guidance.disclaimer}</p>
    <h4>Đánh giá có thể cần</h4><ul>{guidance.assess.map(item => <li key={item}>{item}</li>)}</ul>
    <h4>Cận lâm sàng có thể cân nhắc</h4><ul>{guidance.consider.map(item => <li key={item}>{item}</li>)}</ul>
    <p className="doctor-clinical-guidance-urgent"><strong>Lưu ý khẩn:</strong> {guidance.urgent}</p>
    <div className="doctor-clinical-guidance-sources">Nguồn tham khảo: {guidance.sources.map((source, index) => <a key={source.href} href={source.href} target="_blank" rel="noreferrer">{index > 0 ? ' · ' : ''}{source.label}</a>)}</div>
  </aside>;
}

function PreviousClinicalVisits({ visits = [], hasMoreVisits = false, appointmentId, user, expanded = false }) {
  const [allVisits, setAllVisits] = useState(visits);
  const [hasMore, setHasMore] = useState(hasMoreVisits);
  const [historyOffset, setHistoryOffset] = useState(visits.length);
  const [loadingMore, setLoadingMore] = useState(false);
  const [historyError, setHistoryError] = useState('');
  async function loadMoreVisits() {
    setLoadingMore(true);
    setHistoryError('');
    try {
      const data = await request(user, `/api/doctor/appointments/${appointmentId}/history?offset=${historyOffset}`);
      const existingIds = new Set(allVisits.map(item => item.id));
      setAllVisits(current => [...current, ...(data.visits || []).filter(item => !existingIds.has(item.id))]);
      setHistoryOffset(current => current + (data.visits || []).length);
      setHasMore(Boolean(data.hasMore));
    } catch (cause) { setHistoryError(cause.message); }
    finally { setLoadingMore(false); }
  }
  const Container = expanded ? 'section' : 'details';
  return <Container className="doctor-visit-detail">
    {!expanded && <summary>Lịch sử khám trước ({allVisits.length}{hasMore ? '+' : ''})</summary>}
    {!allVisits.length && <p>Chưa có lần khám hoàn tất nào trước đây.</p>}
    {allVisits.map(previous => {
      const note = Array.isArray(previous.appointment_clinical_notes)
        ? previous.appointment_clinical_notes[0]
        : previous.appointment_clinical_notes;
      return <article className="doctor-specialty-result-entry" key={previous.id}>
        <p><strong>{displayDate(previous.appointment_date)}</strong>{previous.appointment_time_text ? ` · ${previous.appointment_time_text}` : ''}{note?.clinician_name ? ` · ${note.clinician_name}` : ''}</p>
        {note?.diagnosis && <p><strong>Kết luận lần trước:</strong> {note.diagnosis}</p>}
        {note?.summary && <p><strong>Tóm tắt:</strong> {note.summary}</p>}
        {note?.care_plan && <p><strong>Hướng điều trị:</strong> {note.care_plan}</p>}
        {note?.follow_up && <p><strong>Dặn tái khám:</strong> {note.follow_up}</p>}
        {note?.follow_up_date && <p><strong>Ngày tái khám dự kiến:</strong> {displayDate(note.follow_up_date)}</p>}
        {note?.follow_up_purpose && <p><strong>Mục đích tái khám:</strong> {note.follow_up_purpose}</p>}
        {note?.follow_up_instructions && <p><strong>Hướng dẫn tái khám:</strong> {note.follow_up_instructions}</p>}
        {previous.clinical_encounters?.length > 0 && <details className="doctor-history-specialty-results"><summary>Kết quả chuyên khoa ({previous.clinical_encounters.length})</summary>{previous.clinical_encounters.map(encounter => {
          const result = encounter.specialty_result;
          const vitals = result ? [result.bloodPressure && `Huyết áp ${result.bloodPressure}`, result.pulse && `Mạch ${result.pulse}`, result.temperature && `Nhiệt độ ${result.temperature}`, result.respiratoryRate && `Nhịp thở ${result.respiratoryRate}`, result.oxygenSaturation && `SpO₂ ${result.oxygenSaturation}`, result.heightCm && `Chiều cao ${result.heightCm} cm`, result.weightKg && `Cân nặng ${result.weightKg} kg`].filter(Boolean) : [];
          return <section key={encounter.id}>
            <strong>{encounter.specialty_name || 'Chuyên khoa'}{encounter.doctor_name ? ` · ${encounter.doctor_name}` : ''}</strong>
            {result?.chiefComplaint && <p><b>Lý do khám:</b> {result.chiefComplaint}</p>}
            {result?.symptoms && <p><b>Triệu chứng:</b> {result.symptoms}</p>}
            {result?.history && <p><b>Diễn biến:</b> {result.history}</p>}
            {vitals.length > 0 && <p><b>Dấu hiệu sinh tồn:</b> {vitals.join(' · ')}</p>}
            {result?.specialtyMeasurements && <p><b>Đo/chỉ số chuyên khoa:</b> {result.specialtyMeasurements}</p>}
            {encounter.provisional_diagnosis && <p><b>Chẩn đoán:</b> {encounter.provisional_diagnosis}</p>}
            <SavedDiagnosticDetails value={result?.diagnosticDetails} />
            {result?.examination && <p><b>Khám:</b> {result.examination}</p>}
            {result?.assessment && <p><b>Nhận định:</b> {result.assessment}</p>}
            {result?.carePlan && <p><b>Kế hoạch:</b> {result.carePlan}</p>}
            {result?.patientInstructions && <p><b>Hướng dẫn người bệnh:</b> {result.patientInstructions}</p>}
            {result?.followUp && <p><b>Tái khám/theo dõi:</b> {result.followUp}</p>}
            {result?.investigations?.length > 0 && <ul>{result.investigations.map((item, index) => <li key={`${encounter.id}-${index}`}>{item.name} · {item.status === 'pending' ? 'Chờ kết quả' : item.status === 'cancelled' ? 'Không thực hiện / đã hủy' : `Đã xem: ${item.result || 'chưa ghi nội dung'}`}</li>)}</ul>}
          </section>;
        })}</details>}
        {previous.clinical_note_addenda?.length > 0 && <details className="doctor-history-specialty-results"><summary>Ghi chú bổ sung ({previous.clinical_note_addenda.length})</summary>{previous.clinical_note_addenda.map((entry, index) => <p key={`${previous.id}-addendum-${index}`}><strong>{entry.author_name} · {displayDateTime(entry.created_at)}:</strong> {entry.content}</p>)}</details>}
        {previous.prescription_items?.length > 0 && <><strong>Đơn thuốc lần trước</strong><ul>{previous.prescription_items.map((medicine, index) => <li key={`${previous.id}-${index}`}><strong>{medicine.medicine_name}</strong>{medicine.active_ingredient ? ` · Hoạt chất: ${medicine.active_ingredient}` : ''}{medicine.strength ? ` · Hàm lượng: ${medicine.strength}` : ''}{medicine.dosage_form ? ` · Dạng: ${medicine.dosage_form}` : ''} · {medicine.dosage} · {medicine.frequency} · {medicine.duration}{medicine.route ? ` · Đường dùng: ${medicine.route}` : ''} · SL {medicine.quantity}</li>)}</ul></>}
      </article>;
    })}
    {historyError && <p className="doctor-error" role="alert">{historyError}</p>}
    {hasMore && <button type="button" className="doctor-history-load-more" disabled={loadingMore} onClick={loadMoreVisits}>{loadingMore ? 'Đang tải lịch sử…' : 'Xem thêm lịch sử khám'}</button>}
  </Container>;
}

function PatientProfileDetails({ item, expanded = false }) {
  const profile = item.patient_medical_profiles;
  const Container = expanded ? 'section' : 'details';
  if (!profile) return <Container className="doctor-visit-detail doctor-patient-profile">{!expanded && <summary>Hồ sơ bệnh nhân</summary>}<p>Chưa có hồ sơ sức khỏe liên kết với lịch khám này.</p></Container>;
  const address = [profile.address, profile.ward, profile.district, profile.province].filter(Boolean).join(', ');
  const gender = profile.gender === 'female' ? 'Nữ' : profile.gender === 'male' ? 'Nam' : profile.gender === 'other' ? 'Khác' : '';
  const age = patientAge(profile.date_of_birth);
  const field = (label, value) => <div key={label}><dt>{label}</dt><dd>{value || 'Chưa ghi nhận'}</dd></div>;
  return <Container className="doctor-visit-detail doctor-patient-profile">
    {!expanded && <summary>Hồ sơ bệnh nhân</summary>}
    <div className="doctor-patient-profile-grid">
      <section><h4>Thông tin cá nhân</h4><dl>
        {field('Họ và tên', profile.full_name || item.patient_name)}
        {field('Ngày sinh', profile.date_of_birth ? `${displayDate(profile.date_of_birth)}${age !== '' ? ` · ${age} tuổi` : ''}` : '')}
        {field('Giới tính', gender)}{field('Quan hệ với chủ hồ sơ', profile.relationship)}
        {field('Điện thoại', (profile.phone || item.patient_phone) ? <a href={`tel:${String(profile.phone || item.patient_phone).replace(/[^+\d]/g, '')}`}>{profile.phone || item.patient_phone}</a> : '')}
        {field('Email', profile.email ? <a href={`mailto:${profile.email}`}>{profile.email}</a> : '')}
      </dl></section>
      <section><h4>Thông tin liên hệ và bảo hiểm</h4><dl>
        {field('Địa chỉ', address)}{field('Nghề nghiệp', profile.occupation)}
        {field('Dân tộc', profile.ethnicity)}{field('Mã bảo hiểm y tế', profile.health_insurance_number)}
      </dl></section>
      <section className="doctor-patient-health"><h4>Thông tin sức khỏe</h4><dl>
        {field('Nhóm máu', profile.blood_group)}{field('Dị ứng', profile.allergies)}
        {field('Tiền sử bệnh', profile.medical_history)}
      </dl></section>
    </div>
    <small>Hồ sơ chỉ mở trong lượt đã tiếp nhận. Xác minh thông tin với người bệnh trước khi sử dụng; dữ liệu chưa ghi nhận không đồng nghĩa với không có bệnh hoặc dị ứng.{profile.updated_at ? ` Cập nhật gần nhất ${displayDateTime(profile.updated_at)}.` : ''}</small>
  </Container>;
}

function AppointmentWorkflow({ item, encounter, investigations, isHead, compact }) {
  const orderValue = item.doctor_prescription_orders;
  const order = Array.isArray(orderValue) ? orderValue[0] : orderValue;
  const prescriptionStatus = order?.prescription_status || (item.prescription_items?.length ? 'prescribed' : 'pending');
  const prescriptionResolved = ['prescribed', 'not_indicated'].includes(prescriptionStatus);
  let active = 0;
  let status = 'Chờ đến ngày khám';
  if (item.status === 'completed' && prescriptionResolved) { active = clinicVisitStages.length; status = 'Đã kết thúc quy trình khám'; }
  else if (item.status === 'completed') { active = clinicVisitStages.length - 1; status = 'Đã có kết luận · chờ chốt quyết định đơn thuốc'; }
  else if (encounter?.status === 'in_progress') { active = 2; status = encounter.stage === 1 && isHead ? 'Bác sĩ trưởng đang đánh giá ban đầu' : 'Bác sĩ đang hỏi bệnh và khám chuyên khoa'; }
  else if (encounter?.status === 'waiting') { active = 2; status = encounter.stage === 1 && isHead ? 'Đã check-in · chờ bác sĩ trưởng tiếp nhận' : 'Đã check-in · chờ bác sĩ bắt đầu khám'; }
  else if (encounter?.status === 'completed' && investigations.length) { active = 3; status = `Đang chờ rà soát ${investigations.length} kết quả cận lâm sàng`; }
  else if (encounter?.status === 'completed') { active = 4; status = isHead ? 'Đủ điều kiện kết luận chung' : 'Đã ghi kết quả chuyên khoa · chờ kết luận chung'; }
  else if (item.checked_in_at) { active = 2; status = 'Đã check-in · chờ phân luồng lượt khám'; }
  else if (item.status === 'confirmed') { active = 1; status = 'Lịch đã xác nhận · chờ check-in'; }
  else if (item.status === 'cancelled' || item.status === 'no_show') { status = statusLabels[item.status]; }
  const stageDescription = id => {
    if (id === 'investigation') return investigations.length
      ? `${investigations.length} chỉ định cần theo dõi`
      : 'Không có chỉ định đang chờ; có thể không cần cho ca này';
    if (id === 'assessment') {
      if (!encounter) return 'Theo quy trình của lượt khám';
      if (encounter.status === 'completed') return 'Đã ghi nhận kết quả';
      if (encounter.status === 'in_progress') return 'Đang thực hiện';
      return 'Đang chờ bác sĩ';
    }
    if (id === 'prescription') {
      if (prescriptionStatus === 'prescribed') return `Đã kê ${item.prescription_items?.length || 0} thuốc`;
      if (prescriptionStatus === 'not_indicated') return `Đã ghi nhận không kê thuốc${order?.decision_note ? ` · ${order.decision_note}` : ''}`;
      return 'Chờ ghi nhận đơn thuốc hoặc quyết định không kê thuốc';
    }
    if (id === 'conclusion' && item.appointment_clinical_notes) return 'Đã lưu kết luận và hướng dẫn theo dõi';
    return 'Theo quy trình của lượt khám';
  };
  return <details className="doctor-appointment-workflow" open={!compact && Boolean(item.checked_in_at) && item.status !== 'completed'}>
    <summary><span><strong>Tiến độ khám</strong><small>{status}</small></span><span className="doctor-workflow-summary-count">{item.status === 'completed' && prescriptionResolved ? 'Hoàn tất' : `Bước ${Math.min(active + 1, clinicVisitStages.length)} / ${clinicVisitStages.length}`}</span></summary>
    <p className="doctor-status-help">Lượt khám hoàn tất sau khi lưu kết luận và ghi nhận đơn thuốc hoặc quyết định không kê thuốc.</p>
    <ol className="doctor-appointment-stage-list">{clinicVisitStages.map(([id, label], index) => { const done = index < active || (item.status === 'completed' && prescriptionResolved); return <li key={id} className={done ? 'is-done' : index === active ? 'is-current' : ''}><span className="doctor-stage-marker">{done ? '✓' : index + 1}</span><span><strong>{label}</strong><small>{stageDescription(id)}</small></span></li>; })}</ol>
  </details>;
}

export default function DoctorWorkspace({ user, onLogout }) {
  const [tab, setTab] = useState(tabFromPath);
  const [date, setDate] = useState(today);
  const [workspace, setWorkspace] = useState(null);
  const [doctorNotifications, setDoctorNotifications] = useState({ notifications: [], unreadCount: 0, pagination: { page: 1, pageSize: 100, total: 0, hasMore: false } });
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationsError, setNotificationsError] = useState('');
  const [focusedAppointmentId, setFocusedAppointmentId] = useState('');
  const [clinicalCatalog, setClinicalCatalog] = useState([]);
  const [prescriptionError, setPrescriptionError] = useState('');
  const [prescriptionVisit, setPrescriptionVisit] = useState(null);
  const [visitStep, setVisitStep] = useState('summary');
  const [prescriptionDraft, setPrescriptionDraft] = useState(newPrescriptionDraft);
  const [noPrescriptionVisit, setNoPrescriptionVisit] = useState(null);
  const [noPrescriptionReason, setNoPrescriptionReason] = useState('');
  const [confirmPrescriptionWithdrawal, setConfirmPrescriptionWithdrawal] = useState(false);
  const [noPrescriptionError, setNoPrescriptionError] = useState('');
  const [medicineSearch, setMedicineSearch] = useState('');
  const [medicineSearchItems, setMedicineSearchItems] = useState([]);
  const [workspaceLoading, setWorkspaceLoading] = useState(true);
  const [scheduleProposals, setScheduleProposals] = useState([]);
  const [scheduleProposalsLoading, setScheduleProposalsLoading] = useState(false);
  const [scheduleProposalsError, setScheduleProposalsError] = useState('');
  const [scheduleProposalBusy, setScheduleProposalBusy] = useState(false);
  const [selectedProposalId, setSelectedProposalId] = useState('');
  const [scheduleProposalForm, setScheduleProposalForm] = useState(newScheduleProposal);
  const [leaveRequests, setLeaveRequests] = useState([]);
  const clinic = useClinic();
  const [leaveForm, setLeaveForm] = useState(newLeaveRequest);
  const [leaveLoading, setLeaveLoading] = useState(false);
  const [leaveError, setLeaveError] = useState('');
  const [leaveImpact, setLeaveImpact] = useState({ appointments: [], referrals: [], total: 0 });
  const [leaveImpactLoading, setLeaveImpactLoading] = useState(false);
  const [checkedLeaveRange, setCheckedLeaveRange] = useState('');
  const [leaveImpactRevision, setLeaveImpactRevision] = useState(0);
  const leaveRangeKey = `${leaveForm.startDate}/${leaveForm.endDate}/${leaveImpactRevision}`;
  const leaveImpactReady = checkedLeaveRange === leaveRangeKey;
  const [leaveImpactError, setLeaveImpactError] = useState('');
  const [savedLeaveDraft, setSavedLeaveDraft] = useState(null);
  const [leaveChangeMode, setLeaveChangeMode] = useState(false);
  const [leaveChangeSlotId, setLeaveChangeSlotId] = useState('');
  const [selectedLeaveHistoryKey, setSelectedLeaveHistoryKey] = useState('');
  const [editingLeaveRequestId, setEditingLeaveRequestId] = useState('');
  const [leaveBusyId, setLeaveBusyId] = useState('');
  const [departmentDoctors, setDepartmentDoctors] = useState([]);
  const [departmentAppointmentDoctor, setDepartmentAppointmentDoctor] = useState('');
  const [departmentScheduleDate, setDepartmentScheduleDate] = useState(today);
  const [departmentScheduleDoctor, setDepartmentScheduleDoctor] = useState('');
  const [departmentProposal, setDepartmentProposal] = useState(null);
  const [createDepartmentSlot, setCreateDepartmentSlot] = useState(false);
  const [personalScheduleDate, setPersonalScheduleDate] = useState(today);
  const [personalAppointmentFilter, setPersonalAppointmentFilter] = useState('');
  const [personalFocusedId, setPersonalFocusedId] = useState('');
  const [clinicalSelection, setClinicalSelection] = useState('');
  const [clinicalOutlet, setClinicalOutlet] = useState(null);
  const [report, setReport] = useState(null);
  const [reportError, setReportError] = useState('');
  const [reportLoading, setReportLoading] = useState(false);
  const [departmentReportRange, setDepartmentReportRange] = useState(() => {
    const to = today();
    return { from: `${to.slice(0, 7)}-01`, to };
  });
  const [reportRange, setReportRange] = useState(() => ({ from: addDays(today(), -29), to: today() }));
  const [reportRevision, setReportRevision] = useState(0);
  const [slotsRevision, setSlotsRevision] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [discardPrompt, setDiscardPrompt] = useState(null);
  const [visit, setVisit] = useState(null);
  const [visitError, setVisitError] = useState('');
  const [referralSlots, setReferralSlots] = useState([]);
  const [referralSlotsLoading, setReferralSlotsLoading] = useState(false);
  const [referralSlotsError, setReferralSlotsError] = useState('');
  const [referralSlotsRevision, setReferralSlotsRevision] = useState(0);
  const [addendumVisit, setAddendumVisit] = useState(null);
  const [addendumText, setAddendumText] = useState('');
  const [addendumError, setAddendumError] = useState('');
  const [note, setNote] = useState(newNote);
  const [profileChanges, setProfileChanges] = useState({});
  const [profileImage, setProfileImage] = useState(null);
  const uploadedProfileImage = useRef(null);
  useEffect(() => () => { if (profileImage) URL.revokeObjectURL(profileImage.preview); }, [profileImage]);
  const [keyword, setKeyword] = useState('');
  const [keywordDraft, setKeywordDraft] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [appointmentPage, setAppointmentPage] = useState(1);
  const [appointmentDoctorFilter, setAppointmentDoctorFilter] = useState('');
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const loadSequence = useRef(0);
  const visitBaselineRef = useRef(null);
  const prescriptionBaselineRef = useRef(null);
  const workspaceRequest = useRef(false);
  const visitDrafts = useRef(new Map());
  const tabGuard = useRef(null);
  const leaveFormRef = useRef(null);
  const leaveDetailRef = useRef(null);
  const weekStart = useMemo(() => {
    const current = today();
    const weekday = new Date(`${current}T00:00:00Z`).getUTCDay();
    return addDays(current, -((weekday + 6) % 7));
  }, []);
  const loadDepartmentOverview = useCallback((days, firstDay) => {
    const query = new URLSearchParams({ days: String(days), weekStart: firstDay });
    return request(user, `/api/doctor/department/overview?${query}`);
  }, [user]);
  const loadDepartmentDirectory = useCallback(() => request(user, '/api/doctor/department/directory'), [user]);
  const departmentApi = useCallback((path, options) => request(user, path, options), [user]);
  const requestReviewed = useCallback(() => {
    setSlotsRevision(value => value + 1);
    setReportRevision(value => value + 1);
  }, []);
  const finishDepartmentSlotIntent = useCallback(() => setCreateDepartmentSlot(false), []);
  const loadDepartmentCalendar = useCallback((from, to) => request(user, `/api/doctor/department/calendar?${new URLSearchParams({ from, to })}`), [user]);
  const loadDepartmentSlots = useCallback((doctorId, date) => request(user, `/api/doctor/slots?${new URLSearchParams({ doctorId, from: date, to: date })}`), [user]);
  const saveDepartmentSlot = useCallback((doctorId, id, values) => {
    const query = new URLSearchParams({ doctorId });
    const path = id ? `/api/doctor/slots/${id}?${query}` : `/api/doctor/slots?${query}`;
    return request(user, path, { method: id ? 'PATCH' : 'POST', body: JSON.stringify(values) });
  }, [user]);

  useEffect(() => {
    if (!visit) { visitBaselineRef.current = null; return; }
    if (!visitBaselineRef.current) visitBaselineRef.current = JSON.stringify(note);
  }, [visit, note]);
  useEffect(() => {
    if (!prescriptionVisit) { prescriptionBaselineRef.current = null; return; }
    if (!prescriptionBaselineRef.current) prescriptionBaselineRef.current = { draft: JSON.stringify(prescriptionDraft), search: medicineSearch };
  }, [prescriptionVisit, prescriptionDraft, medicineSearch]);

  const moveToTab = useCallback(next => {
    setTab(next);
    const slug = tabs.find(([key]) => key === next)?.[2];
    if (slug) {
      const path = `/danh-cho-bac-si/${slug}`;
      if (window.location.pathname !== path) window.history.pushState({}, '', path);
    }
  }, []);
  const selectTab = useCallback(next => {
    const change = () => moveToTab(next);
    if (tabGuard.current?.(next, change)) return;
    change();
  }, [moveToTab]);
  useEffect(() => {
    if (!workspace?.doctor) return;
    const redirects = {
      prescriptions: 'clinical', 'clinical-catalog': 'clinical', consultations: 'clinical', quality: 'clinical',
      proposals: 'schedule', leave: 'schedule', coordination: workspace.role === 'head' ? 'appointments' : 'overview',
      services: 'profile', 'department-doctors': workspace.role === 'head' ? 'department-doctors' : 'overview',
      patients: workspace.role === 'head' ? 'appointments' : 'patients',
    };
    const allowed = workspace.role === 'head'
      ? ['overview', 'department-doctors', 'schedule', 'proposals', 'leave', 'appointments', 'clinical', 'reports', 'notifications', 'profile']
      : ['overview', 'schedule', 'proposals', 'leave', 'appointments', 'clinical', 'patients', 'reports', 'notifications', 'profile'];
    if (!allowed.includes(tab)) selectTab(redirects[tab] || 'overview');
  }, [workspace?.role, workspace?.doctor?.id, tab, selectTab]);
  const loadDoctorNotifications = useCallback(async (silent = false, { page = 1, append = false } = {}) => {
    if (!silent) setNotificationsLoading(true);
    try {
      const data = await request(user, `/api/doctor/notifications?page=${page}`);
      setDoctorNotifications(current => ({
        ...data,
        notifications: append ? [...current.notifications, ...(data.notifications || [])] : (data.notifications || []),
      }));
      setNotificationsError('');
    } catch (cause) { setNotificationsError(cause.message); }
    finally { if (!silent) setNotificationsLoading(false); }
  }, [user]);
  useEffect(() => {
    const onPopState = () => {
      if (retiredClinicalPath.test(window.location.pathname)) {
        window.history.replaceState(window.history.state, '', '/danh-cho-bac-si/lich-hen');
      }
      setTab(tabFromPath());
    };
    onPopState();
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!['doctor', 'head'].includes(workspace?.role)) return undefined;
    loadDoctorNotifications();
    const timer = window.setInterval(() => {
      if (!document.hidden) loadDoctorNotifications(true);
    }, 60000);
    return () => window.clearInterval(timer);
  }, [workspace?.role, loadDoctorNotifications]);

  useEffect(() => {
    if (!focusedAppointmentId || !workspace?.appointments?.some(item => item.id === focusedAppointmentId)) return undefined;
    const element = document.getElementById(`doctor-appointment-${focusedAppointmentId}`);
    if (!element) return undefined;
    element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const timer = window.setTimeout(() => setFocusedAppointmentId(''), 5000);
    return () => window.clearTimeout(timer);
  }, [focusedAppointmentId, workspace?.appointments]);

  async function openDoctorNotification(notification) {
    if (!notification.read_at) {
      setDoctorNotifications(current => ({
        ...current,
        unreadCount: Math.max(0, current.unreadCount - 1),
        notifications: current.notifications.map(item => item.id === notification.id ? { ...item, read_at: new Date().toISOString() } : item),
      }));
      request(user, `/api/doctor/notifications/${notification.id}/read`, { method: 'POST' })
        .catch(cause => { setNotificationsError(cause.message); loadDoctorNotifications(true); });
    }
    const proposal = notification.metadata?.proposalId;
    if (proposal && ['doctor_schedule_requested', 'doctor_schedule_reviewed'].includes(notification.event_type)) {
      const change = notification.metadata.action === 'update';
      if (workspace?.role === 'head') setDepartmentProposal({ id: proposal });
      else if (change) setSelectedLeaveHistoryKey('change-' + proposal);
      else setSelectedProposalId(proposal);
      selectTab(change ? 'leave' : 'proposals');
      return;
    }
    if (notification.task_id) {
      setNotice('Thông báo này thuộc luồng bàn giao cũ. Hãy mở lịch làm việc hoặc lịch hẹn liên quan để xử lý thay đổi hiện hành.');
      selectTab(workspace?.role === 'head' ? 'appointments' : 'overview');
      return;
    }
    const appointment = Array.isArray(notification.appointments) ? notification.appointments[0] : notification.appointments;
    setPersonalFocusedId('');
    setFocusedAppointmentId(notification.appointment_id || '');
    const targetDate = notification.metadata?.referralDate || appointment?.appointment_date;
    if (targetDate) setDate(targetDate);
    setStatusFilter('');
    setAppointmentPage(1);
    setKeyword(appointment?.patient_name || '');
    setKeywordDraft(appointment?.patient_name || '');
    selectTab('clinical');
  }

  async function markAllDoctorNotificationsRead() {
    setNotificationsError('');
    try {
      await request(user, '/api/doctor/notifications/read-all', { method: 'POST' });
      setDoctorNotifications(current => ({
        ...current,
        unreadCount: 0,
        notifications: current.notifications.map(item => ({ ...item, read_at: item.read_at || new Date().toISOString() })),
      }));
    } catch (cause) { setNotificationsError(cause.message); }
  }

  const loadWorkspace = useCallback(async (options = {}) => {
    const silent = options?.silent === true;
    if (silent && workspaceRequest.current) return;
    workspaceRequest.current = true;
    const sequence = ++loadSequence.current;
    if (!silent) {
      setWorkspaceLoading(true);
      setError('');
    }
    try {
      if (tab === 'profile') {
        const data = await request(user, '/api/doctor/profile');
        if (sequence === loadSequence.current) {
          setWorkspace(current => ({ ...current, ...data }));
          setError('');
        }
        return;
      }
      const params = new URLSearchParams({ date, page: String(appointmentPage), status: statusFilter, search: keyword, doctorId: appointmentDoctorFilter });
      const data = await request(user, `/api/doctor/workspace?${params}`);
      if (sequence !== loadSequence.current) return;
      if (personalFocusedId && tab === 'clinical' && !data.appointments.some(item => item.id === personalFocusedId)) {
        const focusedParams = new URLSearchParams({ date, appointmentId: personalFocusedId });
        const focused = await request(user, `/api/doctor/workspace?${focusedParams}`);
        if (sequence !== loadSequence.current) return;
        data.appointments = [...data.appointments, ...focused.appointments];
      }
      setWorkspace(data);
      setError('');
    } catch (cause) {
      if (sequence === loadSequence.current) setError(cause.message);
    } finally {
      if (sequence === loadSequence.current) {
        workspaceRequest.current = false;
        if (!silent) setWorkspaceLoading(false);
      }
    }
  }, [user, date, appointmentPage, statusFilter, keyword, appointmentDoctorFilter, personalFocusedId, tab]);
  useEffect(() => {
    loadWorkspace();
    const refreshVisibleWorkspace = () => {
      const refreshAppointments = tab === 'appointments' && workspace?.role !== 'head';
      if (!document.hidden && date === today() && workspace?.role !== 'doctor' && (tab === 'overview' || refreshAppointments)) {
        loadWorkspace({ silent: true });
      }
    };
    const timer = window.setInterval(refreshVisibleWorkspace, 10000);
    window.addEventListener('focus', refreshVisibleWorkspace);
    document.addEventListener('visibilitychange', refreshVisibleWorkspace);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshVisibleWorkspace);
      document.removeEventListener('visibilitychange', refreshVisibleWorkspace);
      loadSequence.current += 1;
      workspaceRequest.current = false;
    };
  }, [loadWorkspace, tab, date, workspace?.role]);

  const loadClinicalCatalog = useCallback(async () => {
    try {
      const data = await request(user, '/api/doctor/clinical-catalog');
      setClinicalCatalog(data.items || []);
    } catch (cause) { setPrescriptionError(cause.message); }
  }, [user]);
  useEffect(() => { if (workspace) loadClinicalCatalog(); }, [workspace?.doctor?.id, loadClinicalCatalog]);
  useEffect(() => {
    const query = medicineSearch.trim();
    if (query.length < 2) { setMedicineSearchItems([]); return undefined; }
    let current = true;
    const timer = window.setTimeout(async () => {
      try {
        const data = await request(user, `/api/doctor/clinical-catalog?q=${encodeURIComponent(query)}`);
        if (current) setMedicineSearchItems((data.items || []).filter(item => item.item_type === 'medicine'));
      } catch (cause) { if (current) setPrescriptionError(cause.message); }
    }, 250);
    return () => { current = false; window.clearTimeout(timer); };
  }, [user, workspace?.doctor?.id, medicineSearch]);

  const loadScheduleProposals = useCallback(async (silent = false) => {
    if (!silent) setScheduleProposalsLoading(true);
    setScheduleProposalsError('');
    try {
      const data = await request(user, '/api/doctor/schedule-proposals');
      setScheduleProposals(data.proposals || []);
    } catch (cause) { setScheduleProposalsError(cause.message); }
    finally { if (!silent) setScheduleProposalsLoading(false); }
  }, [user]);
  const loadLeaveRequests = useCallback(async (silent = false) => {
    if (!silent) setLeaveLoading(true);
    setLeaveError('');
    try {
      const data = await request(user, '/api/doctor/leave-requests');
      setLeaveRequests(data.requests || []);
    } catch (cause) { setLeaveError(cause.message); }
    finally { if (!silent) setLeaveLoading(false); }
  }, [user]);
  useEffect(() => {
    if (workspace?.role !== 'doctor' || !['schedule', 'leave'].includes(tab)) return;
    loadLeaveRequests();
  }, [workspace?.role, tab, loadLeaveRequests]);
  useEffect(() => {
    if (workspace?.role !== 'doctor' || tab !== 'leave' || leaveChangeMode) return undefined;
    if (!validDateValue(leaveForm.startDate) || !validDateValue(leaveForm.endDate) || leaveForm.startDate > leaveForm.endDate) {
      setLeaveImpact({ appointments: [], referrals: [], total: 0 });
      setLeaveImpactLoading(false);
      setCheckedLeaveRange('');
      setLeaveImpactError('');
      return undefined;
    }
    let active = true;
    setLeaveImpact({ appointments: [], referrals: [], total: 0 });
    setLeaveImpactLoading(true);
    setCheckedLeaveRange('');
    setLeaveImpactError('');
    const query = new URLSearchParams({ from: leaveForm.startDate, to: leaveForm.endDate });
    request(user, `/api/doctor/leave-impact?${query}`)
      .then(data => { if (active) { setLeaveImpact(data); setCheckedLeaveRange(leaveRangeKey); } })
      .catch(cause => { if (active) setLeaveImpactError(cause.message); })
      .finally(() => { if (active) setLeaveImpactLoading(false); });
    return () => { active = false; };
  }, [user, workspace?.role, tab, leaveChangeMode, leaveForm.startDate, leaveForm.endDate, leaveRangeKey]);
  useEffect(() => {
    if (workspace?.role !== 'head' || tab !== 'clinical') return undefined;
    let active = true;
    request(user, `/api/doctor/department-doctors?date=${date}`).then(data => {
      if (!active) return;
      setDepartmentDoctors(data.doctors || []);
    }).catch(() => { if (active) setDepartmentDoctors([]); });
    return () => { active = false; };
  }, [user, workspace?.role, workspace?.doctor?.id, date, tab]);
  useEffect(() => {
    if (workspace?.role !== 'doctor' || !['schedule', 'leave'].includes(tab)) return;
    loadScheduleProposals();
  }, [workspace?.role, tab, loadScheduleProposals]);

  useEffect(() => {
    if (tab !== 'reports' || workspace?.role !== 'doctor') return undefined;
    const { from, to } = reportRange;
    if (!validRange(from, to, 365)) {
      setReportError('Chọn khoảng ngày hợp lệ, tối đa 366 ngày.');
      return undefined;
    }
    let active = true;
    setReportError('');
    setReportLoading(true);
    setReport(null);
    request(user, `/api/doctor/report?from=${from}&to=${to}`)
      .then(data => { if (active) setReport(data); })
      .catch(cause => { if (active) setReportError(cause.message); })
      .finally(() => { if (active) setReportLoading(false); });
    return () => { active = false; };
  }, [user, tab, reportRange.from, reportRange.to, reportRevision, workspace?.role]);

  const referralDate = note.nextDate || today();
  useEffect(() => {
    setReferralSlotsError('');
    if (visit?.mode !== 'specialist' || !note.nextSpecialtyId || !validDateValue(referralDate)) {
      setReferralSlots([]);
      setReferralSlotsLoading(false);
      return undefined;
    }
    let active = true;
    setReferralSlots([]);
    setReferralSlotsLoading(true);
    request(user, `/api/doctor/referral-slots?specialtyId=${encodeURIComponent(note.nextSpecialtyId)}&date=${encodeURIComponent(referralDate)}`)
      .then(data => {
        if (!active) return;
        const slots = data.slots || [];
        setReferralSlots(slots);
        setNote(current => current.nextSlotId && !slots.some(slot => slot.id === current.nextSlotId)
          ? { ...current, nextSlotId: '', referralDiscussed: false } : current);
      })
      .catch(cause => { if (active) setReferralSlotsError(cause.message); })
      .finally(() => { if (active) setReferralSlotsLoading(false); });
    return () => { active = false; };
  }, [user, visit?.mode, note.nextSpecialtyId, referralDate, referralSlotsRevision]);

  useEffect(() => {
    if (keywordDraft === keyword) return undefined;
    const timeout = window.setTimeout(() => { setAppointmentPage(1); setKeyword(keywordDraft); }, 250);
    return () => window.clearTimeout(timeout);
  }, [keywordDraft, keyword]);

  const appointments = workspace?.appointments || [];
  const filteredAppointments = useMemo(() => {
    const query = keyword.trim().toLocaleLowerCase('vi');
    return appointments.filter(item => {
      if (statusFilter && item.status !== statusFilter) return false;
      if (!query) return true;
      const code = item.queue_tickets?.[0]?.appointment_code || '';
      return [item.patient_name, item.patient_phone, code].some(value => String(value || '').toLocaleLowerCase('vi').includes(query));
    });
  }, [appointments, keyword, statusFilter]);
  const clinicalAppointments = useMemo(() => filteredAppointments.filter(item =>
    (item.checked_in_at || item.status === 'completed')
    && (workspace?.role !== 'head' || item.specialty_id === workspace?.doctor?.specialty_id)),
  [filteredAppointments, workspace?.role, workspace?.doctor?.specialty_id]);
  const visibleAppointments = tab === 'clinical' ? clinicalAppointments : filteredAppointments;

  function invalidateCatalog() {
    try { window.sessionStorage.removeItem(catalogCacheKey); } catch { /* Private browsing may disable storage. */ }
    window.dispatchEvent(new Event('midhealth:catalog-updated'));
  }
  async function saveAddendum(event) {
    event.preventDefault();
    const content = addendumText.trim();
    if (content.length < 10) { setAddendumError('Nhập nội dung bổ sung tối thiểu 10 ký tự.'); return; }
    setBusy(true); setAddendumError(''); setNotice('');
    try {
      await request(user, `/api/doctor/appointments/${addendumVisit.id}/addenda`, { method: 'POST', body: JSON.stringify({ content }) });
      setNotice('Đã lưu ghi chú bổ sung vào lịch sử hồ sơ.');
      setAddendumVisit(null); setAddendumText('');
      await loadWorkspace();
    } catch (cause) { setAddendumError(cause.message); }
    finally { setBusy(false); }
  }
  function openPrescription(item) {
    const orderValue = item.doctor_prescription_orders;
    const order = Array.isArray(orderValue) ? orderValue[0] : orderValue;
    if (workspace?.role === 'doctor' && order && order.created_by !== workspace.accountId) {
      setPrescriptionError('Đơn thuốc này do bác sĩ khác lập. Trưởng khoa có thể cập nhật đơn hiện hành.');
      return;
    }
    setPrescriptionVisit(item);
    setPrescriptionDraft({
      medicines: (item.prescription_items || []).map(medicine => ({
        name: medicine.medicine_name || '', dosage: medicine.dosage || '', frequency: medicine.frequency || '',
        duration: medicine.duration || '', route: medicine.route || '', quantity: medicine.quantity || 1,
        catalogItemId: clinicalCatalog.some(catalogItem => catalogItem.id === medicine.medicine_catalog_item_id) ? medicine.medicine_catalog_item_id : null, activeIngredient: medicine.active_ingredient || '',
        strength: medicine.strength || '', dosageForm: medicine.dosage_form || '', referenceCode: medicine.reference_code || '',
      })),
      // Every new or revised order requires the clinician to review the current record again.
      allergiesReviewed: false,
    });
    setPrescriptionError('');
    setMedicineSearch('');
    selectTab('clinical');
  }
  async function savePrescription(event) {
    event.preventDefault();
    const medicines = prescriptionDraft.medicines || [];
    if (medicines.length < 1 || medicines.length > 30 || medicines.some(medicine =>
      ['name', 'dosage', 'frequency', 'duration', 'route'].some(key => String(medicine[key] || '').trim().length < 2)
      || !Number.isInteger(Number(medicine.quantity)) || Number(medicine.quantity) < 1 || Number(medicine.quantity) > 1000)) {
      setPrescriptionError('Nhập đủ tên thuốc, liều, số lần, đường dùng, thời gian và số lượng cho từng thuốc.');
      return;
    }
    if (!prescriptionDraft.allergiesReviewed) {
      setPrescriptionError('Xác nhận đã rà soát dị ứng và tiền sử thuốc với người bệnh trước khi lưu.');
      return;
    }
    setBusy(true); setPrescriptionError(''); setNotice('');
    try {
      await request(user, `/api/doctor/prescriptions/${prescriptionVisit.id}`, {
        method: 'PUT',
        body: JSON.stringify({ medicines, allergiesReviewed: prescriptionDraft.allergiesReviewed }),
      });
      setNotice('Đã lưu đơn thuốc vào hồ sơ lượt khám.');
      setPrescriptionVisit(null);
      setPrescriptionDraft(newPrescriptionDraft());
      await loadWorkspace();
    } catch (cause) { setPrescriptionError(cause.message); }
    finally { setBusy(false); }
  }
  function openNoPrescription(item) {
    const orderValue = item.doctor_prescription_orders;
    const order = Array.isArray(orderValue) ? orderValue[0] : orderValue;
    if (workspace?.role === 'doctor' && order && order.created_by !== workspace.accountId) {
      setPrescriptionError('Quyết định thuốc này do bác sĩ khác ghi. Trưởng khoa có thể cập nhật.');
      return;
    }
    setNoPrescriptionVisit(item);
    setNoPrescriptionReason(order?.decision_note || '');
    setConfirmPrescriptionWithdrawal(false);
    setNoPrescriptionError('');
  }
  async function saveNoPrescription(event) {
    event.preventDefault();
    const decisionNote = noPrescriptionReason.trim();
    if (decisionNote.length < 5 || decisionNote.length > 1000) {
      setNoPrescriptionError('Ghi rõ lý do không kê thuốc, từ 5 đến 1000 ký tự.');
      return;
    }
    const orderValue = noPrescriptionVisit.doctor_prescription_orders;
    const order = Array.isArray(orderValue) ? orderValue[0] : orderValue;
    if (order?.prescription_status === 'prescribed' && !confirmPrescriptionWithdrawal) {
      setNoPrescriptionError('Xác nhận rõ việc thu hồi toàn bộ đơn thuốc hiện hành trước khi lưu.');
      return;
    }
    setBusy(true); setNoPrescriptionError(''); setNotice('');
    try {
      await request(user, `/api/doctor/prescriptions/${noPrescriptionVisit.id}/no-medication`, {
        method: 'POST', body: JSON.stringify({ decisionNote, confirmPrescriptionWithdrawal }),
      });
      setNotice('Đã lưu xác nhận không kê thuốc vào hồ sơ lượt khám.');
      setNoPrescriptionVisit(null); setNoPrescriptionReason(''); setConfirmPrescriptionWithdrawal(false);
      await loadWorkspace();
    } catch (cause) { setNoPrescriptionError(cause.message); }
    finally { setBusy(false); }
  }
  async function saveVisit(event) {
    event.preventDefault();
    if (busy) return;
    if (tabbedVisit && visitStep !== 'review') { changeVisitStep('review', true); return; }
    if (tabbedVisit) {
      const invalid = Array.from(event.currentTarget.elements).find(field => field.willValidate && !field.validity.valid);
      if (invalid) {
        const panel = invalid.closest('[data-visit-panel]')?.dataset.visitPanel;
        if (panel) setVisitStep(panel);
        setVisitError('Kiểm tra trường được đánh dấu trước khi lưu kết quả.');
        window.requestAnimationFrame(() => { invalid.focus(); invalid.reportValidity(); });
        return;
      }
      const incomplete = visitChecks.find(check => !check.done);
      if (incomplete) {
        setVisitStep(incomplete.tab);
        setVisitError(`Cần bổ sung: ${incomplete.label.toLocaleLowerCase('vi')}.`);
        return;
      }
    }
    const isSpecialistVisit = ['specialist', 'specialist_edit', 'profile_retry'].includes(visit.mode);
    const isSpecialistEdit = visit.mode === 'specialist_edit';
    const healthProfile = note.healthProfile || {};
    const healthProfilePayload = {
      medicalHistory: healthProfile.medicalHistory || '', allergyStatus: healthProfile.allergyStatus || 'keep',
      allergies: healthProfile.allergies || '', bloodGroup: healthProfile.bloodGroup || '',
      bloodGroupSource: healthProfile.bloodGroupSource || '', bloodGroupEvidence: healthProfile.bloodGroupEvidence || '',
    };
    const hasHealthProfileChanges = Boolean(healthProfilePayload.medicalHistory.trim()
      || healthProfilePayload.allergyStatus !== 'keep' || healthProfilePayload.bloodGroup);
    if (visit.mode === 'profile_retry' && !hasHealthProfileChanges) {
      setVisitError('Không còn thông tin để cập nhật. Hãy nhập lại dữ liệu cần lưu hoặc chọn bỏ qua cập nhật hồ sơ.'); return;
    }
    if (['specialist', 'specialist_edit'].includes(visit.mode) && (note.symptoms.trim().length < 5 || note.diagnosis.trim().length < 2)) {
      setVisitError('Cần nhập triệu chứng và chẩn đoán tạm thời.'); return;
    }
    if (['specialist', 'specialist_edit'].includes(visit.mode)) {
      const specialtyName = workspace?.specialties?.find(item => item.id === visit.encounter?.specialty_id)?.name || doctor?.specialty_name || '';
      const pendingSteps = getSpecialtyWorkflow(specialtyName).filter(step => !['done', 'not_applicable'].includes(note.workflowChecklist?.[step.id]));
      if (pendingSteps.length) { setVisitError(`Hãy xác nhận từng bước khám: đã thực hiện hoặc không chỉ định. Bước tiếp theo: ${pendingSteps[0].label}.`); return; }
    }
    if (transferring && !referralReady) {
      if (tabbedVisit) setVisitStep('diagnosis');
      setVisitError('Chọn khung giờ tiếp nhận, ghi lý do chuyển và xác nhận đã trao đổi với người bệnh.'); return;
    }
    if (visit.mode === 'final' && (note.summary.trim().length < 10 || note.diagnosis.trim().length < 2 || note.carePlan.trim().length < 10)) {
      setVisitError('Nhập tối thiểu 10 ký tự cho tóm tắt và hướng dẫn, 2 ký tự cho kết luận.');
      return;
    }
    setBusy(true); setVisitError(''); setError(''); setNotice('');
    try {
      const details = Object.fromEntries(['chiefComplaint','symptoms','history','bloodPressure','pulse','temperature','respiratoryRate','oxygenSaturation','heightCm','weightKg','specialtyMeasurements','examination','diagnosis','assessment','carePlan','patientInstructions','followUp'].map(key => [key, note[key] || '']));
      details.workflowChecklist = note.workflowChecklist || {};
      details.investigations = note.investigations || [];
      if (note.diagnosticDetails) details.diagnosticDetails = note.diagnosticDetails;
      if (visit.mode === 'specialist') {
        const referral = transferring ? {
          nextSpecialtyId: note.nextSpecialtyId, nextSlotId: note.nextSlotId,
          referralReason, referralDiscussed: note.referralDiscussed,
        } : {};
        await request(user, `/api/doctor/encounters/${visit.encounter.id}/result`, {
          method: 'POST', body: JSON.stringify({ symptoms: note.symptoms, diagnosis: note.diagnosis, ...referral, details }),
        });
      } else if (isSpecialistEdit) {
        await request(user, `/api/doctor/encounters/${visit.encounter.id}/result-details`, { method: 'POST', body: JSON.stringify({ ...details, expectedUpdatedAt: note.expectedUpdatedAt || null, editMode: true }) });
      }
      if (isSpecialistVisit && !isSpecialistEdit && hasHealthProfileChanges) {
        try {
          await request(user, `/api/doctor/encounters/${visit.encounter.id}/patient-health-profile`, { method: 'POST', body: JSON.stringify(healthProfilePayload) });
        } catch (cause) {
          setVisit(current => current ? { ...current, mode: 'profile_retry' } : current);
          setVisitError(`Kết quả khám đã lưu. Cập nhật hồ sơ sức khỏe chưa thành công: ${cause.message} Hãy thử lại; kết quả khám sẽ không bị lưu lặp.`);
          return;
        }
      }
      if (!isSpecialistVisit) {
        await request(user, `/api/doctor/appointments/${visit.id}/complete`, { method: 'POST', body: JSON.stringify(note) });
      }
      if (visit.encounter?.id) visitDrafts.current.delete(visit.encounter.id);
      if (tabbedVisit) setClinicalSelection(visit.id);
      setVisit(null); setNote(newNote());
      setNotice(isSpecialistVisit ? (isSpecialistEdit ? 'Đã cập nhật kết quả khám. Lịch sử chỉnh sửa được lưu.' : hasHealthProfileChanges ? 'Đã lưu kết quả khám và cập nhật hồ sơ sức khỏe của người bệnh.' : note.nextSlotId ? 'Đã lưu kết quả và chuyển bệnh nhân vào khung giờ chuyên khoa đã chọn.' : 'Đã lưu kết quả chuyên khoa, không cần chuyển tiếp.') : 'Đã hoàn tất hồ sơ lượt khám.');
      setReportRevision(value => value + 1);
      await loadWorkspace();
    } catch (cause) {
      if (tabbedVisit && ['exam', 'diagnosis', 'treatment'].includes(cause.section)) setVisitStep(cause.section);
      setVisitError(cause.message);
    }
    finally { setBusy(false); }
  }
  async function submitScheduleChange(event) {
    event.preventDefault();
    const startTime = parseScheduleTime(scheduleProposalForm.startTime);
    const endTime = parseScheduleTime(scheduleProposalForm.endTime);
    const capacity = Number(scheduleProposalForm.capacity);
    if (scheduleProposalBusy) return;
    if (!scheduleProposalForm.slotId) {
      setScheduleProposalsError('Chọn khung giờ đã công bố cần điều chỉnh.'); return;
    }
    if (!validDateValue(scheduleProposalForm.date) || scheduleProposalForm.date < today()) {
      setScheduleProposalsError('Chọn ngày đề xuất từ hôm nay trở đi.'); return;
    }
    if (!validClock(startTime) || !validClock(endTime) || endTime <= startTime) {
      setScheduleProposalsError('Giờ kết thúc phải sau giờ bắt đầu và theo định dạng 24 giờ.'); return;
    }
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 100) {
      setScheduleProposalsError('Sức chứa phải là số nguyên từ 1 đến 100.'); return;
    }
    setScheduleProposalBusy(true); setScheduleProposalsError(''); setNotice('');
    try {
      await request(user, '/api/doctor/schedule-proposals', {
        method: 'POST',
        body: JSON.stringify({
          date: scheduleProposalForm.date, startTime, endTime, capacity,
          ...(scheduleProposalForm.slotId ? { slotId: scheduleProposalForm.slotId } : {}),
          ...(scheduleProposalForm.parentProposalId ? { parentProposalId: scheduleProposalForm.parentProposalId } : {}),
          ...(scheduleProposalForm.note.trim() ? { note: scheduleProposalForm.note.trim() } : {}),
        }),
      });
      setScheduleProposalForm(newScheduleProposal());
      setLeaveChangeSlotId('');
      setNotice('Đã gửi yêu cầu điều chỉnh khung giờ.');
      await loadScheduleProposals(true);
    } catch (cause) { setScheduleProposalsError(cause.message); }
    finally { setScheduleProposalBusy(false); }
  }
  async function submitLeaveRequest(event) {
    event.preventDefault();
    if (leaveBusyId) return;
    if (!validDateValue(leaveForm.startDate) || !validDateValue(leaveForm.endDate) || leaveForm.startDate > leaveForm.endDate
      || leaveForm.startDate < today() || leaveForm.reason.trim().length < 10) {
      setLeaveError('Chọn loại nghỉ, ngày hợp lệ từ hôm nay trở đi và ghi lý do ít nhất 10 ký tự.'); return;
    }
    if (leaveImpactLoading || !leaveImpactReady || leaveImpactError) {
      setLeaveError('Chưa kiểm tra được lịch bị ảnh hưởng. Hãy thử kiểm tra lại trước khi gửi yêu cầu.'); return;
    }
    setLeaveBusyId('create'); setLeaveError(''); setNotice('');
    try {
      await request(user, editingLeaveRequestId ? `/api/doctor/leave-requests/${editingLeaveRequestId}/resubmit` : '/api/doctor/leave-requests', {
        method: 'POST', body: JSON.stringify(leaveForm),
      });
      const wasResubmission = Boolean(editingLeaveRequestId);
      setEditingLeaveRequestId('');
      setLeaveForm(newLeaveRequest());
      setSavedLeaveDraft(current => current?.editingId === editingLeaveRequestId ? null : current);
      setNotice(wasResubmission ? 'Đã gửi lại yêu cầu nghỉ đã chỉnh sửa.' : leaveForm.leaveType === 'emergency'
        ? 'Đã gửi yêu cầu nghỉ đột xuất. Hệ thống tạm giữ chỗ trống trong thời gian nghỉ để trưởng khoa xử lý.'
        : 'Đã gửi yêu cầu nghỉ. Trưởng khoa sẽ xem xét lịch liên quan trước khi duyệt.');
      await loadLeaveRequests(true);
      setSlotsRevision(value => value + 1);
    } catch (cause) { setLeaveError(cause.message); }
    finally { setLeaveBusyId(''); }
  }
  async function withdrawLeaveRequest(requestRow) {
    setLeaveBusyId(requestRow.id); setLeaveError(''); setNotice('');
    try {
      await request(user, `/api/doctor/leave-requests/${requestRow.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'withdraw' }) });
      setNotice('Đã rút yêu cầu nghỉ phép đang chờ.');
      await loadLeaveRequests(true);
    } catch (cause) { setLeaveError(cause.message); }
    finally { setLeaveBusyId(''); }
  }
  function editLeaveRequest(requestRow) {
    setLeaveChangeMode(false);
    setEditingLeaveRequestId(requestRow.id);
    setLeaveForm({ leaveType: requestRow.leave_type, startDate: requestRow.start_date, endDate: requestRow.end_date, reason: requestRow.reason });
    setLeaveError(''); setNotice('');
    leaveFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function prepareChangeResubmission(proposal) {
    setScheduleProposalForm({
      ...newScheduleProposal(),
      date: proposal.slot_date,
      startTime: time(proposal.start_time),
      endTime: time(proposal.end_time),
      capacity: proposal.capacity,
      slotId: proposal.slot_id || '',
      parentProposalId: proposal.id,
      note: proposal.request_note || '',
    });
    setScheduleProposalsError('');
    setLeaveChangeMode(true);
    setLeaveChangeSlotId(proposal.slot_id || '');
    leaveFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const doctor = workspace?.doctor;
  const savedProfile = doctor && doctorForm(doctor);
  const profileDraft = { ...savedProfile, ...profileChanges };
  const profileDirty = Boolean(profileImage || Object.keys(profileChanges).length);

  function updateProfileField(field, value) {
    setProfileChanges(current => {
      const next = { ...current };
      if (value === savedProfile[field]) delete next[field];
      else next[field] = value;
      return next;
    });
  }

  function chooseProfileImage(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setNotice('');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 4 * 1024 * 1024) {
      setError('Chỉ dùng ảnh JPG, PNG hoặc WebP tối đa 4 MB.');
      return;
    }
    setError('');
    uploadedProfileImage.current = null;
    setProfileImage({ file, preview: URL.createObjectURL(file) });
  }

  function clearProfileDraft() {
    setProfileChanges({});
    setProfileImage(null);
    uploadedProfileImage.current = null;
  }

  async function saveProfile(event) {
    event.preventDefault();
    if (busy || !profileDirty) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const changes = { ...profileChanges };
      if (profileImage) {
        if (uploadedProfileImage.current?.file !== profileImage.file) {
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('Không thể đọc ảnh đã chọn.'));
            reader.readAsDataURL(profileImage.file);
          });
          const { url } = await request(user, '/api/doctor/profile/image', {
            method: 'POST', body: JSON.stringify({ dataUrl }),
          });
          uploadedProfileImage.current = { file: profileImage.file, url };
        }
        changes.image = uploadedProfileImage.current.url;
      }
      const updated = await request(user, '/api/doctor/profile', {
        method: 'PATCH', body: JSON.stringify(changes),
      });
      setWorkspace(current => ({ ...current, ...updated }));
      clearProfileDraft();
      invalidateCatalog();
      setNotice('Đã lưu hồ sơ cá nhân.');
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  const doctorAvatarUrl = doctor?.avatar_url || '';
  const visitSpecialtyName = workspace?.specialties?.find(item => item.id === visit?.encounter?.specialty_id)?.name || doctor?.specialty_name || '';
  const isHeadTriageVisit = workspace?.role === 'head' && visit?.encounter?.stage === 1;
  const prescriptionHasUnsavedChanges = Boolean(prescriptionVisit && prescriptionBaselineRef.current
    && (JSON.stringify(prescriptionDraft) !== prescriptionBaselineRef.current.draft || medicineSearch !== prescriptionBaselineRef.current.search));
  const visitDocumentation = getSpecialtyDocumentation(visitSpecialtyName);
  const visitClinicalGuidance = getSpecialtyClinicalGuidance(visitSpecialtyName, `${note.chiefComplaint} ${note.symptoms}`);
  const previousMedicineSuggestions = (prescriptionVisit?.previousClinicalVisits || []).flatMap(previous =>
    (previous.prescription_items || []).map((medicine, index) => ({
      ...medicine,
      key: `${previous.id}-${index}`,
      visitDate: previous.appointment_date,
      clinicianName: (Array.isArray(previous.appointment_clinical_notes) ? previous.appointment_clinical_notes[0] : previous.appointment_clinical_notes)?.clinician_name || '',
      diagnosis: (Array.isArray(previous.appointment_clinical_notes) ? previous.appointment_clinical_notes[0] : previous.appointment_clinical_notes)?.diagnosis || '',
    })),
  );
  useEffect(() => {
    if (tab === 'leave' && selectedLeaveHistoryKey) leaveDetailRef.current?.focus();
  }, [tab, selectedLeaveHistoryKey]);
  const proposalStartTime = parseScheduleTime(scheduleProposalForm.startTime);
  const proposalEndTime = parseScheduleTime(scheduleProposalForm.endTime);
  const proposalStartMinutes = validClock(proposalStartTime)
    ? Number(proposalStartTime.slice(0, 2)) * 60 + Number(proposalStartTime.slice(3, 5)) : null;
  const proposalEndMinutes = validClock(proposalEndTime)
    ? Number(proposalEndTime.slice(0, 2)) * 60 + Number(proposalEndTime.slice(3, 5)) : null;
  const proposalDurationMinutes = proposalStartMinutes != null && proposalEndMinutes > proposalStartMinutes
    ? proposalEndMinutes - proposalStartMinutes : null;
  const closeVisitModal = () => { setVisit(null); setNote(newNote()); setVisitError(''); };
  const requestCloseVisitModal = next => {
    const close = () => {
      closeVisitModal();
      if (typeof next === 'function') next();
    };
    if (!visitBaselineRef.current || JSON.stringify(note) === visitBaselineRef.current) { close(); return; }
    setDiscardPrompt({
      title: 'Phiếu khám chưa được lưu',
      description: 'Bạn đã nhập thay đổi trong phiếu này. Đóng phiếu sẽ bỏ nội dung chưa lưu.',
      confirmLabel: 'Đóng và bỏ thay đổi',
      onConfirm: close,
    });
  };
  const closePrescriptionModal = () => { setPrescriptionVisit(null); setPrescriptionDraft(newPrescriptionDraft()); setPrescriptionError(''); setMedicineSearch(''); };
  const requestClosePrescriptionModal = () => {
    if (!prescriptionHasUnsavedChanges) { closePrescriptionModal(); return; }
    setDiscardPrompt({
      title: 'Đơn thuốc chưa được lưu',
      description: 'Đóng cửa sổ này sẽ xóa các thuốc đang có trong bản nháp.',
      confirmLabel: 'Đóng và bỏ bản nháp',
      onConfirm: closePrescriptionModal,
    });
  };
  const requestCloseNoPrescriptionModal = () => {
    const close = () => { setNoPrescriptionVisit(null); setNoPrescriptionReason(''); setConfirmPrescriptionWithdrawal(false); setNoPrescriptionError(''); };
    if (!noPrescriptionReason.trim() && !confirmPrescriptionWithdrawal) { close(); return; }
    setDiscardPrompt({ title: 'Quyết định chưa được lưu', description: 'Đóng cửa sổ này sẽ bỏ lý do và lựa chọn đang nhập.', confirmLabel: 'Đóng và bỏ thay đổi', onConfirm: close });
  };
  const requestCloseAddendumModal = () => {
    const close = () => { setAddendumVisit(null); setAddendumText(''); setAddendumError(''); };
    if (!addendumText.trim()) { close(); return; }
    setDiscardPrompt({ title: 'Ghi chú bổ sung chưa được lưu', description: 'Đóng cửa sổ này sẽ bỏ nội dung bổ sung đang nhập.', confirmLabel: 'Đóng và bỏ thay đổi', onConfirm: close });
  };
  const inlineVisit = workspace?.role === 'doctor' && tab === 'clinical' && clinicalOutlet;
  const tabbedVisit = Boolean(inlineVisit && ['specialist', 'specialist_edit'].includes(visit?.mode));
  const currentVisitItem = visit && (appointments.find(item => item.id === visit.id) || visit);
  const editorAllergy = currentVisitItem ? clinicalAllergy(currentVisitItem) : null;
  const savedVisitEncounter = currentVisitItem?.clinical_encounters?.find(encounter => encounter.id === visit?.encounter?.id);
  const canPrescribeInEditor = tabbedVisit && canWritePersonalPrescription(currentVisitItem, savedVisitEncounter, workspace)
    && JSON.stringify(note) === JSON.stringify(specialtyNoteFromEncounter(savedVisitEncounter));
  const transferring = visit?.mode === 'specialist' && Boolean(note.nextSpecialtyId);
  const selectedReferralSlot = referralSlots.find(slot => slot.id === note.nextSlotId);
  const referralReason = note.referralReason.trim();
  const referralReasonReady = referralReason.length > 0 && referralReason.length <= 500;
  const referralReady = Boolean(selectedReferralSlot && !referralSlotsLoading && !referralSlotsError && referralReasonReady && note.referralDiscussed);
  const visitChecks = tabbedVisit ? [
    { tab: 'exam', label: 'Lý do khám, triệu chứng và khám lâm sàng', done: note.chiefComplaint.trim().length >= 2 && note.symptoms.trim().length >= 5 && note.examination.trim().length >= 5 },
    { tab: 'exam', label: 'Xác nhận các bước khám chuyên khoa', done: getSpecialtyWorkflow(visitSpecialtyName).every(step => ['done', 'not_applicable'].includes(note.workflowChecklist?.[step.id])) },
    { tab: 'diagnosis', label: 'Chẩn đoán và nhận định chuyên môn', done: note.diagnosis.trim().length >= 2 && note.assessment.trim().length >= 5 },
    { tab: 'treatment', label: 'Kế hoạch xử trí / điều trị', done: note.carePlan.trim().length >= 5 },
    ...(transferring ? [
      { tab: 'diagnosis', label: 'Khung giờ tiếp nhận chuyển khoa', done: Boolean(selectedReferralSlot && !referralSlotsLoading) },
      { tab: 'diagnosis', label: 'Lý do chuyển khám', done: referralReasonReady },
      { tab: 'diagnosis', label: 'Đã trao đổi lý do và lịch tiếp nhận với người bệnh', done: note.referralDiscussed },
    ] : []),
  ] : [];
  const changeVisitStep = (next, focusPanel = false) => {
    setVisitStep(next);
    setVisitError('');
    if (focusPanel) window.requestAnimationFrame(() => clinicalOutlet?.querySelector(`#personal-visit-tab-${next}`)?.focus());
  };
  tabGuard.current = (next, change) => {
    if (!visit || workspace?.role !== 'doctor' || next === tab) return false;
    if (!busy) requestCloseVisitModal(change);
    return true;
  };
  const activeDialogKey = visit && !inlineVisit ? 'visit' : prescriptionVisit ? 'prescription' : noPrescriptionVisit ? 'no-prescription' : addendumVisit ? 'addendum' : '';
  const activeDialogCloseRef = useRef(null);
  activeDialogCloseRef.current = activeDialogKey === 'visit' ? requestCloseVisitModal
    : activeDialogKey === 'prescription' ? requestClosePrescriptionModal
      : activeDialogKey === 'no-prescription' ? requestCloseNoPrescriptionModal
        : activeDialogKey === 'addendum' ? requestCloseAddendumModal : null;
  useEffect(() => {
    if (!activeDialogKey) return undefined;
    const dialog = document.querySelector('.doctor-modal[role="dialog"]');
    if (!dialog) return undefined;
    const previousFocus = document.activeElement;
    dialog.setAttribute('tabindex', '-1');
    dialog.focus();
    const onKeyDown = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        activeDialogCloseRef.current?.();
        return;
      }
      if (event.key !== 'Tab') return;
      const controls = [...dialog.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')]
        .filter(control => control.getAttribute('aria-hidden') !== 'true' && control.getClientRects().length > 0);
      if (!controls.length) { event.preventDefault(); dialog.focus(); return; }
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    };
    dialog.addEventListener('keydown', onKeyDown);
    return () => {
      dialog.removeEventListener('keydown', onKeyDown);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [activeDialogKey]);
  useEffect(() => {
    if (!inlineVisit || !visit) return;
    clinicalOutlet.querySelector('#doctor-visit-title')?.focus({ preventScroll: true });
  }, [inlineVisit, clinicalOutlet, visit?.id]);
  const navigationGroups = workspace?.role === 'head' ? headNavigationGroups : doctorNavigationGroups;
  const navigation = navigationGroups.flatMap(group => group.items);
  const primaryTab = primaryTabFor(tab, workspace?.role);
  const primaryLabel = navigation.find(([key]) => key === primaryTab)?.[1] || ({
    notifications: 'Thông báo', profile: 'Hồ sơ cá nhân', schedule: 'Lịch làm việc',
    leave: 'Yêu cầu đổi lịch', proposals: 'Đề xuất lịch', reports: 'Thống kê khám',
  })[tab] || 'Tài khoản';
  const canPracticeAsDepartmentHead = workspace?.role === 'head' && appointments.some(item =>
    item.doctor_id === doctor?.id || (item.clinical_encounters || []).some(encounter => encounter.doctor_id === doctor?.id));
  const isPersonalDoctor = workspace?.role === 'doctor';
  const openPersonalScreen = (target, day = date, filter = '', row = null) => {
    const change = () => {
      setDate(day);
      setStatusFilter('');
      setAppointmentPage(1);
      setKeyword('');
      setKeywordDraft('');
      setPersonalAppointmentFilter(target === 'appointments' ? filter : '');
      setPersonalFocusedId(row?.appointmentId || '');
      setClinicalSelection(row?.appointmentId || '');
      if (target === 'schedule') setPersonalScheduleDate(day);
      moveToTab(target);
    };
    if (!tabGuard.current?.(target, change)) change();
  };
  const openPersonalVisit = row => openPersonalScreen('clinical', row.date, '', row);
  const personalScheduleTab = isPersonalDoctor && ['schedule', 'proposals', 'leave'].includes(tab);
  const requestSchedule = useRequestSchedule({ api: departmentApi, today: today(), timeNow: clinicTime(),
    active: Boolean(isPersonalDoctor && doctor && tab === 'leave'), revision: slotsRevision, doctorId: doctor?.id });
  const selectedClinical = isPersonalDoctor ? (
    visibleAppointments.find(item => item.id === clinicalSelection)
    || visibleAppointments.find(item => personalEncounter(item, doctor?.id, date)?.status === 'in_progress')
    || visibleAppointments.find(item => personalEncounter(item, doctor?.id, date)?.status === 'waiting')
    || visibleAppointments[0]
  ) : null;
  const selectClinicalPatient = item => {
    if (busy || visit?.id === item.id) return;
    const select = () => {
      setClinicalSelection(item.id);
      const encounter = personalEncounter(item, doctor?.id, date);
      const encounterSlot = Array.isArray(encounter?.appointment_slots) ? encounter.appointment_slots[0] : encounter?.appointment_slots;
      if (encounter?.status === 'in_progress' && (encounterSlot?.slot_date || item.appointment_date) <= today()
        && item.checked_in_at && item.status === 'confirmed' && !item.clinician_absent) {
        openVisitEditor(item, encounter, 'specialist');
      }
    };
    if (visit) requestCloseVisitModal(select);
    else select();
  };
  const changeClinicalDate = value => {
    if (!value || value === date || busy) return;
    const change = () => { setPersonalFocusedId(''); setClinicalSelection(''); setAppointmentPage(1); setDate(value); };
    if (visit) requestCloseVisitModal(change);
    else change();
  };
  const openVisitEditor = (item, encounter, mode, step = 'summary') => {
    const bookingReason = (item.reason || item.patient_note || '').trim();
    const nextNote = visitDrafts.current.get(encounter.id) || (mode === 'specialist_edit' ? specialtyNoteFromEncounter(encounter) : {
      ...newNote(), chiefComplaint: bookingReason.length <= 500 ? bookingReason : '', symptoms: encounter.symptoms || '', diagnosis: encounter.provisional_diagnosis || '',
    });
    visitBaselineRef.current = JSON.stringify(nextNote);
    setVisitStep(step);
    setNote(nextNote); setVisit({ ...item, mode, encounter }); setVisitError(''); setError(''); setNotice('');
  };
  const updateVisitNote = patch => setNote(current => ({ ...current, ...patch }));
  const saveSessionDraft = () => {
    if (!visit?.encounter?.id) return;
    visitDrafts.current.set(visit.encounter.id, note);
    visitBaselineRef.current = JSON.stringify(note);
    setNotice('Đã lưu bản nháp trong phiên làm việc.');
  };
  const acceptAssignedEncounter = async (item, encounter) => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const accepted = await request(user, `/api/doctor/encounters/${encounter.id}/accept`, { method: 'POST' });
      if (tabFromPath() !== 'clinical') return;
      if (isPersonalDoctor) {
        setClinicalSelection(item.id);
        openVisitEditor(item, { ...encounter, ...accepted }, 'specialist', 'exam');
      }
      await loadWorkspace();
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  };
  const fillScheduleChange = slot => {
    setLeaveChangeSlotId(slot?.id || '');
    setScheduleProposalForm(slot ? {
      ...newScheduleProposal(), date: slot.slot_date, startTime: time(slot.start_time), endTime: time(slot.end_time), capacity: slot.capacity,
      slotId: slot.id, slotLabel: displayDate(slot.slot_date) + ' · ' + requestSlotTime(slot),
    } : newScheduleProposal());
    setScheduleProposalsError('');
  };
  const proposeSlotChange = slot => {
    fillScheduleChange(slot);
    setEditingLeaveRequestId('');
    setLeaveChangeMode(true);
    selectTab('leave');
  };
  const openRequestCalendar = (day = today()) => {
    setPersonalScheduleDate(day);
    selectTab('schedule');
  };
  const leaveDraft = savedLeaveDraft?.doctorId === doctor?.id ? savedLeaveDraft : null;
  const changeRows = scheduleProposals.filter(item => item.action === 'update').map(item => ({
    ...item, key: 'change-' + item.id, title: 'Điều chỉnh khung giờ',
    period: displayDate(item.slot_date) + ' · ' + requestSlotTime(item), labels: proposalStatuses, at: item.submitted_at,
  }));
  const leaveHistory = [
    ...leaveRequests.map(item => ({ ...item, key: `leave-${item.id}`, title: leaveTypeLabels[item.leave_type] || 'Nghỉ phép', period: requestDateRange(item.start_date, item.end_date), labels: leaveStatusLabels, at: item.created_at })),
    ...changeRows,
  ].sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  const selectedLeaveRow = leaveHistory.find(row => row.key === selectedLeaveHistoryKey);
  const isDepartmentOverview = Boolean(doctor && workspace.role === 'head' && tab === 'overview');
  const isDepartmentDirectory = Boolean(doctor && workspace.role === 'head' && tab === 'department-doctors');
  const isDepartmentSchedule = Boolean(doctor && workspace.role === 'head' && tab === 'schedule');
  const isDepartmentRequests = Boolean(doctor && workspace.role === 'head' && ['proposals', 'leave'].includes(tab));
  const isDepartmentAppointments = Boolean(doctor && workspace.role === 'head' && tab === 'appointments');
  const isDepartmentReport = Boolean(doctor && workspace.role === 'head' && tab === 'reports');
  const isDepartmentDashboard = isDepartmentOverview || isDepartmentDirectory || isDepartmentSchedule || isDepartmentRequests || isDepartmentAppointments || isDepartmentReport;
  const openDepartmentAppointments = (doctorId = '') => {
    setDepartmentAppointmentDoctor(doctorId);
    selectTab('appointments');
  };
  const openDepartmentClinical = row => {
    setDate(row.date);
    setKeyword(row.patientName || '');
    setKeywordDraft(row.patientName || '');
    setStatusFilter('');
    setAppointmentDoctorFilter('');
    setAppointmentPage(1);
    setFocusedAppointmentId(row.appointmentId);
    selectTab('clinical');
  };
  const departmentClinicalNavigation = workspace?.role === 'head' && (tab !== 'appointments' || canPracticeAsDepartmentHead) && <nav className="doctor-workspace-subnav" aria-label="Giám sát và khám theo phân công">
    {tab !== 'appointments' && <button type="button" onClick={() => openDepartmentAppointments()}>Giám sát lịch hẹn khoa</button>}
    {canPracticeAsDepartmentHead && <button type="button" className={tab === 'clinical' ? 'active' : ''}
      aria-current={tab === 'clinical' ? 'page' : undefined} onClick={() => selectTab('clinical')}>Khám theo phân công</button>}
  </nav>;
  const openDepartmentSchedule = (start, doctorId = '') => {
    setCreateDepartmentSlot(false);
    setDepartmentScheduleDate(start);
    setDepartmentScheduleDoctor(doctorId);
    selectTab('schedule');
  };
  const navigateDepartmentSchedule = next => {
    setDepartmentProposal(null);
    setCreateDepartmentSlot(false);
    selectTab(next);
  };
  const referralFields = visit?.mode === 'specialist' && <VisitReferralFields
    note={note} specialties={visit.encounter.stage >= 6 ? [] : (workspace?.specialties || []).filter(specialty =>
      specialty.id !== visit.encounter.specialty_id && !currentVisitItem?.visitedSpecialtyIds?.includes(specialty.id))}
    slots={referralSlots} loading={referralSlotsLoading} error={referralSlotsError}
    date={referralDate} minDate={today()} maxDate={addDays(today(), 180)}
    onChange={patch => { setVisitError(''); updateVisitNote(patch); }}
    onReload={() => setReferralSlotsRevision(value => value + 1)} Icon={WorkspaceIcon} />;
  return <div className={`doctor-page${isDepartmentDashboard ? ' is-head-dashboard' : ''}${isPersonalDoctor ? ' is-personal-workspace' : ''}`}>
    <div className="doctor-layout">
      <aside className="doctor-sidebar" aria-label={workspace?.role === 'head' ? 'Điều hướng Trưởng khoa' : 'Điều hướng Bác sĩ'}>
        <a href="/danh-cho-bac-si/tong-quan" className="doctor-sidebar-brand" aria-label="MidHealth - về trang tổng quan"><strong className="doctor-logo"><MidHealthBrandMark />Mid<span>Health</span></strong><small>{workspace?.role === 'head' ? 'DEPARTMENT HEAD WORKSPACE' : 'DOCTOR WORKSPACE'}</small></a>
        <nav className="doctor-primary-nav" aria-label="Chức năng chính">{navigationGroups.map(group => <section className="doctor-nav-group" key={group.label} aria-label={group.label}>
          <span className="doctor-sidebar-caption">{group.label}</span>
          {group.items.map(([key, label, icon]) => <button key={key} type="button" className={primaryTab === key ? 'active' : ''} aria-current={primaryTab === key ? 'page' : undefined} onClick={() => { setAccountMenuOpen(false); if (tab === key) return; if (isPersonalDoctor) openPersonalScreen(key, today()); else selectTab(key); }}><WorkspaceIcon name={icon} /><span>{label}</span></button>)}
        </section>)}</nav>
        <div className="doctor-sidebar-role"><span className="doctor-sidebar-role-avatar">{doctorAvatarUrl ? <img src={doctorAvatarUrl} alt="" /> : workspace?.role === 'head' ? 'TK' : 'BS'}</span><div><strong>{doctor?.full_name || 'Đang tải hồ sơ'}</strong><small>{workspace?.role === 'head' ? 'Trưởng khoa' : 'Bác sĩ'}</small></div></div>
      </aside>
      <main className="doctor-main" aria-busy={workspaceLoading}>
        <header className="doctor-header"><div className="doctor-breadcrumb"><MidHealthBrandMark /><span>MidHealth</span><b aria-hidden="true">/</b>{(isDepartmentDashboard || isPersonalDoctor) && <><span className="head-dashboard-breadcrumb-role">{isPersonalDoctor ? 'Bác sĩ' : 'Trưởng khoa'}</span><b className="head-dashboard-breadcrumb-role" aria-hidden="true">/</b></>}<strong>{primaryLabel}</strong></div><div className="doctor-header-actions">
          <button type="button" className="doctor-header-icon-button" aria-label={`Thông báo${doctorNotifications.unreadCount ? `, ${doctorNotifications.unreadCount} chưa đọc` : ''}`} onClick={() => { setAccountMenuOpen(false); selectTab('notifications'); }}><WorkspaceIcon name="bell" />{doctorNotifications.unreadCount > 0 && <span className="doctor-header-notification-dot">{doctorNotifications.unreadCount > 99 ? '99+' : doctorNotifications.unreadCount}</span>}</button>
          <div className="doctor-account-menu"><button type="button" className="doctor-account-trigger" aria-haspopup="menu" aria-expanded={accountMenuOpen} onClick={() => setAccountMenuOpen(value => !value)}><span className="doctor-account-avatar">{doctorAvatarUrl ? <img src={doctorAvatarUrl} alt="" /> : (doctor?.full_name || user.email || 'MH').trim().split(/\s+/).slice(-1)[0].slice(0, 1).toLocaleUpperCase('vi')}</span><span className="doctor-account-copy"><strong>{doctor?.full_name || user.email}</strong><small>{workspace?.role === 'head' ? 'Trưởng khoa' : 'Bác sĩ'}</small></span><span className="doctor-account-chevron" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="m6 9 6 6 6-6" /></svg></span></button>{accountMenuOpen && <div className="doctor-account-popover" role="menu"><button type="button" role="menuitem" aria-current={tab === 'profile' ? 'page' : undefined} onClick={() => { setAccountMenuOpen(false); setError(''); setNotice(''); selectTab('profile'); }}><WorkspaceIcon name="profile" />Hồ sơ cá nhân</button>{canPracticeAsDepartmentHead && <button type="button" role="menuitem" onClick={() => { setAccountMenuOpen(false); setStatusFilter(''); selectTab('clinical'); }}>Chuyển sang công việc bác sĩ</button>}<button type="button" role="menuitem" onClick={onLogout}><WorkspaceIcon name="logout" />Đăng xuất</button></div>}</div>
        </div></header>
        <div className="doctor-main-content">
        {error && workspace && <p role="alert" className="doctor-error">{error} <button type="button" onClick={loadWorkspace}>Thử lại</button></p>}
        {notice && <p role="status" className="doctor-notice">{notice}</p>}
        {workspaceLoading && !workspace && <section className="doctor-workspace-loading" role="status" aria-live="polite"><span className="doctor-loading-spinner" aria-hidden="true" /><div><h1>Đang tải khu vực làm việc</h1><p>Đang xác thực tài khoản và tải lịch khám, chuyên khoa.</p></div><div className="doctor-loading-skeleton" aria-hidden="true"><i /><i /><i /></div></section>}
        {error && !workspace && !workspaceLoading && <section className="doctor-workspace-load-error" role="alert"><span className="doctor-load-error-icon" aria-hidden="true">!</span><div><h1>Chưa tải được khu vực làm việc</h1><p>{error}</p><button type="button" onClick={loadWorkspace}>Thử tải lại</button></div></section>}
        {personalScheduleTab && <PersonalScheduleHeader tab={tab} onNavigate={next => {
          if (next !== tab) setNotice('');
          selectTab(next);
        }} Icon={WorkspaceIcon} />}
        {tab === 'clinical' && departmentClinicalNavigation}
        {doctor && tab === 'notifications' && <>
          <WorkspacePageHeader eyebrow="CẬP NHẬT CÔNG VIỆC" title="Thông báo" description="Thông báo mới về lượt khám được phân công, kết quả chuyên khoa và công việc trong khoa."
            actions={<><button type="button" onClick={() => loadDoctorNotifications()} disabled={notificationsLoading}>{notificationsLoading ? 'Đang tải…' : 'Làm mới'}</button>{doctorNotifications.unreadCount > 0 && <button type="button" className="secondary" onClick={markAllDoctorNotificationsRead}>Đánh dấu tất cả đã đọc</button>}</>}
          />
          {notificationsError && <p role="alert" className="doctor-error">{notificationsError} <button type="button" onClick={() => loadDoctorNotifications()}>Thử lại</button></p>}
          {notificationsLoading && !doctorNotifications.notifications.length && <p role="status">Đang tải thông báo…</p>}
          {!notificationsLoading && !doctorNotifications.notifications.length && !notificationsError && <section className="doctor-notification-empty"><span aria-hidden="true">✓</span><h2>Bạn đã xem hết thông báo</h2><p>Khi có lượt khám hoặc công việc mới, thông báo sẽ xuất hiện tại đây.</p></section>}
          <div className="doctor-notification-list">{doctorNotifications.notifications.map(notification => {
            const appointment = Array.isArray(notification.appointments) ? notification.appointments[0] : notification.appointments;
            const isTask = Boolean(notification.task_id);
            const isSchedule = ['doctor_schedule_requested', 'doctor_schedule_reviewed'].includes(notification.event_type);
            const typeLabel = notification.event_type === 'encounter_assigned'
              ? notification.metadata?.referredSlotId ? 'Lượt chuyển đến' : 'Lượt khám mới'
              : notification.event_type === 'specialty_result_ready' ? 'Kết quả chuyên khoa'
                : notification.event_type === 'department_task_assigned' ? 'Bàn giao công việc'
                  : notification.event_type === 'department_task_updated' ? 'Cập nhật công việc' : 'Thông báo';
            return <article key={notification.id} className={`doctor-notification-card${notification.read_at ? '' : ' unread'}`}>
              <div className="doctor-notification-copy"><div className="doctor-notification-meta"><span>{typeLabel}</span><time dateTime={notification.created_at}>{displayDateTime(notification.created_at)}</time>{!notification.read_at && <b>Mới</b>}</div><h2>{notification.title}</h2><p>{notification.message}</p>{appointment?.patient_name && <small>{appointment.patient_name}{(notification.metadata?.referralDate || appointment.appointment_date) ? ` · ${displayDate(notification.metadata?.referralDate || appointment.appointment_date)}` : ''}</small>}</div>
              <button type="button" onClick={() => openDoctorNotification(notification)}>{isTask ? 'Mở bàn giao công việc' : isSchedule ? 'Xem đề xuất lịch' : 'Mở lịch khám'}</button>
            </article>;
          })}</div>
          {doctorNotifications.notifications.length > 0 && <>
            <p className="doctor-notification-retention">Đang hiển thị {doctorNotifications.notifications.length}/{doctorNotifications.pagination?.total || doctorNotifications.notifications.length} thông báo. Trạng thái đã đọc được lưu trên tài khoản của bạn.</p>
            {doctorNotifications.pagination?.hasMore && <button type="button" className="doctor-history-load-more" disabled={notificationsLoading} onClick={() => loadDoctorNotifications(false, { page: (doctorNotifications.pagination?.page || 1) + 1, append: true })}>{notificationsLoading ? 'Đang tải thông báo…' : 'Xem thêm thông báo'}</button>}
          </>}
        </>}
        {isDepartmentOverview && <DepartmentOverview
          key={doctor.id}
          specialtyName={doctor.specialty_name}
          currentWeek={weekStart}
          loadOverview={loadDepartmentOverview}
          Icon={WorkspaceIcon}
          onNavigate={navigateDepartmentSchedule}
          onOpenAppointments={() => openDepartmentAppointments()}
          onOpenSchedule={openDepartmentSchedule}
          onOpenReport={(day = today()) => {
            setDepartmentReportRange({ from: day, to: day });
            selectTab('reports');
          }}
        />}
        {doctor && isPersonalDoctor && tab === 'overview' && <PersonalDoctorHome date={date} today={today()}
          notifications={doctorNotifications.notifications} onDateChange={setDate} onNavigate={openPersonalScreen}
          onOpenVisit={openPersonalVisit} api={departmentApi} Icon={WorkspaceIcon} />}
        {doctor && isPersonalDoctor && tab === 'appointments' && <PersonalDoctorAppointments date={date} today={today()}
          initialFilter={personalAppointmentFilter} api={departmentApi} Icon={WorkspaceIcon} onDateChange={setDate}
          onOpenVisit={openPersonalVisit} onOpenPatient={row => openPersonalScreen('patients', row.date, '', row)} />}
        {isDepartmentAppointments && <DepartmentAppointments
          key={doctor.id}
          specialtyName={doctor.specialty_name}
          initialDate={today()}
          initialDoctorId={departmentAppointmentDoctor}
          api={departmentApi}
          onOpenClinical={openDepartmentClinical}
          onCoordinate={() => navigateDepartmentSchedule('leave')}
          navigation={departmentClinicalNavigation}
          Icon={WorkspaceIcon}
        />}
        {doctor && tab === 'clinical' && <section className={isPersonalDoctor ? 'personal-screen personal-exam-page' : undefined}>
          {isPersonalDoctor ? <PersonalClinicalHeader date={date} today={today()} onDateChange={changeClinicalDate}
            onRefresh={loadWorkspace} loading={workspaceLoading} Icon={WorkspaceIcon} /> : <>
          <WorkspacePageHeader eyebrow="TIẾP NHẬN & KHÁM BỆNH" title="Lượt khám được phân công"
            description="Mở lượt khám đã tiếp nhận để ghi triệu chứng, khám theo chuyên khoa và lưu kết luận."
            actions={isPersonalDoctor && personalFocusedId ? <button type="button" onClick={() => setPersonalFocusedId('')}>Xem tất cả lượt trong ngày</button> : undefined} />
          <div className="doctor-toolbar doctor-appointment-toolbar"><label>Ngày khám<input type="date" value={date} onChange={event => { setPersonalFocusedId(''); setAppointmentPage(1); setDate(event.target.value); }} /></label><label>Tìm bệnh nhân<input type="search" placeholder="Tên hoặc số điện thoại" value={keywordDraft} onChange={event => { setPersonalFocusedId(''); setKeywordDraft(event.target.value); }} /></label>{workspace?.role === 'head' && <label>Bác sĩ<select value={appointmentDoctorFilter} onChange={event => { setAppointmentPage(1); setAppointmentDoctorFilter(event.target.value); }}><option value="">Tất cả bác sĩ trong khoa</option>{departmentDoctors.map(member => <option key={member.id} value={member.id}>{member.full_name}</option>)}</select></label>}<label>Trạng thái<select value={statusFilter} onChange={event => { setPersonalFocusedId(''); setAppointmentPage(1); setStatusFilter(event.target.value); }}><option value="">Tất cả</option>{Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><button type="button" onClick={loadWorkspace}>Làm mới</button></div>
          </>}
          {workspaceLoading && <p role="status" className={isPersonalDoctor ? 'mh-visually-hidden' : 'doctor-refresh-status'} aria-live="polite">Đang cập nhật lượt khám…</p>}
          <div className={isPersonalDoctor ? 'personal-exam-layout' : undefined}>
            {isPersonalDoctor && <PersonalClinicalQueue items={visibleAppointments} selected={visit?.id || selectedClinical?.id}
              doctorId={doctor.id} date={date} search={keywordDraft} onSearch={value => { setPersonalFocusedId(''); setKeywordDraft(value); }}
              onSelect={selectClinicalPatient} Icon={WorkspaceIcon} />}
            <div className={isPersonalDoctor ? 'personal-exam-center' : undefined}>
            {isPersonalDoctor && <div ref={setClinicalOutlet} hidden={!visit} />}
            {isPersonalDoctor && !selectedClinical && !visit && <PersonalVisitPlaceholder loading={workspaceLoading}
              filtered={Boolean(keyword)} onOpenAppointments={() => openPersonalScreen('appointments')} Icon={WorkspaceIcon} />}
            <div className="doctor-workspace-list" hidden={isPersonalDoctor && Boolean(visit)}>
            {(isPersonalDoctor ? (selectedClinical ? [selectedClinical] : []) : visibleAppointments).map(item => {
            const clinicalNote = Array.isArray(item.appointment_clinical_notes) ? item.appointment_clinical_notes[0] : item.appointment_clinical_notes;
            const encounters = item.clinical_encounters || [];
            const humanAddenda = (item.clinical_note_addenda || []).filter(entry => !String(entry.content || '').startsWith('Kết quả khám chuyên khoa ['));
            const ownEncounter = personalEncounter(item, doctor.id, isPersonalDoctor ? date : undefined);
            const ownEncounterSlotValue = ownEncounter?.appointment_slots;
            const ownEncounterSlot = Array.isArray(ownEncounterSlotValue) ? ownEncounterSlotValue[0] : ownEncounterSlotValue;
            const ownEncounterDate = ownEncounterSlot?.slot_date || item.appointment_date;
            const transferEncounter = encounters.find(encounter => {
              const slots = encounter.appointment_slots;
              const referralSlot = Array.isArray(slots) ? slots[0] : slots;
              return encounter.referred_slot_id && referralSlot && (!date || referralSlot.slot_date === date);
            }) || encounters.find(encounter => encounter.referred_slot_id && encounter.appointment_slots);
            const transferSlotValue = transferEncounter?.appointment_slots;
            const transferSlot = Array.isArray(transferSlotValue) ? transferSlotValue[0] : transferSlotValue;
            const workflowEncounter = workspace.role === 'head'
              ? encounters.find(encounter => encounter.status === 'in_progress') || encounters.find(encounter => encounter.status === 'waiting') || encounters.find(encounter => encounter.status === 'completed')
              : ownEncounter;
            const pendingInvestigations = encounters.flatMap(encounter => (encounter.specialtyResult?.details?.investigations || [])
              .filter(investigation => investigation.status !== 'result_reviewed' && investigation.status !== 'cancelled')
              .map(investigation => ({ ...investigation, specialty: workspace.specialties?.find(specialty => specialty.id === encounter.specialty_id)?.name || 'chuyên khoa' })));
            const incompleteSpecialtyDetails = item.closureProgress?.missingResults ?? encounters.filter(encounter => encounter.status === 'completed' && !encounter.specialtyResult?.details).length;
            const allSpecialtyEncountersCompleted = item.closureProgress?.allEncountersCompleted ?? (encounters.length > 0 && encounters.every(encounter => encounter.status === 'completed'));
            const pendingInvestigationCount = item.closureProgress?.pendingInvestigations ?? pendingInvestigations.length;
            const orderValue = item.doctor_prescription_orders;
            const order = Array.isArray(orderValue) ? orderValue[0] : orderValue;
            const prescriptionStatus = order?.prescription_status || (item.prescription_items?.length ? 'prescribed' : 'pending');
            const prescriptionResolved = ['prescribed', 'not_indicated'].includes(prescriptionStatus);
            const appointmentDoctorValue = item.doctors;
            const appointmentDoctor = Array.isArray(appointmentDoctorValue) ? appointmentDoctorValue[0] : appointmentDoctorValue;
            const ownsFinalSpecialty = item.specialty_id === doctor.specialty_id;
            const canManageClosure = ownsFinalSpecialty && (workspace.role === 'head' || (item.doctor_id === doctor.id && ownEncounter?.status === 'completed'));
            const closureReady = canManageClosure && item.checked_in_at && item.status === 'confirmed'
              && allSpecialtyEncountersCompleted && incompleteSpecialtyDetails === 0 && pendingInvestigationCount === 0;
            const canFinalize = closureReady && prescriptionResolved;
            const canRecordNoPrescription = closureReady && workspace.prescriptionSchemaReady
              && (workspace.role === 'head' ? prescriptionStatus !== 'not_indicated'
                : !prescriptionResolved && (!order || order.created_by === workspace.accountId));
            const canPrescribeHere = isPersonalDoctor && canWritePersonalPrescription(item, ownEncounter, workspace);
            const canOpenEditor = ownEncounterDate <= today() && item.checked_in_at && item.status === 'confirmed'
              && ownEncounter?.status === 'in_progress' && !item.clinician_absent;
            const canAccept = ownEncounterDate === today() && item.checked_in_at && item.status === 'confirmed'
              && ownEncounter?.status === 'waiting' && !item.clinician_absent
              && (!ownEncounter.referred_slot_id || ownEncounterDate === item.appointment_date || ownEncounter.referral_checked_in_at);
            const acceptAction = canAccept && <button className="doctor-primary-action" type="button" disabled={busy}
              onClick={() => acceptAssignedEncounter(item, ownEncounter)}><WorkspaceIcon name="stethoscope" />
              {workspace.role === 'head' && ownEncounter.stage === 1 ? 'Tiếp nhận ban đầu và phân luồng'
                : ownEncounter.referred_slot_id ? 'Tiếp nhận lượt chuyển đến' : 'Xác nhận tiếp nhận vào khám'}
            </button>;
            const resumeAction = canOpenEditor && <button className="doctor-primary-action" type="button" disabled={busy}
              onClick={() => openVisitEditor(item, ownEncounter, 'specialist', 'exam')}><WorkspaceIcon name="stethoscope" />Tiếp tục khám</button>;
            return <article id={`doctor-appointment-${item.id}`} key={item.id} className={`doctor-workspace-card doctor-appointment-card${focusedAppointmentId === item.id ? ' is-notification-target' : ''}${transferEncounter ? ' has-incoming-transfer' : ''}`}>
              {isPersonalDoctor ? !visit && <PersonalVisitOverview item={item} encounter={ownEncounter}
                note={ownEncounter?.specialtyResult?.details || {}} acceptAction={acceptAction} resumeAction={resumeAction}
                onOpen={canOpenEditor && !busy ? step => openVisitEditor(item, ownEncounter, 'specialist', step) : undefined} Icon={WorkspaceIcon} /> : <>
                <div><strong>{item.patient_name}</strong><small>Bác sĩ: {appointmentDoctor?.full_name || 'Chưa phân công'}</small><small>{item.queue_tickets?.[0]?.appointment_code || 'Chưa có mã phiếu'} · {displayDate(item.appointment_date)} · {item.appointment_time_text || 'Chưa có giờ'}</small>{transferSlot && <small>Lượt chuyển đến: {displayDate(transferSlot.slot_date)} · {time(transferSlot.start_time)}–{time(transferSlot.end_time)}</small>}<small>{item.patient_phone ? <a href={`tel:${item.patient_phone.replace(/[^+\d]/g, '')}`}>{item.patient_phone}</a> : 'Chưa có số điện thoại'}</small></div>
                <div className="doctor-appointment-status"><small>Trạng thái lịch hẹn</small><span className="doctor-card-state">{statusLabels[item.status] || item.status}</span><small>{item.checked_in_at ? 'Đã tiếp nhận' : 'Chưa tiếp nhận'}{item.delay_minutes > 0 ? ` · Trễ ${item.delay_minutes} phút` : ''}{item.clinician_absent ? ' · Bác sĩ vắng' : ''}</small></div>
              </>}
              {transferEncounter && <div className="doctor-incoming-referral" role="status"><strong>Lượt chuyển đến{workspace.specialties?.find(specialty => specialty.id === transferEncounter.specialty_id)?.name ? ` · Khoa ${workspace.specialties.find(specialty => specialty.id === transferEncounter.specialty_id).name}` : ''}</strong><p>Đến ngày {displayDate(transferSlot?.slot_date || item.appointment_date)}{transferSlot?.start_time ? `, ${time(transferSlot.start_time)}–${time(transferSlot.end_time)}` : ''}. {transferSlot?.slot_date > item.appointment_date ? 'Người bệnh dùng mã phiếu gốc tại quầy để xác minh và check-in riêng lượt chuyển đến; sau đó nhấn “Tiếp nhận lượt chuyển đến”.' : 'Sau khi lịch gốc được quầy check-in, nhấn “Tiếp nhận lượt chuyển đến” để bắt đầu.'}</p></div>}
              <>
                {!isPersonalDoctor && <><UrgentHandoff encounter={ownEncounter} Icon={WorkspaceIcon} />{acceptAction}{resumeAction}</>}
                <AppointmentWorkflow item={item} encounter={workflowEncounter} investigations={pendingInvestigations}
                  isHead={workspace.role === 'head'} compact={isPersonalDoctor} />
                {(item.checked_in_at || item.status === 'completed') && <PatientProfileDetails item={item} />}
                {(item.checked_in_at || item.status === 'completed') && <PreviousClinicalVisits visits={item.previousClinicalVisits} hasMoreVisits={item.previousClinicalVisitsHasMore} appointmentId={item.id} user={user} />}
                {ownEncounter?.referred_slot_id && ownEncounterDate === today() && ownEncounterDate > item.appointment_date && !ownEncounter.referral_checked_in_at && <p className="doctor-prescription-hint" role="status">Chờ quầy xác minh và check-in lượt chuyển đến bằng mã phiếu gốc.</p>}
                {canManageClosure && allSpecialtyEncountersCompleted && incompleteSpecialtyDetails > 0 && <p className="doctor-error" role="status">Còn {incompleteSpecialtyDetails} lượt chuyên khoa thiếu chi tiết kết quả.</p>}
                {canManageClosure && allSpecialtyEncountersCompleted && pendingInvestigationCount > 0 && <p className="doctor-error" role="status">Còn {pendingInvestigationCount} chỉ định chờ kết quả hoặc bác sĩ xác nhận đã xem kết quả.</p>}
                {isPersonalDoctor && item.status === 'confirmed' && ownEncounter?.status === 'completed'
                  && ownEncounter.specialtyResult?.details?.investigations?.some(row => row.status === 'pending')
                  && <button type="button" disabled={busy} onClick={() => openVisitEditor(item, ownEncounter, 'specialist_edit', 'treatment')}>Cập nhật kết quả cận lâm sàng</button>}
                {!workspace.prescriptionSchemaReady && item.checked_in_at && <p className="doctor-error" role="alert">Database chưa có bảng/quyết định đơn thuốc mới. Hãy áp dụng supabase/schema.sql để dùng đầy đủ quy trình kê đơn và kết thúc lượt khám.</p>}
                {closureReady && workspace.prescriptionSchemaReady && (!prescriptionResolved || canRecordNoPrescription) && <div className="doctor-prescription-hint">
                  {!prescriptionResolved && <p>Ghi nhận quyết định đơn thuốc để hoàn tất lượt khám.</p>}
                  {workspace.role === 'head' && !prescriptionResolved && <button type="button" disabled={busy} onClick={() => openPrescription(item)}>Kê đơn trong lượt khám</button>}
                  {canRecordNoPrescription && <button type="button" className="secondary" disabled={busy} onClick={() => openNoPrescription(item)}>Xác nhận không kê thuốc</button>}
                </div>}
                {isPersonalDoctor && ownEncounter?.status === 'completed' && <VisitPrescription item={item} Icon={WorkspaceIcon}
                  canPrescribe={canPrescribeHere} onPrescribe={() => openPrescription(item)} />}
                {isPersonalDoctor && ownEncounter?.status === 'completed' && ownEncounter.specialtyResult?.details && <details className="doctor-visit-detail">
                  <summary>Tổng kết lượt khám chuyên khoa</summary>
                  <div className="personal-visit-saved-result"><SavedDiagnosticDetails value={ownEncounter.specialtyResult.details.diagnosticDetails} /></div>
                </details>}
                {canManageClosure && item.checked_in_at && item.status === 'confirmed' && !allSpecialtyEncountersCompleted && <p className="doctor-prescription-hint" role="status">Hoàn tất các lượt khám chuyên khoa trước khi kết luận.</p>}
                {transferEncounter && !canManageClosure && <p className="doctor-prescription-hint">Kết quả của lượt chuyển đến được chuyển về bác sĩ phụ trách hồ sơ gốc.</p>}
                {canFinalize && <button className="doctor-primary-action" type="button" onClick={() => {
                  const saved = isPersonalDoctor ? ownEncounter?.specialtyResult?.details : null;
                  setNote({ ...newNote(), summary: saved?.assessment || '', diagnosis: saved?.diagnosticDetails?.diagnosisText || saved?.diagnosis || '', carePlan: saved?.carePlan || '', followUp: saved?.followUp || '' });
                  setVisit({ ...item, mode: 'final' }); setVisitError(''); setError('');
                }}>Kết luận lượt khám</button>}
                {encounters.length > 0 && <details className="doctor-visit-detail"><summary>Kết quả các khoa ({encounters.filter(encounter => encounter.status === 'completed').length}/{encounters.length})</summary>{encounters.map(encounter => { const referralSlot = Array.isArray(encounter.appointment_slots) ? encounter.appointment_slots[0] : encounter.appointment_slots; const assignedDoctor = Array.isArray(encounter.doctors) ? encounter.doctors[0] : encounter.doctors; const specialtyName = workspace.specialties?.find(specialty => specialty.id === encounter.specialty_id)?.name || ''; const result = encounter.specialtyResult?.details; const progress = workflowProgress(specialtyName, result?.workflowChecklist || {}); return <div className="doctor-specialty-result-entry" key={encounter.id}><p><strong>Khoa {specialtyName}</strong>{assignedDoctor?.full_name ? ` · ${assignedDoctor.full_name}` : ''}{referralSlot ? ` · ${displayDate(referralSlot.slot_date)} ${time(referralSlot.start_time)}–${time(referralSlot.end_time)}` : ''}</p>{encounter.status === 'completed' ? <><p><strong>Lý do khám:</strong> {result?.chiefComplaint || 'Chưa ghi nhận'} · <strong>Chẩn đoán:</strong> {encounter.provisional_diagnosis}</p><SavedDiagnosticDetails value={result?.diagnosticDetails} />{result?.examination && <p><strong>Khám:</strong> {result.examination}</p>}{result?.investigations?.length > 0 && <ul><strong>Chỉ định cận lâm sàng:</strong>{result.investigations.map((investigation, index) => <li key={`${encounter.id}-investigation-${index}`}>{investigation.name} · {investigation.indication} · {investigation.status === 'pending' ? 'Chờ kết quả' : investigation.status === 'cancelled' ? 'Đã hủy/không thực hiện' : `Đã xem kết quả: ${investigation.result}`}</li>)}</ul>}<p><strong>Tiến độ quy trình:</strong> {progress.done}/{progress.total} bước đã xác nhận{progress.next ? ` · Bước tiếp theo: ${progress.next.label}` : ' · Đã xác nhận đủ các bước'}</p><details><summary>Xem trạng thái từng bước</summary><ol>{getSpecialtyWorkflow(specialtyName).map(step => <li key={step.id}>{step.label}: {result?.workflowChecklist?.[step.id] === 'done' ? 'Đã thực hiện' : result?.workflowChecklist?.[step.id] === 'not_applicable' ? 'Không chỉ định cho ca này' : 'Chưa xác nhận'}</li>)}</ol></details>{encounter.specialtyResultHistory?.length > 1 && <small>Đã chỉnh sửa {encounter.specialtyResultHistory.length - 1} lần · cập nhật gần nhất {displayDateTime(encounter.specialtyResult?.createdAt)}</small>}{encounter.doctor_id === doctor.id && <button type="button" onClick={() => openVisitEditor(item, encounter, 'specialist_edit')}>{result ? 'Chỉnh sửa kết quả khám' : 'Bổ sung chi tiết kết quả khám'}</button>}</> : <p>Đang chờ khám · các bước trong phiếu chưa được xác nhận.</p>}</div>; })}</details>}
                {item.status === 'completed' && clinicalNote && <details className="doctor-visit-detail"><summary>Xem kết quả đã lưu</summary><p><strong>Tóm tắt:</strong> {clinicalNote.summary}</p><p><strong>Kết luận:</strong> {clinicalNote.diagnosis}</p><p><strong>Hướng dẫn:</strong> {clinicalNote.care_plan}</p>{clinicalNote.follow_up_date && <p><strong>Ngày tái khám dự kiến:</strong> {displayDate(clinicalNote.follow_up_date)}</p>}{clinicalNote.follow_up_purpose && <p><strong>Mục đích tái khám:</strong> {clinicalNote.follow_up_purpose}</p>}{clinicalNote.follow_up_instructions && <p><strong>Hướng dẫn tái khám:</strong> {clinicalNote.follow_up_instructions}</p>}{clinicalNote.follow_up && <p><strong>Dấu hiệu/lưu ý khi cần quay lại:</strong> {clinicalNote.follow_up}</p>}{prescriptionStatus === 'prescribed' && <small>Đơn thuốc đã được lưu trong lượt khám này.</small>}{prescriptionStatus === 'not_indicated' && <small>Lý do không kê thuốc: {order?.decision_note}</small>}{!prescriptionResolved && <small className="doctor-prescription-hint">Chưa ghi nhận đầy đủ quyết định đơn thuốc.</small>}</details>}
                {humanAddenda.length > 0 && <details className="doctor-visit-detail"><summary>Ghi chú bổ sung ({humanAddenda.length})</summary>{humanAddenda.map(addendum => <p key={addendum.id}><strong>{addendum.author_name} · {displayDateTime(addendum.created_at)}:</strong> {addendum.content}</p>)}</details>}
                {workspace?.role === 'head' && item.status === 'completed' && clinicalNote && <button type="button" onClick={() => { setAddendumVisit(item); setAddendumText(''); setAddendumError(''); }}>Bổ sung hồ sơ</button>}
              </>
            </article>;
          })}{!isPersonalDoctor && !visibleAppointments.length && <EmptyState title={filteredAppointments.length ? 'Chưa có người bệnh đã tiếp nhận theo bộ lọc này' : 'Chưa có người bệnh đã tiếp nhận trong ngày'} description="Hồ sơ y tế mở sau khi quầy tiếp nhận xác nhận check-in." action={<button type="button" className="secondary" onClick={() => selectTab('appointments')}>Mở lịch khám</button>} />}</div>
            </div>
            {isPersonalDoctor && <PersonalClinicalContext item={currentVisitItem || selectedClinical}
              encounter={savedVisitEncounter || visit?.encounter || (selectedClinical ? personalEncounter(selectedClinical, doctor.id, date) : null)}
              specialtyName={doctor.specialty_name} Icon={WorkspaceIcon} />}
          </div>
          {workspace?.pagination && (workspace.pagination.total > workspace.pagination.pageSize || workspace.pagination.extraCount > 0 || workspace.pagination.page > 1) && <div className="doctor-pagination"><span>Trang {workspace.pagination.page} · {workspace.pagination.total} lịch theo bộ lọc{workspace.pagination.page === 1 && workspace.pagination.extraCount > 0 ? ` · ${workspace.pagination.extraCount} lượt chuyển đến đang chờ` : ''}</span><div><button type="button" disabled={workspaceLoading || appointmentPage <= 1 || Boolean(visit)} onClick={() => setAppointmentPage(value => Math.max(1, value - 1))}>Trang trước</button><button type="button" disabled={workspaceLoading || !workspace.pagination.hasMore || Boolean(visit)} onClick={() => setAppointmentPage(value => value + 1)}>Trang sau</button></div></div>}
        </section>}
        {doctor && isPersonalDoctor && tab === 'patients' && <PersonalPatientRecords key={doctor.id} api={departmentApi}
          focusedAppointmentId={personalFocusedId} onOpenVisit={openPersonalVisit} Icon={WorkspaceIcon} />}
        {isDepartmentDirectory && <DepartmentDirectory
          key={doctor.id}
          specialtyName={doctor.specialty_name}
          loadDirectory={loadDepartmentDirectory}
          Icon={WorkspaceIcon}
          onOpenSchedule={openDepartmentSchedule}
          onOpenAppointments={openDepartmentAppointments}
        />}
        {isDepartmentRequests && <DepartmentRequests
          key={`${doctor.id}:${tab}:${departmentProposal?.id || ''}`}
          tab={tab}
          api={departmentApi}
          headId={doctor.id}
          today={today()}
          clinicTime={clinicTime}
          onNavigate={navigateDepartmentSchedule}
          onCreate={start => { openDepartmentSchedule(start); setCreateDepartmentSlot(true); }}
          onChanged={requestReviewed}
          initialProposalId={departmentProposal?.id}
          initialDate={tab === 'proposals' ? departmentProposal?.date : undefined}
          Icon={WorkspaceIcon}
        />}
        {isPersonalDoctor && doctor && tab === 'proposals' && <PersonalScheduleProposals
          key={doctor.id + ':' + selectedProposalId} api={departmentApi} today={today()} timeNow={clinicTime()} doctorId={doctor.id} clinicName={clinic.name}
          specialtyName={doctor.specialty_name || '—'} onSaved={() => loadDoctorNotifications(true)}
          initialId={selectedProposalId} Icon={WorkspaceIcon} />}
        {isPersonalDoctor && doctor && tab === 'leave' && <div className="personal-screen personal-request-layout">
          <div className="personal-request-main">
            <form ref={leaveFormRef} className="personal-panel personal-request-form" onSubmit={leaveChangeMode ? submitScheduleChange : submitLeaveRequest}>
              <header><h2><WorkspaceIcon name="clinical" />{editingLeaveRequestId ? 'Chỉnh sửa yêu cầu nghỉ' : 'Tạo yêu cầu thay đổi & nghỉ'}</h2>
                {editingLeaveRequestId && <button type="button" className="personal-request-link" disabled={Boolean(leaveBusyId)}
                  onClick={() => { setEditingLeaveRequestId(''); setLeaveForm(newLeaveRequest()); setLeaveError(''); }}>Hủy chỉnh sửa</button>}
              </header>
              <p className="personal-request-info"><WorkspaceIcon name="info" />Trưởng khoa xem xét yêu cầu. Bạn có thể theo dõi kết quả và phản hồi trong lịch sử.</p>
              {(leaveError || scheduleProposalsError) && <p role="alert" className="doctor-error">{leaveError || scheduleProposalsError}</p>}
              <fieldset className="personal-request-fields personal-leave-fields" disabled={Boolean(leaveBusyId) || scheduleProposalBusy}>
                <FormField label="Loại yêu cầu" htmlFor="leave-type" required>
                  <select id="leave-type" value={leaveChangeMode ? 'change' : leaveForm.leaveType} onChange={event => {
                    const type = event.target.value;
                    setLeaveChangeMode(type === 'change');
                    if (type !== 'change') setLeaveForm(current => ({ ...current, leaveType: type }));
                    setLeaveError('');
                  }}>
                    {Object.entries(leaveTypeLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                    {!editingLeaveRequestId && <option value="change">Điều chỉnh khung giờ</option>}
                  </select>
                </FormField>
                {leaveChangeMode ? <>
                  <FormField label="Khung giờ cần điều chỉnh" htmlFor="leave-change-slot" className="personal-request-full" required>
                    <RequestSlotField id="leave-change-slot" schedule={requestSchedule} value={leaveChangeSlotId}
                      fallbackLabel={scheduleProposalForm.slotLabel} onCalendar={() => openRequestCalendar()} onChange={fillScheduleChange} />
                  </FormField>
                  {scheduleProposalForm.slotId && <>
                    <FormField label="Ngày khám mới" htmlFor="change-date" required>
                      <RequestDateInput id="change-date" min={today()} value={scheduleProposalForm.date}
                        onChange={date => setScheduleProposalForm(current => ({ ...current, date }))} />
                    </FormField>
                    <FormField label="Sức chứa" htmlFor="change-capacity" required hint="Từ 1 đến 100 bệnh nhân">
                      <input id="change-capacity" type="number" min="1" max="100" required value={scheduleProposalForm.capacity}
                        onChange={event => setScheduleProposalForm(current => ({ ...current, capacity: event.target.value }))} />
                    </FormField>
                    <TimeField id="change-start" label="Bắt đầu" value={scheduleProposalForm.startTime}
                      onChange={startTime => setScheduleProposalForm(current => ({ ...current, startTime }))} />
                    <TimeField id="change-end" label="Kết thúc" value={scheduleProposalForm.endTime}
                      onChange={endTime => setScheduleProposalForm(current => ({ ...current, endTime }))} />
                    <FormField label="Ghi chú" htmlFor="change-note" className="personal-request-full">
                      <textarea id="change-note" rows={2} maxLength={200} value={scheduleProposalForm.note}
                        onChange={event => setScheduleProposalForm(current => ({ ...current, note: event.target.value }))} />
                    </FormField>
                  </>}
                </> : <>
                  <div className="personal-request-full personal-leave-dates">
                    <FormField label="Từ ngày" htmlFor="leave-start" required>
                      <RequestDateInput id="leave-start" min={today()} value={leaveForm.startDate} onChange={startDate => {
                        setLeaveForm(current => ({ ...current, startDate, endDate: current.endDate < startDate ? startDate : current.endDate }));
                      }} />
                    </FormField>
                    <FormField label="Đến ngày" htmlFor="leave-end" required>
                      <RequestDateInput id="leave-end" min={leaveForm.startDate || today()} value={leaveForm.endDate} onChange={endDate => setLeaveForm(current => ({ ...current, endDate }))} />
                    </FormField>
                  </div>
                  <FormField className="personal-request-full" label="Lý do nghỉ" htmlFor="leave-reason" required hint={`${leaveForm.reason.length.toLocaleString('vi-VN')}/1.000 ký tự · Tối thiểu 10 ký tự`}>
                    <textarea id="leave-reason" required minLength="10" maxLength="1000" rows="3" value={leaveForm.reason}
                      onChange={event => setLeaveForm(current => ({ ...current, reason: event.target.value }))} placeholder="Nêu lý do và thông tin cần thiết để sắp xếp lịch khám" />
                  </FormField>
                </>}
              </fieldset>
              {!leaveChangeMode && <section className={`personal-request-impact${leaveImpactError || (leaveImpactReady && leaveImpact.total > 0) ? ' has-impact' : ''}`} aria-live="polite">
                <strong>Kiểm tra lịch ảnh hưởng</strong>
                <p>{leaveImpactError ? leaveImpactError : leaveImpactReady ? leaveImpact.total
                  ? `Có ${leaveImpact.total} lịch hẹn hoặc lượt giữ chỗ cần phối hợp xử lý.`
                  : 'Không có lịch hẹn đã xác nhận hoặc lượt giữ chỗ bị ảnh hưởng.'
                  : leaveImpactLoading ? 'Đang kiểm tra lịch trong khoảng ngày đã chọn…' : 'Chọn khoảng ngày nghỉ để kiểm tra lịch liên quan.'}</p>
                {leaveImpactReady && leaveImpact.total > 0 && <ul>
                  {(leaveImpact.appointments || []).map((item, index) => <li key={`appointment-${item.id}-${index}`}>Lịch hẹn · {displayDate(item.date)} · {item.time || 'Chưa có giờ'} · {statusLabels[item.status] || item.status}</li>)}
                  {(leaveImpact.referrals || []).map((item, index) => <li key={`referral-${item.id}-${index}`}>{item.kind === 'referral' ? 'Lượt chuyển khoa' : 'Khung giờ giữ chỗ'} · {displayDate(item.date)} · {item.time || 'Chưa có giờ'}</li>)}
                </ul>}
                {leaveImpactError && <button type="button" className="personal-request-link" onClick={() => setLeaveImpactRevision(value => value + 1)}>Kiểm tra lại</button>}
              </section>}
              {!leaveChangeMode && leaveForm.leaveType === 'emergency' && <p className="personal-request-info"><WorkspaceIcon name="info" />Hệ thống tạm giữ chỗ trống trong thời gian nghỉ đột xuất để trưởng khoa xử lý.</p>}
              <footer className="personal-request-actions">
                {leaveChangeMode ? <button type="submit" className="personal-primary" disabled={scheduleProposalBusy || !scheduleProposalForm.slotId || !proposalDurationMinutes}>
                  {scheduleProposalBusy ? 'Đang gửi…' : scheduleProposalForm.parentProposalId ? 'Gửi lại yêu cầu điều chỉnh' : 'Gửi yêu cầu điều chỉnh'}
                </button> : <>
                  {leaveDraft && leaveDraft.form !== leaveForm && <button type="button" className="personal-request-link" disabled={Boolean(leaveBusyId)}
                    onClick={() => { setLeaveForm(leaveDraft.form); setEditingLeaveRequestId(leaveDraft.editingId); setLeaveError(''); setNotice('Đã khôi phục bản nháp yêu cầu nghỉ.'); }}>Khôi phục bản nháp</button>}
                  <button type="button" className="secondary" disabled={Boolean(leaveBusyId) || leaveDraft?.form === leaveForm}
                    onClick={() => { setSavedLeaveDraft({ doctorId: doctor.id, form: leaveForm, editingId: editingLeaveRequestId }); setNotice('Đã lưu bản nháp yêu cầu nghỉ trong phiên làm việc.'); }}><WorkspaceIcon name="clinical" />Lưu nháp</button>
                  <button type="submit" className="personal-primary" disabled={Boolean(leaveBusyId) || !leaveImpactReady || leaveImpactLoading || Boolean(leaveImpactError)}>
                    {leaveBusyId === 'create' ? 'Đang gửi…' : editingLeaveRequestId ? 'Gửi lại yêu cầu' : 'Gửi yêu cầu nghỉ'}
                  </button>
                </>}
              </footer>
            </form>
            <RequestHistory Icon={WorkspaceIcon} title="Lịch sử yêu cầu gần đây" rows={leaveHistory}
              loading={leaveLoading || scheduleProposalsLoading} error={leaveError || scheduleProposalsError}
              onRefresh={() => { loadLeaveRequests(); loadScheduleProposals(); }} selectedKey={selectedLeaveHistoryKey} onSelect={setSelectedLeaveHistoryKey}
              columns={[
                { label: 'Loại yêu cầu', render: row => row.title },
                { label: 'Ngày gửi', render: row => row.at ? displayDateTime(row.at) : '—' },
                { label: 'Thời gian áp dụng', render: row => row.period },
                { label: 'Trạng thái', render: row => <RequestStatus status={row.status} labels={row.labels} /> },
              ]}
              detail={selectedLeaveRow && <article ref={leaveDetailRef} tabIndex={-1} className="personal-request-detail">
                <header><h3>{selectedLeaveRow.title}</h3><RequestStatus status={selectedLeaveRow.status} labels={selectedLeaveRow.labels} /></header>
                <p>{selectedLeaveRow.period}</p>
                {(selectedLeaveRow.reason || selectedLeaveRow.request_note) && <p>{selectedLeaveRow.reason || selectedLeaveRow.request_note}</p>}
                {selectedLeaveRow.decision_note && <p><strong>Phản hồi của trưởng khoa</strong> · {selectedLeaveRow.decision_note}</p>}
                {selectedLeaveRow.impact?.total > 0 && <div className="personal-request-impact has-impact">
                  <strong>{selectedLeaveRow.impact.total} lượt hẹn/giữ chỗ bị ảnh hưởng</strong><ul>
                    {(selectedLeaveRow.impact.appointments || []).map(item => <li key={'a-' + item.id}>Lịch hẹn · {displayDate(item.date)} · {item.time || 'Chưa có giờ'} · {statusLabels[item.status] || item.status}{item.coordinationProposal && ' · Đang chờ bệnh nhân xác nhận'}</li>)}
                    {(selectedLeaveRow.impact.referrals || []).map(item => <li key={'r-' + item.id}>{item.kind === 'referral' ? 'Lượt chuyển khoa' : 'Lượt giữ chỗ'} · {displayDate(item.date)} · {item.time || 'Chưa có giờ'}{item.coordinationProposal && ' · Đang chờ bệnh nhân xác nhận'}</li>)}
                  </ul>
                </div>}
                {selectedLeaveRow.action === 'update' ? selectedLeaveRow.status === 'returned' && <button type="button" className="secondary"
                  onClick={() => prepareChangeResubmission(selectedLeaveRow)}>Chỉnh sửa và gửi lại</button> : <>
                  {selectedLeaveRow.status === 'pending' && <button type="button" className="secondary" disabled={Boolean(leaveBusyId)}
                    onClick={() => withdrawLeaveRequest(selectedLeaveRow)}>{leaveBusyId === selectedLeaveRow.id ? 'Đang rút…' : 'Rút yêu cầu đang chờ'}</button>}
                  {selectedLeaveRow.status === 'revision_required' && <button type="button" className="secondary" onClick={() => editLeaveRequest(selectedLeaveRow)}>Chỉnh sửa và gửi lại</button>}
                </>}
              </article>} />
          </div>
          <LeaveRequestSidebar Icon={WorkspaceIcon} schedule={requestSchedule} today={today()} onCalendar={openRequestCalendar}
            leaves={leaveLoading || leaveError ? null : leaveRequests} recent={leaveHistory} onRecent={setSelectedLeaveHistoryKey}
            pending={!leaveLoading && !scheduleProposalsLoading && !leaveError && !scheduleProposalsError ? leaveHistory.filter(item => item.status === 'pending').length : null} />
        </div>}
        {isDepartmentSchedule && <DepartmentSchedule
          key={doctor.id}
          anchor={departmentScheduleDate}
          onDateChange={setDepartmentScheduleDate}
          doctorId={departmentScheduleDoctor}
          onDoctorChange={setDepartmentScheduleDoctor}
          headId={doctor.id}
          today={today()}
          clinicTime={clinicTime}
          revision={slotsRevision}
          loadCalendar={loadDepartmentCalendar}
          loadSlots={loadDepartmentSlots}
          saveSlot={saveDepartmentSlot}
          onNavigate={navigateDepartmentSchedule}
          onProposal={(id, date) => { setDepartmentProposal({ id, date }); selectTab('proposals'); }}
          createRequested={createDepartmentSlot}
          onCreateHandled={finishDepartmentSlotIntent}
          Icon={WorkspaceIcon}
        />}
        {isPersonalDoctor && tab === 'schedule' && <PersonalSchedule key={doctor.id} anchor={personalScheduleDate} onDateChange={setPersonalScheduleDate}
          today={today()} timeNow={clinicTime()} api={departmentApi} proposals={scheduleProposals} leaves={leaveRequests}
          proposalsError={scheduleProposalsError} leaveError={leaveError} revision={slotsRevision} onNavigate={selectTab} onPropose={proposeSlotChange}
          Icon={WorkspaceIcon} />}
        {doctor && tab === 'profile' && workspace.profileAccount && <DoctorPersonalProfile
          doctor={doctor} profileAccount={workspace.profileAccount} draft={profileDraft} dirty={profileDirty} saving={busy}
          avatarPreview={profileImage?.preview} fee={displayFee(doctor.booking_fee)}
          birthDate={doctor.birth_date ? displayDate(doctor.birth_date) : ''}
          onChange={updateProfileField} onAvatarChange={chooseProfileImage}
          onAvatarRemove={() => { setProfileImage(null); uploadedProfileImage.current = null; updateProfileField('image', ''); }}
          onCancel={() => { clearProfileDraft(); setError(''); setNotice(''); }} onSubmit={saveProfile} Icon={WorkspaceIcon}
        />}
        {isDepartmentReport && <DepartmentReport
          key={doctor.id} specialtyName={doctor.specialty_name} range={departmentReportRange} today={today()}
          onRangeChange={setDepartmentReportRange} api={departmentApi} Icon={WorkspaceIcon}
        />}
        {doctor && workspace.role === 'doctor' && tab === 'reports' && <>
          <WorkspacePageHeader eyebrow="BÁO CÁO" title="Hoạt động khám bệnh"
            description={`Số liệu lịch hẹn của bác sĩ ${doctor.full_name}, theo ngày khám tại phòng khám.`}
          />
          <div className="doctor-toolbar"><label>Từ ngày<input type="date" value={reportRange.from} onChange={event => { setReport(null); setReportError(''); setReportRange({ ...reportRange, from: event.target.value }); }} /></label><label>Đến ngày<input type="date" value={reportRange.to} onChange={event => { setReport(null); setReportError(''); setReportRange({ ...reportRange, to: event.target.value }); }} /></label><button type="button" onClick={() => setReportRevision(value => value + 1)}>Làm mới</button><button type="button" className="secondary" disabled={reportLoading || Boolean(reportError) || !report} onClick={() => { if (report) downloadActivityReport(report); }}>Tải báo cáo CSV</button></div>
          <p className="doctor-report-export-note">Tệp gồm số liệu tổng hợp theo quyền của tài khoản; không xuất tên hoặc dữ liệu nhận dạng bệnh nhân.</p>
          {reportError && <p role="alert" className="doctor-error">{reportError}</p>}
          {reportLoading && <p role="status">Đang tải báo cáo...</p>}
          {report && !reportError && <><p>Giai đoạn {displayDate(report.from)} – {displayDate(report.to)}.</p><ReportStats data={report} /><p>Đã hoàn tất {report.total ? Math.round((report.byStatus?.completed || 0) / report.total * 100) : 0}% số lịch hẹn.</p></>}
        </>}
        </div>
      </main>
    </div>
    {visit && <VisitEditor outlet={inlineVisit}><form onSubmit={saveVisit} noValidate={tabbedVisit} className={tabbedVisit ? 'personal-visit-form' : undefined}>
      {tabbedVisit ? <PersonalVisitIdentity item={currentVisitItem} encounter={savedVisitEncounter || visit.encounter} Icon={WorkspaceIcon} /> : <>
      <h2 id="doctor-visit-title" tabIndex={-1}>{['specialist', 'specialist_edit', 'profile_retry'].includes(visit.mode) ? (isHeadTriageVisit ? 'Khám ban đầu và phân luồng' : visit.mode === 'specialist_edit' ? 'Chỉnh sửa kết quả chuyên khoa' : 'Kết quả chuyên khoa') : 'Kết luận lượt khám'} · {visit.patient_name}</h2>
      {inlineVisit && visit.mode === 'final' && <p className="doctor-visit-scope">{[visit.queue_tickets?.[0]?.patient_code && `Mã BN: ${visit.queue_tickets[0].patient_code}`, visit.patient_medical_profiles?.date_of_birth && `Ngày sinh: ${displayDate(visit.patient_medical_profiles.date_of_birth)}`].filter(Boolean).join(' · ')}</p>}
      <section className="doctor-visit-context" aria-label="Tóm tắt người bệnh và lượt khám">
        <strong>Tóm tắt người bệnh</strong>
        <dl className="doctor-clinical-patient-summary">
          <div><dt>Mã bệnh nhân</dt><dd>{visit.patient_medical_profiles?.id || visit.patient_medical_profile_id || 'Chưa có mã hồ sơ'}</dd></div>
          <div><dt>Tuổi · Giới tính</dt><dd>{patientAge(visit.patient_medical_profiles?.date_of_birth) !== '' ? `${patientAge(visit.patient_medical_profiles?.date_of_birth)} tuổi` : 'Chưa rõ tuổi'} · {visit.patient_medical_profiles?.gender === 'female' ? 'Nữ' : visit.patient_medical_profiles?.gender === 'male' ? 'Nam' : visit.patient_medical_profiles?.gender === 'other' ? 'Khác' : 'Chưa ghi nhận'}</dd></div>
          <div><dt>Trạng thái lượt khám</dt><dd>{visit.status === 'completed' ? 'Đã hoàn thành' : visit.encounter?.status === 'in_progress' ? 'Đang khám' : visit.checked_in_at ? 'Đã tiếp nhận' : statusLabels[visit.status] || 'Chưa xác định'}</dd></div>
          <div><dt>Lý do khám</dt><dd>{note.chiefComplaint || visit.reason || visit.patient_note || 'Chưa ghi nhận'}</dd></div>
          <div className={editorAllergy?.tone === 'red' ? 'is-alert' : ''}><dt>Dị ứng</dt><dd>{editorAllergy?.text}</dd></div>
          <div><dt>Bệnh nền</dt><dd>{visit.patient_medical_profiles?.medical_history || 'Chưa ghi nhận'}</dd></div>
          <div><dt>Nhóm máu</dt><dd>{visit.patient_medical_profiles?.blood_group || 'Chưa ghi nhận'}</dd></div>
        </dl>
        <small>Đối chiếu thông tin với người bệnh. Chưa ghi nhận không đồng nghĩa với không có bệnh hoặc dị ứng.</small>
      </section>
      <p className="doctor-visit-guidance">Trao đổi kết quả trực tiếp với người bệnh trước khi lưu. Thông tin khai báo cần ghi đúng là lời người bệnh cung cấp.</p>
      </>}
      <UrgentHandoff encounter={savedVisitEncounter || visit.encounter} Icon={WorkspaceIcon} />
      {visitError && <p role="alert" className="doctor-error">{visitError}</p>}
      {['specialist', 'specialist_edit', 'profile_retry'].includes(visit.mode) ? <>
        {tabbedVisit ? <>
          <PersonalVisitTabs step={visitStep} onChange={changeVisitStep} busy={busy} Icon={WorkspaceIcon} />
          <VisitSection step={visitStep} id="summary"><PersonalVisitSummary item={currentVisitItem} encounter={savedVisitEncounter || visit.encounter} note={note} Icon={WorkspaceIcon} /></VisitSection>
        </> : <>
        <nav className="doctor-clinical-step-nav" aria-label="Các phần phiếu khám">
          <a href="#doctor-exam-section">Thăm khám</a><a href="#doctor-diagnosis-section">Chẩn đoán</a><a href="#doctor-treatment-section">Điều trị</a><a href="#doctor-summary-section">Tổng kết</a>
        </nav>
        <p className="doctor-visit-scope">{isHeadTriageVisit ? 'Đây là lượt đánh giá ban đầu của bác sĩ trưởng. Ghi nhận triệu chứng, khám và chẩn đoán sơ bộ; chọn khoa tiếp nhận nếu cần. Kết luận cuối được lưu ở phần hoàn tất hồ sơ; nếu cần, kê đơn ngay trong lượt khám.' : 'Phiếu này ghi nhận triệu chứng và chẩn đoán tạm thời của lượt chuyên khoa. Chuyển khám là tùy chọn; kết luận cuối được ghi ở phần hoàn tất hồ sơ. Đơn thuốc, nếu có, được ghi nhận trong cùng lượt khám.'}</p>
        </>}
        <VisitSection step={tabbedVisit && visitStep} id="exam">
        {tabbedVisit && (currentVisitItem.previousClinicalVisits?.length > 0 || currentVisitItem.previousClinicalVisitsHasMore) &&
          <PreviousClinicalVisits visits={currentVisitItem.previousClinicalVisits} hasMoreVisits={currentVisitItem.previousClinicalVisitsHasMore} appointmentId={currentVisitItem.id} user={user} />}
        {(currentVisitItem.reason || currentVisitItem.patient_note)?.length > 500 && <details className="personal-guidance-fold">
          <summary>Lý do bệnh nhân khai khi đặt khám</summary><p>{currentVisitItem.reason || currentVisitItem.patient_note}</p>
        </details>}
        <label className={tabbedVisit ? 'personal-visit-card' : undefined} id="doctor-exam-section"><span>Lý do đến khám {tabbedVisit && <span className="mh-field-required" aria-hidden="true">*</span>}</span><input required minLength={2} maxLength={500} value={note.chiefComplaint} onChange={event => updateVisitNote({ chiefComplaint: event.target.value })} placeholder="Vấn đề chính người bệnh muốn được khám" /></label>
        <div className={tabbedVisit ? 'personal-visit-cards' : 'doctor-entry-row'}>
          <label className={tabbedVisit ? 'personal-visit-card' : undefined}><span>Triệu chứng và diễn biến {tabbedVisit && <span className="mh-field-required" aria-hidden="true">*</span>}</span><textarea required minLength={5} maxLength={4000} rows={3} value={note.symptoms} onChange={event => updateVisitNote({ symptoms: event.target.value })} /></label>
          <label className={tabbedVisit ? 'personal-visit-card' : undefined}>{visitDocumentation.historyLabel}<small className="doctor-field-guidance">{tabbedVisit ? 'Ghi bệnh nền, dị ứng và thuốc đang dùng có liên quan.' : visitDocumentation.historyPrompt}</small><textarea rows={3} maxLength={4000} value={note.history} onChange={event => updateVisitNote({ history: event.target.value })} /></label>
        </div>
        <fieldset className="doctor-entry-group personal-visit-vitals-entry"><legend>Dấu hiệu sinh tồn</legend><small>Nhập giá trị đã đo. Để trống chỉ số chưa đo và ghi lý do trong phần khám lâm sàng nếu có liên quan.</small><div className="doctor-entry-row personal-vital-inputs">
          <label>Nhiệt độ (°C)<input inputMode="decimal" maxLength={30} value={note.temperature} onChange={event => updateVisitNote({ temperature: event.target.value })} /></label>
          <label>Mạch (lần/phút)<input inputMode="numeric" maxLength={30} value={note.pulse} onChange={event => updateVisitNote({ pulse: event.target.value })} /></label>
          <label>Huyết áp (mmHg)<input maxLength={100} placeholder="Tâm thu / tâm trương" value={note.bloodPressure} onChange={event => updateVisitNote({ bloodPressure: event.target.value })} /></label>
          <label>Nhịp thở (lần/phút)<input inputMode="numeric" maxLength={30} value={note.respiratoryRate} onChange={event => updateVisitNote({ respiratoryRate: event.target.value })} /></label>
          <label>SpO₂ (%)<input inputMode="decimal" maxLength={30} value={note.oxygenSaturation} onChange={event => updateVisitNote({ oxygenSaturation: event.target.value })} /></label>
        </div></fieldset>
        <label className={tabbedVisit ? 'personal-visit-card' : undefined}><span>{tabbedVisit ? 'Khám lâm sàng' : visitDocumentation.examLabel} {tabbedVisit && <span className="mh-field-required" aria-hidden="true">*</span>}</span>{!tabbedVisit && <small className="doctor-field-guidance">{visitDocumentation.examPrompt}</small>}<textarea required minLength={5} maxLength={4000} rows={3} value={note.examination} onChange={event => updateVisitNote({ examination: event.target.value })} /></label>
        <fieldset className="doctor-entry-group"><legend>Nhân trắc (nếu đo)</legend><div className="doctor-entry-row">
          <label>Chiều cao / chiều dài<input maxLength={30} value={note.heightCm} onChange={event => updateVisitNote({ heightCm: event.target.value })} placeholder="cm" /></label>
          <label>Cân nặng<input maxLength={30} value={note.weightKg} onChange={event => updateVisitNote({ weightKg: event.target.value })} placeholder="kg" /></label>
        </div></fieldset>
        {tabbedVisit && !visitClinicalGuidance.matched ? <details className="personal-guidance-fold personal-visit-reference">
          <summary>Tham khảo gợi ý theo chuyên khoa</summary><ClinicalGuidanceCard guidance={visitClinicalGuidance} />
        </details> : <ClinicalGuidanceCard guidance={visitClinicalGuidance} />}
        <label>Đo/chỉ số chuyên khoa khác (nếu cần)<small className="doctor-field-guidance">Ghi tên chỉ số, giá trị, đơn vị, thời điểm và điều kiện đo. Ví dụ: vòng đầu ở trẻ khi phù hợp tuổi; chỉ số sản khoa theo tuổi thai; chỉ số dinh dưỡng theo công cụ cơ sở đã duyệt.</small><textarea maxLength={500} value={note.specialtyMeasurements} onChange={event => updateVisitNote({ specialtyMeasurements: event.target.value })} placeholder="Để trống nếu ca này không cần đo thêm" /></label>
        <details className="doctor-specialty-guide personal-guidance-fold">
          <summary>Hướng dẫn theo chuyên khoa</summary>
          <div><span className="doctor-eyebrow">HƯỚNG DẪN THEO CHUYÊN KHOA</span><h3 id="doctor-specialty-guide-title">{visitDocumentation.title}: các mục cần đánh giá</h3><p>Chọn các mục phù hợp với ca bệnh; ghi rõ nội dung chưa thực hiện. Đây là gợi ý ghi nhận, không phải chỉ định bắt buộc.</p></div>
          <div className="doctor-specialty-guide-grid">{visitDocumentation.groups.map(([title, ...items], index) => <section key={title}><b><span>{String(index + 1).padStart(2, '0')}</span>{title}</b><ul>{items.map(item => <li key={item}>{item}</li>)}</ul></section>)}</div>
        </details>
        {(() => { const specialtyName = workspace?.specialties?.find(item => item.id === visit.encounter?.specialty_id)?.name || doctor?.specialty_name || ''; const steps = getSpecialtyWorkflow(specialtyName); const progress = workflowProgress(specialtyName, note.workflowChecklist || {}); return <fieldset className="doctor-entry-group doctor-workflow-checklist"><legend>Trình tự khám · {specialtyName || 'chuyên khoa'}</legend><p>Đi lần lượt từ trên xuống. Với từng mục, xác nhận “Đã thực hiện” hoặc “Không chỉ định cho ca này”; không có chỉ định xét nghiệm mặc định. Bước tiếp theo: {progress.next?.label || 'đã xác nhận đủ'}.</p>{doctor?.clinical_workflow_notes && <div className="doctor-workflow-personal"><strong>Quy trình cá nhân của BS. {doctor.full_name}</strong><p>{doctor.clinical_workflow_notes}</p></div>}{steps.map(step => <label className="doctor-workflow-step" key={step.id}><span><b>{step.order}. {step.label}</b><small>{step.detail}</small></span><select aria-label={`Trạng thái bước ${step.order}: ${step.label}`} value={note.workflowChecklist?.[step.id] || ''} onChange={event => setNote(current => ({ ...current, workflowChecklist: { ...(current.workflowChecklist || {}), [step.id]: event.target.value } }))}><option value="">Chưa xác nhận</option><option value="done">Đã thực hiện</option><option value="not_applicable">Không chỉ định cho ca này</option></select></label>)}</fieldset>; })()}
        </VisitSection>
        <VisitSection step={tabbedVisit && visitStep} id="diagnosis">
        {tabbedVisit ? <>
          <PersonalDiagnosticFields value={note.diagnosticDetails}
            onChange={(key, value) => setNote(current => ({ ...current, diagnosticDetails: { ...current.diagnosticDetails, [key]: value } }))}
            preliminary={<label className="personal-visit-card" id="doctor-diagnosis-section">Chẩn đoán sơ bộ<textarea required minLength={2} maxLength={2000} rows={1} value={note.diagnosis} onChange={event => updateVisitNote({ diagnosis: event.target.value })} /></label>}
            investigations={<section className="personal-visit-card personal-diagnosis-tests"><h3><WorkspaceIcon name="list" />Chỉ định cận lâm sàng</h3>
              {note.investigations.some(row => row.name) && <ul>{note.investigations.filter(row => row.name).map((row, index) => <li key={index}>{row.name}</li>)}</ul>}
              <button type="button" onClick={() => changeVisitStep('treatment', true)}>Chỉ định cận lâm sàng ({note.investigations.length}) <WorkspaceIcon name="chevron-right" /></button>
            </section>} />
          <label className="personal-visit-card">Nhận định chuyên môn<textarea required minLength={5} maxLength={4000} rows={3} value={note.assessment} onChange={event => updateVisitNote({ assessment: event.target.value })} /></label>
        </> : <label id="doctor-diagnosis-section">{isHeadTriageVisit ? 'Chẩn đoán sơ bộ' : 'Chẩn đoán tạm thời'}<textarea required minLength={2} maxLength={2000} value={note.diagnosis} onChange={event => updateVisitNote({ diagnosis: event.target.value })} /></label>}
        {referralFields}
        </VisitSection>
        <VisitSection step={tabbedVisit && visitStep} id="treatment">
        {tabbedVisit && <>
          <label className="personal-visit-card" id="doctor-treatment-section"><span>Kế hoạch xử trí / điều trị <span className="mh-field-required" aria-hidden="true">*</span></span><textarea required minLength={5} maxLength={4000} rows={2} value={note.carePlan} onChange={event => updateVisitNote({ carePlan: event.target.value })} /></label>
          <VisitPrescription item={currentVisitItem} canPrescribe={canPrescribeInEditor} showDraftAction onPrescribe={() => openPrescription(currentVisitItem)} Icon={WorkspaceIcon} />
          {!canPrescribeInEditor && <p className="personal-visit-advice">Kê đơn khi kết quả khám đã lưu đầy đủ và các chỉ định cận lâm sàng đã được xử lý.</p>}
        </>}
        {!tabbedVisit && <>
          <label>Nhận định chuyên môn<small className="doctor-field-guidance">{visitDocumentation.assessmentPrompt}</small><textarea required minLength={5} maxLength={4000} value={note.assessment} onChange={event => updateVisitNote({ assessment: event.target.value })} placeholder="Cơ sở nhận định, vấn đề cần loại trừ hoặc mức độ cần theo dõi" /></label>
          <label id="doctor-treatment-section">Kế hoạch xử trí / điều trị<small className="doctor-field-guidance">{visitDocumentation.planPrompt}</small><textarea required minLength={5} maxLength={4000} value={note.carePlan} onChange={event => updateVisitNote({ carePlan: event.target.value })} placeholder="Ghi kế hoạch xử trí và theo dõi cho lượt khám này" /></label>
        </>}
        <div className={tabbedVisit && !note.investigations.length ? 'personal-treatment-grid' : 'personal-treatment-fields'}>
        {tabbedVisit && <label className="personal-visit-card" id="doctor-summary-section">Hướng dẫn chăm sóc<textarea maxLength={4000} rows={4} value={note.patientInstructions} onChange={event => updateVisitNote({ patientInstructions: event.target.value })} /></label>}
        <fieldset className="doctor-entry-group"><legend>Cận lâm sàng / thủ thuật cần theo dõi</legend><p className="doctor-visit-scope">{tabbedVisit ? 'Cập nhật kết quả hoặc hủy chỉ định trước khi hoàn tất lượt khám.' : 'Chỉ ghi chỉ định bác sĩ đã quyết định. Bác sĩ phụ trách cập nhật kết quả hoặc hủy chỉ định sau khi xác minh trước khi hoàn tất lượt khám.'}</p>
          {note.investigations.map((item, index) => <div className="doctor-entry-row doctor-investigation-row" key={`investigation-${index}`}>
            <label>Tên xét nghiệm / thăm dò<input required maxLength={200} value={item.name} onChange={event => setNote(current => ({ ...current, investigations: current.investigations.map((row, i) => i === index ? { ...row, name: event.target.value } : row) }))} /></label>
            <label>Lý do lâm sàng<input required maxLength={500} value={item.indication} onChange={event => setNote(current => ({ ...current, investigations: current.investigations.map((row, i) => i === index ? { ...row, indication: event.target.value } : row) }))} /></label>
            <label>Trạng thái<select value={item.status} onChange={event => setNote(current => ({ ...current, investigations: current.investigations.map((row, i) => i === index ? { ...row, status: event.target.value } : row) }))}><option value="pending">Đã chỉ định · chờ kết quả</option><option value="result_reviewed">Đã có và đã bác sĩ xem kết quả</option><option value="cancelled">Không thực hiện / đã hủy</option></select></label>
            {item.status === 'result_reviewed' && <label>Kết quả và nhận định<textarea required minLength={2} maxLength={2000} value={item.result} onChange={event => setNote(current => ({ ...current, investigations: current.investigations.map((row, i) => i === index ? { ...row, result: event.target.value } : row) }))} /></label>}
            <button type="button" disabled={Boolean(note.expectedUpdatedAt)} onClick={() => setNote(current => ({ ...current, investigations: current.investigations.filter((_, i) => i !== index) }))}>Xóa chỉ định</button>
          </div>)}
          <button type="button" disabled={note.investigations.length >= 30} onClick={() => setNote(current => ({ ...current, investigations: [...current.investigations, { name: '', indication: '', status: 'pending', result: '' }] }))}>+ Ghi chỉ định đã quyết định</button>
        </fieldset>
        </div>
        {!tabbedVisit && <label id="doctor-summary-section">Tư vấn và hướng dẫn cho người bệnh<textarea maxLength={4000} value={note.patientInstructions} onChange={event => updateVisitNote({ patientInstructions: event.target.value })} /></label>}
        <label className={tabbedVisit ? 'personal-visit-card' : undefined}>Dặn dò và tái khám<textarea maxLength={2000} rows={3} value={note.followUp} onChange={event => updateVisitNote({ followUp: event.target.value })} /></label>
        {visit.mode !== 'specialist_edit' && <fieldset className="doctor-entry-group"><legend>Cập nhật hồ sơ sức khỏe sau khám (tùy chọn)</legend>
          <p className="doctor-visit-scope">Chỉ cập nhật thông tin vừa trao đổi hoặc đã đối chiếu. Tiền sử và dị ứng do người bệnh khai sẽ được ghi rõ nguồn; không suy đoán nhóm máu.</p>
          <label>Tiền sử bệnh người bệnh khai (nếu có)<textarea maxLength={2500} value={note.healthProfile.medicalHistory} onChange={event => setNote({ ...note, healthProfile: { ...note.healthProfile, medicalHistory: event.target.value } })} /></label>
          <label>Tình trạng dị ứng sau khi rà soát<select value={note.healthProfile.allergyStatus} onChange={event => setNote({ ...note, healthProfile: { ...note.healthProfile, allergyStatus: event.target.value, allergies: event.target.value === 'known' ? note.healthProfile.allergies : '' } })}><option value="">Không cập nhật</option><option value="known">Người bệnh khai có dị ứng</option><option value="none_reported">Người bệnh xác nhận chưa ghi nhận dị ứng</option><option value="unknown">Chưa xác định</option></select></label>
          {note.healthProfile.allergyStatus === 'known' && <label>Chất gây dị ứng / phản ứng người bệnh khai<textarea required minLength={2} maxLength={1500} value={note.healthProfile.allergies} onChange={event => setNote({ ...note, healthProfile: { ...note.healthProfile, allergies: event.target.value } })} /></label>}
          <label>Nhóm máu (chỉ chọn khi có bằng chứng)<select value={note.healthProfile.bloodGroup} onChange={event => setNote({ ...note, healthProfile: { ...note.healthProfile, bloodGroup: event.target.value } })}><option value="">Không cập nhật</option>{['A+','A-','B+','B-','AB+','AB-','O+','O-'].map(group => <option key={group} value={group}>{group}</option>)}</select></label>
          {note.healthProfile.bloodGroup && <><label>Nguồn xác minh nhóm máu<select required value={note.healthProfile.bloodGroupSource} onChange={event => setNote({ ...note, healthProfile: { ...note.healthProfile, bloodGroupSource: event.target.value } })}><option value="">Chọn nguồn</option><option value="laboratory">Kết quả xét nghiệm</option><option value="medical_record">Hồ sơ y tế có sẵn</option></select></label><label>Mã / ngày xét nghiệm hoặc thông tin hồ sơ đối chiếu<input required minLength={5} maxLength={300} value={note.healthProfile.bloodGroupEvidence} onChange={event => setNote({ ...note, healthProfile: { ...note.healthProfile, bloodGroupEvidence: event.target.value } })} /></label></>}
        </fieldset>}
        </VisitSection>
        {tabbedVisit && <VisitSection step={visitStep} id="review">
          <PersonalVisitReview item={currentVisitItem} note={note} checks={visitChecks}
            referral={transferring ? { specialty: workspace?.specialties?.find(specialty => specialty.id === note.nextSpecialtyId)?.name,
              time: selectedReferralSlot && `${displayDate(selectedReferralSlot.slot_date)} · ${time(selectedReferralSlot.start_time)}–${time(selectedReferralSlot.end_time)}`,
              doctor: selectedReferralSlot?.doctor_name } : null} onEdit={next => changeVisitStep(next, true)} Icon={WorkspaceIcon} />
        </VisitSection>}
      </> : <>
        {[['summary', 'Tóm tắt lần khám'], ['diagnosis', 'Chẩn đoán cuối'], ['carePlan', 'Điều trị và hướng dẫn chăm sóc'], ['followUp', 'Dấu hiệu cần quay lại / lưu ý']].map(([key, label]) => <label key={key}>{label}<textarea required={key !== 'followUp'} minLength={key === 'summary' || key === 'carePlan' ? 10 : key === 'diagnosis' ? 2 : undefined} maxLength={key === 'followUp' || key === 'diagnosis' ? 2000 : 4000} value={note[key]} onChange={event => updateVisitNote({ [key]: event.target.value })} /></label>)}
        <fieldset className="clinical-followup-fields"><legend>Hẹn tái khám (không bắt buộc)</legend><label>Ngày dự kiến<input type="date" min={today()} value={note.followUpDate} onChange={event => updateVisitNote({ followUpDate: event.target.value })} /></label><label>Mục đích tái khám<textarea maxLength={1000} value={note.followUpPurpose} onChange={event => updateVisitNote({ followUpPurpose: event.target.value })} /></label><label>Hướng dẫn người bệnh<textarea maxLength={2000} value={note.followUpInstructions} onChange={event => updateVisitNote({ followUpInstructions: event.target.value })} /></label><small>Để lưu lịch tái khám, cần nhập đủ cả ngày, mục đích và hướng dẫn.</small></fieldset>


      </>}
      <div className="doctor-clinical-actions"><button type="button" disabled={busy} onClick={requestCloseVisitModal}>{visit.mode === 'profile_retry' ? 'Đóng' : 'Đóng phiếu'}</button>
        {inlineVisit && ['specialist', 'specialist_edit'].includes(visit.mode) && <button type="button" disabled={busy} title="Bản nháp dùng trong phiên đang mở" onClick={saveSessionDraft}><WorkspaceIcon name="save" />Lưu nháp</button>}
        {tabbedVisit && visitStep !== 'review' ? (() => {
          const next = visitTabs[visitTabs.findIndex(([key]) => key === visitStep) + 1];
          return <button key="next-visit-tab" type="button" className="personal-primary" disabled={busy} onClick={event => {
            event.preventDefault();
            changeVisitStep(next[0], true);
          }}>{next[0] === 'review' ? 'Xem tổng kết' : `Tiếp tục ${next[1].toLocaleLowerCase('vi')}`} <WorkspaceIcon name="chevron-right" /></button>;
        })() : <button key="save-visit" disabled={busy} type="submit">{busy ? 'Đang lưu...' : visit.mode === 'profile_retry' ? 'Thử lại cập nhật hồ sơ' : visit.mode === 'specialist_edit' ? 'Lưu chỉnh sửa' : visit.mode === 'specialist' ? transferring ? 'Lưu kết quả và chuyển khoa' : 'Lưu kết quả khám' : 'Hoàn tất hồ sơ'}</button>}</div>
    </form></VisitEditor>}
    {prescriptionVisit && <div className="doctor-modal doctor-prescription-modal" role="dialog" aria-modal="true" aria-labelledby="doctor-prescription-title"><form onSubmit={savePrescription}>
      <h2 id="doctor-prescription-title">{prescriptionVisit.prescription_items?.length ? 'Cập nhật đơn thuốc' : 'Kê đơn thuốc'} · {prescriptionVisit.patient_name}</h2>
      <p>{displayDate(prescriptionVisit.appointment_date)} · {prescriptionVisit.queue_tickets?.[0]?.appointment_code || 'Chưa có mã phiếu'} · {doctor?.specialty_name}</p>
      <section className="doctor-visit-context" aria-label="Thông tin cần rà soát trước khi kê đơn">
        <strong>Rà soát hồ sơ trước khi kê đơn</strong>
        <p><span>Dị ứng</span><b>{clinicalAllergy(prescriptionVisit).text}</b></p>
        <p><span>Tiền sử bệnh</span><b>{prescriptionVisit.patient_medical_profiles?.medical_history || 'Chưa ghi nhận'}</b></p>
        <small>Đối chiếu trực tiếp với người bệnh. “Chưa ghi nhận” không đồng nghĩa với không có dị ứng hoặc tiền sử bệnh.</small>
      </section>
      <section className="doctor-visit-context" aria-label="Chẩn đoán của lượt khám">
        <strong>Chẩn đoán và kết quả lượt khám</strong>
        {(Array.isArray(prescriptionVisit.appointment_clinical_notes) ? prescriptionVisit.appointment_clinical_notes[0] : prescriptionVisit.appointment_clinical_notes)?.diagnosis
          ? <p>{(Array.isArray(prescriptionVisit.appointment_clinical_notes) ? prescriptionVisit.appointment_clinical_notes[0] : prescriptionVisit.appointment_clinical_notes).diagnosis}</p>
          : (prescriptionVisit.clinical_encounters || []).map(encounter => <p key={encounter.id}>{workspace?.specialties?.find(specialty => specialty.id === encounter.specialty_id)?.name || 'Chuyên khoa'} · {encounter.provisional_diagnosis || 'Chưa ghi nhận chẩn đoán'}</p>)}
      </section>
      <PatientProfileDetails item={prescriptionVisit} />
      <PreviousClinicalVisits visits={prescriptionVisit.previousClinicalVisits} hasMoreVisits={prescriptionVisit.previousClinicalVisitsHasMore} appointmentId={prescriptionVisit.id} user={user} />
      {prescriptionError && <p role="alert" className="doctor-error">{prescriptionError}</p>}
      <fieldset className="doctor-entry-group doctor-prescription-editor"><legend>Thuốc kê cho lượt khám này</legend>
        <p className="doctor-medication-caution">MidHealth không tự kiểm tra tương tác, chống chỉ định hoặc tính phù hợp của liều. Bác sĩ xác định nội dung đơn theo người bệnh và chịu trách nhiệm rà soát trước khi lưu.</p>
        <label>Tìm thuốc trong thư viện<input type="search" minLength="2" value={medicineSearch} onChange={event => setMedicineSearch(event.target.value)} placeholder="Tên thuốc, hoạt chất, hàm lượng hoặc số đăng ký" /></label>
        {medicineSearch.trim().length >= 2 && <div className="doctor-workspace-list doctor-medicine-search-results">{medicineSearchItems.map(item => {
          const value = `${item.name}${item.strength ? ` ${item.strength}` : ''}`;
          const duplicate = prescriptionDraft.medicines.some(medicine => medicine.catalogItemId === item.id);
          return <article className="doctor-workspace-card" key={item.id}><div><strong>{value}</strong><small>{[item.active_ingredient && `Hoạt chất: ${item.active_ingredient}`, item.dosage_form && `Dạng: ${item.dosage_form}`, item.route && `Đường dùng: ${item.route}`, item.reference_code && `Mã/SĐK: ${item.reference_code}`].filter(Boolean).join(' · ')}</small></div><button type="button" disabled={busy || duplicate || prescriptionDraft.medicines.length >= 30} onClick={() => { setPrescriptionDraft(current => ({ ...current, medicines: [...current.medicines, { name: value, dosage: '', frequency: '', duration: '', route: item.route || '', quantity: 1, catalogItemId: item.id, activeIngredient: item.active_ingredient || '', strength: item.strength || '', dosageForm: item.dosage_form || '', referenceCode: item.reference_code || '' }], allergiesReviewed: false })); setMedicineSearch(''); }}>{duplicate ? 'Đã thêm' : 'Chọn thuốc'}</button></article>;
        })}{!medicineSearchItems.length && <p>Không tìm thấy thuốc trong thư viện hiện có.</p>}</div>}
        {previousMedicineSuggestions.length > 0 && <details className="doctor-visit-detail doctor-prior-prescriptions"><summary>Thuốc ở các lần khám trước ({previousMedicineSuggestions.length})</summary><p>Chọn thuốc cũ chỉ sao chép thông tin vào bản nháp. Hãy xác minh thuốc và cách dùng hiện tại; việc chọn lại không xác nhận đã rà soát dị ứng.</p><div className="doctor-workspace-list">{previousMedicineSuggestions.map(medicine => {
          const duplicate = prescriptionDraft.medicines.some(item => item.name === medicine.medicine_name && item.dosage === medicine.dosage);
          return <article className="doctor-workspace-card doctor-prior-medicine" key={medicine.key}><div><strong>{medicine.medicine_name}</strong><small>{displayDate(medicine.visitDate)}{medicine.diagnosis ? ` · Kết luận: ${medicine.diagnosis}` : ''}</small><small>{medicine.dosage} · {medicine.frequency} · {medicine.duration}{medicine.route ? ` · ${medicine.route}` : ''} · SL {medicine.quantity}</small></div><button type="button" disabled={busy || duplicate || prescriptionDraft.medicines.length >= 30} onClick={() => setPrescriptionDraft(current => ({ ...current, medicines: [...current.medicines, { name: medicine.medicine_name, dosage: medicine.dosage, frequency: medicine.frequency, duration: medicine.duration, route: medicine.route || '', quantity: medicine.quantity, catalogItemId: clinicalCatalog.some(catalogItem => catalogItem.id === medicine.medicine_catalog_item_id) ? medicine.medicine_catalog_item_id : null, activeIngredient: medicine.active_ingredient || '', strength: medicine.strength || '', dosageForm: medicine.dosage_form || '', referenceCode: medicine.reference_code || '' }], allergiesReviewed: false }))}>{duplicate ? 'Đã có trong đơn' : 'Chọn lại'}</button></article>;
        })}</div></details>}
        {prescriptionDraft.medicines.map((medicine, index) => <div className="doctor-entry-row doctor-medicine-row" key={`prescription-medicine-${index}`}>
          <label>Tên thuốc, hàm lượng<input required minLength="2" maxLength="200" list="doctor-prescription-medicine-catalog" value={medicine.name} onChange={event => { const name = event.target.value; const selected = clinicalCatalog.find(item => item.item_type === 'medicine' && name === `${item.name}${item.strength ? ` ${item.strength}` : ''}`); setPrescriptionDraft(current => ({ ...current, medicines: current.medicines.map((item, row) => row === index ? { ...item, name, catalogItemId: selected?.id || null, activeIngredient: selected?.active_ingredient || '', strength: selected?.strength || '', dosageForm: selected?.dosage_form || '', referenceCode: selected?.reference_code || '', route: selected?.route || item.route } : item), allergiesReviewed: false })); }} />{(medicine.activeIngredient || medicine.strength || medicine.dosageForm || medicine.route || medicine.referenceCode) && <small>{[medicine.activeIngredient && `Hoạt chất: ${medicine.activeIngredient}`, medicine.strength && `Hàm lượng: ${medicine.strength}`, medicine.dosageForm && `Dạng: ${medicine.dosageForm}`, medicine.route && `Đường dùng: ${medicine.route}`, medicine.referenceCode && `Mã/SĐK: ${medicine.referenceCode}`].filter(Boolean).join(' · ')}</small>}</label>
          <label>Liều dùng<input required minLength="2" maxLength="200" value={medicine.dosage} onChange={event => setPrescriptionDraft(current => ({ ...current, medicines: current.medicines.map((item, row) => row === index ? { ...item, dosage: event.target.value } : item) }))} /></label>
          <label>Số lần dùng<input required minLength="2" maxLength="200" value={medicine.frequency} onChange={event => setPrescriptionDraft(current => ({ ...current, medicines: current.medicines.map((item, row) => row === index ? { ...item, frequency: event.target.value } : item) }))} /></label>
          <label>Đường dùng<input required minLength="2" maxLength="120" value={medicine.route || ''} onChange={event => setPrescriptionDraft(current => ({ ...current, medicines: current.medicines.map((item, row) => row === index ? { ...item, route: event.target.value } : item) }))} placeholder="Theo dạng thuốc và chỉ định" /></label>
          <label>Thời gian dùng<input required minLength="2" maxLength="200" value={medicine.duration} onChange={event => setPrescriptionDraft(current => ({ ...current, medicines: current.medicines.map((item, row) => row === index ? { ...item, duration: event.target.value } : item) }))} /></label>
          <label>Số lượng<input required type="number" min="1" max="1000" value={medicine.quantity} onChange={event => setPrescriptionDraft(current => ({ ...current, medicines: current.medicines.map((item, row) => row === index ? { ...item, quantity: Number(event.target.value) } : item) }))} /></label>
          <button type="button" disabled={busy} onClick={() => setPrescriptionDraft(current => ({ ...current, medicines: current.medicines.filter((_, row) => row !== index), allergiesReviewed: false }))}>Xóa thuốc khỏi đơn</button>
        </div>)}
        <datalist id="doctor-prescription-medicine-catalog">{clinicalCatalog.map(item => <option key={item.id} value={`${item.name}${item.strength ? ` ${item.strength}` : ''}`} label={[item.active_ingredient, item.dosage_form, item.route].filter(Boolean).join(' · ')} />)}</datalist>
        <button type="button" disabled={prescriptionDraft.medicines.length >= 30} onClick={() => setPrescriptionDraft(current => ({ ...current, medicines: [...current.medicines, { name: '', dosage: '', frequency: '', duration: '', route: '', quantity: 1, catalogItemId: null, activeIngredient: '', strength: '', dosageForm: '', referenceCode: '' }], allergiesReviewed: false }))}>+ Thêm thuốc</button>
        {prescriptionDraft.medicines.length > 0 && <label className="doctor-allergy-review"><input type="checkbox" checked={prescriptionDraft.allergiesReviewed} onChange={event => setPrescriptionDraft(current => ({ ...current, allergiesReviewed: event.target.checked }))} />Tôi đã đối chiếu dị ứng và tiền sử thuốc với người bệnh cho đơn này.</label>}
      </fieldset>
      <div><button type="button" disabled={busy} onClick={requestClosePrescriptionModal}>Đóng</button><button type="submit" disabled={busy || prescriptionDraft.medicines.length === 0}>{busy ? 'Đang lưu…' : 'Lưu đơn thuốc vào hồ sơ'}</button></div>
    </form></div>}
    {noPrescriptionVisit && <div className="doctor-modal" role="dialog" aria-modal="true" aria-labelledby="doctor-no-prescription-title"><form onSubmit={saveNoPrescription}>
      <h2 id="doctor-no-prescription-title">Xác nhận không kê thuốc · {noPrescriptionVisit.patient_name}</h2>
      <p>{displayDate(noPrescriptionVisit.appointment_date)} · {noPrescriptionVisit.queue_tickets?.[0]?.appointment_code || 'Chưa có mã phiếu'} · {doctor?.specialty_name}</p>
      <p>{(Array.isArray(noPrescriptionVisit.doctor_prescription_orders) ? noPrescriptionVisit.doctor_prescription_orders[0] : noPrescriptionVisit.doctor_prescription_orders)?.prescription_status === 'prescribed'
        ? 'Lưu quyết định này sẽ thu hồi toàn bộ thuốc trong đơn hiện hành. Bản đơn cũ vẫn được lưu trong lịch sử thay đổi.'
        : 'Ghi nhận này xác nhận quyết định chuyên môn cho đúng lượt khám. Nếu cần kê thuốc, chọn “Kê đơn thuốc” trong danh sách thay vì xác nhận không kê.'}</p>
      {noPrescriptionError && <p role="alert" className="doctor-error">{noPrescriptionError}</p>}
      {(Array.isArray(noPrescriptionVisit.doctor_prescription_orders) ? noPrescriptionVisit.doctor_prescription_orders[0] : noPrescriptionVisit.doctor_prescription_orders)?.prescription_status === 'prescribed' && <label className="doctor-allergy-review"><input type="checkbox" checked={confirmPrescriptionWithdrawal} onChange={event => setConfirmPrescriptionWithdrawal(event.target.checked)} />Tôi xác nhận thu hồi toàn bộ đơn thuốc hiện hành của lượt khám này.</label>}
      <label>Lý do không kê thuốc<textarea required minLength={5} maxLength={1000} rows={5} value={noPrescriptionReason} onChange={event => setNoPrescriptionReason(event.target.value)} placeholder="Ví dụ: Không có chỉ định dùng thuốc theo kết luận của lượt khám này." /></label>
      <div><button type="button" disabled={busy} onClick={requestCloseNoPrescriptionModal}>Hủy</button><button type="submit" disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu xác nhận không kê thuốc'}</button></div>
    </form></div>}
    {addendumVisit && <div className="doctor-modal" role="dialog" aria-modal="true" aria-labelledby="doctor-addendum-title"><form onSubmit={saveAddendum}>
      <h2 id="doctor-addendum-title">Bổ sung hồ sơ · {addendumVisit.patient_name}</h2>
      <p>Ghi chú bổ sung sẽ được lưu cùng tác giả và thời gian, không thay thế nội dung đã chốt.</p>
      {addendumError && <p role="alert" className="doctor-error">{addendumError}</p>}
      <label>Nội dung bổ sung<textarea required minLength={10} maxLength={4000} rows={6} value={addendumText} onChange={event => setAddendumText(event.target.value)} /></label>
      <div><button type="button" disabled={busy} onClick={requestCloseAddendumModal}>Hủy</button><button type="submit" disabled={busy}>{busy ? 'Đang lưu...' : 'Lưu bổ sung'}</button></div>
    </form></div>}
    {discardPrompt && <ConfirmDialog {...discardPrompt} onCancel={() => setDiscardPrompt(null)} onConfirm={() => { discardPrompt.onConfirm?.(); setDiscardPrompt(null); }} />}
  </div>;
}
