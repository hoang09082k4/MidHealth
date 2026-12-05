import { useEffect, useMemo, useRef, useState } from 'react';
import { AdminAvatar, AdminIcon, AdminPageHeader, AdminStatusBadge } from './admin_ui';
import './admin_appointments.css';

const statusLabels = {
  pending: 'Chờ xác nhận', confirmed: 'Đã xác nhận', in_progress: 'Đang khám', completed: 'Đã hoàn thành',
  cancelled: 'Đã hủy', no_show: 'Không đến', paid: 'Đã thanh toán',
  unpaid: 'Chưa thanh toán', failed: 'Thanh toán lỗi', refunded: 'Đã hoàn tiền',
};
const appointmentStatuses = ['pending', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show'];
const emptyFilters = {
  search: '', dateFrom: '', dateTo: '', createdFrom: '', createdTo: '', doctorId: '',
  specialtyId: '', status: '', paymentStatus: '', paymentMethod: '', paymentProvider: '', exception: '', tab: '',
};

function requestedScope(request) {
  if (request?.scope === 'next_24_hours') return 'next_24_hours';
  return request?.scope === 'all' || request?.status || request?.search || request?.appointmentId ? 'all' : 'today';
}

function requestedFilters(request) {
  const scope = requestedScope(request);
  return {
    ...emptyFilters, ...dateFilters(scope), status: request?.status || '',
    search: request?.search || request?.appointmentId || '',
    tab: scope === 'next_24_hours' ? scope : '',
  };
}

function dateFilters(scope) {
  const today = clinicToday();
  if (scope === 'today') return { dateFrom: today, dateTo: today };
  if (scope === 'upcoming') {
    const tomorrow = new Date(`${today}T00:00:00Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    return { dateFrom: tomorrow.toISOString().slice(0, 10), dateTo: '' };
  }
  return { dateFrom: '', dateTo: '' };
}

function appointmentCode(appointment) {
  return appointment.queue_tickets?.[0]?.appointment_code || appointment.id.slice(0, 8).toUpperCase();
}

function AppointmentDialog({ children, className, titleId, onClose, busy = false, split = false, dialogRef, onReady }) {
  const localRef = useRef(null);
  const ref = dialogRef || localRef;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  useEffect(() => {
    const dialog = ref.current;
    const media = window.matchMedia('(min-width: 1570px)');
    function showDialog() {
      if (dialog.open) dialog.close();
      if (split && media.matches) dialog.show();
      else dialog.showModal();
      onReadyRef.current?.();
    }
    showDialog();
    if (split) media.addEventListener('change', showDialog);
    return () => {
      if (split) media.removeEventListener('change', showDialog);
      dialog.close();
    };
  }, [ref, split]);

  return <dialog
    ref={ref}
    className={className}
    aria-labelledby={titleId}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onKeyDown={event => {
      if (event.key === 'Escape' && !busy && !event.currentTarget.matches(':modal')) onClose();
    }}
    onClick={event => {
      if (busy || event.target !== event.currentTarget || !event.currentTarget.matches(':modal')) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right
        || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
    }}
  >{children}</dialog>;
}

function clinicToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

function appointmentTime(appointment) {
  const start = String(appointment.appointment_start_time || appointment.appointment_time || '').slice(0, 5);
  const end = String(appointment.appointment_end_time || '').slice(0, 5);
  if (start && end) return `${start} – ${end}`;
  return appointment.appointment_time_text || start || 'Chưa có giờ';
}

function appointmentIsInProgress(appointment) {
  return appointment.status === 'confirmed'
    && (appointment.clinical_encounters || []).some(encounter => encounter.status === 'in_progress');
}

const toDate = value => value ? new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(`${value}T00:00:00+07:00`)) : '—';
const toDateTime = value => value ? new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(value)) : '—';
const money = value => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(Number(value || 0));
const number = value => new Intl.NumberFormat('vi-VN').format(Number(value || 0));

function phonePreview(value = '') {
  const digits = String(value).replace(/\D/g, '');
  if (digits.length < 7) return value || 'Chưa có số điện thoại';
  return `${digits.slice(0, 3)}••••${digits.slice(-3)}`;
}

function appointmentRequestError(error, fallback) {
  if (error?.status === 404) {
    return 'Không tìm thấy dữ liệu lịch hẹn. Hãy tải lại danh sách và thử lại.';
  }
  return error?.message || fallback;
}

function hasPaymentReview(appointment) {
  return ['pending', 'refunded'].includes(appointment.payment_status)
    || (appointment.payments || []).some(payment => ['pending', 'refunded'].includes(payment.status));
}

function canConfirmAppointment(appointment) {
  if (appointment.status !== 'pending' || hasPaymentReview(appointment)) return false;
  return Number(appointment.deposit_amount || 0) > 0
    ? appointment.payment_status === 'paid'
    : ['paid', 'unpaid', 'failed'].includes(appointment.payment_status);
}

function canCancelAppointment(appointment) {
  return ['pending', 'confirmed'].includes(appointment.status)
    && ['unpaid', 'failed'].includes(appointment.payment_status)
    && !appointment.checked_in_at
    && !hasPaymentReview(appointment)
    && !(appointment.payments || []).some(payment => ['paid'].includes(payment.status))
    && !(appointment.clinical_encounters || []).some(encounter => ['in_progress', 'completed'].includes(encounter.status));
}

function canMarkNoShow(appointment) {
  if (appointment.status !== 'confirmed' || appointment.checked_in_at || hasPaymentReview(appointment)
    || appointment.clinician_absent
    || (appointment.clinical_encounters || []).some(encounter => ['in_progress', 'completed'].includes(encounter.status))) return false;
  const time = String(appointment.appointment_start_time || appointment.appointment_time || '').slice(0, 8);
  if (!appointment.appointment_date || !time) return false;
  const scheduledAt = Date.parse(`${appointment.appointment_date}T${time}+07:00`);
  const waitMinutes = 15 + Math.max(0, Number(appointment.delay_minutes) || 0);
  return Number.isFinite(scheduledAt) && Date.now() >= scheduledAt + waitMinutes * 60_000;
}

function StatusBadge({ value }) {
  const tone = value === 'confirmed' || value === 'paid' ? 'success'
    : value === 'pending' || value === 'unpaid' ? 'warning'
      : value === 'no_show' ? 'neutral'
        : value === 'failed' || value === 'cancelled' ? 'danger'
          : value === 'refunded' || value === 'completed' ? 'violet' : 'info';
  return <AdminStatusBadge status={value} label={statusLabels[value] || value || 'Chưa rõ'} tone={tone} className="admin-appointment-badge" />;
}

function auditTitle(event) {
  if (event.event_type === 'appointment_status_updated') return `Đổi trạng thái: ${statusLabels[event.status_after] || event.status_after || 'đã cập nhật'}`;
  if (event.event_type === 'appointment_checked_in') return 'Tiếp nhận người bệnh';
  if (event.event_type === 'clinician_marked_absent') return 'Ghi nhận bác sĩ vắng';
  if (event.event_type === 'clinician_delay_updated') return 'Ghi nhận bác sĩ trễ';
  if (event.event_type === 'appointment_rescheduled') return 'Chuyển khung giờ khám';
  if (event.event_type === 'appointment_cancelled_by_patient') return 'Người bệnh hủy lịch';
  if (event.event_type === 'appointment_cancelled_by_payment') return 'Hủy lịch sau đối soát';
  return event.message || event.event_type;
}

function AppointmentTimeline({ appointment, events = [] }) {
  const items = [
    { at: appointment.created_at, title: 'Tạo lịch hẹn', detail: 'Lịch được ghi nhận trong hệ thống.' },
    ...(appointment.payments || []).flatMap(payment => [
      { at: payment.created_at, title: 'Khởi tạo thanh toán', detail: `${payment.provider || payment.method || 'Thanh toán'} · ${money(payment.amount)}` },
      ...(payment.paid_at ? [{ at: payment.paid_at, title: 'Đã ghi nhận thanh toán', detail: `${payment.provider || payment.method || 'Thanh toán'} · ${money(payment.amount)}` }] : []),
    ]),
    ...(appointment.checked_in_at ? [{ at: appointment.checked_in_at, title: 'Tiếp nhận người bệnh', detail: 'Đã ghi nhận check-in tại phòng khám.' }] : []),
    ...(appointment.clinical_encounters || []).map(encounter => ({
      at: encounter.completed_at || encounter.accepted_at || encounter.created_at,
      title: encounter.status === 'completed' ? 'Hoàn thành lượt khám' : encounter.status === 'in_progress' ? 'Bắt đầu khám' : 'Vào hàng chờ khám',
      detail: `Lượt ${encounter.stage}`,
    })),
    ...events.map(event => ({ at: event.created_at, title: auditTitle(event), detail: [event.reason, event.actor_email, event.actor_role].filter(Boolean).join(' · ') })),
  ].filter(item => item.at).sort((left, right) => new Date(left.at) - new Date(right.at));

  if (!items.length) return <p className="admin-appointment-muted">Chưa có sự kiện trong lịch sử.</p>;
  return <ol className="admin-appointment-timeline">{items.map((item, index) => <li key={`${item.at}-${index}`}>
    <span className="admin-appointment-timeline-dot" />
    <div><strong>{item.title}</strong><p>{item.detail}</p><time dateTime={item.at}>{toDateTime(item.at)}</time></div>
  </li>)}</ol>;
}

export default function AdminAppointments({ request, metrics, doctors = [], visitWorkflowAvailable, onVisitAction, onUpdateStatus, onBookingCreated, filterRequest, revision = 0 }) {
  const requestRef = useRef(request);
  requestRef.current = request;
  const [scope, setScope] = useState(() => requestedScope(filterRequest));
  const [filters, setFilters] = useState(() => requestedFilters(filterRequest));
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [specialties, setSpecialties] = useState([]);
  const [rows, setRows] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [sort, setSort] = useState('appointment_date');
  const [direction, setDirection] = useState('asc');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [paymentSummary, setPaymentSummary] = useState(null);
  const [paymentSummaryError, setPaymentSummaryError] = useState('');
  const [detailRevision, setDetailRevision] = useState(0);
  const [listRevision, setListRevision] = useState(0);
  const [statusAction, setStatusAction] = useState(null);
  const [reason, setReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [patientQuery, setPatientQuery] = useState('');
  const [patients, setPatients] = useState([]);
  const [selectedPatient, setSelectedPatient] = useState(null);
  const [patientSearchDone, setPatientSearchDone] = useState(false);
  const [patientSearchLoading, setPatientSearchLoading] = useState(false);
  const [patientSearchError, setPatientSearchError] = useState('');
  const [bookingDate, setBookingDate] = useState(clinicToday);
  const [bookingSlots, setBookingSlots] = useState([]);
  const [bookingSlotsLoading, setBookingSlotsLoading] = useState(false);
  const [bookingSlotsError, setBookingSlotsError] = useState('');
  const [bookingSlotsRevision, setBookingSlotsRevision] = useState(0);
  const [bookingSlotId, setBookingSlotId] = useState('');
  const [bookingReason, setBookingReason] = useState('');
  const [cashDepositReceived, setCashDepositReceived] = useState(false);
  const [bookingBusy, setBookingBusy] = useState(false);
  const [bookingError, setBookingError] = useState('');
  const loadVersion = useRef(0);
  const patientSearchVersion = useRef(0);
  const rowTrigger = useRef(null);
  const detailDialog = useRef(null);
  const patientInput = useRef(null);
  const appointmentToOpen = useRef(filterRequest?.appointmentId || null);
  const handledFilterRequest = useRef(filterRequest);

  useEffect(() => {
    let alive = true;
    requestRef.current('/api/admin/clinic/catalog').then(data => {
      if (alive) setSpecialties(data.specialties || []);
    }).catch(() => { if (alive) setSpecialties([]); });
    return () => { alive = false; };
  }, []);

  const query = useMemo(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize), sort, direction });
    Object.entries(filters).forEach(([key, value]) => { if (value.trim()) params.set(key, value.trim()); });
    if (filters.status === 'confirmed') params.set('excludeInProgress', 'true');
    return params.toString();
  }, [filters, page, pageSize, sort, direction]);

  async function loadAppointments() {
    const version = ++loadVersion.current;
    setLoading(true);
    setError('');
    try {
      const result = await requestRef.current(`/api/admin/appointments?${query}`);
      if (version !== loadVersion.current) return;
      const nextRows = result.appointments || [];
      const nextPagination = result.pagination || { page, pageSize, total: 0, totalPages: 1 };
      if (page > nextPagination.totalPages) { setPage(nextPagination.totalPages); return; }
      setRows(nextRows);
      setPagination(nextPagination);
      const newAppointmentId = appointmentToOpen.current;
      appointmentToOpen.current = null;
      if (newAppointmentId && nextRows.some(row => row.id === newAppointmentId)) {
        setDetail(null);
        setDetailLoading(true);
        setDetailError('');
        setPaymentSummary(null);
        setPaymentSummaryError('');
      }
      setSelected(current => nextRows.find(row => row.id === (newAppointmentId || current?.id)) || null);
    } catch (loadError) {
      if (version === loadVersion.current) { setRows([]); setError(appointmentRequestError(loadError, 'Không thể tải danh sách lịch hẹn.')); }
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }

  useEffect(() => {
    setLoading(true);
    setError('');
    const timer = setTimeout(loadAppointments, filters.search ? 220 : 0);
    return () => { clearTimeout(timer); loadVersion.current += 1; };
  }, [query, revision, listRevision]);

  useEffect(() => {
    if (handledFilterRequest.current === filterRequest) return;
    handledFilterRequest.current = filterRequest;
    if (!filterRequest) return;
    appointmentToOpen.current = filterRequest.appointmentId || null;
    setSelected(null);
    setScope(requestedScope(filterRequest));
    setFilters(requestedFilters(filterRequest));
    setPage(1);
    setListRevision(value => value + 1);
  }, [filterRequest]);

  useEffect(() => {
    if (!createOpen || !bookingDate) return undefined;
    let alive = true;
    setBookingSlots([]);
    setBookingSlotId('');
    setBookingSlotsError('');
    setBookingSlotsLoading(true);
    requestRef.current(`/api/staff/slots?date=${encodeURIComponent(bookingDate)}`)
      .then(result => { if (alive) setBookingSlots(Array.isArray(result) ? result : []); })
      .catch(loadError => { if (alive) setBookingSlotsError(loadError?.message || 'Không thể tải khung giờ còn trống.'); })
      .finally(() => { if (alive) setBookingSlotsLoading(false); });
    return () => { alive = false; };
  }, [createOpen, bookingDate, bookingSlotsRevision]);

  useEffect(() => {
    if (!selected?.id) return undefined;
    let alive = true;
    setDetailLoading(true);
    setDetailError('');
    setPaymentSummaryError('');
    Promise.allSettled([
      requestRef.current(`/api/admin/appointments/${encodeURIComponent(selected.id)}`),
      requestRef.current(`/api/admin/appointments/${encodeURIComponent(selected.id)}/counter-payment`),
    ]).then(([detailResult, paymentResult]) => {
      if (!alive) return;
      if (detailResult.status === 'fulfilled') setDetail(detailResult.value);
      else setDetailError(appointmentRequestError(detailResult.reason, 'Không thể tải chi tiết lịch hẹn.'));
      if (paymentResult.status === 'fulfilled') setPaymentSummary(paymentResult.value);
      else setPaymentSummaryError(appointmentRequestError(paymentResult.reason, 'Chưa đối chiếu được số tiền đã thu.'));
    }).finally(() => { if (alive) setDetailLoading(false); });
    return () => { alive = false; };
  }, [selected?.id, revision, detailRevision]);

  function updateFilter(key, value) {
    setPage(1);
    setFilters(current => {
      const next = { ...current, [key]: value };
      if (next.dateFrom && next.dateTo && next.dateFrom > next.dateTo) {
        next[key === 'dateFrom' ? 'dateTo' : 'dateFrom'] = value;
      }
      if (next.createdFrom && next.createdTo && next.createdFrom > next.createdTo) {
        next[key === 'createdFrom' ? 'createdTo' : 'createdFrom'] = value;
      }
      return next;
    });
  }

  function selectScope(nextScope) {
    if (scope === nextScope) return;
    setPage(1);
    setScope(nextScope);
    setFilters(current => ({
      ...current, ...dateFilters(nextScope === 'custom' ? 'today' : nextScope),
      tab: nextScope === 'next_24_hours' ? nextScope : '',
    }));
  }

  function selectSummary(status) {
    setScope('all');
    setPage(1);
    setFilters({ ...emptyFilters, status });
  }

  function clearFilters() {
    setFilters(current => ({ ...emptyFilters, dateFrom: current.dateFrom, dateTo: current.dateTo, tab: current.tab }));
    setPage(1);
  }

  function toggleSort(nextSort) {
    setDirection(current => sort === nextSort && current === 'asc' ? 'desc' : 'asc');
    setSort(nextSort); setPage(1);
  }

  async function submitStatusAction(event) {
    event.preventDefault();
    if (!statusAction || reason.trim().length < 5 || reason.trim().length > 500) return;
    setActionBusy(true); setActionError('');
    try {
      const updated = await onUpdateStatus(statusAction.appointment.id, statusAction.status, reason.trim());
      if (updated !== true) throw new Error(typeof updated === 'string' ? updated : 'Không thể lưu thay đổi. Kiểm tra quyền và trạng thái mới nhất của lịch.');
      setStatusAction(null); setReason(''); setNotice('Đã cập nhật lịch hẹn và lưu lý do vào nhật ký.');
    } catch (saveError) { setActionError(appointmentRequestError(saveError, 'Không thể cập nhật lịch hẹn.')); }
    finally { setActionBusy(false); }
  }

  const activeChips = Object.entries(filters).filter(([key, value]) => value && !['dateFrom', 'dateTo', 'tab'].includes(key)).map(([key, value]) => {
    const labels = { search: 'Từ khóa', dateFrom: 'Ngày khám từ', dateTo: 'Ngày khám đến', createdFrom: 'Ngày đặt từ', createdTo: 'Ngày đặt đến', doctorId: 'Bác sĩ', specialtyId: 'Chuyên khoa', status: 'Trạng thái', paymentStatus: 'Thanh toán', paymentMethod: 'Phương thức', paymentProvider: 'Đơn vị thanh toán', exception: 'Ngoại lệ' };
    const shown = key === 'doctorId' ? doctors.find(item => item.id === value)?.full_name
      : key === 'specialtyId' ? specialties.find(item => item.id === value)?.name
        : key === 'status' || key === 'paymentStatus' ? statusLabels[value] || value
          : key === 'paymentMethod' ? value === 'cash' ? 'Tiền mặt' : 'PayPal'
            : key === 'paymentProvider' ? value === 'counter' ? 'Quầy' : 'PayPal'
            : key === 'exception' ? value === 'reconciliation' ? 'Cần đối soát' : 'Bác sĩ trễ/vắng'
              : value;
    return <button type="button" key={key} aria-label={`Bỏ lọc ${labels[key]}: ${shown || value}`} onClick={() => updateFilter(key, '')}>
      <span>{labels[key]}: {shown || value}</span><AdminIcon name="close" size={13} />
    </button>;
  });

  const currentDetail = detail?.appointment?.id === selected?.id ? detail : null;
  const detailAppointment = currentDetail?.appointment || selected;
  const detailPatient = detailAppointment?.patient_medical_profiles || {};
  const canManageVisit = Boolean(visitWorkflowAvailable && currentDetail
    && ['pending', 'confirmed'].includes(detailAppointment.status)
    && !detailAppointment.checked_in_at
    && !(detailAppointment.clinical_encounters || []).some(encounter => ['in_progress', 'completed'].includes(encounter.status)));
  const detailBirthDate = detailPatient.date_of_birth || '';
  const detailAge = detailBirthDate ? Math.max(0, clinicToday().slice(0, 4) - Number(detailBirthDate.slice(0, 4)) - (clinicToday().slice(5) < detailBirthDate.slice(5) ? 1 : 0)) : null;
  const selectedBookingSlot = bookingSlots.find(slot => slot.id === bookingSlotId);
  const onTimeAction = (appointment, action) => { setSelected(null); onVisitAction(appointment, action); };
  const makeStatusAction = (appointment, status) => { setActionError(''); setReason(''); setStatusAction({ appointment, status }); };

  function openDetail(appointment, trigger) {
    if (selected?.id === appointment.id) {
      detailDialog.current?.querySelector('button')?.focus();
      return;
    }
    rowTrigger.current = trigger;
    setDetail(null);
    setDetailLoading(true);
    setDetailError('');
    setPaymentSummary(null);
    setPaymentSummaryError('');
    setSelected(appointment);
  }

  function closeDetail() {
    setSelected(null);
    requestAnimationFrame(() => rowTrigger.current?.focus());
  }

  function openCreateForm() {
    setBookingDate(filters.dateFrom && filters.dateFrom >= clinicToday() ? filters.dateFrom : clinicToday());
    setPatientQuery('');
    setPatients([]);
    setSelectedPatient(null);
    setPatientSearchDone(false);
    setPatientSearchError('');
    setBookingSlots([]);
    setBookingSlotsLoading(true);
    setBookingSlotsError('');
    setBookingSlotId('');
    setBookingReason('');
    setCashDepositReceived(false);
    setBookingError('');
    setCreateOpen(true);
  }

  function closeCreateForm() {
    patientSearchVersion.current += 1;
    setPatientSearchLoading(false);
    setCreateOpen(false);
  }

  function changePatientQuery(value) {
    patientSearchVersion.current += 1;
    setPatientQuery(value);
    setPatientSearchDone(false);
    setPatients([]);
    setPatientSearchLoading(false);
    setPatientSearchError('');
  }

  function changeBookingDate(value) {
    setBookingDate(value);
    setBookingSlotId('');
    setBookingSlots([]);
    setBookingSlotsLoading(Boolean(value));
    setBookingSlotsError('');
    setCashDepositReceived(false);
    setBookingError('');
  }

  async function findCounterPatients() {
    const keyword = patientQuery.trim();
    if (keyword.length < 2 || patientSearchLoading || bookingBusy) return;
    const version = ++patientSearchVersion.current;
    setPatientSearchDone(false);
    setPatientSearchError('');
    setPatientSearchLoading(true);
    try {
      const result = await requestRef.current(`/api/staff/patients?query=${encodeURIComponent(keyword)}`);
      if (version !== patientSearchVersion.current) return;
      setPatients(Array.isArray(result) ? result : []);
      setPatientSearchDone(true);
    } catch (searchError) {
      if (version === patientSearchVersion.current) setPatientSearchError(searchError?.message || 'Không thể tìm hồ sơ người bệnh.');
    } finally {
      if (version === patientSearchVersion.current) setPatientSearchLoading(false);
    }
  }

  async function submitCounterBooking(event) {
    event.preventDefault();
    if (bookingBusy || !selectedPatient?.id || !selectedBookingSlot || (requiresDeposit && !cashDepositReceived)) return;
    setBookingBusy(true);
    setBookingError('');
    try {
      const result = await requestRef.current('/api/staff/bookings', {
        method: 'POST',
        body: JSON.stringify({
          patientId: selectedPatient.id,
          slotId: bookingSlotId,
          reason: bookingReason.trim(),
          cashDepositReceived,
        }),
      });
      closeCreateForm();
      setNotice(result.appointment_code ? `Đã tạo lịch hẹn ${result.appointment_code}.` : 'Đã tạo lịch hẹn.');
      appointmentToOpen.current = result.appointment_id;
      setScope(bookingDate === clinicToday() ? 'today' : 'custom');
      setFilters({ ...emptyFilters, dateFrom: bookingDate, dateTo: bookingDate });
      setPage(1);
      setSort('created_at');
      setDirection('desc');
      setListRevision(value => value + 1);
      onBookingCreated?.();
    } catch (createError) {
      setBookingError(createError?.message || 'Không thể tạo lịch hẹn.');
      if (createError?.status === 409) {
        setCashDepositReceived(false);
        setBookingSlotsRevision(value => value + 1);
      }
    } finally {
      setBookingBusy(false);
    }
  }

  const requiresDeposit = Number(selectedBookingSlot?.deposit_amount || 0) > 0;
  const canBook = Boolean(selectedPatient?.id && selectedBookingSlot && (!requiresDeposit || cashDepositReceived));
  const bookingHint = !selectedPatient ? 'Chọn hồ sơ bệnh nhân để tiếp tục.'
    : !selectedBookingSlot ? 'Chọn khung giờ khám để tiếp tục.'
      : requiresDeposit && !cashDepositReceived ? 'Xác nhận đã nhận tiền cọc để tiếp tục.' : '';
  const summaryItems = [
    ['', 'Tất cả', 'calendar', metrics.totalAppointments],
    ['pending', statusLabels.pending, 'clock', metrics.pendingAppointments],
    ['confirmed', statusLabels.confirmed, 'check', Math.max(0, Number(metrics.confirmedAppointments || 0) - Number(metrics.inProgressAppointments || 0))],
    ['in_progress', statusLabels.in_progress, 'medical', metrics.inProgressAppointments],
    ['completed', statusLabels.completed, 'check', metrics.completedAppointments],
    ['cancelled', statusLabels.cancelled, 'close', metrics.cancelledAppointments],
  ];

  return <div className={`admin-appointments-root${selected ? ' has-detail' : ''}`}>
  <section className="admin-appointments" aria-labelledby="admin-appointments-title">
    <AdminPageHeader className="admin-appointments-page-header" titleId="admin-appointments-title" title={<>
      <span className="admin-appointment-title-icon"><AdminIcon name="calendar" size={22} /></span>Lịch hẹn
    </>} actions={<button type="button" className="admin-button admin-button-primary admin-appointment-create-button" onClick={openCreateForm}>
      <AdminIcon name="plus" size={18} />Tạo lịch hẹn
    </button>} />

    <section className="admin-appointment-summary" aria-labelledby="admin-appointment-summary-title">
      <header><h3 id="admin-appointment-summary-title">Tổng quan</h3><span>Tất cả ngày</span></header>
      <div className="admin-appointment-kpis">
        {summaryItems.map(([status, label, icon, count]) => <button
          type="button" key={status} className={`is-${status || 'all'}`}
          aria-pressed={scope === 'all' && filters.status === status && activeChips.length === (status ? 1 : 0)}
          onClick={() => selectSummary(status)}
        >
          <span className="admin-appointment-kpi-icon"><AdminIcon name={icon} size={17} /></span>
          <span className="admin-appointment-kpi-copy"><strong>{number(count)}</strong><span>{label}</span></span>
        </button>)}
      </div>
    </section>

    <section className="admin-appointment-list-card" aria-labelledby="admin-appointment-list-title">
      <header className="admin-appointment-list-header">
        <div>
          <h3 id="admin-appointment-list-title">Danh sách lịch hẹn</h3>
          <p>{scope === 'today' ? toDate(filters.dateFrom) : scope === 'upcoming' ? `Từ ${toDate(filters.dateFrom)}` : scope === 'all' ? 'Tất cả ngày khám' : scope === 'next_24_hours' ? 'Trong 24 giờ tới' : 'Theo khoảng ngày khám'}</p>
        </div>
        <div className="admin-appointment-scopes" role="group" aria-label="Phạm vi ngày khám">
          {[...(scope === 'next_24_hours' ? [['next_24_hours', '24 giờ tới']] : []), ['today', 'Hôm nay'], ['upcoming', 'Sắp tới'], ['all', 'Tất cả ngày'], ['custom', 'Khoảng ngày']].map(([value, label]) => (
            <button type="button" aria-pressed={scope === value} key={value} onClick={() => selectScope(value)}>{label}</button>
          ))}
        </div>
      </header>
      {scope === 'custom' && <div className="admin-appointment-date-range">
        <label>Từ ngày<input type="date" value={filters.dateFrom} onChange={event => updateFilter('dateFrom', event.target.value)} /></label>
        <label>Đến ngày<input type="date" value={filters.dateTo} onChange={event => updateFilter('dateTo', event.target.value)} /></label>
      </div>}
      <div className="admin-appointment-toolbar">
        <label className="admin-appointment-search"><AdminIcon name="search" size={17} /><input type="search" aria-label="Tìm mã lịch, bệnh nhân hoặc số điện thoại" placeholder="Tên, số điện thoại, mã lịch…" maxLength={100} value={filters.search} onChange={event => updateFilter('search', event.target.value)} /></label>
        <label><span className="sr-only">Lọc chuyên khoa</span><select aria-label="Lọc chuyên khoa" value={filters.specialtyId} onChange={event => updateFilter('specialtyId', event.target.value)}><option value="">Chuyên khoa</option>{specialties.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label><span className="sr-only">Lọc bác sĩ</span><select aria-label="Lọc bác sĩ" value={filters.doctorId} onChange={event => updateFilter('doctorId', event.target.value)}><option value="">Bác sĩ</option>{doctors.map(doctor => <option key={doctor.id} value={doctor.id}>{doctor.full_name}</option>)}</select></label>
        <label><select aria-label="Lọc trạng thái lịch" value={filters.status} onChange={event => updateFilter('status', event.target.value)}><option value="">Trạng thái</option>{appointmentStatuses.map(value => <option key={value} value={value}>{statusLabels[value]}</option>)}</select></label>
        <button className="admin-button admin-appointment-filter-toggle" type="button" aria-expanded={advancedOpen} aria-controls="admin-appointment-advanced-filters" onClick={() => setAdvancedOpen(current => !current)}><AdminIcon name="settings" size={16} />Bộ lọc</button>
      </div>

      <div id="admin-appointment-advanced-filters" className="admin-appointment-advanced-filters" hidden={!advancedOpen}>
        <label>Ngày đặt từ<input type="date" aria-label="Ngày đặt từ" value={filters.createdFrom || ''} onChange={event => updateFilter('createdFrom', event.target.value)} /></label>
        <label>Ngày đặt đến<input type="date" aria-label="Ngày đặt đến" value={filters.createdTo || ''} onChange={event => updateFilter('createdTo', event.target.value)} /></label>
        <label>Thanh toán<select aria-label="Lọc trạng thái thanh toán" value={filters.paymentStatus} onChange={event => updateFilter('paymentStatus', event.target.value)}><option value="">Mọi trạng thái</option>{[['paid','Đã thanh toán'],['pending','Đang xử lý'],['unpaid','Chưa thanh toán'],['failed','Thất bại'],['refunded','Đã hoàn tiền']].map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>Phương thức<select aria-label="Lọc phương thức thanh toán" value={filters.paymentMethod} onChange={event => updateFilter('paymentMethod', event.target.value)}><option value="">Mọi phương thức</option><option value="cash">Tiền mặt</option><option value="paypal">PayPal</option></select></label>
        <label>Đơn vị thanh toán<select aria-label="Lọc đơn vị thanh toán" value={filters.paymentProvider} onChange={event => updateFilter('paymentProvider', event.target.value)}><option value="">Mọi đơn vị</option><option value="counter">Quầy</option><option value="paypal">PayPal</option></select></label>
        <label>Ngoại lệ<select aria-label="Lọc lịch ngoại lệ" value={filters.exception} onChange={event => updateFilter('exception', event.target.value)}><option value="">Mọi lịch</option><option value="reconciliation">Cần đối soát thanh toán</option><option value="clinician">Bác sĩ trễ hoặc vắng</option></select></label>
      </div>

      {activeChips.length > 0 && <div className="admin-appointment-active-filters">
        {activeChips}
        <button className="clear-all" type="button" onClick={clearFilters}>Xóa bộ lọc</button>
      </div>}

      {notice && <p className="admin-appointment-notice" role="status">{notice}<button type="button" aria-label="Ẩn thông báo" onClick={() => setNotice('')}>×</button></p>}
      <div className="admin-appointment-results" aria-busy={loading}>
        {loading ? <div className="admin-appointment-loading" role="status">
          <span className="sr-only">Đang tải lịch hẹn…</span>
          {Array.from({ length: Math.min(pageSize, 4) }, (_, index) => <span key={index} aria-hidden="true" />)}
        </div> : error ? <div className="admin-appointment-empty" role="alert">
          <span className="admin-appointment-empty-icon"><AdminIcon name="refresh" size={24} /></span>
          <strong>Không thể tải danh sách</strong><p>{error}</p>
          <button className="admin-button" type="button" onClick={loadAppointments}>Thử lại</button>
        </div> : rows.length === 0 ? <div className="admin-appointment-empty" role="status">
          <span className="admin-appointment-empty-icon"><AdminIcon name={activeChips.length ? 'search' : 'calendar'} size={24} /></span>
          <strong>{activeChips.length ? 'Không tìm thấy lịch phù hợp' : scope === 'today' ? 'Hôm nay chưa có lịch hẹn' : scope === 'all' ? 'Chưa có lịch hẹn' : 'Chưa có lịch hẹn trong khoảng này'}</strong>
          <p>{activeChips.length ? 'Thử từ khóa khác hoặc bỏ bớt bộ lọc.' : scope === 'all' ? 'Tạo lịch hẹn khi bệnh nhân đặt lịch tại quầy.' : 'Chọn ngày khác hoặc xem lịch của tất cả các ngày.'}</p>
          {activeChips.length ? <button className="admin-button" type="button" onClick={clearFilters}>Xóa bộ lọc</button>
            : scope !== 'all' ? <button className="admin-button" type="button" onClick={() => selectScope('all')}>Xem tất cả ngày</button>
              : <button className="admin-button" type="button" onClick={openCreateForm}>Tạo lịch hẹn</button>}
        </div> : <table className="admin-appointment-table" role="table">
          <thead role="rowgroup"><tr role="row">
            <th scope="col" role="columnheader">Mã lịch hẹn</th>
            <th scope="col" role="columnheader" aria-sort={sort === 'appointment_date' ? direction === 'asc' ? 'ascending' : 'descending' : 'none'}>
              <button type="button" onClick={() => toggleSort('appointment_date')}>Thời gian <span aria-hidden="true">{sort === 'appointment_date' ? direction === 'asc' ? '↑' : '↓' : '↕'}</span></button>
            </th>
            <th scope="col" role="columnheader">Bệnh nhân</th><th scope="col" role="columnheader">Bác sĩ / Chuyên khoa</th><th scope="col" role="columnheader">Trạng thái</th>
          </tr></thead>
          <tbody role="rowgroup">
            {rows.map(appointment => {
              const code = appointmentCode(appointment);
              const isSelected = selected?.id === appointment.id;
              return <tr role="row" key={appointment.id} className={isSelected ? 'is-selected' : ''} onClick={event => openDetail(appointment, event.currentTarget.querySelector('button'))}>
                <td role="cell" className="admin-appointment-cell-code">
                  <button type="button" aria-haspopup="dialog" aria-expanded={isSelected} aria-label={`Xem chi tiết lịch ${code}`} onClick={event => {
                    event.stopPropagation();
                    openDetail(appointment, event.currentTarget);
                  }}>{code}</button>
                  {appointment.demo_data_batch_id && <small>Dữ liệu mô phỏng</small>}
                </td>
                <td role="cell" className="admin-appointment-cell-time"><strong>{appointmentTime(appointment)}</strong><small>{toDate(appointment.appointment_date)}</small></td>
                <td role="cell" className="admin-appointment-cell-patient"><div className="admin-appointment-person">
                  <AdminAvatar name={appointment.patient_name || ''} size="small" />
                  <div><strong>{appointment.patient_name || 'Chưa cập nhật'}</strong><small>{phonePreview(appointment.patient_phone)}</small></div>
                </div></td>
                <td role="cell" className="admin-appointment-cell-doctor"><div className="admin-appointment-person">
                  <AdminAvatar name={appointment.doctors?.full_name || 'BS'} image={appointment.doctors?.avatar_url} size="small" className="is-doctor" />
                  <div><strong>{appointment.doctors?.full_name || 'Chưa phân công'}</strong><small>{appointment.clinic_specialties?.name || 'Chưa có chuyên khoa'}</small></div>
                </div></td>
                <td role="cell" className="admin-appointment-cell-status">
                  <StatusBadge value={appointmentIsInProgress(appointment) ? 'in_progress' : appointment.status} />
                  {appointment.clinician_absent ? <small className="admin-appointment-exception">Bác sĩ vắng</small>
                    : appointment.delay_minutes > 0 && <small className="admin-appointment-exception">Trễ {appointment.delay_minutes} phút</small>}
                </td>
              </tr>;
            })}
          </tbody>
        </table>}
      </div>

      {!error && pagination.total > 0 && <footer className="admin-appointment-pagination">
        <span aria-live="polite">{loading ? 'Đang tải lịch hẹn…' : `${number((page - 1) * pageSize + 1)}–${number(Math.min(page * pageSize, pagination.total))} trên ${number(pagination.total)} lịch hẹn`}</span>
        <div className="admin-appointment-page-controls">
          <label className="admin-appointment-page-size"><span>Mỗi trang</span><select aria-label="Số lịch mỗi trang" value={pageSize} onChange={event => { setPageSize(Number(event.target.value)); setPage(1); }}><option value="10">10</option><option value="20">20</option><option value="50">50</option></select></label>
          <nav className="admin-appointment-page-navigation" aria-label="Phân trang lịch hẹn">
            <button className="admin-button" type="button" aria-label="Trang trước" aria-disabled={loading || page <= 1} onClick={() => { if (!loading && page > 1) setPage(page - 1); }}><AdminIcon name="chevron" size={16} /></button>
            <span>{page} / {pagination.totalPages}</span>
            <button className="admin-button" type="button" aria-label="Trang sau" aria-disabled={loading || page >= pagination.totalPages} onClick={() => { if (!loading && page < pagination.totalPages) setPage(page + 1); }}><AdminIcon name="chevron" size={16} /></button>
          </nav>
        </div>
      </footer>}
    </section>
    </section>

    {selected && <AppointmentDialog className="admin-appointment-drawer" titleId="admin-appointment-drawer-title" onClose={closeDetail} dialogRef={detailDialog} split>
        <header><div><h2 id="admin-appointment-drawer-title">Chi tiết lịch hẹn</h2></div><button type="button" aria-label="Đóng chi tiết lịch hẹn" onClick={() => setSelected(null)}><AdminIcon name="close" size={17} /></button></header>
        <div className="admin-appointment-drawer-scroll">
          {detailLoading && <p className="admin-appointment-drawer-state" role="status">Đang tải chi tiết lịch hẹn…</p>}
          {detailError && <div className="admin-appointment-drawer-state is-error" role="alert">{detailError}<button type="button" onClick={() => setDetailRevision(value => value + 1)}>Thử lại</button></div>}
          {detailAppointment && <>
            <div className="admin-appointment-detail-code"><span><AdminIcon name="calendar" size={21} /></span><div><div><strong>{appointmentCode(detailAppointment)}</strong><StatusBadge value={appointmentIsInProgress(detailAppointment) ? 'in_progress' : detailAppointment.status} /></div><small>Đặt lúc {toDateTime(detailAppointment.created_at)}</small></div></div>
            <section className="admin-appointment-detail-section"><h3>Thông tin bệnh nhân</h3><div className="admin-appointment-patient-detail"><AdminAvatar name={detailAppointment.patient_name || ''} size="large" /><div><strong>{detailPatient.full_name || detailAppointment.patient_name || 'Chưa cập nhật'}</strong><span><AdminIcon name="user" size={14} />{detailPatient.phone || detailAppointment.patient_phone || 'Chưa có số điện thoại'}</span><span><AdminIcon name="calendar" size={14} />{detailBirthDate ? `${toDate(detailBirthDate)}${detailAge !== null ? ` (${detailAge} tuổi)` : ''}` : 'Chưa có ngày sinh'}{detailPatient.gender ? ` · ${detailPatient.gender === 'female' ? 'Nữ' : detailPatient.gender === 'male' ? 'Nam' : 'Khác'}` : ''}</span></div></div></section>
            <section className="admin-appointment-detail-section"><h3>Thông tin lịch hẹn</h3><dl className="admin-appointment-detail-list">
              <div><dt>Thời gian</dt><dd>{appointmentTime(detailAppointment)}, {toDate(detailAppointment.appointment_date)}</dd></div>
              <div><dt>Chuyên khoa</dt><dd>{detailAppointment.clinic_specialties?.name || 'Chưa phân công'}</dd></div>
              <div><dt>Bác sĩ</dt><dd><AdminAvatar name={detailAppointment.doctors?.full_name || 'BS'} image={detailAppointment.doctors?.avatar_url} size="small" className="is-doctor" />{detailAppointment.doctors?.full_name || 'Chưa phân công'}</dd></div>
              {detailAppointment.reason && <div><dt>Lý do khám</dt><dd>{detailAppointment.reason}</dd></div>}
              {detailAppointment.note && <div><dt>Ghi chú</dt><dd>{detailAppointment.note}</dd></div>}
              {detailAppointment.clinician_absent && <div><dt>Lưu ý</dt><dd>Bác sĩ vắng{detailAppointment.delay_note && ` · ${detailAppointment.delay_note}`}</dd></div>}
              {detailAppointment.delay_minutes > 0 && !detailAppointment.clinician_absent && <div><dt>Lưu ý</dt><dd>Bác sĩ trễ {detailAppointment.delay_minutes} phút{detailAppointment.delay_note && ` · ${detailAppointment.delay_note}`}</dd></div>}
            </dl></section>
            <section className="admin-appointment-detail-section"><h3>Thanh toán</h3>
              <dl className="admin-appointment-detail-list admin-appointment-payment">
                <div><dt>Phí khám</dt><dd><strong>{money(detailAppointment.final_amount)}</strong></dd></div>
                <div><dt>Tiền cọc</dt><dd>{money(detailAppointment.deposit_amount)}</dd></div>
                <div><dt>Trạng thái</dt><dd><StatusBadge value={detailAppointment.payment_status} /></dd></div>
                {paymentSummary && <div><dt>Đã thu</dt><dd>{money(paymentSummary.amount_paid)}</dd></div>}
              </dl>
              {paymentSummaryError && <p className="admin-appointment-muted">Chưa đối chiếu được giao dịch. <button className="admin-appointment-text-button" type="button" onClick={() => setDetailRevision(value => value + 1)}>Thử lại</button></p>}
            </section>
            {canManageVisit && !detailAppointment.clinician_absent && !detailLoading && !detailError &&
              <details className="admin-appointment-detail-section admin-appointment-disruptions">
                <summary>Bác sĩ trễ hoặc vắng</summary>
                <div>
                  <button type="button" className="admin-button" onClick={() => onTimeAction(detailAppointment, 'delay')}>Ghi nhận trễ</button>
                  <button type="button" className="admin-button" onClick={() => onTimeAction(detailAppointment, 'absent')}>Ghi nhận vắng</button>
                </div>
              </details>}
            <section className="admin-appointment-detail-section"><h3>Tiến trình xử lý</h3><AppointmentTimeline appointment={detailAppointment} events={currentDetail?.timeline || []} /></section>
          </>}
        </div>
        <footer className="admin-appointment-drawer-actions">
          {currentDetail && !detailLoading && !detailError && <>
            {canConfirmAppointment(detailAppointment) && <button type="button" className="admin-button admin-button-primary" onClick={() => makeStatusAction(detailAppointment, 'confirmed')}>Xác nhận lịch</button>}
            {canManageVisit && !hasPaymentReview(detailAppointment) && !detailAppointment.clinician_absent && detailAppointment.appointment_date === clinicToday() && <button type="button" className={`admin-button${canConfirmAppointment(detailAppointment) ? '' : ' admin-button-primary'}`} onClick={() => onTimeAction(detailAppointment, 'check-in')}>Tiếp nhận</button>}
            {canManageVisit && !hasPaymentReview(detailAppointment) && <button type="button" className="admin-button" onClick={() => onTimeAction(detailAppointment, 'reschedule')}>Chuyển lịch</button>}
            {canCancelAppointment(detailAppointment) && <button type="button" className="admin-button admin-appointment-destructive" onClick={() => makeStatusAction(detailAppointment, 'cancelled')}>Hủy lịch</button>}
            {canMarkNoShow(detailAppointment) && <button type="button" className="admin-button" onClick={() => makeStatusAction(detailAppointment, 'no_show')}>Ghi nhận không đến</button>}
          </>}
        </footer>
    </AppointmentDialog>}

    {statusAction && <AppointmentDialog className="admin-appointment-modal" titleId="admin-appointment-confirm-title"
      onClose={() => setStatusAction(null)} busy={actionBusy}>
      <form className="admin-appointment-confirm" onSubmit={submitStatusAction}>
        <header>
          <div>
            <h2 id="admin-appointment-confirm-title">{statusAction.status === 'confirmed' ? 'Xác nhận lịch hẹn' : statusAction.status === 'cancelled' ? 'Hủy lịch hẹn' : 'Ghi nhận bệnh nhân không đến'}</h2>
            <p>{statusAction.appointment.patient_name} · {appointmentCode(statusAction.appointment)}</p>
          </div>
          <button type="button" className="admin-button admin-appointment-close" aria-label="Đóng xác nhận"
            disabled={actionBusy} onClick={() => setStatusAction(null)}><AdminIcon name="close" size={18} /></button>
        </header>
        <section>
          {statusAction.status === 'cancelled' && <p className="admin-appointment-callout">Chỉ có thể hủy lịch chưa thu tiền.</p>}
          <label>Lý do<textarea required minLength={5} maxLength={500} value={reason}
            onChange={event => setReason(event.target.value)} placeholder="Nhập ít nhất 5 ký tự để lưu vào nhật ký." /></label>
          {actionError && <p className="admin-appointment-error" role="alert">{actionError}</p>}
        </section>
        <footer>
          <button type="button" className="admin-button" onClick={() => setStatusAction(null)} disabled={actionBusy}>Quay lại</button>
          <button type="submit" className={'admin-button ' + (statusAction.status === 'cancelled' ? 'admin-button-danger' : 'admin-button-primary')}
            disabled={actionBusy || reason.trim().length < 5}>{actionBusy ? 'Đang lưu…' : 'Xác nhận'}</button>
        </footer>
      </form>
    </AppointmentDialog>}

    {createOpen && <AppointmentDialog className="admin-appointment-modal is-booking" titleId="admin-appointment-create-title"
      onClose={closeCreateForm} busy={bookingBusy} onReady={() => patientInput.current?.focus()}>
      <form className="admin-appointment-confirm admin-appointment-create-form" onSubmit={submitCounterBooking}>
        <header>
          <div className="admin-appointment-modal-title">
            <span className="admin-appointment-title-icon"><AdminIcon name="calendar" size={22} /></span>
            <h2 id="admin-appointment-create-title">Tạo lịch hẹn tại phòng khám</h2>
          </div>
          <button type="button" className="admin-button admin-appointment-close" aria-label="Đóng tạo lịch hẹn"
            onClick={closeCreateForm} disabled={bookingBusy}><AdminIcon name="close" size={18} /></button>
        </header>
        <section>
          <fieldset disabled={bookingBusy}>
            <legend>Bệnh nhân</legend>
            {selectedPatient ? <div className="admin-appointment-selected-patient">
              <AdminAvatar name={selectedPatient.full_name || ''} size="small" />
              <div>
                <strong>{selectedPatient.full_name}</strong>
                <small>{selectedPatient.phone || 'Chưa có số điện thoại'}{selectedPatient.date_of_birth && ' · ' + toDate(selectedPatient.date_of_birth)}</small>
              </div>
              <button type="button" className="admin-button" onClick={() => {
                setSelectedPatient(null);
                setPatientSearchDone(false);
                requestAnimationFrame(() => patientInput.current?.focus());
              }}>Đổi hồ sơ</button>
            </div> : <>
              <div className="admin-appointment-patient-search">
                <label className="admin-appointment-search"><AdminIcon name="search" size={17} />
                  <input type="search" ref={patientInput} aria-label="Tìm hồ sơ bệnh nhân" maxLength={100}
                    value={patientQuery} placeholder="Họ tên, số điện thoại hoặc email" onChange={event => changePatientQuery(event.target.value)}
                    onKeyDown={event => {
                      if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                      event.preventDefault();
                      findCounterPatients();
                    }} />
                </label>
                <button className="admin-button" type="button" disabled={patientQuery.trim().length < 2 || patientSearchLoading}
                  onClick={findCounterPatients}>{patientSearchLoading ? 'Đang tìm…' : 'Tìm hồ sơ'}</button>
              </div>
              {patientSearchError && <p className="admin-appointment-error" role="alert">{patientSearchError}</p>}
              {patientSearchDone && (patients.length > 0 ? <div className="admin-appointment-patient-results" aria-label="Kết quả tìm hồ sơ">
                {patients.map(patient => <button type="button" key={patient.id} onClick={() => {
                  setSelectedPatient(patient);
                  setBookingError('');
                  requestAnimationFrame(() => document.getElementById('admin-appointment-booking-date')?.focus());
                }}>
                  <AdminAvatar name={patient.full_name || ''} size="small" />
                  <span><strong>{patient.full_name}</strong><small>{patient.phone || 'Chưa có số điện thoại'}{patient.date_of_birth && ' · ' + toDate(patient.date_of_birth)}</small></span>
                  <span className="admin-appointment-patient-select">Chọn</span>
                </button>)}
              </div> : <p className="admin-appointment-callout" role="status">Không tìm thấy hồ sơ. Thử kiểm tra họ tên hoặc số điện thoại.</p>)}
            </>}
          </fieldset>
          <fieldset disabled={bookingBusy}>
            <legend>Thời gian khám</legend>
            <div className="admin-appointment-booking-time">
              <label>Ngày khám<input id="admin-appointment-booking-date" type="date" lang="vi" min={clinicToday()} required value={bookingDate}
                onChange={event => changeBookingDate(event.target.value)} /></label>
              <label aria-busy={bookingSlotsLoading}>Khung giờ
                <select required value={bookingSlotId} disabled={bookingSlotsLoading || !bookingSlots.length} onChange={event => {
                  setBookingSlotId(event.target.value);
                  setCashDepositReceived(false);
                  setBookingError('');
                }}>
                  <option value="">{bookingSlotsLoading ? 'Đang tải…' : bookingSlotsError ? 'Chưa tải được khung giờ' : bookingSlots.length ? 'Chọn khung giờ' : bookingDate ? 'Không còn khung giờ trống' : 'Chọn ngày khám trước'}</option>
                  {bookingSlots.map(slot => <option key={slot.id} value={slot.id}>
                    {appointmentTime({ appointment_start_time: slot.start_time, appointment_end_time: slot.end_time })} · {slot.doctors?.full_name || 'Bác sĩ'} · {slot.clinic_specialties?.name || 'Chuyên khoa'}
                  </option>)}
                </select>
              </label>
            </div>
            {bookingSlotsError ? <p className="admin-appointment-error" role="alert">{bookingSlotsError}
              <button className="admin-appointment-text-button" type="button" onClick={() => setBookingSlotsRevision(value => value + 1)}>Thử lại</button>
            </p> : bookingDate && !bookingSlotsLoading && bookingSlots.length === 0 && <p className="admin-appointment-callout" role="status">
              <AdminIcon name="clock" size={16} />Ngày này đã hết khung giờ có thể đặt. Hãy chọn ngày khác.
            </p>}
          </fieldset>
          <label><span className="admin-appointment-field-label">Lý do khám <small>Không bắt buộc</small></span>
            <textarea rows={2} maxLength={2000} value={bookingReason} disabled={bookingBusy} onChange={event => setBookingReason(event.target.value)}
              placeholder="Nhập lý do khám" />
          </label>
          {selectedBookingSlot && <fieldset className="admin-appointment-booking-fee" disabled={bookingBusy}>
            <legend>Chi phí</legend>
            <dl className="admin-appointment-detail-list">
              <div><dt>Phí khám</dt><dd>{money(selectedBookingSlot.consultation_fee)}</dd></div>
              {requiresDeposit && <div><dt>Tiền cọc tại quầy</dt><dd><strong>{money(selectedBookingSlot.deposit_amount)}</strong></dd></div>}
            </dl>
            {requiresDeposit && <label className="admin-appointment-cash-confirm">
              <input type="checkbox" checked={cashDepositReceived} onChange={event => setCashDepositReceived(event.target.checked)} />Đã nhận tiền cọc
            </label>}
          </fieldset>}
          {bookingError && <p className="admin-appointment-error" role="alert">{bookingError}</p>}
        </section>
        <footer>
          <span className="admin-appointment-booking-hint" role="status">{bookingHint}</span>
          <button type="button" className="admin-button" onClick={closeCreateForm} disabled={bookingBusy}>Hủy</button>
          <button type="submit" className="admin-button admin-button-primary" disabled={bookingBusy || !canBook}>
            {bookingBusy ? 'Đang tạo…' : 'Tạo lịch hẹn'}
          </button>
        </footer>
      </form>
    </AppointmentDialog>}
  </div>;
}
