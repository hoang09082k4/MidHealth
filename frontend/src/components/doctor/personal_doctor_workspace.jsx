import { useEffect, useRef, useState } from 'react';
import { SchedulePeriodPicker } from './department_schedule';
import './personal_doctor_workspace.css';

const dayMs = 86400000;
const shift = (date, days) => new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10);
const dateText = date => date?.split('-').reverse().join('/') || '—';
const timestamp = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });
const weekday = new Intl.DateTimeFormat('vi-VN', { weekday: 'short', timeZone: 'Asia/Ho_Chi_Minh' });
const number = new Intl.NumberFormat('vi-VN');
const normalize = value => String(value || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').trim();
const compactQuery = '(max-width: 1279px)';
const statuses = {
  pending: ['Chờ đặt cọc', 'amber'], confirmed: ['Đã xác nhận', 'blue'], waiting: ['Chờ khám', 'amber'],
  in_progress: ['Đang khám', 'blue'], completed: ['Hoàn thành', 'green'], cancelled: ['Đã hủy', 'red'],
  no_show: ['Vắng mặt', 'gray'], absent: ['Cần điều phối', 'red'],
};
const paymentStatus = {
  paid: ['Đã thanh toán', 'green'], deposit: ['Đã đặt cọc', 'blue'], unpaid: ['Chưa thanh toán', 'amber'],
  refunded: ['Đã hoàn tiền', 'gray'], free: ['Không thu phí', 'gray'], review: ['Đang đối soát', 'amber'],
};
const closed = status => ['cancelled', 'no_show'].includes(status);
function startsSoon(row, now) {
  if (row.status !== 'confirmed' || !/^\d{2}:\d{2}$/.test(row.time)) return false;
  const offset = Date.parse(`${row.date}T${row.time}:00+07:00`) - now;
  return offset >= 0 && offset <= 1800000;
}
const ageAt = (birth, date) => birth && birth <= date
  ? Number(date.slice(0, 4)) - Number(birth.slice(0, 4)) - Number(date.slice(5) < birth.slice(5)) : null;

function useWorklist(api, date, schedule = false) {
  const [snapshot, setSnapshot] = useState(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    let pending = false;
    async function refresh() {
      if (pending) return;
      pending = true;
      try {
        const query = new URLSearchParams({ from: shift(date, -1), to: date, schedule: schedule ? '1' : '0' });
        const data = await api(`/api/doctor/worklist?${query}`);
        if (active) setSnapshot({ date, data, updatedAt: new Date() });
      } catch (error) {
        if (active) setSnapshot({ date, error: error.message });
      } finally { pending = false; }
    }
    refresh();
    const timer = window.setInterval(() => { if (!document.hidden) refresh(); }, 20000);
    return () => { active = false; window.clearInterval(timer); };
  }, [api, date, revision, schedule]);
  const current = snapshot?.date === date ? snapshot : null;
  return { ...current, loading: !current, refresh: () => setRevision(value => value + 1) };
}

function Heading({ title, description, children }) {
  return <header className="personal-heading">
    <div className="head-page-heading"><div><h1>{title}</h1><p>{description}</p></div></div>
    {children && <div className="personal-heading-actions">{children}</div>}
  </header>;
}

function Badge({ state, table = statuses }) {
  const [label, tone] = table[state] || ['Chưa ghi nhận', 'gray'];
  return <span className="personal-badge" data-tone={tone}>{label}</span>;
}

function demographics(row) {
  const age = ageAt(row.birth, row.date);
  return [({ male: 'Nam', female: 'Nữ', other: 'Khác' })[row.gender], age == null ? '' : `${age} tuổi`].filter(Boolean).join(', ');
}

function Identity({ row, Icon }) {
  return <div className="personal-identity">
    <span className="personal-avatar" aria-hidden="true"><Icon name="profile" /></span>
    <span><strong>{row.patientName || 'Người bệnh'}</strong>
      {(row.patientCode || demographics(row)) && <small>{[row.patientCode && `Mã BN: ${row.patientCode}`, demographics(row)].filter(Boolean).join(' · ')}</small>}
    </span>
  </div>;
}

