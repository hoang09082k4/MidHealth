import { useEffect, useId, useMemo, useState } from 'react';
import { validDateValue } from './schedule_input_format';
import './department_report.css';

const dayMs = 86400000;
const number = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const dateLabel = date => date.split('-').reverse().join('/');
const shortDate = date => dateLabel(date).slice(0, 5);
const shiftDay = (date, days) => new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10);
const format = value => value == null ? '—' : number.format(value);
const percent = value => value == null ? '—' : `${format(value)}%`;
const minutes = value => value == null ? '—' : `${format(value)} phút`;
const visitKinds = [
  { key: 'standard', name: 'Khám mới', color: '#0870eb' },
  { key: 'followUp', name: 'Tái khám', color: '#0caa6c' },
  { key: 'referral', name: 'Chuyển khoa', color: '#8298b5' },
];
const appointmentStatuses = [
  ['pending', 'Chờ đặt cọc'], ['confirmed', 'Đã xác nhận'], ['completed', 'Hoàn thành'],
  ['cancelled', 'Đã hủy'], ['no_show', 'Vắng mặt'],
];

export function downloadReportRows(rows, filename) {
  const csv = rows.map(row => row.map(value => {
    const raw = String(value ?? '');
    const safe = /^[\s\u0000-\u001f]*[=+\-@]|^[\t\r\n]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replaceAll('"', '""')}"`;
  }).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function serviceRows(data) {
  return [
    { name: `Khám ${data.specialtyName}`, count: data.visitTypes.standard },
    { name: 'Tái khám', count: data.visitTypes.followUp },
    { name: 'Khám chuyển khoa', count: data.visitTypes.referral },
  ].sort((a, b) => b.count - a.count);
}

function downloadDepartmentReport(data) {
  const { summary, previous } = data;
  downloadReportRows([
    ['MidHealth · Báo cáo chuyên khoa', data.specialtyName],
    ['Kỳ báo cáo', data.from, data.to],
    ['Kỳ đối chiếu', previous.from, previous.to],
    [], ['Chỉ số', 'Kỳ báo cáo', 'Kỳ đối chiếu'],
    ['Tổng lượt khám', summary.visits, previous.visits],
    ['Khám hoàn thành', summary.completed, previous.completed],
    ['Tỷ lệ hoàn thành (%)', summary.completionRate, previous.completionRate],
    ['Lịch hẹn được đặt', summary.booked, previous.booked],
    ['Bệnh nhân mới trong khoa', summary.newPatients, previous.newPatients],
    ['Thời gian khám trung bình (phút)', summary.avgMinutes, previous.avgMinutes],
    ['Lượt có đủ mốc đo thời lượng', summary.timedVisits, previous.timedVisits],
    [], ['Ngày', 'Lượt khám', 'Hoàn thành', 'Lịch được đặt'],
    ...data.byDate.map(row => [row.date, row.visits, row.completed, row.booked]),
    [], ['Loại khám', 'Lượt khám'], ...visitKinds.map(kind => [kind.name, data.visitTypes[kind.key]]),
    [], ['Dịch vụ', 'Lượt khám'], ...serviceRows(data).map(row => [row.name, row.count]),
    [], ['Bác sĩ', 'Chức danh', 'Lượt khám', 'Hoàn thành', 'Tỷ lệ (%)', 'Thời gian TB (phút)', 'Lượt có thời lượng'],
    ...data.byDoctor.map(row => [row.name, row.title, row.visits, row.completed, row.completionRate, row.avgMinutes, row.timedVisits]),
    [], ['Chẩn đoán', 'Lượt có ghi nhận', 'Tỷ lệ (%)'],
    ...data.diagnoses.rows.map(row => [row.name, row.count, Math.round(1000 * row.count / data.diagnoses.recorded) / 10]),
    [], ['Trạng thái lịch được đặt', 'Số lịch'],
    ...appointmentStatuses.map(([key, label]) => [label, data.appointmentStatuses[key]]),
  ], `midhealth-bao-cao-khoa-${data.from}-${data.to}.csv`);
}

function periodOptions(today) {
  const monthStart = `${today.slice(0, 7)}-01`;
  const previousMonthEnd = shiftDay(monthStart, -1);
  return [
    { key: 'month', label: 'Tháng này', from: monthStart, to: today },
    { key: 'previous', label: 'Tháng trước', from: `${previousMonthEnd.slice(0, 7)}-01`, to: previousMonthEnd },
    { key: 'week', label: '7 ngày qua', from: shiftDay(today, -6), to: today },
  ];
}

function ReportPeriods({ range, today, onRangeChange, Icon }) {
  const options = periodOptions(today);
  const preset = options.find(period => period.from === range.from && period.to === range.to);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  function selectPeriod(event) {
    const option = options.find(period => period.key === event.target.value);
    setError('');
    if (option) {
      setDraft(null);
      onRangeChange({ from: option.from, to: option.to });
    } else setDraft({ ...range });
  }
  function apply(event) {
    event.preventDefault();
    const { from, to } = draft;
    if (!validDateValue(from) || !validDateValue(to) || to < from || to > today || Date.parse(to) - Date.parse(from) > 365 * dayMs) {
      setError('Chọn khoảng ngày hợp lệ đến hôm nay, tối đa 366 ngày.');
      return;
    }
    setDraft(null);
    setError('');
    onRangeChange({ from, to });
  }
  return <div className="head-report-period">
    <Icon name="schedule" />
    <select aria-label="Khoảng thời gian báo cáo" value={draft ? 'custom' : preset?.key || 'applied'} onChange={selectPeriod}>
      {options.map(option => <option key={option.key} value={option.key}>{option.label} ({dateLabel(option.from)} – {dateLabel(option.to)})</option>)}
      {!preset && <option value="applied">{dateLabel(range.from)} – {dateLabel(range.to)}</option>}
      <option value="custom">Chọn khoảng ngày…</option>
    </select>
    {draft && <form className="head-report-date-form" onSubmit={apply}>
      <label>Từ ngày<input type="date" lang="vi-VN" required max={today} value={draft.from}
        onChange={event => setDraft({ ...draft, from: event.target.value })} /></label>
      <label>Đến ngày<input type="date" lang="vi-VN" required max={today} value={draft.to}
        onChange={event => setDraft({ ...draft, to: event.target.value })} /></label>
      {error && <p role="alert">{error}</p>}
      <div><button type="button" onClick={() => { setDraft(null); setError(''); }}>Hủy</button>
        <button type="submit" className="is-primary">Áp dụng</button></div>
    </form>}
  </div>;
}

function Comparison({ value, previous, duration, title }) {
  if (value == null || previous == null || (!duration && previous === 0)) {
    return <small title={title}>Kỳ trước {duration ? minutes(previous) : format(previous)}</small>;
  }
  const difference = duration ? value - previous : (value - previous) * 100 / previous;
  const positive = difference > 0;
  const change = Math.round(Math.abs(difference) * 10) / 10;
  return <small title={title}>
    {change ? <><b data-direction={duration ? 'neutral' : positive ? 'up' : 'down'}>{positive ? '↑ +' : '↓ −'}{format(change)}{duration ? ' phút' : '%'}</b> so với kỳ trước</>
      : 'Bằng kỳ trước'}
  </small>;
}

function ReportMetrics({ data, Icon }) {
  const summary = data?.summary;
  const prior = data?.previous;
  const comparisonPeriod = prior ? `${dateLabel(prior.from)} – ${dateLabel(prior.to)}` : undefined;
  const metrics = [
    { key: 'visits', name: 'Tổng lượt khám', icon: 'patients', color: 'blue' },
    { key: 'completed', name: 'Khám hoàn thành', icon: 'check', color: 'green' },
    { key: 'booked', name: 'Lịch hẹn được đặt', icon: 'appointments', color: 'violet' },
    { key: 'newPatients', name: 'Bệnh nhân mới', icon: 'doctors', color: 'amber' },
    { key: 'avgMinutes', name: 'Thời gian khám TB', icon: 'clock', color: 'blue' },
  ];
  return <div className="head-report-metrics">{metrics.map(({ key, name, icon, color }) =>
    <article key={key} className="head-report-card head-report-metric" data-color={color}>
      <span className="head-report-metric-icon"><Icon name={icon} /></span>
      <div><h2>{name}</h2><strong>{key === 'avgMinutes' ? minutes(summary?.[key]) : format(summary?.[key])}</strong>
        {key === 'completed' ? <small>Tỷ lệ hoàn thành {percent(summary?.completionRate)}</small>
          : <Comparison value={summary?.[key]} previous={prior?.[key]} duration={key === 'avgMinutes'} title={comparisonPeriod} />}
      </div>
    </article>)}</div>;
}

function groupTrend(rows, mode) {
  if (mode === 'day') return rows.map(row => ({ ...row, from: row.date, to: row.date }));
  const buckets = new Map();
  for (const row of rows) {
    const date = new Date(`${row.date}T00:00:00Z`);
    const key = mode === 'month' ? row.date.slice(0, 7) : shiftDay(row.date, -((date.getUTCDay() + 6) % 7));
    const bucket = buckets.get(key) || { date: key, from: row.date, to: row.date, visits: 0, completed: 0, booked: 0 };
    bucket.to = row.date;
    bucket.visits += row.visits;
    bucket.completed += row.completed;
    bucket.booked += row.booked;
    buckets.set(key, bucket);
  }
  return [...buckets.values()];
}

function VisitTrend({ rows }) {
  const [mode, setMode] = useState(rows.length > 62 ? 'week' : 'day');
  const [hover, setHover] = useState(null);
  const id = useId();
  const groups = useMemo(() => groupTrend(rows, mode), [rows, mode]);
  const left = 39, right = 530, top = 14, bottom = 155;
  const max = Math.max(1, ...groups.map(row => row.visits));
  const magnitude = 10 ** Math.floor(Math.log10(max / 4));
  const step = Math.max(1, Math.round(max / (4 * magnitude)) * magnitude);
  const ticks = Math.max(2, Math.ceil(max / step));
  const y = value => bottom - value * (bottom - top) / (step * ticks);
  const x = index => groups.length < 2 ? (left + right) / 2 : left + (right - left) * index / (groups.length - 1);
  const coords = groups.map((row, index) => `${x(index)},${y(row.visits)}`).join(' ');
  const dateLabelFor = row => mode === 'month' ? row.date.slice(0, 7).split('-').reverse().join('/') : shortDate(row.from);
  const labelIndices = new Set(Array.from({ length: Math.min(groups.length, 6) }, (_, index) =>
    Math.round(index * (groups.length - 1) / Math.max(1, Math.min(groups.length, 6) - 1))));
  const selected = groups[hover];
  return <section className="head-report-card head-report-trend">
    <header><h2>Xu hướng lượt khám</h2>
      <select aria-label="Nhóm xu hướng theo thời gian" value={mode} onChange={event => { setMode(event.target.value); setHover(null); }}>
        <option value="day">Theo ngày</option><option value="week">Theo tuần</option><option value="month">Theo tháng</option>
      </select></header>
    <svg viewBox="0 0 560 187" role="img" aria-label={`Biểu đồ lượt khám theo ${{ day: 'ngày', week: 'tuần', month: 'tháng' }[mode]}`}
      onPointerLeave={() => setHover(null)}>
      <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop stopColor="#80baff" stopOpacity=".65" />
        <stop offset="100%" stopColor="#dcecff" stopOpacity=".28" /></linearGradient></defs>
      {Array.from({ length: ticks + 1 }, (_, tick) => <g className="head-report-gridline" key={tick}>
        <line x1={left} x2={right} y1={y(tick * step)} y2={y(tick * step)} />
        <text x={left - 7} y={y(tick * step) + 4} textAnchor="end">{format(tick * step)}</text>
      </g>)}
      {groups.length > 1 && <polygon points={`${left},${bottom} ${coords} ${right},${bottom}`} fill={`url(#${id})`} />}
      <polyline points={coords} fill="none" stroke="#0769eb" strokeWidth="2.5" strokeLinejoin="round" />
      {groups.map((row, index) => <g key={row.date} onPointerEnter={() => setHover(index)}>
        {groups.length <= 32 || hover === index ? <circle cx={x(index)} cy={y(row.visits)} r="3.4" fill="#fff" stroke="#0769eb" strokeWidth="2" /> : null}
        <rect x={x(index) - Math.min(18, (right - left) / Math.max(2, groups.length * 2))} y={top}
          width={Math.min(36, (right - left) / Math.max(1, groups.length))} height={bottom - top} fill="transparent">
          <title>{dateLabel(row.from)}{row.to !== row.from ? ` – ${dateLabel(row.to)}` : ''} · {format(row.visits)} lượt khám</title>
        </rect>
        {labelIndices.has(index) && <text x={x(index)} y={bottom + 21} textAnchor="middle">{dateLabelFor(row)}</text>}
      </g>)}
    </svg>
    <p className="head-report-chart-note">{selected
      ? `${dateLabel(selected.from)}${selected.to !== selected.from ? ` – ${dateLabel(selected.to)}` : ''} · ${format(selected.visits)} lượt khám`
      : 'Theo ngày thực hiện lượt khám'}</p>
  </section>;
}

function VisitComposition({ counts, total }) {
  let start = 0;
  const fill = total ? visitKinds.map(kind => {
    const from = start;
    start += counts[kind.key] * 100 / total;
    return `${kind.color} ${from}% ${start}%`;
  }).join(',') : '#e8eef6 0% 100%';
  return <section className="head-report-card">
    <header><h2>Cơ cấu loại khám</h2></header>
    <div className="head-report-composition">
      <div className="head-report-ring" style={{ background: `conic-gradient(${fill})` }} aria-hidden="true">
        <span><strong>{format(total)}</strong><small>Lượt khám</small></span>
      </div>
      <ul>{visitKinds.map(kind => <li key={kind.key}>
        <span><i style={{ background: kind.color }} />{kind.name}</span>
        <b title={`${format(counts[kind.key])} lượt`}>{total ? percent(counts[kind.key] * 100 / total) : '0%'}</b>
      </li>)}</ul>
    </div>
  </section>;
}

function ReportBars({ rows, denominator }) {
  const max = Math.max(1, ...rows.map(row => row.count));
  return <ul className="head-report-bars">
    {rows.map(row => <li key={row.name} data-other={row.other || undefined}>
      <span>{row.name}</span>
      <span className="head-report-bar" aria-hidden="true"><i style={{ width: `${row.count * 100 / max}%` }} /></span>
      <strong>{format(row.count)}{denominator ? <small> ({percent(row.count * 100 / denominator)})</small> : null}</strong>
    </li>)}
  </ul>;
}

function DoctorPerformance({ rows }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return <section className="head-report-card">
    <header><h2>Hiệu suất khám của bác sĩ</h2>
      {rows.length > 0 && <button type="button" className="head-report-link" aria-expanded={expanded} aria-controls={id}
        onClick={() => setExpanded(value => !value)}>{expanded ? 'Thu gọn' : 'Xem chi tiết'}</button>}
    </header>
    {!rows.length ? <p className="head-report-empty">Chưa có lượt khám trong kỳ.</p> : <div className="head-report-table" id={id} role="region" aria-label="Hiệu suất khám của bác sĩ" tabIndex={0}>
      <table>
        <thead><tr><th scope="col">#</th><th scope="col">Bác sĩ</th><th scope="col">Tổng lượt khám</th>
          <th scope="col">Hoàn thành</th><th scope="col">Tỷ lệ</th><th scope="col">Thời gian TB</th>
          {expanded && <th scope="col">Lượt có thời lượng</th>}</tr></thead>
        <tbody>{(expanded ? rows : rows.slice(0, 5)).map((row, index) => <tr key={row.id}>
          <td>{index + 1}</td><th scope="row"><span className="head-report-doctor">
            <span className="head-report-avatar" aria-hidden="true">
              {row.name.trim().split(/\s+/).slice(-2).map(word => word[0]).join('').toLocaleUpperCase('vi')}
              {row.avatar && <img src={row.avatar} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true; }} />}
            </span><span>{row.name}{row.title && <small>{row.title}</small>}</span>
          </span></th>
          <td>{format(row.visits)}</td><td>{format(row.completed)}</td><td>{percent(row.completionRate)}</td>
          <td><span className="head-report-duration">{minutes(row.avgMinutes)}</span></td>
          {expanded && <td>{format(row.timedVisits)}</td>}
        </tr>)}</tbody>
      </table>
    </div>}
  </section>;
}

