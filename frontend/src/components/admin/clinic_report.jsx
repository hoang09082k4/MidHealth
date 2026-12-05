import { useEffect, useRef, useState } from 'react';
import { AdminIcon, AdminPageHeader } from './admin_ui';
import { ReportDistribution, ReportRanking, ReportTrend } from './clinic_report_charts';
import { clinicToday, compare, dayCount, formatDate, formatNumber, formatStamp, formatValue, reportSources, reportTabs, reportView, shiftDate } from './clinic_report_data';
import { downloadReport } from './clinic_report_export';
import './clinic_report.css';

const initialFilters = () => {
  const to = clinicToday();
  return { from: shiftDate(to, -29), to, dataSource: 'all', specialtyId: '', doctorId: '' };
};
const dateRange = (from, to) => formatDate(from) + ' – ' + formatDate(to);

function ReportRange({ filters, onApply }) {
  const panel = useRef(null);
  const [from, setFrom] = useState(filters.from);
  const [to, setTo] = useState(filters.to);
  const today = clinicToday();
  const length = dayCount(from, to);
  const invalid = !from || !to || to > today || length < 1 || length > 366;

  function apply(start, end) {
    onApply({ from: start, to: end });
    panel.current.open = false;
    panel.current.querySelector('summary').focus();
  }

  return <div className="report-range">
    <span>Khoảng thời gian</span>
    <details ref={panel} className="report-popover" onToggle={event => {
      if (event.currentTarget.open) { setFrom(filters.from); setTo(filters.to); }
    }} onKeyDown={event => {
      if (event.key === 'Escape') { panel.current.open = false; panel.current.querySelector('summary').focus(); }
    }}>
      <summary className="admin-button"><AdminIcon name="calendar" size={16} />{dateRange(filters.from, filters.to)}<AdminIcon name="chevron" size={15} /></summary>
      <form className="report-popover-body report-range-form" onSubmit={event => { event.preventDefault(); if (!invalid) apply(from, to); }}>
        <div className="report-presets">
          {[7, 30, 90].map(days => <button className="admin-button" key={days} type="button"
            onClick={() => apply(shiftDate(today, 1 - days), today)}>{days} ngày</button>)}
          <button className="admin-button" type="button" onClick={() => apply(today.slice(0, 7) + '-01', today)}>Tháng này</button>
        </div>
        <div className="report-form-fields">
          <label>Từ ngày<input type="date" value={from} max={today} onChange={event => setFrom(event.target.value)} /></label>
          <label>Đến ngày<input type="date" value={to} max={today} onChange={event => setTo(event.target.value)} /></label>
        </div>
        {invalid && <p className="report-filter-error" role="status">Chọn khoảng ngày hợp lệ, tối đa 366 ngày.</p>}
        <button className="admin-button admin-button-primary" type="submit" disabled={invalid}>Áp dụng</button>
      </form>
    </details>
  </div>;
}

