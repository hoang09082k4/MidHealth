import { useEffect, useMemo, useState } from 'react';
import { EmptyState } from './clinical_workspace_components';
import DepartmentSlotDialog from './department_slot_dialog';
import './department_schedule.css';

const weekdays = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const modes = [['week', 'Tuần'], ['day', 'Ngày'], ['month', 'Tháng']];
const labels = { morning: 'Sáng', afternoon: 'Chiều', full: 'Sáng + chiều', closed: 'Đã đóng', leave: 'Nghỉ', hold: 'Tạm giữ', off: '—' };
const shiftTypes = [['morning', 'Ca sáng'], ['afternoon', 'Ca chiều'], ['leave', 'Nghỉ / Không làm việc'], ['closed', 'Khung giờ đã đóng']];
const count = value => value == null ? '—' : value.toLocaleString('vi-VN');
const utcDate = date => new Date(`${date}T00:00:00Z`);
const dateString = date => date.toISOString().slice(0, 10);
const addDays = (date, amount) => dateString(new Date(utcDate(date).getTime() + amount * 86400000));
const dateLabel = date => date.split('-').reverse().join('/');
const shortDate = date => dateLabel(date).slice(0, 5);
const hm = value => value?.slice(0, 5) || '—';

function getBounds(anchor, mode) {
  if (mode === 'day') return { from: anchor, to: anchor, dates: [anchor] };
  const base = mode === 'month' ? `${anchor.slice(0, 7)}-01` : anchor;
  const from = addDays(base, -((utcDate(base).getUTCDay() + 6) % 7));
  const dates = Array.from({ length: mode === 'month' ? 42 : 7 }, (_, index) => addDays(from, index));
  return { from, to: dates.at(-1), dates };
}

function moveDate(anchor, mode, direction) {
  if (mode !== 'month') return addDays(anchor, direction * (mode === 'week' ? 7 : 1));
  const date = utcDate(anchor);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + direction);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return dateString(date);
}

function rangeLabel(mode, anchor, bounds) {
  if (mode === 'day') return dateLabel(anchor);
  if (mode === 'month') return `Tháng ${Number(anchor.slice(5, 7))}/${anchor.slice(0, 4)}`;
  return `${bounds.from.slice(0, 4) === bounds.to.slice(0, 4) ? shortDate(bounds.from) : dateLabel(bounds.from)} – ${dateLabel(bounds.to)}`;
}

const groupBy = (rows, key) => {
  const index = new Map();
  for (const row of rows) {
    const value = key(row);
    const bucket = index.get(value) || [];
    bucket.push(row);
    index.set(value, bucket);
  }
  return index;
};

function availability(doctor, date, leaves) {
  if ((doctor?.unavailable_from && doctor.unavailable_from <= date && date <= doctor.unavailable_to)
    || leaves?.some(leave => leave.status === 'approved' && leave.start_date <= date && date <= leave.end_date)) return 'leave';
  if (leaves?.some(leave => leave.status === 'pending' && leave.start_date <= date && date <= leave.end_date)) return 'hold';
  return '';
}

function buildRows(data, dates, doctorId, shift) {
  const slots = groupBy(data.slots, slot => `${slot.doctor_id}:${slot.slot_date}`);
  const leaves = groupBy(data.leaves, leave => leave.doctor_id);
  return data.doctors.filter(doctor => !doctorId || doctor.id === doctorId).map(doctor => ({
    doctor,
    days: dates.map(date => {
      const items = slots.get(`${doctor.id}:${date}`) || [];
      const absence = availability(doctor, date, leaves.get(doctor.id));
      const open = absence ? [] : items.filter(slot => slot.is_active);
      const closed = items.filter(slot => !slot.is_active);
      const morning = open.some(slot => slot.start_time < '12:00:00');
      const afternoon = open.some(slot => slot.start_time >= '12:00:00' || slot.end_time > '12:00:00');
      const isClosedView = shift === 'closed';
      const kind = isClosedView && closed.length ? 'closed' : absence
        || (morning && afternoon ? 'full' : morning ? 'morning' : afternoon ? 'afternoon' : closed.length ? 'closed' : 'off');
      const matches = !shift || (shift === 'morning' ? morning : shift === 'afternoon' ? afternoon : shift === 'leave' ? Boolean(absence) : closed.length > 0);
      const sessions = isClosedView ? 0 : Number(morning && shift !== 'afternoon') + Number(afternoon && shift !== 'morning');
      const times = (isClosedView ? closed : open).map(slot => `${hm(slot.start_time)} – ${hm(slot.end_time)}`);
      return { date, kind, sessions, matches, times };
    }),
  })).filter(row => !shift || row.days.some(day => day.matches));
}

