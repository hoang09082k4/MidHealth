import { useEffect, useId, useRef, useState } from 'react';
import { AdminAvatar, AdminIcon, AdminStatusBadge } from './admin_ui';
import './admin_overview.css';

const dayLength = 86_400_000;
const dateOptions = { timeZone: 'Asia/Ho_Chi_Minh' };
const dateKey = new Intl.DateTimeFormat('en-CA', { ...dateOptions, year: 'numeric', month: '2-digit', day: '2-digit' });
const shortDate = new Intl.DateTimeFormat('vi-VN', { ...dateOptions, day: '2-digit', month: '2-digit' });
const fullDate = new Intl.DateTimeFormat('vi-VN', { ...dateOptions, day: '2-digit', month: '2-digit', year: 'numeric' });
const timeLabel = new Intl.DateTimeFormat('vi-VN', { ...dateOptions, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const number = new Intl.NumberFormat('vi-VN');
const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 });
const percent = new Intl.NumberFormat('vi-VN', { style: 'percent', maximumFractionDigits: 1 });
const statuses = [
  ['confirmed', 'Đã xác nhận', '#22a562', 'success'],
  ['completed', 'Hoàn thành', '#277dea', 'info'],
  ['pending', 'Chờ xác nhận', '#efb624', 'warning'],
  ['cancelled', 'Đã hủy', '#a8b5c6', 'neutral'],
  ['no_show', 'Không đến', '#cc6674', 'danger'],
];

function shiftDay(date, offset) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + offset * dayLength).toISOString().slice(0, 10);
}

function dayLabel(date, formatter = shortDate) {
  return date ? formatter.format(new Date(`${date}T00:00:00+07:00`)) : '—';
}

function PanelHeader({ icon, title, description, children }) {
  return <header className="admin-overview-panel-heading">
    <AdminIcon name={icon} size={23} />
    <div><h3>{title}</h3>{description && <p>{description}</p>}</div>
    {children}
  </header>;
}

function Metric({ icon, label, value, previous, period, currency }) {
  const hasComparison = value != null && previous != null;
  const change = hasComparison && Number(previous) > 0 ? (Number(value) - Number(previous)) / Number(previous) : null;
  const direction = Math.sign(change || 0);
  return <article className={`admin-overview-stat${currency || icon === 'users' ? ' is-green' : ''}`}>
    <span className="admin-overview-stat-icon"><AdminIcon name={icon} size={25} /></span>
    <div className="admin-overview-stat-copy">
      <span>{label}</span>
      <strong>{value == null ? '—' : (currency ? money : number).format(value)}</strong>
      <small>
        {direction !== 0 && <span className={direction > 0 ? 'is-positive' : 'is-negative'}>
          <AdminIcon name={direction > 0 ? 'arrowUp' : 'arrowDown'} size={13} />
          {direction > 0 ? '+' : ''}{percent.format(change)}
        </span>}
        {direction !== 0 ? `so với ${period} ngày trước` : hasComparison && Number(value) === Number(previous) ? 'Không đổi so với kỳ trước'
          : hasComparison && Number(previous) === 0 ? 'Kỳ trước chưa có số liệu'
            : currency ? 'Khoản đã thu theo ngày hẹn' : 'Trong khoảng ngày đã chọn'}
      </small>
    </div>
  </article>;
}

