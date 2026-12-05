import { useEffect, useRef, useState } from 'react';
import { downloadCsv } from '../../lib/download_csv';
import { SchedulePeriodPicker } from './department_schedule';
import './department_appointments.css';

const endpoint = '/api/doctor/department/appointments';
const compactLayout = '(max-width: 1379px)';
const number = new Intl.NumberFormat('vi-VN');
const timestamp = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const clock = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const localDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
});
const dateText = date => date.split('-').reverse().join('/');
const bookingTime = row => [row.start, row.end].filter(Boolean).join(' – ') || '—';
const statuses = {
  pending: { label: 'Chờ xác nhận', tone: 'amber' },
  confirmed: { label: 'Đã xác nhận', tone: 'blue' },
  checked_in: { label: 'Đã tiếp nhận', tone: 'green' },
  in_progress: { label: 'Đang khám', tone: 'blue' },
  completed: { label: 'Hoàn thành', tone: 'green' },
  cancelled: { label: 'Đã hủy', tone: 'red' },
  no_show: { label: 'Vắng mặt', tone: 'gray' },
};
const paymentLabels = {
  paid: { label: 'Đã thanh toán', tone: 'green' },
  deposit: { label: 'Đã đặt cọc', tone: 'blue' },
  unpaid: { label: 'Chưa thanh toán', tone: 'amber' },
  refunded: { label: 'Đã hoàn tiền', tone: 'gray' },
  free: { label: 'Không thu phí', tone: 'gray' },
  review: { label: 'Đang đối soát', tone: 'amber' },
};
const statusEntries = Object.entries(statuses);
const terminalStatus = status => ['cancelled', 'no_show'].includes(status);
const appointmentStatusLabel = row => row.awaitingDeposit ? 'Chờ đặt cọc' : statuses[row.status].label;
const patientDemographics = row => [
  { male: 'Nam', female: 'Nữ', other: 'Khác' }[row.gender],
  row.age != null ? `${row.age} tuổi` : '',
].filter(Boolean).join(', ');

function visiblePages(page, count) {
  if (count <= 6) return Array.from({ length: count }, (_, index) => index + 1);
  const first = Math.max(2, Math.min(page - 1, count - 3));
  const last = Math.min(count - 1, Math.max(page + 1, 4));
  return [1, ...(first > 2 ? ['before'] : []),
    ...Array.from({ length: last - first + 1 }, (_, index) => first + index),
    ...(last < count - 1 ? ['after'] : []), count];
}

function downloadAppointments(rows, date) {
  const headers = ['Mã lịch hẹn', 'Ngày khám', 'Giờ hẹn', 'Bệnh nhân', 'Bác sĩ', 'Dịch vụ', 'Trạng thái'];
  const values = rows.map(row => [
    row.code, dateText(row.date), bookingTime(row), row.patientName, row.doctorName, row.service, appointmentStatusLabel(row),
  ]);
  downloadCsv(`lich-hen-khoa-${date}.csv`, [headers, ...values]);
}

function PatientAvatar({ name, large = false }) {
  const initials = (name || 'Bệnh nhân').trim().split(/\s+/).slice(-2).map(word => word[0]).join('').toLocaleUpperCase('vi');
  return <span className={`head-appt-avatar${large ? ' is-large' : ''}`} aria-hidden="true">{initials}</span>;
}

function StatusBadge({ row }) {
  return <span className="head-appt-badge" data-tone={statuses[row.status].tone}>{appointmentStatusLabel(row)}</span>;
}