function ReportFilters({ filters, isUsers, catalog, onApply }) {
  const panel = useRef(null);
  const [draft, setDraft] = useState(filters);
  const doctors = catalog.doctors.filter(doctor => !draft.specialtyId || doctor.specialty_id === draft.specialtyId);
  return <details ref={panel} className="report-popover report-extra" onToggle={event => {
    if (event.currentTarget.open) setDraft(filters);
  }} onKeyDown={event => {
    if (event.key === 'Escape') { panel.current.open = false; panel.current.querySelector('summary').focus(); }
  }}>
    <summary className="admin-button"><AdminIcon name="settings" size={15} />Bộ lọc</summary>
    <form className="report-popover-body" onSubmit={event => {
      event.preventDefault();
      onApply({ dataSource: draft.dataSource, specialtyId: draft.specialtyId, doctorId: draft.doctorId });
      panel.current.open = false;
      panel.current.querySelector('summary').focus();
    }}>
      <label>Nguồn dữ liệu<select aria-label="Nguồn dữ liệu" value={draft.dataSource} onChange={event => setDraft({ ...draft, dataSource: event.target.value })}>
        {Object.entries(reportSources).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      {!isUsers && <>
        <label>Chuyên khoa<select aria-label="Chuyên khoa" value={draft.specialtyId} onChange={event => setDraft({ ...draft, specialtyId: event.target.value, doctorId: '' })}>
          <option value="">Tất cả chuyên khoa</option>
          {catalog.specialties.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>Bác sĩ<select aria-label="Bác sĩ" value={draft.doctorId} onChange={event => setDraft({ ...draft, doctorId: event.target.value })}>
          <option value="">Tất cả bác sĩ</option>
          {doctors.map(item => <option key={item.id} value={item.id}>{item.full_name}</option>)}
        </select></label>
      </>}
      <div className="report-popover-actions">
        <button className="admin-button" type="button" onClick={() => setDraft({ ...draft, dataSource: 'all', specialtyId: '', doctorId: '' })}>Đặt lại</button>
        <button className="admin-button admin-button-primary" type="submit">Áp dụng</button>
      </div>
    </form>
  </details>;
}

function ReportMetrics({ metrics }) {
  return <div className="report-metrics">
    {metrics.map(({ key, label, icon, type, value, previous, hint }, index) => {
      const delta = compare(value, previous, type);
      return <article className={'report-metric tone-' + index} key={key} title={hint}>
        <span className="report-metric-icon"><AdminIcon name={icon} size={21} /></span>
        <div><span>{label}</span><strong>{formatValue(value, type)}</strong></div>
        <div className="report-metric-compare">
          {delta != null && <span className={'report-delta ' + (delta > 0 ? 'is-up' : delta < 0 ? 'is-down' : '')}>
            {type === 'rate' ? (delta > 0 ? '+' : '') + formatNumber(delta) + ' điểm %' : formatValue(delta, 'change')}
          </span>}
          {previous != null && <small>Kỳ trước {formatValue(previous, type)}</small>}
        </div>
      </article>;
    })}
  </div>;
}

function sortedRows(rows, sort) {
  if (!sort) return rows;
  return [...rows].sort((a, b) => {
    const left = a[sort.key], right = b[sort.key];
    if (left == null || right == null) return left == null ? (right == null ? 0 : 1) : -1;
    const order = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right), 'vi', { numeric: true });
    return order * sort.direction;
  });
}

function ReportTable({ detail, columns, rows, hidden, sort, onSettings }) {
  const [page, setPage] = useState(1);
  const size = 12;
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const currentPage = Math.min(pages, page);
  const start = (currentPage - 1) * size;
  const visible = rows.slice(start, start + size);
  function toggleSort(key) {
    onSettings({ sort: { key, direction: sort?.key === key ? -sort.direction : 1 } });
    setPage(1);
  }
  function renderRows(items) {
    return items.map((row, index) => <tr key={row.key || row.date || row.name + '-' + index}>
      {columns.map(column => <td key={column.key} className={column.type === 'text' || column.type === 'date' ? undefined : 'is-number'}>
        {formatValue(row[column.key], column.type)}
      </td>)}
    </tr>);
  }

  return <section className="report-panel report-table-panel" aria-label={detail.title}>
    <header><h3>{detail.title}</h3><details className="report-popover report-column-menu">
      <summary className="admin-button"><AdminIcon name="settings" size={15} />Tùy chỉnh cột</summary>
      <div className="report-popover-body">
        {detail.columns.slice(1).map(column => <label key={column.key}>
          <input type="checkbox" checked={!hidden.includes(column.key)} onChange={event => {
            const next = event.target.checked ? hidden.filter(key => key !== column.key) : [...hidden, column.key];
            onSettings({ hidden: next, sort: next.includes(sort?.key) ? null : sort });
          }} />{column.label}
        </label>)}
      </div>
    </details></header>
    {rows.length ? <div className="report-table-scroll">
      <table>
        <thead><tr>{columns.map(column => <th key={column.key} scope="col"
          className={column.type === 'text' || column.type === 'date' ? undefined : 'is-number'}
          aria-sort={sort?.key === column.key ? (sort.direction === 1 ? 'ascending' : 'descending') : undefined}>
          <button type="button" onClick={() => toggleSort(column.key)}>{column.label}
            <AdminIcon name={sort?.key === column.key ? (sort.direction === 1 ? 'arrowUp' : 'arrowDown') : 'chevron'} size={13} />
          </button>
        </th>)}</tr></thead>
        <tbody className="report-screen-rows">{renderRows(visible)}</tbody>
        {pages > 1 && <tbody className="report-print-rows">{renderRows(rows)}</tbody>}
        {detail.total && <tfoot>{renderRows([detail.total])}</tfoot>}
      </table>
    </div> : <p className="report-table-empty">Chưa có dữ liệu phù hợp với kỳ báo cáo.</p>}
    {(pages > 1 || detail.note) && <footer>
      {detail.note && <small>{detail.note}</small>}
      {pages > 1 && <nav aria-label="Phân trang báo cáo">
        <button type="button" className="admin-button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Trước</button>
        <span>{formatNumber(currentPage)} / {formatNumber(pages)}</span>
        <button type="button" className="admin-button" disabled={currentPage === pages} onClick={() => setPage(currentPage + 1)}>Sau</button>
      </nav>}
    </footer>}
  </section>;
}