function TrendChart({ report, series }) {
  const fillId = useId();
  const [activeIndex, setActiveIndex] = useState(null);
  const byDate = new Map((report.byDate || []).map(row => [row.date, row]));
  const totalDays = Math.round((Date.parse(report.to) - Date.parse(report.from)) / dayLength) + 1;
  const points = Array.from({ length: Math.max(0, totalDays) }, (_, index) => {
    const date = shiftDay(report.from, index);
    return { date, value: Number(byDate.get(date)?.[series] || 0) };
  });
  if (!points.length) return null;

  const peak = Math.max(1, ...points.map(point => point.value));
  const roughStep = peak / 5;
  const power = Math.max(1, 10 ** Math.floor(Math.log10(roughStep)));
  const step = ([1, 2, 5, 10].find(size => size * power >= roughStep) || 10) * power;
  const divisions = Math.ceil(peak / step);
  const max = divisions * step;
  const left = 38, right = 506, top = 28, bottom = 192;
  const chartPoints = points.map((point, index) => ({
    ...point, x: left + (index + .5) * (right - left) / points.length,
    y: bottom - (point.value / max) * (bottom - top),
  }));
  const first = chartPoints[0];
  const last = chartPoints.at(-1);
  const path = chartPoints.map(({x, y}) => `${x},${y}`).join(' ');
  const caption = series === 'appointments' ? 'lịch hẹn' : 'lượt hoàn thành';
  const current = chartPoints[activeIndex];
  const labelStep = Math.ceil(points.length / 7);
  return <figure className="admin-overview-chart">
    <svg viewBox="0 0 520 222" tabIndex={0} role="img" aria-label={`Số ${caption} theo ngày. Dùng phím mũi tên để xem từng ngày.`}
      onPointerLeave={() => setActiveIndex(null)}
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        const delta = event.key === 'ArrowLeft' ? -1 : 1;
        setActiveIndex(index => index === null ? (delta < 0 ? points.length - 1 : 0) : Math.max(0, Math.min(points.length - 1, index + delta)));
      }}>
      <defs><linearGradient id={fillId} x2="0" y2="1" x1="0" y1="0">
        <stop offset="0%" stopColor="#61a6f7" stopOpacity=".43" /><stop offset="100%" stopColor="#d4eaff" stopOpacity=".28" />
      </linearGradient></defs>
      {Array.from({ length: divisions + 1 }, (_, index) => {
        const y = bottom - (index / divisions) * (bottom - top);
        return <g key={index} className="admin-overview-chart-grid">
          <line x1={left} y1={y} x2={right} y2={y} /><text x={left - 8} y={y + 4} textAnchor="end">{number.format(index * step)}</text>
        </g>;
      })}
      <polygon points={`${first.x},${bottom} ${path} ${last.x},${bottom}`} fill={`url(#${fillId})`} />
      <polyline points={path} className="admin-overview-chart-line" />
      {chartPoints.map(({ date, x, y, value }, index) => {
        const showLabel = index === activeIndex || (points.length <= 7 && peak > 1);
        const showDate = index % labelStep === 0 || index === points.length - 1;
        return <g key={date}>
          {(points.length <= 7 || showLabel) && <circle cx={x} cy={y} r={showLabel ? 3.7 : 2.6} />}
          {showLabel && <g className="admin-overview-chart-value">
            <rect x={x - 23} y={y - 23} width={46} height={17} rx="4" />
            <text x={x} y={y - 11} textAnchor="middle">{number.format(value)}</text>
          </g>}
          {showDate && <text x={x} y="213" textAnchor="middle" className="admin-overview-chart-date">{dayLabel(date)}</text>}
          <rect x={left + index * (right - left) / points.length} y={top - 16} width={(right - left) / points.length} height={bottom - top + 16}
            fill="transparent" onPointerEnter={() => setActiveIndex(index)} onClick={() => setActiveIndex(index)} />
        </g>;
      })}
    </svg>
    <figcaption aria-live="polite">{current ? `${dayLabel(current.date, fullDate)} · ${number.format(current.value)} ${caption}` : `${dayLabel(report.from)} – ${dayLabel(report.to)}`}</figcaption>
  </figure>;
}

function StatusChart({ report }) {
  const values = statuses.map(([status, label, color]) => ({ status, label, color, count: Number(report.appointmentStatuses?.[status] || 0) }));
  const total = values.reduce((sum, item) => sum + item.count, 0);
  let offset = 0;
  const segments = values.filter(item => item.count).map(item => {
    const start = offset;
    offset += item.count / total * 100;
    return `${item.color} ${start}% ${offset}%`;
  });
  return <div className="admin-overview-status-chart">
    <div className="admin-overview-ring" style={{ background: total ? `conic-gradient(${segments.join(', ')})` : '#e7edf5' }}>
      <span><strong>{number.format(total)}</strong><small>lịch hẹn</small></span>
    </div>
    <ul className="admin-overview-status-legend">
      {values.map(({status, label, count, color}) => <li key={status}>
        <i style={{ backgroundColor: color }} aria-hidden="true" /><span>{label}</span>
        <strong>{percent.format(total ? count / total : 0)} <small>({number.format(count)})</small></strong>
      </li>)}
    </ul>
  </div>;
}