function appointmentSteps(row) {
  const confirmed = Boolean(row.confirmedAt || row.wasConfirmed || row.checkedInAt)
    || ['confirmed', 'checked_in', 'in_progress', 'completed', 'no_show'].includes(row.status);
  const checkedIn = Boolean(row.checkedInAt) || ['in_progress', 'completed'].includes(row.status);
  const started = Boolean(row.startedAt) || ['in_progress', 'completed'].includes(row.status);
  return [
    { label: 'Xác nhận lịch hẹn', done: confirmed, at: row.confirmedAt,
      active: row.status === 'pending', waiting: row.awaitingDeposit ? 'Chờ đặt cọc' : row.payment === 'review' ? 'Chờ đối soát thanh toán' : 'Đang chờ xác nhận' },
    { label: 'Tiếp nhận (check-in)', done: checkedIn, at: row.checkedInAt,
      active: row.status === 'confirmed', waiting: 'Chờ tiếp nhận tại quầy' },
    { label: 'Khám bệnh', done: started, at: row.startedAt, end: row.examEndedAt,
      active: row.status === 'in_progress' || (row.status === 'checked_in' && !started),
      waiting: row.status === 'in_progress' ? 'Đang khám' : 'Đang chờ khám' },
    { label: 'Hoàn thành', done: row.status === 'completed', at: row.completedAt,
      active: row.status === 'checked_in' && started, waiting: 'Chờ hoàn tất lượt khám' },
  ];
}

function AppointmentProgress({ row }) {
  const steps = appointmentSteps(row);
  const label = [appointmentStatusLabel(row), ...steps.map(step =>
    `${step.label}: ${step.active ? step.waiting : step.done ? 'đã ghi nhận' : 'chưa thực hiện'}`)].join(', ');
  return <span className="head-appt-progress" role="img" aria-label={label} title={label}>
    {steps.map(step => <span key={step.label} aria-hidden="true"
      className={step.active ? 'is-current' : step.done ? 'is-done' : undefined}>
      {step.done && !step.active ? '✓' : ''}
    </span>)}
  </span>;
}

function timelineNote(step) {
  if (!step.at) return step.active ? step.waiting : step.done || step.terminal ? 'Đã ghi nhận' : 'Chưa thực hiện';
  const begin = new Date(step.at);
  if (step.active) return `${step.waiting} · Bắt đầu ${timestamp.format(begin)}`;
  if (!step.end || step.end <= step.at) return timestamp.format(begin);
  const end = new Date(step.end);
  return `${timestamp.format(begin)} – ${localDay.format(begin) === localDay.format(end) ? clock.format(end) : timestamp.format(end)}`;
}

function DetailHeader({ onClose, Icon }) {
  return <header className="head-appt-detail-header">
    <h2 id="head-appointment-detail-title">Chi tiết lịch hẹn</h2>
    <button type="button" className="head-appt-icon-button" data-close aria-label="Đóng chi tiết lịch hẹn" onClick={onClose}><Icon name="close" /></button>
  </header>;
}

