import { useEffect, useState } from 'react';
import './department_overview.css';

const number = value => value == null ? '—' : value.toLocaleString('vi-VN');
const shortDate = date => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const fullDate = date => `${shortDate(date)}/${date.slice(0, 4)}`;
const shiftDate = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const dateRange = (from, to) => `${from.slice(0, 4) === to.slice(0, 4) ? shortDate(from) : fullDate(from)} – ${fullDate(to)}`;
const weekdays = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const shiftLabels = { morning: 'Sáng', afternoon: 'Chiều', full: 'Cả ngày', leave: 'Nghỉ', off: '—' };
const stateLabels = {
  confirmed: 'Đã xác nhận', pending: 'Chờ thanh toán', checked_in: 'Đã tiếp nhận', in_progress: 'Đang khám',
  completed: 'Đã hoàn thành', cancelled: 'Đã hủy', no_show: 'Không đến', needs_coordination: 'Cần điều phối',
};
const visitTypes = [['standard', 'Khám thường'], ['followUp', 'Tái khám']];

function VisitTrend({ trend }) {
  if (!trend.some(row => row.standard + row.followUp)) return <p className="head-overview-empty">Chưa có lượt khám hoàn thành trong khoảng này.</p>;
  const peak = Math.max(...trend.map(row => row.standard + row.followUp));
  const tickTarget = Math.max(1, peak / 4);
  const power = 10 ** Math.floor(Math.log10(tickTarget));
  const step = Math.ceil(power * [1, 2, 2.5, 5, 10].find(multiplier => multiplier * power >= tickTarget));
  const left = 38;
  const right = 509;
  const top = 12;
  const bottom = 161;
  const width = (right - left) / trend.length;
  const x = index => left + (index + .5) * width;
  const y = value => bottom - (value / (step * 4)) * (bottom - top);
  const bar = Math.min(34, width * .62);
  const labelInterval = trend.length > 14 ? 5 : trend.length > 7 ? 2 : 1;
  return <figure className="head-overview-trend">
    <svg viewBox="0 0 518 190" role="img" aria-label="Biểu đồ số lượt khám hoàn thành theo ngày">
      {Array.from({ length: 5 }, (_, index) => {
        const value = index * step;
        return <g key={value}><line x1={left} x2={right} y1={y(value)} y2={y(value)} /><text x={left - 8} y={y(value) + 4} textAnchor="end">{number(value)}</text></g>;
      })}
      {trend.map((row, index) => {
        const total = row.standard + row.followUp;
        const start = x(index) - bar / 2;
        return <g key={row.date}>
          <rect className="is-standard" x={start} y={y(row.standard)} width={bar} height={bottom - y(row.standard)} rx={2} />
          <rect className="is-followUp" x={start} y={y(total)} width={bar} height={y(row.standard) - y(total)} rx={2} />
          {(index % labelInterval === 0 || index === trend.length - 1) && <text x={x(index)} y={bottom + 20} textAnchor="middle">{shortDate(row.date)}</text>}
        </g>;
      })}
      <polyline className="head-overview-trend-line" points={trend.map((row, index) => `${x(index)},${y(row.standard + row.followUp)}`).join(' ')} />
      {trend.map((row, index) => <g key={row.date}>
        <circle cx={x(index)} cy={y(row.standard + row.followUp)} r={trend.length > 14 ? 2.5 : 3.5} />
        <rect x={x(index) - width / 2} y={top} width={width} height={bottom - top} fill="transparent">
          <title>{`${fullDate(row.date)} · ${number(row.standard)} khám thường · ${number(row.followUp)} tái khám`}</title>
        </rect>
      </g>)}
    </svg>
    <figcaption className="head-overview-clipped">{trend.map(row => `${fullDate(row.date)}, ${number(row.standard)} khám thường, ${number(row.followUp)} tái khám.`).join(' ')}</figcaption>
    <div className="head-overview-legend" aria-hidden="true">{visitTypes.map(([key, label]) => <span key={key}><i className={`is-${key}`} />{label}</span>)}<span><i className="is-line" />Tổng lượt khám</span></div>
  </figure>;
}