function DiagnosisDistribution({ data }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const named = data.rows.filter(row => !row.other);
  const preview = named.slice(0, 5);
  const other = data.recorded - preview.reduce((sum, row) => sum + row.count, 0);
  const rows = expanded ? data.rows : other ? [...preview, { name: 'Khác', count: other, other: true }] : preview;
  return <section className="head-report-card">
    <header><h2>Phân bố chẩn đoán thường gặp</h2>
      {named.length > 5 && <button type="button" className="head-report-link" aria-expanded={expanded} aria-controls={id}
        onClick={() => setExpanded(value => !value)}>{expanded ? 'Thu gọn' : 'Xem chi tiết'}</button>}
    </header>
    <div id={id}>{data.recorded ? <ReportBars rows={rows} denominator={data.recorded} />
      : <p className="head-report-empty">Chưa có chẩn đoán được ghi nhận trong các lượt đã hoàn thành.</p>}</div>
    {data.recorded > 0 && <p className="head-report-chart-note">Tỷ lệ trên {format(data.recorded)} lượt hoàn thành có chẩn đoán.</p>}
  </section>;
}

export default function DepartmentReport({ specialtyName, range, today, onRangeChange, api, Icon }) {
  const [snapshot, setSnapshot] = useState(null);
  const [issue, setIssue] = useState(null);
  const [revision, setRevision] = useState(0);
  const query = new URLSearchParams(range).toString();
  const key = `${query}&revision=${revision}`;
  const data = snapshot?.key === key ? snapshot.data : null;
  const error = issue?.key === key ? issue.message : '';
  const loading = !data && !error;
  useEffect(() => {
    let active = true;
    api(`/api/doctor/department/report?${query}`)
      .then(result => { if (active) setSnapshot({ key, data: result }); })
      .catch(cause => { if (active) setIssue({ key, message: cause.message }); });
    return () => { active = false; };
  }, [api, key, query]);
  const name = data?.specialtyName || specialtyName;
  return <section className="head-report" aria-labelledby="head-report-title" aria-busy={loading}>
    <header className="head-report-heading">
      <div className="head-page-heading"><span className="head-page-icon"><Icon name="reports" /></span>
        <div><h1 id="head-report-title">Báo cáo chuyên khoa{name ? ` ${name}` : ''}</h1>
          <p>Theo dõi hoạt động khám và hiệu suất của khoa trong kỳ.</p></div>
      </div>
      <div className="head-report-actions">
        <ReportPeriods range={range} today={today} onRangeChange={onRangeChange} Icon={Icon} />
        <button type="button" className="head-report-refresh" disabled={loading}
          aria-label="Làm mới báo cáo" title="Làm mới báo cáo" onClick={() => setRevision(value => value + 1)}>
          <Icon name="refresh" />
        </button>
        <button type="button" className="is-primary" disabled={!data} onClick={() => downloadDepartmentReport(data)}>
          <Icon name="download" />Xuất báo cáo CSV
        </button>
      </div>
    </header>
    <ReportMetrics data={data} Icon={Icon} />
    {loading && <p className="head-report-message" role="status">Đang tải báo cáo chuyên khoa…</p>}
    {error && <div className="head-report-message" role="alert"><p>{error}</p>
      <button type="button" onClick={() => setRevision(value => value + 1)}>Thử lại</button></div>}
    {data && <>
      <div className="head-report-charts">
        <VisitTrend key={query} rows={data.byDate} />
        <VisitComposition counts={data.visitTypes} total={data.summary.visits} />
        <section className="head-report-card"><header><h2>Lượt khám theo dịch vụ</h2></header>
          {data.summary.visits ? <ReportBars rows={serviceRows(data).filter(row => row.count > 0)} />
            : <p className="head-report-empty">Chưa có lượt khám trong kỳ.</p>}
        </section>
      </div>
      <div className="head-report-breakdowns">
        <DoctorPerformance key={query} rows={data.byDoctor} />
        <DiagnosisDistribution key={query} data={data.diagnoses} />
      </div>
      <details className="head-report-card head-report-method">
        <summary>Trạng thái lịch hẹn và cách tính chỉ số</summary>
        <dl>{appointmentStatuses.map(([status, label]) => <div key={status}><dt>{label}</dt><dd>{format(data.appointmentStatuses[status])}</dd></div>)}</dl>
        <p>Lịch hẹn được tính theo ngày tạo. Lượt khám gồm lượt trực tiếp và chuyển đến đã bắt đầu trong khoa. Với lượt hoàn thành thiếu mốc bắt đầu, báo cáo dùng ngày kết thúc.</p>
        <p>Bệnh nhân mới là hồ sơ có lượt khám đầu tiên tại khoa trong kỳ. Thời gian trung bình tính trên {format(data.summary.timedVisits)} lượt có đủ mốc bắt đầu và kết thúc.</p>
        <p>Kỳ đối chiếu {dateLabel(data.previous.from)} – {dateLabel(data.previous.to)}. Nhóm chẩn đoán ít gặp được gộp vào mục Khác.</p>
      </details>
    </>}
  </section>;
}
