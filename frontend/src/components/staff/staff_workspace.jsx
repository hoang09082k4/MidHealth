import { useCallback, useEffect, useRef, useState } from 'react';
import { MidHealthBrandMark } from '../dung_chung/bieu_tuong_logo';
import { apiBaseUrl } from '../../lib/api_base';
import StaffOverview from './staff_overview';
import StaffReception from './staff_reception';
import StaffAppointments from './staff_appointments';
import StaffPayments from './staff_payments';
import StaffPatientDirectory from './staff_patient_directory';
import './staff_workspace.css';
import './staff_overview.css';
import './staff_reception.css';
import './staff_appointments.css';
import './staff_payments.css';
import './staff_patient_directory.css';

const STAFF_VIEWS = [
  { id: 'overview', label: 'Tổng quan', slug: '', icon: 'overview' },
  { id: 'appointments', label: 'Lịch hẹn', slug: 'lich-hen', icon: 'appointments' },
  { id: 'reception', label: 'Tiếp nhận bệnh nhân', slug: 'tiep-nhan', icon: 'reception' },
  { id: 'patients', label: 'Hồ sơ bệnh nhân', slug: 'benh-nhan', icon: 'patients' },
  { id: 'payments', label: 'Thu phí', slug: 'thanh-toan', icon: 'payments' },
];

const staffViewFromPath = () => {
  const path = window.location.pathname.replace(/\/+$/, '');
  return STAFF_VIEWS.find(view => view.slug && path.endsWith(`/${view.slug}`))?.id || 'overview';
};

function StaffIcon({ name, size = 19 }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  const paths = {
    overview: <><path d="m3 10 9-7 9 7M5 9v11h5v-6h4v6h5V9"/></>,
    appointments: <><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M8 3v4M16 3v4M3.5 9.5h17M8 13h3M13 13h3M8 16.5h3"/></>,
    reception: <><circle cx="9" cy="8" r="3.2"/><path d="M3.5 20v-1.2a5.5 5.5 0 0 1 11 0V20M16 5.5a3 3 0 0 1 0 5.8M18 14a4 4 0 0 1 2.5 3.7V20"/></>,
    patients: <><rect x="3.5" y="4" width="17" height="16" rx="2"/><circle cx="9" cy="10" r="2.5"/><path d="M5.5 17a3.7 3.7 0 0 1 7 0M15 9h3M15 12h3M15 15h3"/></>,
    payments: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18M7 14h4M16 13v4M14 15h4"/></>,
    'user-plus': <><circle cx="9" cy="8" r="3"/><path d="M3 20v-1a6 6 0 0 1 12 0v1M19 8v6m-3-3h6"/></>,
    folder: <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>,
    check: <><circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/></>,
    alert: <><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5m0 3h.01"/></>,
    deposit: <><ellipse cx="12" cy="5.5" rx="7" ry="2.5"/><path d="M5 5.5v13c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-13M5 10c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5M5 14.5c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5"/></>,
    search: <><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    close: <path d="m6 6 12 12M18 6 6 18"/>,
    bolt: <path d="m13 2-9 12h7l-1 8 10-12h-7Z"/>,
    chevron: <path d="m6 9 6 6 6-6"/>,
    previous: <path d="m15 5-7 7 7 7"/>,
    next: <path d="m9 5 7 7-7 7"/>,
    eye: <><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/></>,
    more: <><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></>,
    download: <><path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/></>,
    print: <><path d="M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6zM17 12h1"/></>,
    layers: <><path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"/></>,
    arrow: <path d="M4 12h15m-6-6 6 6-6 6"/>,
    edit: <path d="m4 16-1 5 5-1L20 8l-4-4L4 16Zm10-10 4 4"/>,
    phone: <path d="m7 3 3 4-2 3a13 13 0 0 0 6 6l3-2 4 3v3a2 2 0 0 1-2 2C10 22 2 14 2 5a2 2 0 0 1 2-2z"/>,
    mail: <path d="M3 5h18v14H3zM3 6l9 7 9-7"/>,
    pin: <path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z M14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z"/>,
    refresh: <><path d="M20 11a8 8 0 0 0-14-5L4 8m0-5v5h5m-5 5a8 8 0 0 0 14 5l2-2m0 5v-5h-5"/></>,
    logout: <><path d="M10 17l5-5-5-5M15 12H3"/><path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6"/></>,
  };
  return <svg {...common}>{paths[name] || paths.overview}</svg>;
}

function formatStaffDate(value) {
  return value ? String(value).split('-').reverse().join('/') : '—';
}

