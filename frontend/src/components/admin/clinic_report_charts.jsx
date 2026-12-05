import { useId, useState } from 'react';
import { formatDate, formatNumber, formatValue } from './clinic_report_data';

const palette = ['#2078e9', '#13a28f', '#8654db', '#e5a327', '#98a9bc', '#d76670'];
const width = 430, height = 180, left = 49, right = 14, top = 11, bottom = 25;
const plotWidth = width - left - right, plotHeight = height - top - bottom;
const shortDate = date => date.slice(8, 10) + '/' + date.slice(5, 7);
const compact = new Intl.NumberFormat('vi-VN', { notation: 'compact', maximumFractionDigits: 1 });

function ChartCard({ title, children }) {
  return <section className="report-panel report-chart"><h3>{title}</h3>{children}</section>;
}

export function ReportTrend({ title, rows, series }) {
  const [selected, setSelected] = useState(null);
  const gradient = useId();
  const hasData = series.some(item => rows.some(row => Number(row[item.key]) > 0));
  const maxValue = Math.max(0, ...series.flatMap(item => rows.map(row => Number(row[item.key]) || 0)));
  const roughStep = Math.max(1, maxValue / 4);
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = ([1, 2, 2.5, 5, 10].find(candidate => candidate * magnitude >= roughStep) || 10) * magnitude;
  const maximum = step * 4;
  const x = index => left + (rows.length <= 1 ? plotWidth / 2 : plotWidth * index / (rows.length - 1));
  const y = value => top + plotHeight * (1 - (Number(value) || 0) / maximum);
  const ticks = [...new Set(Array.from({ length: 5 }, (_, index) => Math.round(index * (rows.length - 1) / 4)))];
  const active = selected == null ? null : rows[selected];
  function move(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    const position = ((event.clientX - rect.left) / rect.width * width - left) / plotWidth;
    setSelected(Math.max(0, Math.min(rows.length - 1, Math.round(position * (rows.length - 1)))));
  }

  return <ChartCard title={title}>
    {!hasData ? <p className="report-chart-empty">Chưa có số liệu trong kỳ.</p> : <>
      <div className="report-trend"
        tabIndex={0} aria-label={title + '. Dùng phím mũi tên để xem số liệu từng ngày.'}
        onFocus={() => setSelected(current => current ?? rows.length - 1)} onBlur={() => setSelected(null)}
        onKeyDown={event => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            setSelected(current => Math.max(0, Math.min(rows.length - 1, (current ?? 0) + (event.key === 'ArrowLeft' ? -1 : 1))));
          }
        }}>
        <svg aria-hidden="true" viewBox={`0 0 ${width} ${height}`} onPointerMove={move} onPointerLeave={() => setSelected(null)}>
          <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox">
            <stop stopColor={palette[0]} stopOpacity=".19" /><stop offset="100%" stopColor={palette[0]} stopOpacity=".015" />
          </linearGradient></defs>
          {[0, 1, 2, 3, 4].map(index => <g key={index} transform={`translate(0 ${y(index * step)})`}>
            <line x1={left} x2={width - right} /><text x={left - 6} y="4" textAnchor="end">{maximum >= 10000 ? compact.format(index * step) : formatNumber(index * step)}</text>
          </g>)}
          {series.map((item, index) => {
            const path = rows.map((row, point) => (point ? 'L' : 'M') + x(point) + ',' + y(row[item.key])).join(' ');
            return <g key={item.key}>
              {index === 0 && <path fill={`url(#${gradient})`} d={path + ` L${x(rows.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} />}
              <path fill="none" stroke={palette[index]} strokeWidth="2" strokeLinejoin="round" d={path} />
              {rows.length <= 31 && rows.map((row, indexInSeries) => (
                <circle key={row.date} cx={x(indexInSeries)} cy={y(row[item.key])} r="2.3" fill="#fff" stroke={palette[index]} strokeWidth="1.3" />
              ))}
              {active && <circle cx={x(selected)} cy={y(active[item.key])} r="4" fill={palette[index]} stroke="#fff" strokeWidth="1.5" />}
            </g>;
          })}
          {ticks.map(index => <text key={index} x={x(index)} y={height - 7} textAnchor="middle">{shortDate(rows[index].date)}</text>)}
        </svg>
        {active && <div className="report-trend-point" role="status">
          <strong>{formatDate(active.date)}</strong>
          {series.map(item => <span key={item.key}>{item.label} · {formatValue(active[item.key] || 0, item.type)}</span>)}
        </div>}
      </div>
      <div className="report-chart-legend">{series.map((item, index) => <span key={item.key}><i style={{ '--series-color': palette[index] }} />{item.label}</span>)}</div>
    </>}
  </ChartCard>;
}

export function ReportDistribution({ title, label, rows }) {
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  let share = 0;
  const segments = rows.map((row, index) => {
    const start = share;
    share += total ? row.value / total * 100 : 0;
    return `${palette[index % palette.length]} ${start}% ${share}%`;
  });
  return <ChartCard title={title}>
    {!total ? <p className="report-chart-empty">Chưa có số liệu trong kỳ.</p> : <div className="report-distribution">
      <div className="report-donut" style={{ backgroundImage: `conic-gradient(${segments.join(', ')})` }}>
        <div><strong>{formatNumber(total)}</strong><span>{label}</span></div>
      </div>
      <ul>{rows.filter(row => row.value > 0).map(row => <li key={row.key}>
        <span><i style={{ '--series-color': palette[rows.indexOf(row) % palette.length] }} />{row.name}</span>
        <strong>{formatValue(row.value / total * 100, 'rate')} <small>({formatNumber(row.value)})</small></strong>
      </li>)}</ul>
    </div>}
  </ChartCard>;
}

export function ReportRanking({ title, rows, type = 'count' }) {
  const max = rows[0]?.value;
  return <ChartCard title={title}>
    {!rows.length ? <p className="report-chart-empty">Chưa có số liệu trong kỳ.</p> : <ul className="report-ranking">
      {rows.map(row => <li key={row.key}>
        <span title={row.name}>{row.name}</span>
        <span className="report-rank-track" aria-hidden="true"><span style={{ width: (row.value / max * 100) + '%' }} /></span>
        <strong>{formatValue(row.value, type)}</strong>
      </li>)}
    </ul>}
  </ChartCard>;
}