function ResultMessage({ result, empty }) {
  if (result.loading) return <p className="personal-empty" role="status">Đang tải lịch hẹn…</p>;
  if (result.error) return <div className="personal-empty" role="alert">{result.error} <button type="button" onClick={result.refresh}>Thử lại</button></div>;
  return <p className="personal-empty">{empty}</p>;
}

function Panel({ title, icon, Icon, action, children, className = '' }) {
  return <section className={`personal-panel ${className}`}>
    <header><h2>{icon && <Icon name={icon} />}{title}</h2>{action}</header>{children}
  </section>;
}

function DayPicker({ Icon, date, today, onChange }) {
  return <SchedulePeriodPicker Icon={Icon} ariaLabel="Ngày khám" value={date}
    label={`${date === today ? 'Hôm nay, ' : ''}${dateText(date)}`} onChange={value => { if (value) onChange(value); }} />;
}

function DayMetrics({ rows, date, today, result, Icon, onFilter, overview = false }) {
  const yesterday = result.data?.rows.filter(row => row.date === shift(date, -1)) || [];
  const count = state => rows.filter(row => row.status === state).length;
  const metrics = [
    ['appointments', date === today ? (overview ? 'Lịch hẹn hôm nay' : 'Tổng lịch hôm nay') : 'Lịch hẹn trong ngày', rows.length, yesterday.length, 'blue', ''],
    ['patients', 'Chờ khám', count('waiting'), null, 'amber', 'waiting'],
    ['stethoscope', 'Đang khám', count('in_progress'), null, 'blue', 'in_progress'],
    ['check', 'Hoàn thành', count('completed'), yesterday.filter(row => row.status === 'completed').length, 'green', 'completed'],
  ];
  return <div className="personal-kpis">{metrics.map(([icon, label, value, previous, tone, state]) => {
    const delta = previous == null ? null : value - previous;
    return <button type="button" key={label} data-testid={overview ? 'doctor-dashboard-kpi' : undefined}
      data-tone={tone} className="personal-kpi" onClick={() => onFilter(state)}>
      <span className="personal-kpi-icon"><Icon name={icon} /></span>
      <span><span>{label}</span><strong>{result.data ? number.format(value) : '—'}</strong></span>
      {result.data && delta != null && <span className="personal-kpi-comparison">
        {delta !== 0 && <b data-direction={delta > 0 ? 'up' : 'down'}>{delta > 0 ? `↑ +${number.format(delta)}` : `↓ −${number.format(-delta)}`}</b>}
        <small>Ngày trước ({number.format(previous)})</small>
      </span>}
    </button>;
  })}</div>;
}