export function ScheduleAvatar({ doctor }) {
  const initials = (doctor?.full_name || 'Bác sĩ').trim().split(/\s+/).slice(-2).map(word => word[0]).join('').toLocaleUpperCase('vi');
  return <span className="head-schedule-avatar" aria-hidden="true">{initials}{doctor?.avatar_url &&
    <img src={doctor.avatar_url} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true; }} />}</span>;
}

export function scheduleWeekRange(anchor) {
  const bounds = getBounds(anchor, 'week');
  return { from: bounds.from, to: bounds.to, label: rangeLabel('week', anchor, bounds) };
}

export function DepartmentScheduleHeading({ Icon, onRefresh, loading }) {
  return <header className="head-schedule-heading">
    <div className="head-page-heading"><span className="head-page-icon"><Icon name="schedule" /></span>
      <div><h1 id="head-schedule-title">Lịch làm việc toàn khoa</h1><p>Quản lý lịch làm việc, xét duyệt đề xuất và yêu cầu thay đổi của bác sĩ trong khoa.</p></div>
    </div>
    <button type="button" className="head-schedule-icon" aria-label="Làm mới lịch làm việc" title="Làm mới lịch" onClick={onRefresh} disabled={loading}><Icon name="refresh" /></button>
  </header>;
}

export function SchedulePeriodPicker({ label, value, ariaLabel, onChange, Icon }) {
  return <label className="head-schedule-date-picker" title={label}>
    <Icon name="schedule" /><span className="head-schedule-date-label" aria-hidden="true">{label}</span>
    <input type="date" lang="vi-VN" aria-label={ariaLabel} value={value} onChange={event => onChange(event.target.value)} />
  </label>;
}

export function DepartmentScheduleTabs({ active, pendingProposals, pendingLeaves, onNavigate, Icon }) {
  const tabs = [
    ['schedule', 'Lịch toàn khoa', 'schedule'],
    ['proposals', 'Đề xuất chờ duyệt', 'clinical', pendingProposals],
    ['leave', 'Yêu cầu thay đổi & nghỉ', 'swap', pendingLeaves],
  ];
  return <nav className="head-schedule-tabs" aria-label="Nghiệp vụ lịch làm việc">
    {tabs.map(([key, label, icon, pending]) => <button type="button" key={key} aria-current={active === key ? 'page' : undefined}
      aria-label={label} onClick={() => onNavigate(key)}>
      <Icon name={icon} />{label}{pending > 0 && <span className="head-schedule-counter" title={`${count(pending)} yêu cầu chờ xử lý`}>{count(pending)}</span>}
    </button>)}
  </nav>;
}

function DoctorCell({ doctor, weeklySessions }) {
  return <span className="head-schedule-doctor"><ScheduleAvatar doctor={doctor} />
    <span><strong>{doctor.full_name}</strong><small>{doctor.title || 'Bác sĩ'}</small>
      {weeklySessions != null && <small className="head-schedule-compact-total">{count(weeklySessions)} buổi tuần này</small>}</span>
  </span>;
}

function DayButton({ doctor, day, onDay, detailed = false }) {
  if (!day.matches) return <span className="head-schedule-dim">—</span>;
  const label = day.kind === 'off' ? 'Chưa có khung giờ' : labels[day.kind];
  return <button type="button" className={`head-schedule-cell-button${detailed ? ' is-detailed' : ''}`}
    aria-label={`${doctor.full_name} · ${dateLabel(day.date)} · ${label}`} title={day.times.join('\n') || label} onClick={() => onDay(doctor.id, day.date)}>
    <span className={`head-schedule-chip is-${day.kind}`}>{day.kind === 'off' && detailed ? label : labels[day.kind]}</span>
    {detailed && day.times.length > 0 && <small>{day.times.slice(0, 2).join(' · ')}{day.times.length > 2 ? ` · +${day.times.length - 2} khung giờ` : ''}</small>}
  </button>;
}

