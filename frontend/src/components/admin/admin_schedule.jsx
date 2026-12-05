import { useEffect, useMemo, useRef, useState } from 'react';
import { AdminAvatar, AdminIcon, AdminPageHeader, AdminStatusBadge } from './admin_ui';
import './admin_schedule.css';

const clinicToday = () => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const toDate = value => new Date(`${value}T00:00:00Z`);
const dateValue = value => value.toISOString().slice(0, 10);
const shiftDate = (value, days) => {
  const next = toDate(value);
  next.setUTCDate(next.getUTCDate() + days);
  return dateValue(next);
};

function calendarBounds(mode, selectedDate) {
  const date = toDate(selectedDate);
  if (mode === 'day') return { from: selectedDate, to: selectedDate, dates: [selectedDate] };
  if (mode === 'week') {
    const mondayOffset = (date.getUTCDay() + 6) % 7;
    const from = shiftDate(selectedDate, -mondayOffset);
    return { from, to: shiftDate(from, 6), dates: Array.from({ length: 7 }, (_, index) => shiftDate(from, index)) };
  }
  const firstOfMonth = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  const mondayOffset = (firstOfMonth.getUTCDay() + 6) % 7;
  const from = shiftDate(dateValue(firstOfMonth), -mondayOffset);
  return { from, to: shiftDate(from, 41), dates: Array.from({ length: 42 }, (_, index) => shiftDate(from, index)) };
}

function shiftCalendarDate(value, mode, direction) {
  if (mode === 'day') return shiftDate(value, direction);
  if (mode === 'week') return shiftDate(value, 7 * direction);
  const current = toDate(value);
  const day = current.getUTCDate();
  const targetMonth = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + direction, 1));
  const lastDay = new Date(Date.UTC(targetMonth.getUTCFullYear(), targetMonth.getUTCMonth() + 1, 0)).getUTCDate();
  targetMonth.setUTCDate(Math.min(day, lastDay));
  return dateValue(targetMonth);
}

function formatShortDate(value) {
  return new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(toDate(value));
}