function RecentAppointments({ data, onOpen }) {
  if (!data?.length) return <p className="admin-overview-state">Chưa có lịch hẹn gần đây.</p>;
  const today = dateKey.format(new Date());
  return <div className="admin-overview-table-wrap">
    <table className="admin-overview-recent-table" role="table">
      <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Thời gian</th><th role="columnheader" scope="col">Bệnh nhân</th><th role="columnheader" scope="col">Chuyên khoa</th><th role="columnheader" scope="col">Bác sĩ</th><th role="columnheader" scope="col">Trạng thái</th></tr></thead>
      <tbody role="rowgroup">{data.map(item => {
        const time = String(item.appointment_start_time || item.appointment_time || '').slice(0, 5);
        const code = item.queue_tickets?.[0]?.appointment_code;
        const progress = item.status === 'confirmed' && item.clinical_encounters?.some(encounter => encounter.status === 'in_progress');
        const [, label, , tone] = statuses.find(([key]) => key === item.status) || [];
        return <tr key={item.id} role="row">
          <td role="cell"><span className="admin-overview-recent-time"><AdminIcon name="calendar" size={15} />{item.appointment_date === today ? 'Hôm nay' : dayLabel(item.appointment_date, fullDate)}</span><small>{time || 'Chưa có giờ'}</small></td>
          <td role="cell"><div className="admin-overview-person"><AdminAvatar name={item.patient_name} size="small" /><div>
            <button type="button" onClick={() => onOpen({ appointmentId: item.id, search: code })} aria-label={`Xem lịch hẹn của ${item.patient_name || 'bệnh nhân'}${code ? ` ${code}` : ''}`}>{item.patient_name || 'Chưa cập nhật'}</button>
            {code && <small>{code}</small>}
          </div></div></td>
          <td role="cell">{item.clinic_specialties?.name || '—'}</td>
          <td role="cell"><div className="admin-overview-person"><AdminAvatar name={item.doctors?.full_name || 'BS'} image={item.doctors?.avatar_url} size="small" /><span>{item.doctors?.full_name || 'Chưa phân công'}</span></div></td>
          <td role="cell"><AdminStatusBadge tone={progress ? 'info' : tone} status={item.status} label={progress ? 'Đang khám' : label} /></td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

function RecentActivity({ events, describeEvent }) {
  const today = dateKey.format(new Date());
  return events?.length ? <ol className="admin-overview-activity-list">{events.map(event => {
    const date = new Date(event.created_at);
    const icon = event.entity_type === 'appointment' ? 'calendar' : event.entity_type === 'user' ? 'users' : 'settings';
    const title = describeEvent(event);
    return <li key={event.id}>
      <span className={`admin-overview-activity-icon is-${icon}`}><AdminIcon name={icon} size={19} /></span>
      <div><strong>{title.title}</strong><p>{title.detail}</p></div>
      <time dateTime={event.created_at}>{dateKey.format(date) === today ? timeLabel.format(date) : `${shortDate.format(date)} · ${timeLabel.format(date)}`}</time>
    </li>;
  })}</ol> : <p className="admin-overview-state">Chưa có hoạt động trong nhật ký.</p>;
}

function PanelState({ state, onRetry, children }) {
  if (state === 'loading') return <p className="admin-overview-state" role="status">Đang tải dữ liệu…</p>;
  if (state === 'error') return <div className="admin-overview-state" role="alert">Chưa tải được dữ liệu.<button type="button" className="admin-overview-link" onClick={onRetry}>Thử lại</button></div>;
  return children;
}

function searchText(value) {
  return String(value || '').toLocaleLowerCase('vi').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
}

export function AdminOverviewSearch({ request, onAppointments, onCatalog }) {
  const dialog = useRef(null);
  const input = useRef(null);
  const requestRef = useRef(request);
  requestRef.current = request;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [catalog, setCatalog] = useState(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [matches, setMatches] = useState(null);
  const keyword = query.trim();

  function show() {
    if (!dialog.current?.open) dialog.current?.showModal();
    setOpen(true);
    input.current?.focus();
  }

  useEffect(() => {
    const shortcut = event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        show();
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);

  useEffect(() => {
    if (!open || catalog) return undefined;
    let active = true;
    setCatalogFailed(false);
    requestRef.current('/api/admin/clinic/catalog').then(result => {
      if (active) setCatalog(result);
    }).catch(() => { if (active) setCatalogFailed(true); });
    return () => { active = false; };
  }, [open, catalog]);

  useEffect(() => {
    if (!open || keyword.length < 2) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ search: keyword, page: '1', pageSize: '10', sort: 'created_at', direction: 'desc' });
      requestRef.current(`/api/admin/appointments?${params}`).then(data => {
        if (active) setMatches({ keyword, rows: data.appointments || [] });
      }).catch(() => { if (active) setMatches({ keyword, error: true }); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [keyword, open]);

  function close() {
    dialog.current?.close();
    setOpen(false);
    setQuery('');
    setMatches(null);
  }

  const searched = matches?.keyword === keyword ? matches : null;
  const normalized = searchText(keyword);
  const catalogGroups = [
    ['doctor', 'Bác sĩ', 'users', catalog?.doctors, 'full_name'],
    ['specialty', 'Chuyên khoa', 'medical', catalog?.specialties, 'name'],
  ];
  return <>
    <button className="admin-overview-search-trigger" type="button" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" onClick={show}>
      <AdminIcon name="search" size={19} /><span>Tìm bệnh nhân, lịch hẹn, bác sĩ, chuyên khoa</span><kbd>Ctrl K</kbd>
    </button>
    <dialog ref={dialog} className="admin-overview-search-dialog" aria-labelledby="admin-overview-search-title"
      onCancel={event => { event.preventDefault(); close(); }} onClick={event => {
        if (event.target !== event.currentTarget) return;
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) close();
      }}>
      <header><h2 id="admin-overview-search-title">Tìm kiếm trong Admin</h2><button className="admin-button" type="button" onClick={close} aria-label="Đóng tìm kiếm"><AdminIcon name="close" size={18} /></button></header>
      <form role="search" onSubmit={event => {
        event.preventDefault();
        if (keyword.length < 2) return;
        close();
        onAppointments({ search: keyword });
      }}>
        <label><AdminIcon name="search" size={18} /><input ref={input} type="search" value={query} maxLength={100} onChange={event => setQuery(event.target.value)}
          aria-label="Từ khóa tìm kiếm" placeholder="Tên, số điện thoại hoặc mã lịch hẹn" /></label>
      </form>
      <div className="admin-overview-search-results">
        {keyword.length < 2 ? <p className="admin-overview-search-message">Nhập ít nhất 2 ký tự. Có thể tìm lịch theo tên bệnh nhân, số điện thoại hoặc mã lịch.</p> : <>
          <section>
            <h3>Lịch hẹn</h3>
            {!searched ? <p className="admin-overview-search-message" role="status">Đang tìm lịch hẹn…</p>
              : searched.error ? <p className="admin-overview-search-message" role="alert">Chưa tải được kết quả lịch hẹn.</p>
                : searched.rows.length === 0 ? <p className="admin-overview-search-message">Không tìm thấy lịch hẹn phù hợp.</p>
                  : searched.rows.slice(0, 4).map(item => {
                    const code = item.queue_tickets?.[0]?.appointment_code;
                    return <button type="button" key={item.id} onClick={() => {
                      close();
                      onAppointments({ appointmentId: item.id, search: code });
                    }}>
                      <AdminIcon name="calendar" size={17} /><span><strong>{item.patient_name || 'Lịch hẹn'}</strong><small>{[code, dayLabel(item.appointment_date, fullDate), item.doctors?.full_name].filter(Boolean).join(' · ')}</small></span>
                    </button>;
                  })}
          </section>
          {catalogFailed && <p className="admin-overview-search-message" role="alert">Chưa tải được danh mục bác sĩ và chuyên khoa.</p>}
          {catalogGroups.map(([type, title, icon, values, field]) => {
            const results = (values || []).filter(item => searchText(item[field]).includes(normalized)).slice(0, 4);
            return results.length > 0 && <section key={type}><h3>{title}</h3>{results.map(item => (
              <button type="button" key={item.id} onClick={() => { close(); onCatalog({ type, id: item.id, label: item[field] }); }}>
                <AdminIcon name={icon} size={17} /><span>{item[field]}</span>
              </button>
            ))}</section>;
          })}
          <button className="admin-overview-link" type="button" onClick={() => { close(); onAppointments({ search: keyword }); }}>Mở tìm kiếm lịch hẹn <AdminIcon name="arrowRight" size={15} /></button>
        </>}
      </div>
    </dialog>
  </>;
}

export default function AdminOverview({ request, revision, metrics, unlinkedDoctors, hasDemoData, period, onPeriodChange, onRefresh, refreshing, onOpenAppointments, onNavigate, describeEvent }) {
  const [reportData, setReportData] = useState({ key: '', current: null, previous: null, failed: false });
  const [activity, setActivity] = useState({});
  const [series, setSeries] = useState('appointments');
  const requestRef = useRef(request);
  requestRef.current = request;
  const key = `${period}:${revision}`;
  const current = reportData.key === key ? reportData.current : null;
  const previous = reportData.key === key ? reportData.previous : null;
  const reportState = current ? 'ready' : reportData.key === key && reportData.failed ? 'error' : 'loading';

  useEffect(() => {
    let active = true;
    const today = dateKey.format(new Date());
    const from = shiftDay(today, 1 - period);
    const report = (start, end) => requestRef.current(`/api/reports/clinic?from=${start}&to=${end}&dataSource=all`);
    setReportData({ key, current: null, previous: null, failed: false });
    report(from, today).then(data => {
      if (active) setReportData(value => ({ ...value, current: data }));
    }).catch(() => { if (active) setReportData(value => ({ ...value, failed: true })); });
    report(shiftDay(from, -period), shiftDay(from, -1)).then(data => {
      if (active) setReportData(value => ({ ...value, previous: data }));
    }).catch(() => {});
    return () => { active = false; };
  }, [key, period]);

  useEffect(() => {
    let active = true;
    setActivity({});
    const requests = {
      recent: '/api/admin/appointments?page=1&pageSize=10&sort=created_at&direction=desc',
      events: '/api/admin/audit-events?page=1&pageSize=5&lite=1',
      next: '/api/admin/appointments?page=1&pageSize=10&tab=next_24_hours',
    };
    for (const [name, path] of Object.entries(requests)) {
      requestRef.current(path).then(data => {
        if (active) setActivity(value => ({ ...value, [name]: { state: 'ready', data } }));
      }).catch(() => {
        if (active) setActivity(value => ({ ...value, [name]: { state: 'error' } }));
      });
    }
    return () => { active = false; };
  }, [revision]);

  const cards = [
    ['appointments', 'calendar', 'Tổng lịch hẹn'], ['patients', 'users', 'Bệnh nhân có lịch'],
    ['completed', 'medical', 'Lượt khám hoàn thành'], ['revenue', 'coins', 'Doanh thu khám'],
  ];
  const tasks = [
    ['calendar', 'Lịch chờ xác nhận', metrics.pendingAppointments, () => onOpenAppointments({ status: 'pending' })],
    ['clock', 'Lịch hẹn trong 24 giờ tới', activity.next?.data?.pagination?.total, () => onOpenAppointments({ scope: 'next_24_hours' })],
    ['history', 'Lịch bệnh nhân không đến', metrics.noShowAppointments, () => onOpenAppointments({ status: 'no_show' })],
    ['users', 'Bác sĩ chưa có tài khoản', unlinkedDoctors, () => onNavigate('users')],
  ];
  return <section className="admin-overview-workspace" aria-labelledby="admin-overview-title">
    <header className="admin-overview-heading-new">
      <div><h2 id="admin-overview-title">Tổng quan hệ thống</h2><p>Theo dõi hoạt động của phòng khám MidHealth.</p></div>
      <div className="admin-overview-controls">
        <label><AdminIcon name="calendar" size={17} /><select aria-label="Khoảng thời gian tổng quan" value={period} onChange={event => onPeriodChange(Number(event.target.value))}>
          {[7, 30, 90].map(days => <option value={days} key={days}>{days} ngày gần nhất</option>)}
        </select></label>
        <button type="button" className="admin-button" aria-label="Làm mới tổng quan" title="Làm mới tổng quan" onClick={onRefresh} disabled={refreshing}><AdminIcon name="refresh" size={18} /></button>
      </div>
    </header>
    <div className="admin-overview-metric-grid" aria-busy={reportState === 'loading'}>
      {cards.map(([field, icon, label]) => <Metric key={field} icon={icon} label={label} value={current?.[field]} previous={previous?.[field]} period={period} currency={field === 'revenue'} />)}
    </div>
    <div className="admin-overview-middle">
      <section className="admin-overview-card admin-overview-trend">
        <PanelHeader icon="chart" title="Xu hướng lịch hẹn" description="Số lượng theo ngày khám">
          <div className="admin-overview-segments" role="group" aria-label="Chỉ số biểu đồ">
            {[['appointments', 'Lịch hẹn'], ['completed', 'Hoàn thành']].map(([value, label]) => (
              <button type="button" key={value} aria-pressed={series === value} onClick={() => setSeries(value)}>{label}</button>
            ))}
          </div>
        </PanelHeader>
        <PanelState state={reportState} onRetry={onRefresh}>{current && <TrendChart key={key + series} report={current} series={series} />}</PanelState>
      </section>
      <section className="admin-overview-card">
        <PanelHeader icon="pie" title="Trạng thái lịch hẹn" description="Phân bố trong khoảng ngày đã chọn" />
        <PanelState state={reportState} onRetry={onRefresh}>{current && <StatusChart report={current} />}</PanelState>
      </section>
      <section className="admin-overview-card admin-overview-work-items">
        <PanelHeader icon="clipboard" title="Công việc cần chú ý" />
        <ul>{tasks.map(([icon, name, value, action]) => <li key={name}>
          <button type="button" onClick={action}><span className={`admin-overview-task-icon is-${icon}`}><AdminIcon name={icon} size={17} /></span>
            <span>{name}</span><strong>{value == null ? '—' : number.format(value)}</strong><AdminIcon name="chevron" size={15} />
          </button>
        </li>)}</ul>
      </section>
    </div>
    <div className="admin-overview-bottom-grid">
      <section className="admin-overview-card">
        <PanelHeader icon="calendar" title="Lịch hẹn gần đây" description="Các lịch mới được tạo">
          <button className="admin-overview-link" type="button" onClick={() => onOpenAppointments({ scope: 'all' })}>Xem lịch hẹn <AdminIcon name="arrowRight" size={15} /></button>
        </PanelHeader>
        <PanelState state={activity.recent?.state || 'loading'} onRetry={onRefresh}><RecentAppointments data={activity.recent?.data?.appointments?.slice(0, 5)} onOpen={onOpenAppointments} /></PanelState>
      </section>
      <section className="admin-overview-card">
        <PanelHeader icon="activity" title="Hoạt động hệ thống gần đây">
          <button className="admin-overview-link" type="button" onClick={() => onNavigate('audit')}>Xem nhật ký <AdminIcon name="arrowRight" size={15} /></button>
        </PanelHeader>
        <PanelState state={activity.events?.state || 'loading'} onRetry={onRefresh}><RecentActivity events={activity.events?.data?.events?.slice(0, 4)} describeEvent={describeEvent} /></PanelState>
      </section>
    </div>
    {hasDemoData && <p className="admin-overview-demo-note">Hệ thống có lịch hẹn mô phỏng. Các lịch này được tính trong số liệu tổng quan khi thuộc khoảng ngày đã chọn.</p>}
  </section>;
}