export function PersonalDoctorHome({ date, today, notifications, onDateChange, onNavigate, onOpenVisit, api, Icon }) {
  const result = useWorklist(api, date, true);
  const rows = result.data?.rows.filter(row => row.date === date) || [];
  const waiting = rows.filter(row => row.status === 'waiting')
    .sort((a, b) => a.checkedInAt.localeCompare(b.checkedInAt) || a.time.localeCompare(b.time));
  const pending = rows.filter(row => row.status === 'in_progress');
  const now = Date.now();
  const soon = date === today ? rows.filter(row => startsSoon(row, now)) : [];
  const tasks = [
    { key: 'in_progress', icon: 'clinical', tone: 'blue', count: pending.length, label: 'lượt đang khám', detail: 'Mở lượt để tiếp tục cập nhật kết quả.' },
    { key: 'upcoming', icon: 'clock', tone: 'amber', count: soon.length, label: 'lịch hẹn trong 30 phút tới', detail: soon.map(row => row.time).slice(0, 3).join(', ') },
    { key: 'absent', icon: 'swap', tone: 'red', count: rows.filter(row => row.status === 'absent').length, label: 'lịch cần điều phối', detail: 'Xem lịch bị ảnh hưởng bởi thay đổi ca làm việc.' },
  ].filter(task => task.count);
  const go = (target, state = '') => onNavigate(target, date, state);
  const latest = notifications[0];
  return <section className="personal-screen">
    <Heading title="Tổng quan công việc bác sĩ" description="Theo dõi lịch hẹn, hàng chờ và tiến độ khám trong ngày.">
      <DayPicker Icon={Icon} date={date} today={today} onChange={onDateChange} />
      <button type="button" onClick={result.refresh}><Icon name="refresh" />Làm mới</button>
    </Heading>
    <DayMetrics rows={rows} date={date} today={today} result={result} Icon={Icon} overview onFilter={state => go('appointments', state)} />
    {result.loading || result.error ? <ResultMessage result={result} /> : <div className="personal-dashboard-row">
      <div className="personal-dashboard-column">
        <Panel title="Lịch hẹn trong ngày" icon="appointments" Icon={Icon}
          action={<button onClick={() => go('appointments')}>Xem tất cả <Icon name="chevron-right" /></button>}>
          {rows.length ? <div className="personal-table-scroll"><table>
            <thead><tr><th>Thời gian</th><th>Bệnh nhân</th><th>Dịch vụ</th><th>Trạng thái</th></tr></thead>
            <tbody>{rows.slice(0, 5).map(row => <tr key={row.id} data-selected={row.status === 'in_progress' || undefined}>
              <td><strong>{row.time || '—'}</strong></td><td><Identity row={row} Icon={Icon} /></td><td>{row.service}</td><td><Badge state={row.status} /></td>
            </tr>)}</tbody>
          </table></div> : <p className="personal-empty">Chưa có lịch hẹn trong ngày này.</p>}
        </Panel>
        <Panel title="Bệnh nhân chờ khám" icon="patients" Icon={Icon}
          action={<button type="button" onClick={() => go('appointments', 'waiting')}>{number.format(waiting.length)} bệnh nhân</button>}>
          {waiting.length ? <div className="personal-table-scroll"><table>
            <thead><tr><th>STT</th><th>Bệnh nhân</th><th>Dịch vụ</th><th>Giờ hẹn</th><th>Thao tác</th></tr></thead>
            <tbody>{waiting.slice(0, 5).map((row, index) => <tr key={row.id}>
              <td>{index + 1}</td><td><Identity row={row} Icon={Icon} /></td><td>{row.service}</td><td>{row.time || '—'}</td>
              <td><button type="button" className="personal-primary" aria-label={`Vào khám cho ${row.patientName}`}
                onClick={() => onOpenVisit(row)}><Icon name="stethoscope" />Vào khám</button></td>
            </tr>)}</tbody>
          </table></div> : <p className="personal-empty">Chưa có người bệnh đã tiếp nhận đang chờ khám.</p>}
        </Panel>
      </div>
      <div className="personal-dashboard-column">
        <Panel title="Công việc cần xử lý" icon="clinical" Icon={Icon} action={<span className="personal-count">{tasks.length} nhóm việc</span>}>
          {tasks.length ? <ul className="personal-task-list">{tasks.map(task => <li key={task.key}>
            <button type="button" onClick={() => go('appointments', task.key)}>
              <span className="personal-kpi-icon" data-tone={task.tone}><Icon name={task.icon} /></span>
              <span><strong>{number.format(task.count)} {task.label}</strong><small>{task.detail}</small></span><Icon name="chevron-right" />
            </button>
          </li>)}</ul> : <p className="personal-empty">Chưa có việc cần xử lý trong ngày này.</p>}
        </Panel>
        <Panel title="Lịch làm việc sắp tới" icon="schedule" Icon={Icon}
          action={<button type="button" onClick={() => onNavigate('schedule', today)}>Xem lịch <Icon name="chevron-right" /></button>}>
          {result.data.upcomingSlots.length ? <ul className="personal-slots">{result.data.upcomingSlots.map(slot => <li key={slot.id}>
            <span>{weekday.format(new Date(slot.slot_date + 'T12:00:00+07:00'))}<small>{dateText(slot.slot_date).slice(0, 5)}</small></span>
            <div><strong>Khung giờ khám đã công bố</strong><small>{slot.start_time.slice(0, 5)}{slot.end_time ? ` – ${slot.end_time.slice(0, 5)}` : ''}</small></div>
          </li>)}</ul> : <p className="personal-empty">Chưa có khung giờ sắp tới được công bố.</p>}
        </Panel>
        <Panel title="Thông báo nội bộ" icon="bell" Icon={Icon} className="personal-notifications"
          action={<button type="button" onClick={() => go('notifications')}>Xem thông báo</button>}>
          {latest ? <div className="personal-notification"><strong>{latest.title}</strong><small>{timestamp.format(new Date(latest.created_at))}</small>
            <p>{latest.message}</p></div> : <p className="personal-empty">Chưa có thông báo cho tài khoản này.</p>}
        </Panel>
      </div>
    </div>}
  </section>;
}