function DoctorCalendar({ rows, dates, mode, today, onDay }) {
  const daily = mode === 'day';
  return <div className="head-schedule-table-scroll" tabIndex={daily ? undefined : 0} aria-label="Bảng lịch theo bác sĩ">
    <table className={`head-schedule-table${daily ? ' is-day' : ''}`}>
      <thead><tr><th scope="col">Bác sĩ</th><th scope="col">{daily ? 'Số buổi' : 'Lịch trong tuần'}</th>
        {dates.map((date, index) => <th scope="col" key={date} className={date === today ? 'is-today' : undefined}>
          {daily ? 'Khung giờ làm việc' : <><strong>{weekdays[index]}</strong><small>{shortDate(date)}</small></>}
        </th>)}
      </tr></thead>
      <tbody>{rows.map(({ doctor, days }) => {
        const sessions = days.reduce((total, day) => total + (day.matches ? day.sessions : 0), 0);
        return <tr key={doctor.id}>
          <th scope="row"><DoctorCell doctor={doctor} weeklySessions={daily ? undefined : sessions} /></th>
          <td><span className="head-schedule-total">{count(sessions)} buổi</span></td>
          {days.map(day => <td key={day.date} className={day.date === today ? 'is-today' : undefined}><DayButton doctor={doctor} day={day} onDay={onDay} detailed={daily} /></td>)}
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

function Agenda({ rows, dates, mode, shift, onDay }) {
  return <div className="head-schedule-agenda">{dates.map((date, index) => {
    const entries = rows.map(row => ({ doctor: row.doctor, day: row.days[index] })).filter(({ day }) => day.matches && (mode === 'day' || shift || day.kind !== 'off'));
    return <section key={date}>
      <h2>{weekdays[(utcDate(date).getUTCDay() + 6) % 7]} · {dateLabel(date)}</h2>
      {entries.length ? <ul>{entries.map(({ doctor, day }) => <li key={doctor.id}><DoctorCell doctor={doctor} /><DayButton doctor={doctor} day={day} onDay={onDay} detailed /></li>)}</ul>
        : <p>Chưa có lịch hoặc yêu cầu nghỉ phù hợp trong ngày này.</p>}
    </section>;
  })}</div>;
}

function MonthCalendar({ rows, dates, anchor, today, onDate }) {
  return <div className="head-schedule-month" aria-label="Lịch làm việc theo tháng">
    {weekdays.map(day => <div className="head-schedule-weekday" key={day}>{day}</div>)}
    {dates.map((date, index) => {
      const days = rows.map(row => row.days[index]).filter(day => day.matches);
      const sessions = days.reduce((total, day) => total + day.sessions, 0);
      const unavailable = days.filter(day => day.kind === 'leave' || day.kind === 'hold').length;
      const closed = days.filter(day => day.kind === 'closed').length;
      const otherMonth = date.slice(0, 7) !== anchor.slice(0, 7);
      return <button type="button" key={date} className={`head-schedule-month-day${otherMonth ? ' is-outside' : ''}${date === today ? ' is-today' : ''}`}
        aria-label={`Xem ngày ${dateLabel(date)} · ${count(sessions)} buổi${unavailable ? ` · ${count(unavailable)} bác sĩ nghỉ hoặc tạm giữ` : ''}`} onClick={() => onDate(date)}>
        <time dateTime={date}>{Number(date.slice(8))}</time>
        {sessions > 0 && <strong>{count(sessions)} buổi</strong>}
        {unavailable > 0 && <small>{count(unavailable)} nghỉ / giữ</small>}
        {closed > 0 && <small>{count(closed)} đã đóng</small>}
      </button>;
    })}
  </div>;
}

export default function DepartmentSchedule({ anchor, onDateChange, doctorId, onDoctorChange, headId, today, clinicTime, revision, loadCalendar, loadSlots, saveSlot, onNavigate, onProposal, createRequested, onCreateHandled, Icon }) {
  const [mode, setMode] = useState('week');
  const [shift, setShift] = useState('');
  const [group, setGroup] = useState('doctor');
  const [result, setResult] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [selection, setSelection] = useState(null);
  const [notice, setNotice] = useState('');
  const bounds = useMemo(() => getBounds(anchor, mode), [anchor, mode]);
  const range = rangeLabel(mode, anchor, bounds);
  const requestKey = `${bounds.from}/${bounds.to}/${revision}/${refresh}`;
  const data = result?.data?.from === bounds.from && result.data.to === bounds.to ? result.data : null;
  const current = result?.key === requestKey ? result : null;

  useEffect(() => {
    let active = true;
    loadCalendar(bounds.from, bounds.to).then(
      data => { if (active) setResult({ key: requestKey, data }); },
      cause => { if (active) setResult(previous => ({ ...previous, key: requestKey, error: cause.message })); },
    );
    return () => { active = false; };
  }, [bounds.from, bounds.to, loadCalendar, requestKey]);

  const rows = useMemo(() => data ? buildRows(data, bounds.dates, doctorId, shift) : [], [data, bounds.dates, doctorId, shift]);
  const roster = data?.doctors || [];
  const beginCreate = () => setSelection({ mode: 'create', doctorId, date: anchor > today ? anchor : addDays(today, 1) });
  useEffect(() => {
    if (!createRequested || !data) return;
    if (data.doctors.length) setSelection({ mode: 'create', doctorId, date: anchor > today ? anchor : addDays(today, 1) });
    onCreateHandled();
  }, [createRequested, data, doctorId, anchor, today, onCreateHandled]);
  const visibleDays = rows.flatMap(row => row.days).filter(day => day.matches && (mode !== 'month' || day.date.slice(0, 7) === anchor.slice(0, 7)));
  const sessions = visibleDays.reduce((total, day) => total + day.sessions, 0);
  const getAbsence = (id, date) => availability(roster.find(doctor => doctor.id === id), date, data?.leaves.filter(leave => leave.doctor_id === id));
  const onDay = (id, date) => setSelection({ mode: 'detail', doctorId: id, date });
  const onMonthDay = date => { onDateChange(date); setMode('day'); };
  const resetFilters = () => { onDoctorChange(''); setShift(''); };
  const retry = () => setRefresh(value => value + 1);
  const metrics = [
    ['Bác sĩ', data ? rows.length : null, 'patients', 'blue'],
    ['Buổi làm việc', data ? sessions : null, 'schedule', 'green'],
    ['Đề xuất chờ duyệt', data?.pendingProposals, 'clinical', 'amber'],
    ['Yêu cầu thay đổi', data?.pendingLeaves, 'swap', 'red'],
  ];

  return <section className="department-schedule" aria-labelledby="head-schedule-title">
    <DepartmentScheduleHeading Icon={Icon} onRefresh={retry} loading={!current} />
    <DepartmentScheduleTabs active="schedule" pendingProposals={data?.pendingProposals} pendingLeaves={data ? data.pendingLeaves + (data.pendingChanges || 0) : null} onNavigate={onNavigate} Icon={Icon} />
    <div className="head-schedule-toolbar">
      <div className="head-schedule-modes" role="group" aria-label="Chế độ xem lịch">{modes.map(([value, label]) =>
        <button type="button" key={value} aria-pressed={mode === value} onClick={() => setMode(value)}>{label}</button>)}</div>
      <div className="head-schedule-date-controls">
        <button type="button" className="head-schedule-icon" aria-label="Khoảng thời gian trước" onClick={() => onDateChange(moveDate(anchor, mode, -1))}><Icon name="chevron-left" /></button>
        <SchedulePeriodPicker label={range} value={anchor} ariaLabel="Chọn ngày xem lịch" onChange={date => { if (date) onDateChange(date); }} Icon={Icon} />
        <button type="button" className="head-schedule-icon" aria-label="Khoảng thời gian sau" onClick={() => onDateChange(moveDate(anchor, mode, 1))}><Icon name="chevron-right" /></button>
        {anchor !== today && <button type="button" className="head-schedule-today" onClick={() => onDateChange(today)}>Hôm nay</button>}
      </div>
      <div className="head-schedule-filters">
        <label className="head-schedule-select"><select id="schedule-doctor" aria-label="Lọc theo bác sĩ" value={doctorId} onChange={event => onDoctorChange(event.target.value)}>
          <option value="">Tất cả bác sĩ</option>{roster.map(doctor => <option key={doctor.id} value={doctor.id}>{doctor.full_name}</option>)}
        </select><Icon name="chevron-down" /></label>
        <label className="head-schedule-select"><select aria-label="Lọc ca làm việc" value={shift} onChange={event => setShift(event.target.value)}>
          <option value="">Tất cả ca làm việc</option>{shiftTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select><Icon name="chevron-down" /></label>
      </div>
      <button type="button" className="doctor-primary-action head-schedule-create" disabled={!roster.length} onClick={beginCreate}><Icon name="plus" />Tạo khung giờ</button>
    </div>
    <div className="head-schedule-secondary">
      <ul className="head-schedule-legend" aria-label="Chú thích ca làm việc">
        <li><i className="is-morning" />Ca sáng <span>(trước 12:00)</span></li>
        <li><i className="is-afternoon" />Ca chiều <span>(từ 12:00)</span></li>
        <li><i className="is-closed" />Nghỉ / Không làm việc</li>
      </ul>
      {mode !== 'month' && <label className="head-schedule-select head-schedule-group"><Icon name="list" />
        <select id="head-schedule-group" aria-label="Cách hiển thị lịch" value={group} onChange={event => setGroup(event.target.value)}><option value="doctor">Hiển thị theo bác sĩ</option><option value="date">Hiển thị theo ngày</option></select><Icon name="chevron-down" />
      </label>}
    </div>
    {notice && <p className="doctor-notice" role="status">{notice}</p>}
    {current?.error && <div className="head-schedule-error" role="alert"><span>{current.error}</span><button type="button" onClick={retry}>Thử lại</button></div>}

    <div className="head-schedule-layout">
      <section className="head-schedule-card head-schedule-main" aria-label="Lịch đã công bố" aria-busy={!current}>
        {data && mode === 'month' ? <MonthCalendar rows={rows} dates={bounds.dates} anchor={anchor} today={today} onDate={onMonthDay} />
          : rows.length ? group === 'doctor' ? <DoctorCalendar rows={rows} dates={bounds.dates} mode={mode} today={today} onDay={onDay} />
            : <Agenda rows={rows} dates={bounds.dates} mode={mode} shift={shift} onDay={onDay} />
          : data ? <EmptyState title={doctorId || shift ? 'Không có lịch phù hợp' : 'Khoa chưa có bác sĩ đang hoạt động'}
            action={(doctorId || shift) && <button type="button" onClick={resetFilters}>Xóa bộ lọc</button>} />
            : <p className="head-schedule-message" role="status">{current?.error ? 'Chưa tải được lịch trong khoảng này.' : 'Đang tải lịch làm việc…'}</p>}
      </section>

      <aside className="head-schedule-sidebar">
        <section className="head-schedule-card head-schedule-summary" aria-labelledby="head-schedule-summary-heading">
          <header><h2 id="head-schedule-summary-heading"><Icon name="schedule" />Tổng quan lịch làm việc</h2><span>{range}</span></header>
          <div className="head-schedule-metrics">{metrics.map(([label, value, icon, tone]) => <div key={label}>
            <span className={`head-schedule-metric-icon tone-${tone}`}><Icon name={icon} /></span><strong>{count(value)}</strong><small>{label}</small>
          </div>)}</div>
        </section>
        <section className="head-schedule-card head-schedule-proposals" aria-labelledby="head-schedule-proposals-title">
          <header><h2 id="head-schedule-proposals-title">Đề xuất lịch chờ duyệt {data?.pendingProposals > 0 && <span className="head-schedule-counter">{count(data.pendingProposals)}</span>}</h2>
            <button type="button" className="head-schedule-link" onClick={() => onNavigate('proposals')}>Xem tất cả <span aria-hidden="true">→</span></button></header>
          {data?.proposals.length ? <ul>{data.proposals.map(proposal => <li key={proposal.id}>
            <button type="button" onClick={() => onProposal(proposal.id, proposal.slot_date)}>
              <ScheduleAvatar doctor={proposal.doctor} />
              <span><strong>{proposal.doctor?.full_name || 'Bác sĩ'}</strong><small>{proposal.mode ? `${proposal.day_count} ngày · ${proposal.shift_count} ca · ${proposal.slot_count} khung giờ` : 'Đề xuất mở khung giờ'}</small>
                <small className="head-schedule-proposal-time"><Icon name="appointments" />{dateLabel(proposal.slot_date)}
                  {proposal.mode ? (proposal.last_slot_date !== proposal.slot_date ? ` – ${dateLabel(proposal.last_slot_date)}` : '') : ` · ${hm(proposal.start_time)} – ${hm(proposal.end_time)}`}</small></span>
              <span className="head-schedule-pending">Chờ duyệt</span><Icon name="chevron-right" />
            </button>
          </li>)}</ul> : <p className="head-schedule-message">{data ? 'Không có đề xuất đang chờ bạn duyệt.' : 'Chưa có số liệu đề xuất.'}</p>}
        </section>
      </aside>
    </div>
    {selection && <DepartmentSlotDialog selection={selection} doctors={roster} headId={headId} today={today} clinicTime={clinicTime} getAbsence={getAbsence}
      loadSlots={loadSlots} saveSlot={saveSlot} Icon={Icon} onClose={() => setSelection(null)}
      onChanged={(message, savedDate, savedDoctorId) => {
        setNotice(message);
        if (savedDate && (savedDate < bounds.from || savedDate > bounds.to)) onDateChange(savedDate);
        if (savedDoctorId && doctorId && doctorId !== savedDoctorId) onDoctorChange(savedDoctorId);
        retry();
      }} />}
  </section>;
}