function AppointmentDetails({ row, specialtyName, onOpenClinical, onCoordinate, Icon }) {
  const closed = terminalStatus(row.status);
  const active = !closed && row.status !== 'completed';
  const needsCoordination = active && row.clinicianAbsent;
  const workflow = appointmentSteps(row);
  const steps = [
    { label: row.service === 'Khám chuyển khoa' ? 'Tạo lịch chuyển khoa' : 'Đặt lịch hẹn', done: true, at: row.createdAt },
    ...(closed ? workflow.filter(step => step.done) : workflow),
  ];
  if (closed) steps.push({
    label: row.status === 'cancelled' ? 'Đã hủy lịch hẹn' : 'Ghi nhận vắng mặt',
    terminal: true, at: row.closedAt, reason: row.closedReason,
  });
  const patient = [patientDemographics(row), row.patientCode ? `Mã BN: ${row.patientCode}` : ''].filter(Boolean);
  const payment = paymentLabels[row.payment];
  const info = [
    ['appointments', 'Mã lịch hẹn', row.code || '—'],
    ['schedule', 'Ngày khám', dateText(row.date)],
    ['clock', 'Giờ hẹn', bookingTime(row)],
    ['stethoscope', 'Bác sĩ', row.doctorName || 'Chưa phân công'],
    ['overview', 'Chuyên khoa', specialtyName || '—'],
    ['clinical', 'Dịch vụ', row.service],
    ['payment', 'Thanh toán', payment ? <span className="head-appt-badge" data-tone={payment.tone}>{payment.label}</span> : '—'],
  ];
  return <>
    <div className="head-appt-detail-patient">
      <PatientAvatar name={row.patientName} large />
      <div>
        <strong>{row.patientName || 'Bệnh nhân'}</strong>
        {patient.length > 0 && <small>{patient.join(' · ')}</small>}
        <StatusBadge row={row} />
      </div>
    </div>
    <dl className="head-appt-info">{info.map(([icon, label, value]) => <div key={label}>
      <dt><Icon name={icon} />{label}</dt>
      <dd>{value}</dd>
    </div>)}</dl>
    {active && (row.clinicianAbsent || row.delayMinutes > 0) && <p className="head-appt-notice">
      {row.clinicianAbsent ? 'Bác sĩ vắng, cần kiểm tra phương án điều phối.' : `Lịch hẹn trễ ${row.delayMinutes} phút.`}
    </p>}
    <details className="head-appt-timeline" open>
      <summary>Tiến trình xử lý <Icon name="chevron-down" /></summary>
      <ol>{steps.map(step => <li key={step.label} aria-current={step.active ? 'step' : undefined}
        data-state={step.terminal ? 'terminal' : step.active ? 'active' : step.done ? 'done' : undefined}>
        <span className="head-appt-timeline-mark" aria-hidden="true">{step.terminal ? '×' : step.done && !step.active ? '✓' : ''}</span>
        <div><strong>{step.label}</strong><small>{timelineNote(step)}</small>
          {step.reason && <small className="head-appt-closed-reason">Lý do: {step.reason}</small>}
        </div>
      </li>)}</ol>
    </details>
    {(row.canOpenClinical || needsCoordination) && <footer className="head-appt-detail-actions">
      {needsCoordination && <button type="button" onClick={onCoordinate}><Icon name="swap" />Điều phối lịch nghỉ</button>}
      {row.canOpenClinical && <button type="button" className="is-primary" onClick={() => onOpenClinical(row)}>
        <Icon name="clinical" />{row.status === 'completed' ? 'Xem hồ sơ khám' : 'Mở lượt khám'}
      </button>}
    </footer>}
  </>;
}