function AppointmentDetails({ row, Icon, onOpenVisit, onOpenPatient, onClose }) {
  const received = Boolean(row.checkedInAt);
  const completed = row.status === 'completed';
  const steps = [
    { label: 'Đặt lịch thành công', done: true, at: row.createdAt },
    { label: 'Đã tiếp nhận', done: received, at: row.checkedInAt },
    { label: 'Khám bệnh', done: completed || Boolean(row.startedAt), active: row.status === 'in_progress', at: row.startedAt },
    { label: 'Hoàn thành khám', done: completed, at: row.completedAt },
    { label: 'Kết quả và hướng dẫn', done: Boolean(row.resultAt), at: row.resultAt },
  ];
  const timeline = closed(row.status) ? [...steps.filter(step => step.done), { label: statuses[row.status][0], stopped: true }] : steps;
  return <>
    <header className="personal-detail-header"><h2 id="personal-appointment-title"><Icon name="appointments" />Chi tiết lịch hẹn</h2>
      <button type="button" aria-label="Đóng chi tiết lịch hẹn" data-detail-close onClick={onClose}><Icon name="close" /></button></header>
    <div className="personal-detail-body">
      <Identity row={row} Icon={Icon} />
      <dl className="personal-detail-fields">
        <div><dt>Mã lịch hẹn</dt><dd>{row.code || '—'}</dd></div>
        <div><dt>Ngày khám</dt><dd>{dateText(row.date)}</dd></div>
        <div><dt>Giờ hẹn</dt><dd>{[row.time, row.end].filter(Boolean).join(' – ') || '—'}</dd></div>
        <div><dt>Dịch vụ</dt><dd>{row.service}</dd></div>
        <div><dt>Tiến độ</dt><dd><Badge state={row.status} /></dd></div>
        <div><dt>Thanh toán</dt><dd><Badge state={row.payment} table={paymentStatus} /></dd></div>
      </dl>
      <h3>Tiến độ lịch hẹn</h3>
      <ol className="personal-timeline">{timeline.map(step => <li key={step.label}
        data-state={step.stopped ? 'stopped' : step.active ? 'active' : step.done ? 'done' : undefined}
        aria-current={step.active ? 'step' : undefined}>
        <span aria-hidden="true">{step.stopped ? '×' : step.done && !step.active ? '✓' : ''}</span>
        <div><strong>{step.active ? 'Đang khám' : step.label}</strong><small>
          {step.at ? timestamp.format(new Date(step.at)) : step.done || step.active || step.stopped ? 'Đã ghi nhận' : 'Chưa có'}
        </small></div>
      </li>)}</ol>
      {!row.canOpen && !closed(row.status) && <p className="personal-empty">Hồ sơ khám mở sau khi quầy xác nhận tiếp nhận.</p>}
    </div>
    {row.canOpen && <footer className="personal-detail-footer">
      <button type="button" onClick={() => onOpenPatient(row)}><Icon name="folder" />Xem hồ sơ</button>
      {row.status !== 'absent' && <button type="button" className="personal-primary" onClick={() => onOpenVisit(row)}>
        <Icon name="stethoscope" />{completed ? 'Xem kết quả' : 'Vào khám'}
      </button>}
    </footer>}
  </>;
}