function formatStaffMoney(value) {
  return `${Number(value || 0).toLocaleString('vi-VN')} ₫`;
}

const clinicToday = () => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const createCounterRequestKey = () => globalThis.crypto?.randomUUID?.()
  || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, value => {
    const random = Math.floor(Math.random() * 16);
    return (value === 'x' ? random : (random & 0x3) | 0x8).toString(16);
  });

const defaultPatientEntry = { id: '', query: '' };
const defaultAppointmentEntry = { id: '', status: 'all' };

export default function StaffWorkspace({ user, onLogout }) {
  const [activeView, setActiveView] = useState(staffViewFromPath);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [code, setCode] = useState('');
  const [receptionSearchMode, setReceptionSearchMode] = useState('code');
  const [lookupComplete, setLookupComplete] = useState(false);
  const [recentReception, setRecentReception] = useState([]);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [fullPaymentConfirmed, setFullPaymentConfirmed] = useState(false);
  const [identityConfirmed, setIdentityConfirmed] = useState(false);
  const [emergencyHandoffConfirmed, setEmergencyHandoffConfirmed] = useState(false);
  const [emergencyHandoffReason, setEmergencyHandoffReason] = useState('');
  const [counterCashReceived, setCounterCashReceived] = useState('');
  const [counterRequestKey, setCounterRequestKey] = useState('');
  const [selectedAppointmentId, setSelectedAppointmentId] = useState('');
  const [checkInMessage, setCheckInMessage] = useState('');
  const [completedReception, setCompletedReception] = useState(null);
  const [referralId, setReferralId] = useState('');
  const [rows, setRows] = useState([]);
  const appointmentLoadSequence = useRef(0);
  const [appointmentsError, setAppointmentsError] = useState('');
  const [message, setMessage] = useState('');
  const [createdAppointment, setCreatedAppointment] = useState(null);
  const [busy, setBusy] = useState(false);
  const [patientEntry, setPatientEntry] = useState(defaultPatientEntry);
  const [walkInPatient, setWalkInPatient] = useState(null);
  const [bookingError, setBookingError] = useState('');
  const [date, setDate] = useState(clinicToday);
  const [appointmentDate, setAppointmentDate] = useState(clinicToday);
  const [appointmentEntry, setAppointmentEntry] = useState(defaultAppointmentEntry);
  const [paymentDate, setPaymentDate] = useState(clinicToday);
  const [overviewDate, setOverviewDate] = useState(clinicToday);
  const [overviewResult, setOverviewResult] = useState(null);
  const [overviewRevision, setOverviewRevision] = useState(0);
  const [slots, setSlots] = useState([]);
  const [slotId, setSlotId] = useState('');
  const [reason, setReason] = useState('');
  const [cashReceived, setCashReceived] = useState(false);
  const selectedSlot = slots.find(slot => slot.id === slotId);
  const needsDeposit = Number(selectedSlot?.deposit_amount || 0) > 0;

  function selectView(viewId) {
    const view = STAFF_VIEWS.find(item => item.id === viewId) || STAFF_VIEWS[0];
    setActiveView(view.id);
    if (view.id === 'patients') setPatientEntry(defaultPatientEntry);
    const path = view.slug ? `/nhan-vien/${view.slug}` : '/nhan-vien';
    if (window.location.pathname !== path) window.history.pushState({}, '', path);
  }

  useEffect(() => {
    const onPopState = () => setActiveView(staffViewFromPath());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const request = useCallback(async (path, options = {}) => {
    const send = async token => {
      const response = await fetch(`${apiBaseUrl}${path}`, {
        ...options,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      });
      let body = {};
      try { body = await response.json(); } catch { /* The API may return an empty error response. */ }
      return { response, body };
    };
    let token = await user.getIdToken();
    let { response, body } = await send(token);
    if (response.status === 401) {
      try { token = await user.getIdToken(true); }
      catch { throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng xuất rồi đăng nhập lại.'); }
      ({ response, body } = await send(token));
    }
    if (!response.ok) {
      const messages = {
        'Check-in is only available on appointment day': 'Không thể tiếp nhận lịch này hôm nay vì ngày khám đã hẹn không phải hôm nay. Vui lòng xử lý đổi lịch theo quy trình phòng khám.',
        'Appointment is not open for check-in': 'Lịch chưa ở trạng thái được phép tiếp nhận hoặc bác sĩ đang báo vắng. Hãy kiểm tra trạng thái lịch.',
        'Patient identity does not match': 'Họ tên hoặc số điện thoại không khớp hồ sơ đặt lịch. Hãy kiểm tra lại thông tin với người bệnh.',
        'No active department head is configured for this specialty': 'Chưa thể check-in: chuyên khoa này chưa có tài khoản bác sĩ trưởng đang hoạt động. Vui lòng báo quản trị viên cấu hình trước khi tiếp nhận.',
        'Referral check-in is only available on the scheduled day': 'Chỉ có thể check-in lượt chuyển khoa đúng ngày hẹn.',
        'The original visit must be checked in and active': 'Lượt khám gốc chưa được check-in hoặc đã kết thúc; hãy kiểm tra với trưởng khoa.',
        'Counter must explicitly confirm full payment': 'Cần xác nhận đã đối chiếu và thu đủ phí khám tại quầy trước khi check-in.',
        'Outstanding amount does not match the consultation balance': 'Số tiền xác nhận không khớp số còn phải thu. Tải lại lịch để đối chiếu số dư mới nhất.',
        'Payment review is required before counter settlement': 'Có giao dịch thanh toán đang chờ hoặc khoản đã hoàn. Hãy đối soát trước khi thu thêm tại quầy.',
        'Recorded payments exceed consultation fee': 'Số tiền đã ghi nhận vượt phí khám. Tạm dừng check-in và nhờ quản trị viên đối soát.',
        'Appointment is not open for counter check-in': 'Lịch không còn ở trạng thái được phép tiếp nhận hoặc bác sĩ đang báo vắng.',
        'A waiting referred examination was not found': 'Lượt chuyển khoa không còn ở trạng thái chờ tiếp nhận.',
      };
      const error = new Error(messages[body.message] || body.message || 'Không thể xử lý yêu cầu.');
      error.status = response.status;
      throw error;
    }
    return body.data;
  }, [user]);

  const today = clinicToday();
  const readsOverviewDay = ['overview', 'reception', 'appointments', 'payments'].includes(activeView);
  const includePaymentMethods = activeView === 'payments';
  const dashboardDate = { overview: overviewDate, reception: today, appointments: appointmentDate, payments: paymentDate }[activeView];
  useEffect(() => {
    if (!readsOverviewDay) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ date: dashboardDate });
    if (includePaymentMethods) params.set('paymentMethods', '1');
    request(`/api/staff/appointments?${params}`, { signal: controller.signal }).then(
      dayRows => { if (!controller.signal.aborted) setOverviewResult({ date: dashboardDate, revision: overviewRevision, includePaymentMethods, rows: dayRows }); },
      error => { if (!controller.signal.aborted) setOverviewResult({ date: dashboardDate, revision: overviewRevision, includePaymentMethods, error: error.message }); },
    );
    return () => controller.abort();
  }, [readsOverviewDay, dashboardDate, overviewRevision, includePaymentMethods, request]);

  const overview = overviewResult?.date === overviewDate ? overviewResult : null;
  const overviewLoading = overview?.revision !== overviewRevision;
  const receptionDay = overviewResult?.date === today ? overviewResult : null;
  const appointmentsDay = overviewResult?.date === appointmentDate ? overviewResult : null;
  const paymentDay = overviewResult?.includePaymentMethods && overviewResult.date === paymentDate ? overviewResult : null;
  const refreshOverview = () => setOverviewRevision(value => value + 1);

  async function load(searchCode = '', searchMode = '') {
    const sequence = ++appointmentLoadSequence.current;
    setBusy(true);
    setAppointmentsError('');
    setCheckInMessage('');
    setLookupComplete(false);
    try {
      const searchValue = searchCode.trim();
      const searchBy = ['name', 'phone'].includes(searchMode) ? searchMode : '';
      const isAppointmentCode = !searchBy && /^MHA[0-9]{6}-[0-9]+$/i.test(searchValue);
      if (searchMode === 'code' && !isAppointmentCode && !/^MHP-[0-9A-F]{12}$/i.test(searchValue)) throw new Error('Nhập mã lịch hẹn hoặc mã bệnh nhân hợp lệ.');
      const query = searchValue
        ? isAppointmentCode ? `?code=${encodeURIComponent(searchValue)}` : `?${new URLSearchParams({ query: searchValue, ...(searchBy && { searchBy }) })}`
        : '';
      const appointments = await request(`/api/staff/appointments${query}`);
      if (sequence !== appointmentLoadSequence.current) return;
      setRows(appointments);
      const exactMatch = isAppointmentCode && appointments.length === 1 ? appointments[0] : null;
      setLookupComplete(Boolean(searchValue));
      if (exactMatch) {
        setReceptionSearchMode('code');
        const recent = { id: exactMatch.id, code: exactMatch.code, patient_name: exactMatch.patient_name };
        setRecentReception(previous => [recent, ...previous.filter(item => item.id !== recent.id)].slice(0, 5));
      }
      const matchingReferral = (exactMatch?.referral_checkins || []).find(referral => !referral.referral_checked_in_at)
        || (exactMatch?.referral_checkins || [])[0];
      setReferralId(matchingReferral?.id || '');
      setSelectedAppointmentId(exactMatch?.id || '');
      setName(exactMatch?.patient?.full_name || exactMatch?.patient_name || '');
      setPhone(exactMatch?.patient?.phone || exactMatch?.patient_phone || '');
      setIdentityConfirmed(false);
      setFullPaymentConfirmed(false);
      setEmergencyHandoffConfirmed(false);
      setEmergencyHandoffReason('');
      setCounterCashReceived('');
      setCounterRequestKey(exactMatch ? createCounterRequestKey() : '');
      setMessage(searchValue
        ? appointments.length === 1 && exactMatch
          ? 'Đã tìm thấy lịch theo mã. Kiểm tra thông tin trên giấy tờ và xác nhận tại quầy.'
          : appointments.length > 0
            ? `Có ${appointments.length} kết quả phù hợp. Chọn đúng lịch hẹn để tiếp tục.`
            : 'Không tìm thấy lịch phù hợp. Kiểm tra mã hẹn, mã bệnh nhân, họ tên hoặc số điện thoại.'
        : '');
    } catch (error) {
      if (sequence !== appointmentLoadSequence.current) return;
      setSelectedAppointmentId(''); setRows([]); setAppointmentsError(error.message); setMessage(error.message);
    } finally {
      if (sequence === appointmentLoadSequence.current) setBusy(false);
    }
  }

  async function checkIn(event, emergencyTransfer = false) {
    event.preventDefault();
    if (busy || (emergencyTransfer ? !canEmergencyHandoff : !canCheckIn)) return;
    setBusy(true);
    setCheckInMessage('');
    try {
      const tenderedAmount = Number(counterCashReceived || 0);
      const requestKey = counterRequestKey || createCounterRequestKey();
      if (!identityConfirmed) throw new Error('Xác nhận đã đối chiếu đúng người bệnh trước khi tiếp tục.');
      if (emergencyTransfer && emergencyHandoffReason.trim().length < 10) throw new Error('Ghi lý do bàn giao khẩn cấp từ 10 ký tự trước khi tiếp tục.');
      const result = selectedReferral
        ? await request('/api/staff/referral-check-in', { method: 'POST', body: JSON.stringify({ code, encounterId: selectedReferral.id, patientName: name, phone, cashReceived: tenderedAmount, confirmFullPayment: fullPaymentConfirmed, idempotencyKey: requestKey }) })
        : await request('/api/staff/check-in', { method: 'POST', body: JSON.stringify({ code, patientName: name, phone,
          cashReceived: emergencyTransfer ? 0 : tenderedAmount, confirmFullPayment: emergencyTransfer ? false : fullPaymentConfirmed,
          idempotencyKey: requestKey, emergencyTransfer, emergencyReason: emergencyTransfer ? emergencyHandoffReason.trim() : undefined }) });
      await load(code);
      refreshOverview();
      setMessage('');
      setCompletedReception({ ...selectedAppointment, ...(result || {}), payment: result?.payment || null,
        referral: selectedReferral || null, paymentOnly: !selectedReferral && Boolean(selectedAppointment.checked_in_at) });
      setIdentityConfirmed(false);
      setFullPaymentConfirmed(false);
      setEmergencyHandoffConfirmed(false);
      setEmergencyHandoffReason('');
      setCounterCashReceived('');
      setCounterRequestKey('');
    } catch (error) { setCheckInMessage(error.message); }
    finally { setBusy(false); }
  }

  async function loadSlots() {
    setBusy(true);
    setBookingError('');
    try { setSlots(await request(`/api/staff/slots?date=${encodeURIComponent(date)}`)); }
    catch (error) { setBookingError(error.message); }
    finally { setBusy(false); }
  }

  async function bookAtCounter(event) {
    event.preventDefault();
    if (!walkInPatient || !slotId || busy) return;
    const patient = walkInPatient;
    setBusy(true);
    setBookingError('');
    try {
      const result = await request('/api/staff/bookings', { method: 'POST', body: JSON.stringify({ patientId: patient.id, slotId, reason, cashDepositReceived: cashReceived }) });
      setCreatedAppointment({ code: result.appointment_code, name: patient?.full_name || '', email: patient?.email || '',
        date, time: selectedSlot ? `${selectedSlot.start_time.slice(0, 5)}–${selectedSlot.end_time.slice(0, 5)}` : '',
        doctor: selectedSlot?.doctors?.full_name || '' });
      setCode(result.appointment_code);
      setName(patient?.full_name || '');
      setPhone(patient?.phone || '');
      setCashReceived(false); setSlotId('');
      await load(result.appointment_code);
      await loadSlots();
      document.getElementById('staff-checkin-heading')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setMessage(`${needsDeposit ? 'Đã tạo lịch và ghi nhận tiền cọc tại quầy.' : 'Đã tạo lịch khám miễn phí.'} Mã hẹn: ${result.appointment_code}. Hãy đối chiếu họ tên và ngày sinh trên giấy tờ rồi xác nhận check-in nếu lịch khám là hôm nay; lịch ngày khác sẽ được tiếp nhận vào đúng ngày hẹn.`);
    } catch (error) { setBookingError(error.message); }
    finally { setBusy(false); }
  }

  const formatDate = formatStaffDate;
  const activePage = STAFF_VIEWS.find(view => view.id === activeView) || STAFF_VIEWS[0];
  const staffName = user?.displayName || user?.email || 'Nhân viên tiếp nhận';
  const staffAvatarUrl = user?.photoURL || user?.photoUrl || '';
  const staffInitials = String(staffName).trim().split(/\s+/).slice(-2).map(part => part[0]).join('').toLocaleUpperCase('vi') || 'LT';
  const resetReception = (value = '') => {
    setCode(value);
    setSelectedAppointmentId('');
    setReferralId('');
    setLookupComplete(false);
    setCompletedReception(null);
    setCreatedAppointment(null);
    setIdentityConfirmed(false);
    setFullPaymentConfirmed(false);
    setEmergencyHandoffConfirmed(false);
    setEmergencyHandoffReason('');
    setCounterCashReceived('');
    setCounterRequestKey('');
    setAppointmentsError('');
    setCheckInMessage('');
    setMessage('');
  };
  const openReceptionFor = async row => {
    resetReception(row.code);
    setReceptionSearchMode('code');
    selectView('reception');
    await load(row.code);
  };
  const openOverviewAppointments = (row, status = 'all') => {
    setAppointmentDate(overviewDate);
    setAppointmentEntry({ id: row?.id || '', status });
    selectView('appointments');
  };
  const openAppointmentPatient = row => {
    selectView('patients');
    setPatientEntry({ id: row.patient?.id || '', query: row.patient?.id ? '' : row.patient?.phone || row.patient_phone || row.patient_name || '' });
  };
  const openPatientAppointment = visit => {
    setAppointmentDate(visit.appointment_date);
    setAppointmentEntry({ id: visit.id, status: 'all' });
    selectView('appointments');
  };
  const startPatientBooking = profile => {
    resetReception();
    setWalkInPatient(profile);
    setBookingError('');
    setSlots([]);
    setSlotId('');
    setReason('');
    setCashReceived(false);
    setDate(today);
    selectView('reception');
    window.requestAnimationFrame(() => document.getElementById('staff-counter-heading')?.scrollIntoView({ block: 'start' }));
  };
  const selectedAppointment = selectedAppointmentId ? rows.find(row => row.id === selectedAppointmentId) : null;
  const selectedReferral = selectedAppointment?.referral_checkins?.find(referral => referral.id === referralId) || null;
  const referralCheckInMode = Boolean(selectedReferral);
  const requiresIdentityCheck = Boolean(selectedAppointment && (!selectedAppointment.checked_in_at
    || !selectedAppointment.full_payment_confirmed_at || referralCheckInMode));
  const amountDue = Number(selectedAppointment?.amount_due || 0);
  const balanceKnown = selectedAppointment?.amount_due != null && Number.isFinite(amountDue) && amountDue >= 0;
  const paymentReview = selectedAppointment?.payment_review_required || ['pending', 'refunded'].includes(selectedAppointment?.payment_status);
  const paymentReady = balanceKnown && !paymentReview && (amountDue === 0
    || (Number.isSafeInteger(Number(counterCashReceived)) && Number(counterCashReceived) >= amountDue));
  const visitCheckedIn = Boolean(referralCheckInMode ? selectedReferral.referral_checked_in_at : selectedAppointment?.checked_in_at);
  const paymentOnly = !referralCheckInMode && visitCheckedIn && !selectedAppointment.full_payment_confirmed_at;
  const visitDay = selectedReferral?.date || selectedAppointment?.appointment_date;
  const appointmentIssue = !selectedAppointment ? ''
    : !['pending', 'confirmed'].includes(selectedAppointment.status) ? 'Lịch không còn ở trạng thái được phép tiếp nhận.'
    : referralCheckInMode && (selectedAppointment.status !== 'confirmed' || !selectedAppointment.checked_in_at) ? 'Lượt khám gốc cần được tiếp nhận và còn hiệu lực.'
    : selectedAppointment.clinician_absent ? 'Bác sĩ đang được ghi nhận vắng mặt.'
    : visitDay !== today ? `Lịch hẹn ngày ${formatDate(visitDay)}. Chỉ tiếp nhận hoặc đối soát tại quầy vào đúng ngày hẹn.` : '';
  const canCheckIn = Boolean(selectedAppointment && !appointmentIssue && (!visitCheckedIn || paymentOnly)
    && identityConfirmed && paymentReady && fullPaymentConfirmed);
  const emergencyHandoffBlockers = [];
  if (!selectedAppointment) emergencyHandoffBlockers.push('Tra cứu và chọn lịch hẹn trước.');
  if (selectedReferral) emergencyHandoffBlockers.push('Bàn giao khẩn cấp cần gắn với lịch khám gốc.');
  if (selectedAppointment?.checked_in_at) emergencyHandoffBlockers.push('Lịch này đã check-in.');
  if (selectedAppointment && !['pending', 'confirmed'].includes(selectedAppointment.status)) emergencyHandoffBlockers.push('Lịch không còn hiệu lực.');
  if (selectedAppointment?.clinician_absent) emergencyHandoffBlockers.push('Bác sĩ phụ trách đang vắng mặt.');
  if (selectedAppointment && selectedAppointment.appointment_date !== today) emergencyHandoffBlockers.push('Chỉ bàn giao trong ngày khám đã hẹn.');
  if (selectedAppointment && !selectedAppointment.doctors?.full_name) emergencyHandoffBlockers.push('Lịch chưa có bác sĩ phụ trách.');
  if (requiresIdentityCheck && !identityConfirmed) emergencyHandoffBlockers.push('Cần xác minh đúng người bệnh.');
  const canEmergencyHandoff = Boolean(selectedAppointment && emergencyHandoffConfirmed
    && emergencyHandoffReason.trim().length >= 10 && emergencyHandoffBlockers.length === 0);
  const staffNavGroups = [
    { label: 'Tổng quan', ids: ['overview'] },
    { label: 'Tiếp nhận & lịch hẹn', ids: ['appointments', 'reception'] },
    { label: 'Hồ sơ & tra cứu', ids: ['patients'] },
    { label: 'Thanh toán & hỗ trợ', ids: ['payments'] },
  ];

  return <div className="staff-workspace">
    <aside className="staff-sidebar" aria-label="Không gian làm việc lễ tân">
      <a className="staff-brand-lockup" href="/nhan-vien" aria-label="MidHealth - về trang tổng quan">
        <strong className="staff-wordmark"><MidHealthBrandMark />Mid<span>Health</span></strong>
        <small>KHU VỰC LỄ TÂN</small>
      </a>
      <nav className="staff-sidebar-nav" aria-label="Điều hướng lễ tân">
        {staffNavGroups.map(group => <section className="staff-nav-group" key={group.label} aria-label={group.label}>
          <span className="staff-nav-caption">{group.label}</span>
          {group.ids.map(id => {
            const view = STAFF_VIEWS.find(item => item.id === id);
            return <button key={view.id} className={`staff-nav-item ${activeView === view.id ? 'is-active' : ''}`} type="button" aria-current={activeView === view.id ? 'page' : undefined} onClick={() => {
              setAccountMenuOpen(false);
              if (view.id === 'appointments' && activeView !== 'appointments') setAppointmentEntry(defaultAppointmentEntry);
              selectView(view.id);
            }}><StaffIcon name={view.icon} /><span>{view.label}</span></button>;
          })}
        </section>)}
      </nav>
      <div className="staff-sidebar-footer"><span className="staff-avatar" aria-hidden="true">{staffAvatarUrl ? <img src={staffAvatarUrl} alt="" /> : staffInitials}</span><span className="staff-sidebar-user"><strong>{staffName}</strong><small>Lễ tân</small></span></div>
    </aside>
    <div className="staff-app-frame">
      <header className="staff-topbar"><div className="staff-breadcrumb"><StaffIcon name="overview" size={17} /><a href="/nhan-vien">MidHealth</a><span aria-hidden="true">/</span><span>Lễ tân</span><span aria-hidden="true">/</span><strong>{activePage.label}</strong></div><div className="staff-header-actions"><div className="staff-account-menu"><button className="staff-account-trigger" type="button" aria-label={`Tài khoản ${staffName}`} aria-haspopup="menu" aria-expanded={accountMenuOpen} onClick={() => setAccountMenuOpen(value => !value)}><span className="staff-header-avatar">{staffAvatarUrl ? <img src={staffAvatarUrl} alt="" /> : staffInitials}</span><span className="staff-account-copy"><strong>{staffName}</strong><small>Lễ tân</small></span><span className="staff-account-chevron" aria-hidden="true"><StaffIcon name="chevron" size={16} /></span></button>{accountMenuOpen && <div className="staff-account-popover" role="menu"><button type="button" role="menuitem" onClick={() => { setAccountMenuOpen(false); onLogout(); }}><StaffIcon name="logout" size={17} />Đăng xuất</button></div>}</div></div></header>
      <main className="staff-main staff-main-overview">
      <div className="staff-workspace-content">
      {activeView === 'overview' && <StaffOverview date={overviewDate} today={today} onDateChange={setOverviewDate} rows={overview?.rows}
        loading={overviewLoading} error={overview?.error} onRefresh={refreshOverview} onAppointments={openOverviewAppointments}
        onNavigate={selectView} onReception={openReceptionFor} onPatient={openAppointmentPatient} Icon={StaffIcon} />}

      {activeView === 'appointments' && <StaffAppointments today={today} date={appointmentDate} entry={appointmentEntry}
        rows={appointmentsDay?.rows} loading={appointmentsDay?.revision !== overviewRevision} error={appointmentsDay?.error}
        request={request} onDateChange={setAppointmentDate} onRefresh={refreshOverview} onPatient={openAppointmentPatient}
        onReception={openReceptionFor} formatDate={formatDate} Icon={StaffIcon} />}

      {activeView === 'payments' && <StaffPayments date={paymentDate} today={today} rows={paymentDay?.rows}
        loading={paymentDay?.revision !== overviewRevision} error={paymentDay?.error} request={request}
        createRequestKey={createCounterRequestKey} listRevision={overviewRevision} onDateChange={setPaymentDate}
        onRefresh={refreshOverview} formatDate={formatDate} money={formatStaffMoney} Icon={StaffIcon} />}

      {activeView === 'reception' && <StaffReception today={today} day={receptionDay}
        dayLoading={receptionDay?.revision !== overviewRevision}
        onRefresh={() => { refreshOverview(); if (selectedAppointment && !completedReception) load(selectedAppointment.code); }}
        lookup={{ value: code, mode: receptionSearchMode, rows, searched: lookupComplete, recent: recentReception, busy,
          error: appointmentsError, notice: !createdAppointment && selectedAppointment ? message : '', onChange: resetReception,
          onModeChange: mode => { resetReception(); setReceptionSearchMode(mode); },
          onSearch: () => { setCompletedReception(null); load(code, receptionSearchMode); },
        }}
        visit={{ appointment: selectedAppointment, referral: selectedReferral, checkedIn: visitCheckedIn,
          identity: identityConfirmed, identityRequired: requiresIdentityCheck, issue: appointmentIssue, paymentOnly,
          error: checkInMessage, canSubmit: canCheckIn,
          onIdentityChange: value => { setIdentityConfirmed(value); setFullPaymentConfirmed(false); },
          onReferralChange: id => { setReferralId(id); setCounterCashReceived(''); setFullPaymentConfirmed(false); setCheckInMessage(''); setCounterRequestKey(createCounterRequestKey()); },
        }}
        cash={{ tender: counterCashReceived, due: amountDue, known: balanceKnown, review: paymentReview,
          ready: paymentReady, confirmed: fullPaymentConfirmed, onConfirm: setFullPaymentConfirmed,
          onTenderChange: value => { setCounterCashReceived(value); setFullPaymentConfirmed(false); },
        }}
        emergency={{ visible: Boolean(selectedAppointment && !selectedAppointment.checked_in_at && !referralCheckInMode && (amountDue > 0 || paymentReview || !balanceKnown)),
          confirmed: emergencyHandoffConfirmed, reason: emergencyHandoffReason, reasons: emergencyHandoffBlockers,
          canSubmit: canEmergencyHandoff, onConfirm: setEmergencyHandoffConfirmed, onReasonChange: setEmergencyHandoffReason,
          onSubmit: event => checkIn(event, true),
        }}
        result={completedReception} onOpen={openReceptionFor} onPatient={openAppointmentPatient}
        onSubmit={checkIn} onClear={() => resetReception()} formatDate={formatDate} money={formatStaffMoney} Icon={StaffIcon}>
        {createdAppointment && <>
          {message && !appointmentsError && <p className="staff-feedback" role="status">{message}</p>}
          <aside className="staff-appointment-receipt" aria-live="polite">
            <div><strong>Mã hẹn đã tạo</strong><b>{createdAppointment.code}</b><span>{createdAppointment.name} · {formatDate(createdAppointment.date)} {createdAppointment.time}{createdAppointment.doctor ? ` · ${createdAppointment.doctor}` : ''}</span>
              <small>{createdAppointment.email ? `Thông tin lịch và mã hẹn sẽ được gửi tới ${createdAppointment.email} sau khi lịch được xác nhận, nếu dịch vụ email đang hoạt động.` : 'Người bệnh chưa cung cấp email: hãy ghi mã hẹn lên phiếu hoặc nhắn lại cho người bệnh trước khi kết thúc tiếp nhận.'}</small></div>
            <button className="staff-button staff-button-secondary" type="button" onClick={async () => {
              try { await navigator.clipboard.writeText(createdAppointment.code); setMessage('Đã sao chép mã hẹn.'); }
              catch { setMessage('Không sao chép được mã tự động. Vui lòng ghi lại mã hẹn hiển thị bên cạnh.'); }
            }}>Sao chép mã</button>
          </aside>
        </>}
      </StaffReception>}

      {activeView === 'patients' && <StaffPatientDirectory today={today} entry={patientEntry} request={request} formatDate={formatDate}
        onAppointments={openPatientAppointment} onBook={startPatientBooking} Icon={StaffIcon} />}

      {activeView === 'reception' && <section className="staff-panel" aria-labelledby="staff-counter-heading">
        <details className="staff-intake-walk-in" open={Boolean(walkInPatient)}>
        <summary id="staff-counter-heading">Đăng ký khám tại quầy</summary>
        {!walkInPatient && <div className="staff-inline-notice"><span>Hãy tìm hoặc tạo hồ sơ trước khi lập lịch mới.</span><button className="staff-link-button" type="button" onClick={() => selectView('patients')}>Mở hồ sơ bệnh nhân</button></div>}
        <div className="staff-subsection"><h3>Chọn lịch khám và xác nhận tại quầy</h3>
          <form className="staff-form-grid staff-booking-form" onSubmit={bookAtCounter}>
            {walkInPatient && <div className="staff-inline-notice staff-field-wide"><div><strong>{walkInPatient.full_name}</strong><span> · {formatDate(walkInPatient.date_of_birth)} · {walkInPatient.phone}</span></div>
              <button className="staff-link-button" type="button" disabled={busy} onClick={() => selectView('patients')}>Đổi bệnh nhân</button></div>}
            {bookingError && <p className="staff-record-save-error staff-field-wide" role="alert">{bookingError}</p>}
            <label><span>Ngày khám</span><input aria-label="Ngày khám tại quầy" type="date" required min={clinicToday()} value={date} onChange={event => { setDate(event.target.value); setSlots([]); setSlotId(''); }} /></label>
            <button className="staff-button staff-button-secondary staff-booking-load" type="button" disabled={busy} onClick={loadSlots}>Tải khung giờ</button>
            <label className="staff-field-wide"><span>Khung giờ còn chỗ</span><select aria-label="Khung giờ còn chỗ" required value={slotId} onChange={event => setSlotId(event.target.value)}><option value="">Chọn khung giờ</option>{slots.map(slot => <option key={slot.id} value={slot.id}>{slot.start_time.slice(0, 5)} · {slot.doctors?.full_name} · {slot.clinic_specialties?.name} · Cọc {formatStaffMoney(slot.deposit_amount)}</option>)}</select></label>
            <label className="staff-field-wide"><span>Lý do khám (không bắt buộc)</span><input aria-label="Lý do khám không bắt buộc" placeholder="Không nhập thông tin nhạy cảm không cần thiết" maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} /></label>
            {needsDeposit && <label className="staff-cash-confirm"><input type="checkbox" required checked={cashReceived} onChange={event => setCashReceived(event.target.checked)} /> Đã nhận tiền cọc tại quầy</label>}
            <div className="staff-form-actions"><button className="staff-button staff-button-primary" type="submit" disabled={busy || !walkInPatient || !slotId || (needsDeposit && !cashReceived)}>Tạo lịch khám</button></div>
          </form>
        </div>
        </details>
      </section>}
    </div>
      </main>
    </div>
  </div>;
}