export default function DepartmentAppointments({ specialtyName, initialDate, initialDoctorId, api, onOpenClinical, onCoordinate, navigation, Icon }) {
  const [filters, setFilters] = useState({ date: initialDate, doctorId: initialDoctorId, status: '', page: 1, pageSize: 10 });
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [snapshot, setSnapshot] = useState(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [exportError, setExportError] = useState('');
  const [exporting, setExporting] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [compact, setCompact] = useState(() => window.matchMedia(compactLayout).matches);
  const detailRef = useRef(null);
  const detailTrigger = useRef(null);
  const statusBarRef = useRef(null);
  const searchRef = useRef(null);
  const today = snapshot?.data.today || initialDate;
  const query = new URLSearchParams({ ...filters, search }).toString();
  const current = snapshot?.query === query ? snapshot.data : null;
  const summary = snapshot?.data.date === filters.date && snapshot.doctorId === filters.doctorId
    ? snapshot.data.summary : null;
  const counts = summary && snapshot.search === search ? snapshot.data.counts : null;
  const loading = !current || snapshot.revision !== revision || searchDraft.trim() !== search;
  const selected = current?.rows.find(row => row.id === selectedId);
  const detailOpen = selectedId !== null;
  const hasFilters = Boolean(filters.doctorId || filters.status || searchDraft);

  useEffect(() => {
    const handle = window.setTimeout(() => setSearch(searchDraft.trim()), 250);
    return () => window.clearTimeout(handle);
  }, [searchDraft]);

  useEffect(() => {
    const media = window.matchMedia(compactLayout);
    const change = () => setCompact(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);

  useEffect(() => {
    let alive = true;
    let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const data = await api(`${endpoint}?${query}`);
        if (alive) {
          setSnapshot({ data, query, revision, doctorId: filters.doctorId, search });
          setSelectedId(id => id && (data.rows.some(row => row.id === id) ? id : data.rows[0]?.id || null));
          setError('');
        }
      } catch (cause) {
        if (alive) setError(cause.message);
      } finally {
        pending = false;
      }
    };
    const refreshToday = () => { if (!document.hidden && filters.date === today) refresh(); };
    refresh();
    const timer = window.setInterval(refreshToday, 20000);
    document.addEventListener('visibilitychange', refreshToday);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshToday);
    };
  }, [api, query, revision, filters.date, filters.doctorId, today, search]);

  useEffect(() => {
    if (!detailOpen || !detailRef.current) return;
    const detail = detailRef.current;
    if (compact) detail.showModal();
    else detail.querySelector('[data-close]')?.focus({ preventScroll: true });
    return () => { if (compact && detail.open) detail.close(); };
  }, [compact, detailOpen]);

  useEffect(() => {
    if (detailRef.current) detailRef.current.scrollTop = 0;
  }, [selected?.id]);

  function closeDetails() {
    setSelectedId(null);
    window.requestAnimationFrame(() => {
      const trigger = detailTrigger.current?.isConnected
        ? detailTrigger.current
        : statusBarRef.current?.querySelector('[aria-pressed="true"]');
      trigger?.focus({ preventScroll: true });
    });
  }

  function showDetails(event, row) {
    detailTrigger.current = event.currentTarget;
    setSelectedId(row.id);
    if (detailOpen) detailRef.current?.querySelector('[data-close]')?.focus({ preventScroll: true });
  }

  function updateFilters(values) {
    setError('');
    setExportError('');
    setFilters(previous => ({ ...previous, page: 1, ...values }));
  }

  function resetFilters() {
    setSearchDraft('');
    setSearch('');
    updateFilters({ doctorId: '', status: '' });
  }

  async function exportList() {
    setExporting(true);
    setExportError('');
    try {
      const data = await api(`${endpoint}?${query}&export=1`);
      if (data.rows.length) downloadAppointments(data.rows, filters.date);
      else setExportError('Danh sách vừa thay đổi. Hãy làm mới trước khi xuất.');
    } catch (cause) {
      setExportError(cause.message);
    } finally {
      setExporting(false);
    }
  }

  const metrics = [
    { key: 'total', label: filters.date === today ? 'Tổng lịch hẹn hôm nay' : 'Tổng lịch hẹn', icon: 'appointments', tone: 'blue', note: dateText(filters.date) },
    { key: 'checkedIn', label: 'Đã tiếp nhận', icon: 'check', tone: 'green' },
    { key: 'inProgress', label: 'Đang khám', icon: 'patients', tone: 'amber' },
    { key: 'completed', label: 'Hoàn thành', icon: 'check', tone: 'violet' },
  ];
  const pagination = current?.pagination;
  const start = pagination?.total ? (pagination.page - 1) * pagination.pageSize + 1 : 0;
  const end = pagination?.total ? start + current.rows.length - 1 : 0;
  const detail = detailOpen && <>
    <DetailHeader onClose={closeDetails} Icon={Icon} />
    {selected ? <AppointmentDetails key={selected.id} row={selected} specialtyName={specialtyName}
      Icon={Icon} onOpenClinical={onOpenClinical} onCoordinate={onCoordinate} />
      : <p className="head-appt-detail-loading" role="status">{error ? 'Chưa cập nhật được chi tiết lịch hẹn.' : 'Đang cập nhật chi tiết lịch hẹn…'}</p>}
  </>;

  return <section className="head-appt" aria-labelledby="head-appointments-title">
    <header className="head-appt-heading">
      <div className="head-page-heading">
        <span className="head-page-icon"><Icon name="appointments" /></span>
        <div><h1 id="head-appointments-title">Lịch hẹn của khoa{specialtyName ? ` ${specialtyName}` : ''}</h1>
          <p>Theo dõi lịch hẹn và tiến độ khám của bệnh nhân trong khoa.</p></div>
      </div>
      <button type="button" className="head-appt-icon-button" aria-label="Làm mới lịch hẹn"
        disabled={loading && !error} onClick={() => setRevision(value => value + 1)}><Icon name="refresh" /></button>
    </header>
    <div className={`head-appt-layout${detailOpen && !compact ? ' has-detail' : ''}`}>
      <div className="head-appt-list">
        <div className="head-appt-metrics">
          {metrics.map(metric => {
            const value = summary?.[metric.key];
            const total = summary?.total;
            return <article key={metric.key} className="head-appt-metric" data-tone={metric.tone}>
              <span className="head-appt-metric-icon"><Icon name={metric.icon} /></span>
              <div><h2>{metric.label}</h2><strong>{value == null ? '—' : number.format(value)}</strong>
                <small>{metric.note || (total > 0 ? `${number.format(Math.round(value * 100 / total))}% tổng lịch hẹn` : 'Trong ngày đã chọn')}</small></div>
            </article>;
          })}
        </div>
        <nav ref={statusBarRef} className="head-appt-statuses" aria-label="Lọc theo trạng thái lịch hẹn">
          {[['', { label: 'Tất cả', tone: 'blue' }], ...statusEntries.filter(([key]) => key !== 'no_show' || counts?.no_show || filters.status === key)]
            .map(([key, item]) => <button type="button" key={key} aria-pressed={filters.status === key}
              onClick={() => { if (key !== filters.status) updateFilters({ status: key }); }}>
              {item.label}<span data-tone={item.tone}>{counts ? number.format(counts[key || 'all']) : '—'}</span>
            </button>)}
        </nav>
        <div className="head-appt-toolbar">
          <div className="head-appt-search">
            <Icon name="search" />
            <input ref={searchRef} type="search" aria-label="Tìm mã lịch hẹn hoặc tên bệnh nhân"
              placeholder="Tìm mã lịch hẹn, tên bệnh nhân…" maxLength={120} value={searchDraft}
              onChange={event => {
                setSearchDraft(event.target.value);
                updateFilters({});
              }} />
          </div>
          <SchedulePeriodPicker value={filters.date} ariaLabel="Ngày khám" Icon={Icon}
            label={`${filters.date === today ? 'Hôm nay · ' : ''}${dateText(filters.date)}`}
            onChange={date => { if (date && date !== filters.date) updateFilters({ date }); }} />
          <select aria-label="Lọc theo bác sĩ" value={filters.doctorId}
            onChange={event => updateFilters({ doctorId: event.target.value })}>
            <option value="">Tất cả bác sĩ</option>
            {filters.doctorId && !snapshot?.data.doctors.some(doctor => doctor.id === filters.doctorId)
              && <option value={filters.doctorId}>Bác sĩ đã chọn</option>}
            {snapshot?.data.doctors.map(doctor => <option key={doctor.id} value={doctor.id}>{doctor.name}</option>)}
          </select>
          <select className="head-appt-status-select" aria-label="Trạng thái lịch hẹn" value={filters.status}
            onChange={event => updateFilters({ status: event.target.value })}>
            <option value="">Tất cả trạng thái</option>
            {statusEntries.map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
          </select>
          <button type="button" className="head-appt-export" onClick={exportList}
            disabled={loading || exporting || !pagination?.total || Boolean(error)}>
            <Icon name="download" />{exporting ? 'Đang xuất…' : 'Xuất danh sách'}
          </button>
        </div>
        {exportError && <p className="head-appt-notice" role="alert">{exportError}</p>}
        {error && <p className="head-appt-notice" role="alert">{error} <button type="button" onClick={() => setRevision(value => value + 1)}>Thử lại</button></p>}
        <div className="head-appt-table-card" aria-busy={loading && !error}>
          <div className="head-appt-table-scroll" tabIndex={0} role="region" aria-label="Bảng lịch hẹn của khoa">
            <table>
              <thead><tr>
                <th scope="col">#</th><th scope="col">Mã lịch</th><th scope="col">Bệnh nhân</th>
                <th scope="col" aria-sort="ascending">Giờ hẹn</th><th scope="col">Bác sĩ</th><th scope="col">Dịch vụ</th>
                <th scope="col">Trạng thái</th><th scope="col">Tiến độ</th><th scope="col"><span className="head-appt-sr">Chi tiết</span></th>
              </tr></thead>
              <tbody>{current?.rows.map((row, index) => <tr key={row.id} data-selected={row.id === selectedId || undefined}>
                <td className="head-appt-index">{start + index}</td>
                <td><button type="button" className="head-appt-code" aria-label={`Xem chi tiết lịch hẹn ${row.code || row.patientName}`}
                  aria-expanded={row.id === selectedId} onClick={event => showDetails(event, row)}>
                  {row.code || 'Chi tiết'}</button></td>
                <td><div className="head-appt-patient"><PatientAvatar name={row.patientName} /><div>
                  <strong>{row.patientName || 'Bệnh nhân'}</strong>
                  {patientDemographics(row) && <small>{patientDemographics(row)}</small>}
                </div></div></td>
                <td className="head-appt-time">{row.start || '—'}</td>
                <td>{row.doctorName || 'Chưa phân công'}</td><td>{row.service}</td>
                <td><StatusBadge row={row} /></td>
                <td><AppointmentProgress row={row} /></td>
                <td><button type="button" className="head-appt-icon-button" aria-label={`Chi tiết của ${row.patientName || row.code}`}
                  aria-expanded={row.id === selectedId} onClick={event => showDetails(event, row)}><Icon name="eye" /></button></td>
              </tr>)}</tbody>
            </table>
          </div>
          {!current?.rows.length && <div className="head-appt-empty" role="status">
            <Icon name="appointments" />
            <strong>{error ? 'Chưa tải được lịch hẹn' : loading ? 'Đang tải lịch hẹn…' : hasFilters ? 'Không tìm thấy lịch hẹn phù hợp' : 'Chưa có lịch hẹn trong ngày này'}</strong>
            {!loading && !error && (hasFilters
              ? <button type="button" onClick={() => { resetFilters(); searchRef.current?.focus(); }}>Xóa bộ lọc</button>
              : <span>Chọn ngày khác để xem lịch hẹn của khoa.</span>)}
          </div>}
          <footer className="head-appt-pagination">
            <span aria-live="polite">{pagination?.total ? `Hiển thị ${number.format(start)} – ${number.format(end)} trên ${number.format(pagination.total)} lịch hẹn`
              : current ? '0 lịch hẹn' : error ? 'Danh sách chưa tải được' : 'Đang cập nhật danh sách'}</span>
            <div>
              <label><span>Mỗi trang</span><select value={filters.pageSize} onChange={event => updateFilters({ pageSize: Number(event.target.value) })}>
                {[10, 20, 50].map(size => <option key={size} value={size}>{size}</option>)}
              </select></label>
              <button type="button" className="head-appt-icon-button" aria-label="Trang trước" disabled={loading || !pagination || pagination.page <= 1}
                onClick={() => updateFilters({ page: pagination.page - 1 })}><Icon name="chevron-left" /></button>
              <span className="head-appt-page-number">{pagination?.page || 1} / {pagination?.pageCount || 1}</span>
              {pagination && <div className="head-appt-page-links" aria-label="Chọn trang">{visiblePages(pagination.page, pagination.pageCount)
                .map(page => typeof page === 'number'
                  ? <button type="button" key={page} className="head-appt-icon-button" aria-label={`Trang ${page}`}
                    aria-current={pagination.page === page ? 'page' : undefined} disabled={loading}
                    onClick={() => { if (pagination.page !== page) updateFilters({ page }); }}>{page}</button>
                  : <span key={page} aria-hidden="true">…</span>)}</div>}
              <button type="button" className="head-appt-icon-button" aria-label="Trang sau" disabled={loading || !pagination || pagination.page >= pagination.pageCount}
                onClick={() => updateFilters({ page: pagination.page + 1 })}><Icon name="chevron-right" /></button>
            </div>
          </footer>
        </div>
      </div>
      {detail && (compact
        ? <dialog ref={detailRef} className="head-appt-detail" aria-labelledby="head-appointment-detail-title"
          onCancel={event => { event.preventDefault(); closeDetails(); }}
          onClick={event => { if (event.target === event.currentTarget) closeDetails(); }}><div>{detail}</div></dialog>
        : <aside ref={detailRef} className="head-appt-detail" aria-labelledby="head-appointment-detail-title"
          onKeyDown={event => { if (event.key === 'Escape') closeDetails(); }}>{detail}</aside>)}
    </div>
    {navigation}
  </section>;
}