export default function ClinicReport({ request, revision }) {
  const requestRef = useRef(request);
  requestRef.current = request;
  const [tab, setTab] = useState('users');
  const [filters, setFilters] = useState(initialFilters);
  const [catalog, setCatalog] = useState({ doctors: [], specialties: [] });
  const [tables, setTables] = useState({});
  const [tableSettings, setTableSettings] = useState({});
  const [response, setResponse] = useState(null);
  const [retry, setRetry] = useState(0);
  const periodSize = dayCount(filters.from, filters.to);
  const previousFrom = shiftDate(filters.from, -periodSize);
  const previousTo = shiftDate(filters.from, -1);
  const group = tab === 'users' || tab === 'payments' ? tab : 'clinic';
  const query = new URLSearchParams({ from: filters.from, to: filters.to, dataSource: filters.dataSource });
  const hasClinicFilters = group !== 'users';
  if (hasClinicFilters && filters.specialtyId) query.set('specialtyId', filters.specialtyId);
  if (hasClinicFilters && filters.doctorId) query.set('doctorId', filters.doctorId);
  const queryString = query.toString();
  const key = [group, queryString, retry, revision].join(':');

  useEffect(() => {
    const controller = new AbortController();
    requestRef.current('/api/admin/clinic/catalog', { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setCatalog({ doctors: result.doctors || [], specialties: result.specialties || [] });
    }).catch(() => {});
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const run = async () => {
      if (group !== 'clinic') return requestRef.current('/api/admin/reports/details?view=' + group + '&' + queryString, options);
      const previousQuery = new URLSearchParams(queryString);
      previousQuery.set('from', previousFrom);
      previousQuery.set('to', previousTo);
      const [current, previous] = await Promise.all([
        requestRef.current('/api/reports/clinic?' + queryString, options),
        requestRef.current('/api/reports/clinic?' + previousQuery, options).catch(() => null),
      ]);
      return { current, previous, generatedAt: new Date().toISOString() };
    };
    run().then(data => {
      if (!controller.signal.aborted) setResponse({ key, data });
    }).catch(error => {
      if (!controller.signal.aborted) setResponse({ key, error: error.message || 'Không thể tải số liệu.' });
    });
    return () => controller.abort();
  }, [group, key, queryString, previousFrom, previousTo]);

  const result = response?.key === key ? response : null;
  const report = result?.data ? reportView(tab, result.data.current, result.data.previous) : null;
  const detail = report?.tables.find(table => table.key === tables[tab]) || report?.tables[0];
  const tableKey = tab + ':' + detail?.key;
  const settings = tableSettings[tableKey] || { hidden: [], sort: null };
  const columns = detail?.columns.filter(column => !settings.hidden.includes(column.key)) || [];
  const rows = detail ? sortedRows(detail.rows, settings.sort) : [];
  const summary = [
    reportSources[filters.dataSource],
    hasClinicFilters && catalog.specialties.find(item => item.id === filters.specialtyId)?.name,
    hasClinicFilters && catalog.doctors.find(item => item.id === filters.doctorId)?.full_name,
  ].filter(Boolean).join(' · ');
  const tabLabel = reportTabs.find(([value]) => value === tab)[1];
  const update = patch => setFilters(current => ({ ...current, ...patch }));

  function exportTable(format) {
    if (!detail) return;
    const units = { rate: ' (%)', change: ' (%)', minutes: ' (phút)', money: ' (₫)' };
    const tableValues = [detail.total].filter(Boolean);
    const cells = row => columns.map(column => {
      const value = row[column.key];
      if (value == null) return '';
      if (column.type === 'date') return formatDate(value);
      return Number.isFinite(value) ? Math.round(value * 100) / 100 : value;
    });
    downloadReport([
      ['MidHealth', tabLabel], ['Kỳ báo cáo', dateRange(filters.from, filters.to)], ['Nguồn dữ liệu', summary],
      ['Kỳ đối chiếu', result.data.previous ? dateRange(previousFrom, previousTo) : ''], [],
      ['Chỉ số', 'Kỳ báo cáo', 'Kỳ trước'],
      ...report.metrics.map(metric => [metric.label + (units[metric.type] || ''), metric.value ?? '', metric.previous ?? '']),
      [], [detail.title], columns.map(column => column.label + (units[column.type] || '')),
      ...rows.map(cells), ...tableValues.map(cells), ...(detail.note ? [[], [detail.note]] : []),
    ], 'midhealth-bao-cao-' + tab + '-' + filters.from + '-' + filters.to, format);
  }

  return <section className="clinic-analytics" aria-labelledby="clinic-report-title">
    <AdminPageHeader titleId="clinic-report-title" className="report-title"
      title={<><span className="report-title-icon"><AdminIcon name="chart" size={24} /></span>Báo cáo</>}
      description="Theo dõi người dùng, lịch khám, hoạt động chuyên môn và thanh toán của phòng khám." />
    <p className="report-print-heading">{tabLabel} · {dateRange(filters.from, filters.to)} · {summary}</p>

    <div className="report-toolbar">
      <ReportRange filters={filters} onApply={update} />
      <label className="report-detail-select">Bảng chi tiết<select aria-label="Bảng chi tiết" value={detail?.key || ''} disabled={!detail}
        onChange={event => setTables(current => ({ ...current, [tab]: event.target.value }))}>
        {!detail && <option value="">Chọn bảng</option>}
        {report?.tables.map(table => <option key={table.key} value={table.key}>{table.title}</option>)}
      </select></label>
      <ReportFilters filters={filters} isUsers={group === 'users'} catalog={catalog} onApply={update} />
      <div className="report-exports">
        <button type="button" className="admin-button admin-button-primary" disabled={!detail} onClick={() => exportTable('xlsx')}>
          <AdminIcon name="download" size={16} />Xuất Excel
        </button>
        <button type="button" className="admin-button" disabled={!detail} onClick={() => window.print()}>
          <AdminIcon name="file" size={16} />In / PDF
        </button>
        <button type="button" className="admin-button" disabled={!detail} onClick={() => exportTable('csv')}>CSV</button>
      </div>
    </div>
    <nav className="report-tabs" aria-label="Nhóm báo cáo">
      {reportTabs.map(([value, label, icon]) => <button type="button" key={value} aria-current={tab === value ? 'page' : undefined}
        onClick={() => setTab(value)}><AdminIcon name={icon} size={18} />{label}</button>)}
    </nav>
    {!result && <p className="report-state report-panel" role="status">Đang tổng hợp dữ liệu báo cáo…</p>}
    {result?.error && <div className="report-state report-panel" role="alert">
      <strong>Không tải được báo cáo</strong><span>{result.error}</span>
      <button className="admin-button" type="button" onClick={() => setRetry(value => value + 1)}>Thử lại</button>
    </div>}
    {report && <>
      <ReportMetrics metrics={report.metrics} />
      <div className="report-charts">
        <ReportTrend key={key + tab} {...report.trend} />
        <ReportDistribution {...report.distribution} />
        <ReportRanking {...report.ranking} />
      </div>
      <ReportTable key={key + tableKey} detail={detail} columns={columns} rows={rows} hidden={settings.hidden} sort={settings.sort}
        onSettings={patch => setTableSettings(current => ({ ...current, [tableKey]: { ...settings, ...patch } }))} />
      <footer className="report-meta">
        <span>{summary}</span>
        <span>{result.data.previous ? 'Kỳ đối chiếu ' + dateRange(previousFrom, previousTo) : 'Chưa tải được kỳ đối chiếu'}</span>
        <span>Cập nhật {formatStamp(result.data.generatedAt)}</span>
      </footer>
    </>}
  </section>;
}