function VisitMix({ trend }) {
  const counts = trend.reduce((result, row) => ({ standard: result.standard + row.standard, followUp: result.followUp + row.followUp }), { standard: 0, followUp: 0 });
  const total = counts.standard + counts.followUp;
  const share = key => total ? Math.round(counts[key] * 100 / total) : 0;
  const standardShare = share('standard');
  return <>
    <div className="head-overview-mix">
      <div className="head-overview-donut" style={total ? { '--standard-share': `${standardShare}%` } : undefined}>
        <div><strong>{number(total)}</strong><span>Lượt khám</span></div>
      </div>
      <ul>{visitTypes.map(([key, label]) => <li key={key} title={`${number(counts[key])} lượt`}><i className={`is-${key}`} /><span>{label}</span><strong>{total ? `${key === 'standard' ? standardShare : 100 - standardShare}%` : '—'}</strong></li>)}</ul>
    </div>
    <p className="head-overview-mix-note">Tái khám được tính theo lịch hẹn có liên kết lần khám trước.</p>
  </>;
}

function WeekPreview({ rows, weekStart, today, onOpenSchedule }) {
  const dates = weekdays.map((day, index) => shiftDate(weekStart, index));
  if (!rows.length) return <p className="head-overview-empty">Khoa chưa có bác sĩ đang hoạt động.</p>;
  return <div className="head-overview-table-scroll" tabIndex={0} aria-label="Bảng lịch làm việc theo ngày">
    <table className="head-overview-table head-overview-week-table">
      <thead><tr><th scope="col">Bác sĩ</th>{dates.map((date, index) => <th scope="col" key={date} className={date === today ? 'is-today' : undefined}><span>{weekdays[index]}</span><small>{shortDate(date)}</small></th>)}</tr></thead>
      <tbody>{rows.slice(0, 4).map(member => <tr key={member.id}>
        <th scope="row"><button type="button" className="head-overview-doctor" onClick={() => onOpenSchedule(weekStart, member.id)}>
          <span className="head-overview-avatar" aria-hidden="true">
            {member.full_name.trim().split(/\s+/).slice(-2).map(part => part[0]).join('').toLocaleUpperCase('vi')}
            {member.avatar_url && <img src={member.avatar_url} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true; }} />}
          </span><span><strong>{member.full_name}</strong><small>{member.title || 'Bác sĩ'}</small></span>
        </button></th>
        {member.shifts.map(shift => <td key={shift.date} className={shift.date === today ? 'is-today' : undefined}>
          <span className={`head-overview-shift is-${shift.type}`} title={shift.count ? `${number(shift.count)} khung giờ đã công bố` : shift.type === 'leave' ? 'Nghỉ đã duyệt' : 'Chưa có khung giờ mở'}>
            {shiftLabels[shift.type]}
          </span>
        </td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

export default function DepartmentOverview({ specialtyName, currentWeek, loadOverview, onNavigate, onOpenAppointments, onOpenSchedule, onOpenReport, Icon }) {
  const [days, setDays] = useState(7);
  const [weekOffset, setWeekOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const weekStart = shiftDate(currentWeek, weekOffset * 7);
  const key = `${days}/${weekStart}/${revision}`;
  const snapshot = result?.key === key ? result : null;
  const data = result?.data;
  const trend = result?.days === days ? data?.trend : null;
  const week = data?.weekStart === weekStart ? data.week : null;
  const stats = data?.stats;
  const busy = !snapshot;

  useEffect(() => {
    let active = true;
    loadOverview(days, weekStart).then(
      data => { if (active) setResult({ key, days, data }); },
      error => { if (active) setResult(previous => ({ ...previous, key, error: error.message })); },
    );
    return () => { active = false; };
  }, [loadOverview, days, weekStart, key]);

  const change = stats?.yesterday ? Math.round((stats.appointments - stats.yesterday) * 100 / stats.yesterday) : null;
  const metrics = [
    ['Bác sĩ trong khoa', stats?.doctors, 'patients', 'blue', 'Hồ sơ đang hoạt động', () => onNavigate('department-doctors')],
    ['Có lịch hôm nay', stats?.doctorsWorking, 'schedule', 'green', 'Có khung giờ đã mở', () => onOpenSchedule(currentWeek)],
    ['Đề xuất chờ duyệt', stats?.proposals, 'appointments', 'violet', 'Lịch làm việc mới hoặc thay đổi', () => onNavigate('proposals')],
    ['Lịch hẹn hôm nay', stats?.appointments, 'patients', 'amber', change == null ? 'Tất cả trạng thái' : `${change > 0 ? '+' : ''}${change}% so với hôm qua`, onOpenAppointments],
    ['Lượt khám hoàn thành', stats?.completed, 'check', 'green', stats?.appointments ? `Tỷ lệ hoàn thành ${Math.round(stats.completed * 100 / stats.appointments)}%` : 'Trong ngày hôm nay', () => onOpenReport(data?.today)],
  ];
  const tasks = [
    ['Duyệt đề xuất lịch làm việc', stats?.proposals, 'schedule', 'proposals', 'chờ duyệt'],
    ['Xử lý yêu cầu thay đổi lịch', stats?.leaveRequests, 'swap', 'leave', 'cần phản hồi'],
  ];
  const taskCount = stats ? stats.proposals + stats.leaveRequests : null;

  return <section className="head-overview" aria-labelledby="head-overview-title">
    <header className="head-overview-header">
      <div className="head-page-heading">
        <span className="head-page-icon"><Icon name="stethoscope" /></span>
        <div><h1 id="head-overview-title">{specialtyName ? `Tổng quan khoa ${specialtyName}` : 'Tổng quan khoa'}</h1><p>Theo dõi hoạt động, lịch khám và công việc của khoa.</p></div>
      </div>
      <div className="head-overview-controls">
        <label className="head-overview-period">
          <Icon name="schedule" />
          <select id="head-overview-period" aria-label="Khoảng thống kê lượt khám" value={days} onChange={event => setDays(Number(event.target.value))}>
            <option value={7}>7 ngày gần nhất</option><option value={14}>14 ngày gần nhất</option><option value={30}>30 ngày gần nhất</option>
          </select>
          <Icon name="chevron-down" />
        </label>
        <button type="button" className="head-overview-control" aria-label="Làm mới tổng quan khoa" disabled={busy} onClick={() => setRevision(value => value + 1)}><Icon name="refresh" /></button>
      </div>
    </header>
    {busy && <p className="head-overview-status" role="status">Đang tải tổng quan khoa…</p>}
    {snapshot?.error && <div className="head-overview-error" role="alert"><span>{snapshot.error}</span><button type="button" className="head-overview-control" onClick={() => setRevision(value => value + 1)}>Thử lại</button></div>}

    <div className="head-overview-metrics" aria-label="Chỉ số của khoa">
      {metrics.map(([label, value, icon, tone, description, action]) => <button type="button" className={`head-overview-metric tone-${tone}`} key={label} onClick={action}>
        <span className="head-overview-metric-icon"><Icon name={icon} /></span>
        <span className="head-overview-metric-copy"><span>{label}</span><strong>{number(value)}</strong><small>{description}</small></span>
      </button>)}
    </div>

    <div className="head-overview-analysis">
      <section className="head-overview-card" aria-labelledby="head-overview-trend-title">
        <div className="head-overview-card-header"><h2 id="head-overview-trend-title">Lượt khám của khoa</h2>{trend && <span className="head-overview-caption">{dateRange(data.from, data.today)}</span>}</div>
        {trend ? <VisitTrend trend={trend} /> : <p className="head-overview-empty">{busy ? 'Đang tải biểu đồ…' : 'Chưa tải được biểu đồ.'}</p>}
      </section>
      <section className="head-overview-card" aria-labelledby="head-overview-mix-title">
        <div className="head-overview-card-header"><h2 id="head-overview-mix-title">Cơ cấu lượt khám</h2></div>
        {trend ? <VisitMix trend={trend} /> : <p className="head-overview-empty">{busy ? 'Đang tải số liệu…' : 'Chưa tải được số liệu.'}</p>}
      </section>
      <section className="head-overview-card" aria-labelledby="head-overview-tasks-title">
        <div className="head-overview-card-header"><h2 id="head-overview-tasks-title">Công việc cần xử lý {taskCount != null && <span className={`head-overview-count${taskCount ? ' is-alert' : ''}`}>{number(taskCount)}</span>}</h2></div>
        <ul className="head-overview-tasks">{tasks.map(([label, count, icon, target, description]) => <li key={target}>
          <button type="button" className={count ? 'has-work' : undefined} onClick={() => onNavigate(target)}>
            <span className="head-overview-task-icon"><Icon name={icon} /></span>
            <span><strong>{label}</strong><small>{count == null ? 'Chưa có số liệu' : count ? `${number(count)} ${description}` : 'Không có yêu cầu đang chờ'}</small></span>
            <Icon name="chevron-right" />
          </button>
        </li>)}</ul>
      </section>
    </div>

    <div className="head-overview-operations">
      <section className="head-overview-card" aria-labelledby="head-overview-appointments-title">
        <div className="head-overview-card-header"><h2 id="head-overview-appointments-title">Lịch hẹn hôm nay {stats && <span className="head-overview-count">{number(stats.appointments)}</span>}</h2><button type="button" className="head-overview-link" onClick={onOpenAppointments}>Xem danh sách <span aria-hidden="true">→</span></button></div>
        {data?.appointmentPreview.length ? <div className="head-overview-table-scroll" tabIndex={0} aria-label="Bảng lịch hẹn hôm nay">
          <table className="head-overview-table head-overview-appointments-table">
            <thead><tr><th scope="col">Thời gian</th><th scope="col">Bệnh nhân</th><th scope="col">Bác sĩ</th><th scope="col">Trạng thái</th></tr></thead>
            <tbody>{data.appointmentPreview.map(item => <tr key={item.id}>
              <td>{item.time || '—'}</td>
              <th scope="row">{item.patientName}<small className="head-overview-mobile-doctor">{item.doctorName || 'Chưa phân công'}</small></th>
              <td>{item.doctorName || 'Chưa phân công'}</td>
              <td><span className={`head-overview-state is-${item.status}`}>{stateLabels[item.status] || 'Chưa cập nhật'}</span></td>
            </tr>)}</tbody>
          </table>
        </div> : <p className="head-overview-empty">{data ? 'Khoa chưa có lịch hẹn hôm nay.' : busy ? 'Đang tải lịch hẹn…' : 'Chưa tải được lịch hẹn.'}</p>}
      </section>

      <section className="head-overview-card" aria-labelledby="head-overview-week-title">
        <div className="head-overview-card-header"><h2 id="head-overview-week-title">Lịch làm việc toàn khoa</h2>
          <div className="head-overview-week-nav">
            <button type="button" className="head-overview-control" aria-label="Tuần trước" disabled={weekOffset <= -52} onClick={() => setWeekOffset(value => value - 1)}><Icon name="chevron-left" /></button>
            <span>{dateRange(weekStart, shiftDate(weekStart, 6))}</span>
            <button type="button" className="head-overview-control" aria-label="Tuần sau" disabled={weekOffset >= 52} onClick={() => setWeekOffset(value => value + 1)}><Icon name="chevron-right" /></button>
          </div>
        </div>
        {week ? <WeekPreview rows={week} weekStart={weekStart} today={data.today} onOpenSchedule={onOpenSchedule} /> : <p className="head-overview-empty">{busy ? 'Đang tải lịch làm việc…' : 'Chưa tải được lịch làm việc.'}</p>}
        <div className="head-overview-week-footer">
          {weekOffset !== 0 && <button type="button" className="head-overview-link" onClick={() => setWeekOffset(0)}>Tuần này</button>}
          <button type="button" className="head-overview-link" onClick={() => onOpenSchedule(weekStart)}>{data?.week.length > 4 ? `Xem lịch của ${number(data.week.length)} bác sĩ` : 'Xem lịch toàn khoa'} <span aria-hidden="true">→</span></button>
        </div>
      </section>
    </div>
  </section>;
}