function PageControls({ count, page, size, onChange, onSize }) {
  const pages = Math.max(1, Math.ceil(count / size));
  return <footer className="personal-pagination">
    <span>{count ? `Hiển thị ${(page - 1) * size + 1} – ${Math.min(count, page * size)} trên ${number.format(count)} lịch hẹn` : '0 lịch hẹn'}</span>
    <div><label>Số dòng/trang <select value={size} onChange={event => onSize(Number(event.target.value))}>
      {[8, 16, 32].map(value => <option key={value} value={value}>{value}</option>)}
    </select></label>
      <button type="button" aria-label="Trang trước" disabled={page <= 1} onClick={() => onChange(page - 1)}>‹</button>
      <span>{page} / {pages}</span><button type="button" aria-label="Trang sau" disabled={page >= pages} onClick={() => onChange(page + 1)}>›</button></div>
  </footer>;
}

export function PersonalDoctorAppointments({ date, today, initialFilter, api, Icon, onDateChange, onOpenVisit, onOpenPatient }) {
  const [state, setState] = useState(initialFilter || '');
  const [service, setService] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(8);
  const [selectedId, setSelectedId] = useState(null);
  const [compact, setCompact] = useState(() => window.matchMedia(compactQuery).matches);
  const panel = useRef(null);
  const trigger = useRef(null);
  const result = useWorklist(api, date);
  const rows = result.data?.rows.filter(row => row.date === date) || [];
  const services = [...new Set(rows.map(row => row.service))];
  const searched = rows.filter(row => (!service || row.service === service) &&
    [row.patientName, row.code, row.patientCode].some(value => normalize(value).includes(normalize(search))));
  const now = Date.now();
  const filtered = searched.filter(row => !state || (state === 'upcoming' ? startsSoon(row, now) : row.status === state));
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / size)));
  const visible = filtered.slice((currentPage - 1) * size, currentPage * size);
  const selected = visible.find(row => row.id === selectedId);

  useEffect(() => {
    const media = window.matchMedia(compactQuery);
    const update = () => setCompact(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    if (!selected || !panel.current) return undefined;
    const element = panel.current;
    if (compact) element.showModal();
    else element.querySelector('[data-detail-close]')?.focus({ preventScroll: true });
    return () => { if (compact && element.open) element.close(); };
  }, [compact, selected?.id]);
  function closeDetails() {
    setSelectedId(null);
    window.requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  function changeFilter(value) { setState(value); setPage(1); setSelectedId(null); }
  const detail = selected && <AppointmentDetails row={selected} Icon={Icon} onClose={closeDetails} onOpenVisit={onOpenVisit} onOpenPatient={onOpenPatient} />;

  return <section className="personal-screen">
    <Heading title="Lịch hẹn của tôi" description="Theo dõi lịch khám, trạng thái tiếp nhận và tiến độ của từng lượt." />
    <div className={`personal-list-layout${detail && !compact ? ' has-detail' : ''}`}>
      <div className="personal-list-main">
        <DayMetrics rows={rows} date={date} today={today} result={result} Icon={Icon} onFilter={changeFilter} />
        <div className="personal-tools">
          <div className="personal-segments" role="group" aria-label="Tiến độ khám">
            {[['', 'Tất cả'], ['waiting', 'Chờ khám'], ['in_progress', 'Đang khám'], ['completed', 'Hoàn thành']].map(([key, label]) =>
              <button type="button" key={key} aria-pressed={state === key} onClick={() => changeFilter(key)}>
                {label} ({number.format(searched.filter(row => !key || row.status === key).length)})
              </button>)}
          </div>
          <label className="personal-search"><Icon name="search" /><input type="search" value={search} aria-label="Tìm theo tên bệnh nhân hoặc mã lịch"
            placeholder="Tìm theo tên bệnh nhân, mã lịch…" onChange={event => { setSearch(event.target.value); setPage(1); setSelectedId(null); }} /></label>
        </div>
        <div className="personal-tools">
          <DayPicker Icon={Icon} date={date} today={today} onChange={value => { onDateChange(value); setService(''); setPage(1); setSelectedId(null); }} />
          <select aria-label="Dịch vụ" value={service} onChange={event => { setService(event.target.value); setPage(1); setSelectedId(null); }}>
            <option value="">Tất cả dịch vụ</option>{services.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
          <select aria-label="Trạng thái lịch hẹn" value={state} onChange={event => changeFilter(event.target.value)}>
            <option value="">Tất cả trạng thái</option>{Object.entries(statuses).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
            <option value="upcoming">Sắp đến trong 30 phút</option>
          </select>
        </div>
        <Panel title={`Danh sách lịch hẹn (${number.format(filtered.length)})`} Icon={Icon} icon="appointments"
          action={<div className="personal-list-update">
            {result.updatedAt && <small>Cập nhật {timestamp.format(result.updatedAt)}</small>}
            <button type="button" aria-label="Làm mới lịch hẹn" onClick={result.refresh}><Icon name="refresh" />Làm mới</button>
          </div>}>
          <div className="personal-table-scroll" role="region" aria-label="Danh sách lịch hẹn" tabIndex={0}><table className="personal-appointments-table">
            <thead><tr><th scope="col">Mã lịch</th><th scope="col">Bệnh nhân</th><th scope="col">Giờ hẹn</th><th scope="col">Dịch vụ</th>
              <th scope="col">Tiếp nhận</th><th scope="col">Tiến độ</th><th scope="col">Thao tác</th></tr></thead>
            <tbody>{visible.map(row => <tr key={row.id} data-selected={selected?.id === row.id || undefined}>
              <td>{row.code || '—'}</td><td><Identity row={row} Icon={Icon} /></td><td><strong>{row.time || '—'}</strong></td>
              <td>{row.service}</td><td><Badge state={row.checkedInAt ? 'yes' : 'no'}
                table={{ yes: ['Đã tiếp nhận', 'green'], no: ['Chưa tiếp nhận', 'gray'] }} /></td><td><Badge state={row.status} /></td>
              <td><button type="button" aria-label={`Chi tiết lịch hẹn ${row.code || row.patientName}`} aria-expanded={selected?.id === row.id}
                onClick={event => { trigger.current = event.currentTarget; setSelectedId(row.id); }}><Icon name="eye" /></button></td>
            </tr>)}</tbody>
          </table></div>
          {!visible.length && <ResultMessage result={result} empty={search || service || state ? 'Không có lịch hẹn phù hợp với bộ lọc.' : 'Chưa có lịch hẹn trong ngày này.'} />}
          <PageControls count={filtered.length} page={currentPage} size={size}
            onChange={value => { setPage(value); setSelectedId(null); }} onSize={value => { setSize(value); setPage(1); setSelectedId(null); }} />
        </Panel>
      </div>
      {detail && (compact
        ? <dialog ref={panel} className="personal-appointment-detail" aria-labelledby="personal-appointment-title"
          onCancel={event => { event.preventDefault(); closeDetails(); }}>{detail}</dialog>
        : <aside ref={panel} className="personal-appointment-detail" aria-labelledby="personal-appointment-title"
          onKeyDown={event => { if (event.key === 'Escape') closeDetails(); }}>{detail}</aside>)}
    </div>
  </section>;
}