function formatCalendarRange(mode, date, bounds) {
  if (mode === 'day') return new Intl.DateTimeFormat('vi-VN', {
    weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC',
  }).format(toDate(date));
  if (mode === 'month') return new Intl.DateTimeFormat('vi-VN', {
    month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(toDate(date));
  const startYear = toDate(bounds.from).getUTCFullYear();
  const endYear = toDate(bounds.to).getUTCFullYear();
  return startYear === endYear ? `${formatShortDate(bounds.from)} – ${formatShortDate(bounds.to)} · ${startYear}`
    : `${formatShortDate(bounds.from)}/${startYear} – ${formatShortDate(bounds.to)}/${endYear}`;
}

function formatTime(value) {
  return String(value || '').slice(0, 5);
}

const weekdays = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const modes = [['day', 'Ngày', 'calendar'], ['week', 'Tuần', 'calendar'], ['month', 'Tháng', 'grid']];
const labels = { morning: 'Sáng', afternoon: 'Chiều', full: 'Cả ngày', unavailable: 'Không làm việc', closed: 'Đã đóng', empty: 'Chưa có ca' };
const statusOptions = [['all', 'Tất cả trạng thái'], ['open', 'Đang mở'], ['closed', 'Đã đóng'], ['unavailable', 'Không làm việc']];
const blankFilters = { doctorId: '', specialtyId: '', status: 'all' };

function slotTime(slot) {
  return [formatTime(slot.start_time), formatTime(slot.end_time)].filter(Boolean).join(' – ') || 'Chưa có giờ';
}

function slotKind(slot, absence) {
  if (absence) return 'unavailable';
  if (!slot.is_active) return 'closed';
  if (formatTime(slot.start_time) >= '12:00') return 'afternoon';
  return formatTime(slot.end_time) > '12:00' ? 'full' : 'morning';
}

function slotIsFuture(slot) {
  return Date.parse(slot.slot_date + 'T' + formatTime(slot.start_time) + ':00+07:00') > Date.now();
}

function absenceOn(doctor, date, periods) {
  if (doctor.unavailable_from && doctor.unavailable_to && date >= doctor.unavailable_from && date <= doctor.unavailable_to) {
    return { kind: 'manual', note: doctor.unavailable_note || 'Quản trị viên đã ghi nhận không làm việc.' };
  }
  const leave = periods.find(item => date >= item.start_date && date <= item.end_date);
  if (leave) return { kind: 'leave', note: leave.status === 'approved' ? 'Đã duyệt nghỉ phép.' : 'Nghỉ khẩn cấp đang chờ duyệt.' };
  return doctor.is_active === false ? { kind: 'inactive', note: 'Hồ sơ bác sĩ đang tạm ẩn.' } : null;
}

function matchesStatus(kind, status) {
  return status === 'all' || (status === 'open' ? ['morning', 'afternoon', 'full'].includes(kind) : status === kind);
}

function groupSlots(slots, absence, status) {
  const groups = new Map();
  for (const slot of slots) {
    const kind = slotKind(slot, absence);
    if (!matchesStatus(kind, status)) continue;
    if (!groups.has(kind)) groups.set(kind, []);
    groups.get(kind).push(slot);
  }
  return [...groups];
}

function groupTime(slots) {
  if (slots.length === 1) return slotTime(slots[0]);
  const contiguous = slots.every((slot, index) => index === 0 || (slot.end_time && slots[index - 1].end_time === slot.start_time));
  return contiguous ? formatTime(slots[0].start_time) + ' – ' + formatTime(slots.at(-1).end_time) : slots.length + ' khung giờ';
}

function ScheduleChip({ kind, subtitle, selected, onClick, label }) {
  return <button type="button" className={'schedule-chip is-' + kind} aria-pressed={selected} aria-label={label} onClick={onClick}>
    <span><i aria-hidden="true" />{labels[kind]}</span>{subtitle && <small>{subtitle}</small>}
  </button>;
}

function ScheduleGrid({ rows, dates, mode, today, selection, status, onSelect, onAdd, onDay }) {
  return <div className="schedule-table-scroll" tabIndex={0} role="region" aria-label="Bảng lịch làm việc theo bác sĩ">
    <table className={'schedule-doctor-grid admin-calendar-grid is-' + mode}>
      <thead><tr><th scope="col">Bác sĩ</th><th scope="col">Chuyên khoa</th>
        {dates.map(date => <th scope="col" key={date} className={date === today ? 'is-today' : undefined}>
          <button type="button" onClick={() => onDay(date)} aria-label={'Xem ngày ' + formatShortDate(date)}>
            <strong>{weekdays[(toDate(date).getUTCDay() + 6) % 7]}</strong><time dateTime={date}>{formatShortDate(date)}</time>
          </button>
        </th>)}
      </tr></thead>
      <tbody>{rows.map(({ doctor, specialty, cells }) => <tr key={doctor.id}>
        <th scope="row"><div className="schedule-doctor-name">
          <AdminAvatar name={doctor.full_name} image={doctor.avatar_url} size="small" />
          <div><strong>{doctor.full_name}</strong>{doctor.is_active === false && <small>Tạm ẩn</small>}</div>
        </div></th>
        <td className="schedule-specialty">{specialty}</td>
        {cells.map(({ date, groups, absence }) => {
          const current = selection?.doctorId === doctor.id && selection.date === date;
          return <td key={date} className={date === today ? 'is-today' : undefined}><div className="schedule-cell">
            {absence && matchesStatus('unavailable', status) && <ScheduleChip kind="unavailable"
              subtitle={absence.kind === 'leave' ? 'Lịch nghỉ' : undefined}
              label={doctor.full_name + ' không làm việc ngày ' + formatShortDate(date)}
              selected={current && selection.kind === 'unavailable'}
              onClick={() => onSelect({ doctorId: doctor.id, date, kind: 'unavailable', slotId: groups[0]?.[1][0]?.id })} />}
            {!absence && groups.map(([kind, entries]) => <ScheduleChip key={kind} kind={kind} subtitle={groupTime(entries)}
              label={doctor.full_name + ' · ' + labels[kind] + ' · ' + formatShortDate(date)}
              selected={current && selection.kind === kind}
              onClick={() => onSelect({ doctorId: doctor.id, date, kind, slotId: entries.some(slot => slot.id === selection?.slotId) ? selection.slotId : entries[0].id })} />)}
            {!absence && !groups.length && (status === 'all' && date >= today && doctor.is_active && doctor.specialty_id ?
              <button type="button" className="schedule-empty-cell" aria-label={'Thêm ca cho ' + doctor.full_name + ' ngày ' + formatShortDate(date)}
                onClick={() => onAdd(doctor.id, date)}><AdminIcon name="plus" size={13} />Chưa có ca</button>
              : <span className="schedule-empty-cell">{status === 'all' ? 'Chưa có ca' : '—'}</span>)}
            {absence && !matchesStatus('unavailable', status) && <span className="schedule-empty-cell">—</span>}
          </div></td>;
        })}
      </tr>)}</tbody>
    </table>
  </div>;
}

function MonthGrid({ dates, selectedDate, today, rows, status, onDay }) {
  return <div className="schedule-month admin-calendar-grid is-month" aria-label="Lịch làm việc theo tháng">
    {weekdays.map(label => <div className="schedule-month-weekday" key={label}>{label}</div>)}
    {dates.map((date, index) => {
      const cells = rows.map(row => row.cells[index]);
      const count = cells.filter(cell => !cell.absence).flatMap(cell => cell.groups).reduce((total, [, entries]) => total + entries.length, 0);
      const absences = matchesStatus('unavailable', status) ? cells.filter(cell => cell.absence).length : 0;
      const outside = date.slice(0, 7) !== selectedDate.slice(0, 7);
      return <button type="button" key={date} className={'schedule-month-day' + (outside ? ' is-outside-month' : '') + (date === today ? ' is-today' : '')}
        aria-label={formatCalendarRange('day', date, {}) + ', ' + count + ' khung giờ, ' + absences + ' bác sĩ nghỉ'}
        onClick={() => onDay(date)}>
        <time dateTime={date}>{Number(date.slice(8))}</time>
        {count > 0 && <span>{count} ca</span>}
        {absences > 0 && <small>{absences} nghỉ</small>}
      </button>;
    })}
  </div>;
}

function ScheduleDialog({ title, busy, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="schedule-editor-dialog" aria-labelledby="schedule-editor-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header><h2 id="schedule-editor-title">{title}</h2><button className="admin-button" type="button" aria-label="Đóng cửa sổ" disabled={busy} onClick={onClose}><AdminIcon name="close" size={18} /></button></header>
    {children}
  </dialog>;
}

function ScheduleAppointments({ request, doctorId, slot, date, absence, onOpenAppointment }) {
  const requestRef = useRef(request);
  requestRef.current = request;
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const affected = Boolean(absence) || Boolean(slot && !slot.is_active);
  const slotId = absence ? '' : slot?.id;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ page: String(page), pageSize: '10', sort: 'appointment_date', direction: 'asc' });
    if (slotId) params.set('slotId', slotId);
    else {
      params.set('doctorId', doctorId);
      params.set('dateFrom', date);
      params.set('dateTo', date);
    }
    if (affected) params.set('tab', 'active');
    requestRef.current('/api/admin/appointments?' + params).then(data => {
      if (!active) return;
      if (page > (data.pagination?.totalPages || 1)) setPage(data.pagination?.totalPages || 1);
      setResult(data);
    }).catch(reason => {
      if (active) { setResult(null); setError(reason.message || 'Không thể tải lịch hẹn.'); }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [slotId, doctorId, date, affected, page, retry]);

  const appointments = result?.appointments || [];
  const total = result?.pagination?.total ?? appointments.length;
  const pages = result?.pagination?.totalPages || 1;
  return <section className="schedule-detail-card" aria-labelledby="schedule-appointments-title">
    <header>
      <AdminIcon name="calendar" size={21} /><h3 id="schedule-appointments-title">{affected ? 'Lịch hẹn bị ảnh hưởng' : 'Lịch hẹn liên quan'}</h3>
      {!loading && !error && <span className="schedule-detail-count">{total}</span>}
    </header>
    {loading ? <p className="schedule-panel-message" role="status">Đang tải lịch hẹn…</p>
      : error ? <div className="schedule-panel-message" role="alert">{error} <button className="admin-button" type="button" onClick={() => setRetry(value => value + 1)}>Thử lại</button></div>
        : !appointments.length ? <p className="schedule-panel-message">{affected ? 'Không có lịch hẹn đang chờ xử lý.' : 'Chưa có lịch hẹn trong khung giờ này.'}</p>
          : <div className="schedule-related-scroll">
            <table className="schedule-related-table">
              <thead><tr><th>Mã lịch</th><th>Bệnh nhân</th><th>Giờ khám</th><th>Trạng thái</th><th><span className="sr-only">Hành động</span></th></tr></thead>
              <tbody>{appointments.map(appointment => {
                const code = appointment.queue_tickets?.[0]?.appointment_code;
                const needsAction = (affected || appointment.clinician_absent) && !appointment.checked_in_at && ['pending', 'confirmed'].includes(appointment.status);
                const inProgress = appointment.status === 'confirmed' && appointment.clinical_encounters?.some(encounter => encounter.status === 'in_progress');
                return <tr key={appointment.id}>
                  <td><strong>{code || appointment.id.slice(0, 8).toUpperCase()}</strong></td><td>{appointment.patient_name || 'Chưa cập nhật'}</td>
                  <td>{formatTime(appointment.appointment_start_time || appointment.appointment_time) || '—'}</td>
                  <td><AdminStatusBadge status={appointment.status} label={needsAction ? 'Cần sắp xếp lại' : inProgress ? 'Đang khám' : undefined} tone={needsAction ? 'warning' : undefined} /></td>
                  <td><button className="admin-button" type="button" onClick={() => onOpenAppointment({ appointmentId: appointment.id, search: code })}>{needsAction ? 'Xử lý' : 'Xem'} <AdminIcon name="arrowRight" size={13} /></button></td>
                </tr>;
              })}</tbody>
            </table>
          </div>}
    {!loading && !error && pages > 1 && <footer className="schedule-related-pagination">
      <button className="admin-button" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Trước</button>
      <span>Trang {page} / {pages}</span>
      <button className="admin-button" type="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>Sau</button>
    </footer>}
    {Boolean(slot?.referral_count) && <p className="schedule-referral-note">Ca này có {slot.referral_count} lượt chuyển khoa. Phối hợp với khoa phụ trách để xử lý các lượt chuyển.</p>}
  </section>;
}

function buildCalendar(catalog, data, dates, filters) {
  const doctors = new Map(catalog.doctors.map(doctor => [doctor.id, doctor]));
  const specialtyNames = new Map(catalog.specialties.map(item => [item.id, item.name]));
  const days = new Map();
  const doctorsWithSlots = new Set();
  const leaves = new Map();
  for (const leave of data?.leavePeriods || []) {
    if (!leaves.has(leave.doctor_id)) leaves.set(leave.doctor_id, []);
    leaves.get(leave.doctor_id).push(leave);
  }
  for (const slot of data?.slots || []) {
    const key = slot.doctor_id + ':' + slot.slot_date;
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(slot);
    doctorsWithSlots.add(slot.doctor_id);
    if (!doctors.has(slot.doctor_id)) doctors.set(slot.doctor_id, { ...slot.doctor, id: slot.doctor_id, specialty_id: slot.specialty_id });
    if (slot.specialty_id && slot.specialty?.name && !specialtyNames.has(slot.specialty_id)) specialtyNames.set(slot.specialty_id, slot.specialty.name);
  }
  const rows = [...doctors.values()]
    .filter(doctor => (!filters.doctorId || doctor.id === filters.doctorId)
      && (!filters.specialtyId || doctor.specialty_id === filters.specialtyId || doctorsWithSlots.has(doctor.id))
      && (doctor.is_active || doctorsWithSlots.has(doctor.id) || doctor.id === filters.doctorId))
    .sort((a, b) => (a.full_name || '').localeCompare(b.full_name || '', 'vi'))
    .map(doctor => ({
      doctor, specialty: specialtyNames.get(filters.specialtyId || doctor.specialty_id) || 'Chưa phân khoa',
      cells: dates.map(date => {
        const absence = absenceOn(doctor, date, leaves.get(doctor.id) || []);
        const slots = days.get(doctor.id + ':' + date) || [];
        return { date, absence, slots, groups: groupSlots(slots, absence, filters.status) };
      }),
    }))
    .filter(row => filters.status === 'all' || row.cells.some(cell => cell.groups.length || (filters.status === 'unavailable' && cell.absence)));
  return { doctors, rows };
}

const editorTitles = {
  create: 'Thêm lịch làm việc', edit: 'Chỉnh sửa khung giờ', reopen: 'Mở lại khung giờ',
  close: 'Đóng khung giờ đặt khám', absence: 'Ghi nhận không làm việc', clearAbsence: 'Gỡ khoảng không làm việc',
};

function ScheduleEditor({ editor, setEditor, doctors, doctor, today, busy, error, onSave, onClose }) {
  const { action } = editor;
  const timeEditing = ['create', 'edit', 'reopen'].includes(action);
  const confirmation = ['close', 'clearAbsence'].includes(action);
  const change = (key, value) => setEditor(current => ({ ...current, [key]: value }));
  return <ScheduleDialog title={editorTitles[action]} busy={busy} onClose={onClose}>
    <form onSubmit={onSave}>
      <fieldset disabled={busy}>
        {!confirmation && <label>Bác sĩ<select required value={editor.doctorId} disabled={timeEditing && action !== 'create'} onChange={event => change('doctorId', event.target.value)}>
          <option value="">Chọn bác sĩ</option>{doctors.map(item => <option key={item.id} value={item.id}>{item.full_name}</option>)}
        </select></label>}
        {timeEditing && <>
          <label>Ngày làm việc<input type="date" required min={today} value={editor.date} disabled={editor.lockTime} onChange={event => change('date', event.target.value)} /></label>
          <div className="schedule-editor-fields">
            <label>Giờ bắt đầu<input type="time" required value={editor.startTime} disabled={editor.lockTime} onChange={event => change('startTime', event.target.value)} /></label>
            <label>Giờ kết thúc<input type="time" required value={editor.endTime} disabled={editor.lockTime} onChange={event => change('endTime', event.target.value)} /></label>
            <label>Sức chứa<input type="number" required min={editor.minCapacity || 1} max="100" step="1" value={editor.capacity} onChange={event => change('capacity', event.target.value)} /></label>
          </div>
          {editor.lockTime && <p>Ca đã giữ chỗ. Chỉ có thể chỉnh sức chứa.</p>}
        </>}
        {action === 'absence' && <>
          <div className="schedule-editor-fields is-two">
            <label>Từ ngày<input type="date" required min={today} value={editor.startDate} onChange={event => {
              const startDate = event.target.value;
              setEditor(current => ({ ...current, startDate, endDate: startDate > current.endDate ? startDate : current.endDate }));
            }} /></label>
            <label>Đến ngày<input type="date" required min={editor.startDate || today} value={editor.endDate} onChange={event => change('endDate', event.target.value)} /></label>
          </div>
          <label>Lý do<textarea rows={3} required maxLength={500} value={editor.reason} onChange={event => change('reason', event.target.value)} placeholder="Ví dụ: Họp chuyên môn" /></label>
          {doctor?.unavailable_from && <p className="schedule-warning">Khoảng ngày mới sẽ thay thế lịch không làm việc đã ghi nhận trước đó của bác sĩ.</p>}
          <p>Ca trong khoảng này sẽ ngừng nhận đặt khám. Các lịch đã đặt cần được xử lý riêng.</p>
        </>}
        {action === 'close' && <p>Đóng ca của {doctor?.full_name} lúc {editor.time} ngày {formatShortDate(editor.date)}. Ca sẽ ngừng nhận đặt khám và có thể mở lại.</p>}
        {action === 'clearAbsence' && <p>Gỡ khoảng không làm việc do Admin ghi nhận cho {doctor?.full_name}. Các ngày nghỉ do trưởng khoa duyệt vẫn có hiệu lực.</p>}
        {error && <p className="schedule-error" role="alert">{error}</p>}
      </fieldset>
      <footer>
        <button type="button" className="admin-button" disabled={busy} onClick={onClose}>Hủy</button>
        <button type="submit" className={'admin-button ' + (confirmation ? 'admin-button-danger' : 'admin-button-primary')} disabled={busy}>{busy ? 'Đang lưu…' : confirmation ? 'Xác nhận' : 'Lưu lịch'}</button>
      </footer>
    </form>
  </ScheduleDialog>;
}

export default function AdminSchedule({ request, initialDoctorId = '', revision = 0, onOpenAppointment }) {
  const requestRef = useRef(request);
  requestRef.current = request;
  const [catalog, setCatalog] = useState({ doctors: [], specialties: [] });
  const [filters, setFilters] = useState(() => ({ ...blankFilters, doctorId: initialDoctorId }));
  const [draftFilters, setDraftFilters] = useState(filters);
  const [mode, setMode] = useState('week');
  const [selectedDate, setSelectedDate] = useState(clinicToday);
  const [data, setData] = useState(null);
  const [selection, setSelection] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [catalogError, setCatalogError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [catalogReload, setCatalogReload] = useState(0);
  const [editor, setEditor] = useState(null);
  const [editError, setEditError] = useState('');
  const [busy, setBusy] = useState(false);
  const mutationPending = useRef(false);
  const today = clinicToday();
  const bounds = useMemo(() => calendarBounds(mode, selectedDate), [mode, selectedDate]);

  useEffect(() => {
    if (!initialDoctorId) return;
    const next = { ...blankFilters, doctorId: initialDoctorId };
    setFilters(next);
    setDraftFilters(next);
    setSelection(null);
  }, [initialDoctorId]);

  useEffect(() => {
    let active = true;
    setCatalogError('');
    requestRef.current('/api/admin/clinic/catalog').then(result => {
      if (active) setCatalog({ doctors: result.doctors || [], specialties: result.specialties || [] });
    }).catch(reason => {
      if (active) setCatalogError(reason.message || 'Không thể tải danh mục bác sĩ.');
    });
    return () => { active = false; };
  }, [catalogReload, revision]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const params = new URLSearchParams({ from: bounds.from, to: bounds.to, status: 'all' });
    if (filters.doctorId) params.set('doctorId', filters.doctorId);
    if (filters.specialtyId) params.set('specialtyId', filters.specialtyId);
    requestRef.current('/api/admin/schedule?' + params).then(result => {
      if (active) setData(result);
    }).catch(reason => {
      if (active) { setData(null); setError(reason.message || 'Không thể tải lịch làm việc.'); }
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [bounds.from, bounds.to, filters.doctorId, filters.specialtyId, reload, revision]);

  const { doctors, rows } = useMemo(() => buildCalendar(catalog, data, bounds.dates, filters), [catalog, data, bounds.dates, filters]);
  const doctorRow = rows.find(row => row.doctor.id === selection?.doctorId);
  const cell = doctorRow?.cells.find(item => item.date === selection?.date);
  const slot = cell?.slots.find(item => item.id === selection?.slotId);
  const absence = cell?.absence;
  const selectedGroup = cell?.groups.find(([kind]) => kind === selection?.kind)?.[1] || [];
  const canEditSlot = slot && slotIsFuture(slot) && doctorRow?.doctor.is_active && !absence;
  const availableDoctors = catalog.doctors.filter(doctor => doctor.is_active && doctor.specialty_id);
  const filtersChanged = Object.keys(blankFilters).some(key => filters[key] !== draftFilters[key]);

  function navigateDate(date, nextMode = mode) {
    if (!date) return;
    setSelectedDate(date);
    setMode(nextMode);
    setSelection(null);
  }

  function applyFilters(next) {
    setDraftFilters(next);
    setFilters(next);
    setSelection(null);
  }

  function showEditor(action, values) {
    setEditError('');
    setEditor({ action, ...values });
  }

  function openNew(doctorId = filters.doctorId, date = selectedDate) {
    showEditor('create', { doctorId, date: date < today ? today : date, startTime: '08:00', endTime: '08:30', capacity: 1 });
  }

  function openEdit(action) {
    showEditor(action, {
      doctorId: slot.doctor_id, slotId: slot.id, date: slot.slot_date, time: slotTime(slot),
      startTime: formatTime(slot.start_time), endTime: formatTime(slot.end_time), capacity: slot.capacity,
      active: slot.is_active, lockTime: Boolean(slot.total_booked_count), minCapacity: Math.max(1, slot.total_booked_count || 0),
    });
  }

  function openAbsence(doctorId = filters.doctorId, date = selectedDate) {
    const doctor = doctors.get(doctorId);
    const startDate = doctor?.unavailable_from >= today ? doctor.unavailable_from : date < today ? today : date;
    const reason = String(doctor?.unavailable_note || '').replace(/^Nghỉ từ \d{4}-\d{2}-\d{2} đến \d{4}-\d{2}-\d{2}\.\s*/, '').slice(0, 500);
    showEditor('absence', { doctorId, startDate, endDate: doctor?.unavailable_to >= startDate ? doctor.unavailable_to : startDate, reason });
  }

  async function saveEditor(event) {
    event.preventDefault();
    if (!editor || mutationPending.current) return;
    const { action, doctorId } = editor;
    if (['create', 'edit', 'reopen'].includes(action) && editor.endTime <= editor.startTime) {
      setEditError('Giờ kết thúc phải sau giờ bắt đầu.');
      return;
    }
    if (action === 'absence' && (!editor.reason.trim() || editor.endDate < editor.startDate)) {
      setEditError('Kiểm tra khoảng ngày và nhập lý do không làm việc.');
      return;
    }
    mutationPending.current = true;
    setBusy(true);
    setEditError('');
    try {
      const path = '/api/admin/doctors/' + encodeURIComponent(doctorId);
      if (action === 'absence' || action === 'clearAbsence') {
        const enabled = action === 'absence';
        const body = enabled ? { enabled, startDate: editor.startDate, endDate: editor.endDate, reason: editor.reason.trim() } : { enabled };
        const updated = await requestRef.current(path + '/unavailability', { method: 'PATCH', body: JSON.stringify(body) });
        if (updated?.id === doctorId) {
          const { unavailable_from, unavailable_to, unavailable_note } = updated;
          setCatalog(current => ({
            ...current, doctors: current.doctors.map(doctor => doctor.id === doctorId
              ? { ...doctor, unavailable_from, unavailable_to, unavailable_note } : doctor),
          }));
        }
        setCatalogReload(value => value + 1);
        setSelection(enabled ? { doctorId, date: editor.startDate, kind: 'unavailable' } : null);
        if (enabled) setSelectedDate(editor.startDate);
        setNotice(enabled ? 'Đã ghi nhận khoảng không làm việc.' : 'Đã gỡ khoảng không làm việc.');
      } else {
        const body = action === 'close' ? { isActive: false } : {
          date: editor.date, startTime: editor.startTime, endTime: editor.endTime,
          capacity: Number(editor.capacity), isActive: action === 'edit' ? editor.active : true,
        };
        const saved = await requestRef.current(path + '/slots' + (editor.slotId ? '/' + encodeURIComponent(editor.slotId) : ''), {
          method: editor.slotId ? 'PATCH' : 'POST', body: JSON.stringify(body),
        });
        setSelectedDate(saved.slot_date);
        setSelection({ doctorId: saved.doctor_id, date: saved.slot_date, slotId: saved.id, kind: slotKind(saved) });
        setNotice(action === 'close' ? 'Đã đóng khung giờ.' : action === 'create' ? 'Đã thêm khung giờ làm việc.' : 'Đã cập nhật khung giờ.');
      }
      const nextDoctor = doctors.get(doctorId);
      if ((filters.doctorId && filters.doctorId !== doctorId) || (filters.specialtyId && filters.specialtyId !== nextDoctor?.specialty_id) || filters.status !== 'all') {
        const next = { ...blankFilters, doctorId };
        setFilters(next);
        setDraftFilters(next);
      }
      if (mode === 'month') setMode('week');
      setEditor(null);
      setReload(value => value + 1);
    } catch (reason) {
      setEditError(reason.message || 'Không thể lưu lịch làm việc.');
    } finally {
      mutationPending.current = false;
      setBusy(false);
    }
  }

  return <section className="admin-schedule-workspace" aria-labelledby="schedule-title">
    <AdminPageHeader className="schedule-page-header" titleId="schedule-title"
      title={<><span className="schedule-title-icon"><AdminIcon name="clock" size={23} /></span>Lịch làm việc</>}
      description="Quản lý ca khám của bác sĩ và xử lý lịch hẹn bị ảnh hưởng."
      actions={<>
        <button className="admin-button admin-button-primary" type="button" onClick={() => openNew()} disabled={!availableDoctors.length}><AdminIcon name="plus" size={17} />Thêm lịch làm việc</button>
        <button className="admin-button" type="button" onClick={() => openAbsence()} disabled={!availableDoctors.length}>Ghi nhận không làm việc</button>
      </>} />
    <section className="schedule-calendar-card" aria-label="Lịch làm việc theo ngày">
      <div className="schedule-calendar-toolbar">
        <div className="schedule-view-tabs" role="group" aria-label="Cách hiển thị lịch">
          {modes.map(([value, label, icon]) => <button key={value} type="button" aria-pressed={mode === value} onClick={() => navigateDate(selectedDate, value)}><AdminIcon name={icon} size={15} />{label}</button>)}
        </div>
        <div className="schedule-date-nav">
          <button className="admin-button" type="button" aria-label="Khoảng thời gian trước" onClick={() => navigateDate(shiftCalendarDate(selectedDate, mode, -1))}><AdminIcon name="chevron" size={16} /></button>
          <label className="schedule-date-picker"><AdminIcon name="calendar" size={17} /><span aria-hidden="true">{formatCalendarRange(mode, selectedDate, bounds)}</span>
            <input type="date" aria-label="Chọn ngày trong lịch" value={selectedDate} onChange={event => navigateDate(event.target.value)} />
          </label>
          <button className="admin-button" type="button" aria-label="Khoảng thời gian sau" onClick={() => navigateDate(shiftCalendarDate(selectedDate, mode, 1))}><AdminIcon name="chevron" size={16} /></button>
        </div>
        <button className="admin-button schedule-today" type="button" onClick={() => navigateDate(today)}>Hôm nay</button>
      </div>
      <form className="schedule-filters" onSubmit={event => { event.preventDefault(); applyFilters(draftFilters); }}>
        <label>Bác sĩ<select value={draftFilters.doctorId} onChange={event => setDraftFilters(value => ({ ...value, doctorId: event.target.value }))}>
          <option value="">Tất cả bác sĩ</option>
          {catalog.doctors.filter(doctor => !draftFilters.specialtyId || doctor.specialty_id === draftFilters.specialtyId).map(doctor => <option key={doctor.id} value={doctor.id}>{doctor.full_name}</option>)}
        </select></label>
        <label>Chuyên khoa<select value={draftFilters.specialtyId} onChange={event => {
          const specialtyId = event.target.value;
          setDraftFilters(value => ({ ...value, specialtyId, doctorId: specialtyId && doctors.get(value.doctorId)?.specialty_id !== specialtyId ? '' : value.doctorId }));
        }}>
          <option value="">Tất cả chuyên khoa</option>{catalog.specialties.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>Trạng thái<select value={draftFilters.status} onChange={event => setDraftFilters(value => ({ ...value, status: event.target.value }))}>
          {statusOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <div><button className="admin-button admin-button-quiet" type="button" onClick={() => applyFilters(blankFilters)}><AdminIcon name="refresh" size={15} />Đặt lại</button>
          <button className="admin-button admin-button-primary" type="submit" disabled={!filtersChanged}>Áp dụng</button></div>
      </form>
      {notice && <p className="schedule-notice" role="status">{notice}<button type="button" className="admin-button admin-button-quiet" aria-label="Ẩn thông báo" onClick={() => setNotice('')}><AdminIcon name="close" size={15} /></button></p>}
      {catalogError && <div className="schedule-error" role="alert">{catalogError} <button className="admin-button" type="button" onClick={() => setCatalogReload(value => value + 1)}>Tải lại danh mục</button></div>}
      {error ? <div className="schedule-error" role="alert">{error} <button className="admin-button" type="button" onClick={() => setReload(value => value + 1)}>Thử lại</button></div>
        : loading ? <p className="schedule-panel-message" role="status">Đang tải lịch làm việc…</p>
          : !rows.length ? <div className="schedule-panel-message"><strong>Không có lịch phù hợp</strong><span>Thử đổi bộ lọc hoặc chọn khoảng ngày khác.</span></div>
            : mode === 'month' ? <MonthGrid dates={bounds.dates} selectedDate={selectedDate} today={today} rows={rows} status={filters.status} onDay={date => navigateDate(date, 'day')} />
              : <ScheduleGrid rows={rows} dates={bounds.dates} mode={mode} today={today} selection={selection}
                status={filters.status} onSelect={setSelection} onAdd={openNew} onDay={date => navigateDate(date, 'day')} />}
      {data?.leaveDataAvailable === false && <p className="schedule-referral-note">Chưa tải được yêu cầu nghỉ phép từ trưởng khoa.</p>}
      <div className="schedule-legend" aria-label="Chú thích lịch">{Object.entries(labels).map(([key, label]) => <span className={'is-' + key} key={key}><i aria-hidden="true" />{label}</span>)}</div>
    </section>

    {!loading && !error && doctorRow && cell && (slot || absence) && <div className="schedule-detail-grid">
      <section className="schedule-detail-card" aria-labelledby="schedule-detail-title">
        <header><AdminIcon name="calendar" size={21} /><h3 id="schedule-detail-title">Thông tin lịch làm việc</h3>
          <span className={'schedule-state-label is-' + (absence ? 'unavailable' : slotKind(slot))}>{absence ? 'Không làm việc' : slot.is_active ? 'Đang mở' : 'Đã đóng'}</span>
          <button className="admin-button admin-button-quiet schedule-detail-close" type="button" aria-label="Đóng chi tiết ca" onClick={() => setSelection(null)}><AdminIcon name="close" size={17} /></button>
        </header>
        <dl>
          <div><dt>Bác sĩ</dt><dd>{doctorRow.doctor.full_name}</dd></div>
          <div><dt>Chuyên khoa</dt><dd>{doctorRow.specialty}</dd></div>
          <div><dt>Ngày</dt><dd>{formatCalendarRange('day', cell.date, {})}</dd></div>
          {selectedGroup.length > 1 && <div><dt>Khung giờ</dt><dd>
            <select aria-label="Khung giờ trong ca đã chọn" value={slot?.id || ''} onChange={event => setSelection(value => ({ ...value, slotId: event.target.value }))}>
              {selectedGroup.map(item => <option key={item.id} value={item.id}>{slotTime(item)}</option>)}
            </select>
          </dd></div>}
          {slot && <><div><dt>Thời gian</dt><dd>{slotTime(slot)}</dd></div><div><dt>Sức chứa</dt><dd>{slot.total_booked_count} / {slot.capacity} lượt đã giữ chỗ</dd></div></>}
          {absence && <div><dt>Lý do</dt><dd>{absence.note}</dd></div>}
        </dl>
        <footer>
          {canEditSlot && <button className="admin-button" type="button" onClick={() => openEdit('edit')}>Chỉnh sửa</button>}
          {canEditSlot && !slot.is_active && <button className="admin-button admin-button-primary" type="button" onClick={() => openEdit('reopen')}>Mở lại</button>}
          {slot?.is_active && slotIsFuture(slot) && <button className="admin-button schedule-close-action" type="button" disabled={Boolean(slot.total_booked_count)} onClick={() => openEdit('close')}>Đóng ca</button>}
          {absence?.kind === 'manual' && <>
            <button className="admin-button" type="button" onClick={() => openAbsence(doctorRow.doctor.id, cell.date)}>Đổi khoảng nghỉ</button>
            <button className="admin-button schedule-close-action" type="button" onClick={() => showEditor('clearAbsence', { doctorId: doctorRow.doctor.id })}>Gỡ lịch nghỉ</button>
          </>}
          {slot?.is_active && slotIsFuture(slot) && Boolean(slot.total_booked_count) && <p>Xử lý các lượt giữ chỗ trước khi đóng ca.</p>}
        </footer>
      </section>
      <ScheduleAppointments key={[doctorRow.doctor.id, cell.date, absence ? 'absence' : slot?.id, reload, revision].join(':')}
        request={request} doctorId={doctorRow.doctor.id} date={cell.date} slot={slot} absence={absence} onOpenAppointment={onOpenAppointment} />
    </div>}
    {editor && <ScheduleEditor editor={editor} setEditor={setEditor} doctor={doctors.get(editor.doctorId)} doctors={availableDoctors}
      today={today} busy={busy} error={editError} onSave={saveEditor} onClose={() => setEditor(null)} />}
  </section>;
}
