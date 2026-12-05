import { useEffect, useRef, useState } from 'react';
import { appointmentTime, StaffDayMetrics, StaffDayPanel } from './staff_overview';
import StaffPatientDetail, { genderLabel, patientCode, ProfileBadge } from './staff_patient_detail';
import StaffPatientEditor from './staff_patient_editor';
import { staffPageNumbers } from './staff_visit';

const directoryPath = '/api/staff/patients';
const count = new Intl.NumberFormat('vi-VN');
const compactQuery = '(max-width: 1160px)';
const summaryCards = [
  ['total', 'Tổng bệnh nhân', 'reception', 'blue', 'Số hồ sơ bệnh nhân trong hệ thống'],
  ['newThisMonth', 'Mới trong tháng', 'user-plus', 'amber', 'Hồ sơ được tạo trong tháng này'],
  ['incomplete', 'Cần cập nhật', 'alert', 'red', 'Hồ sơ thiếu họ tên hoặc số điện thoại'],
  ['today', 'Có lịch hẹn hôm nay', 'appointments', 'green', 'Số bệnh nhân có lịch hẹn hôm nay'],
];

export default function StaffPatientDirectory({ today, entry, request, formatDate, onAppointments, onBook, Icon }) {
  const [filters, setFilters] = useState({ query: entry.query || '', gender: 'all', state: 'all', created: 'all', page: 1, size: 10 });
  const [selected, setSelected] = useState(entry.id || null);
  const [compact, setCompact] = useState(() => window.matchMedia(compactQuery).matches);
  const [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState(null);
  const [summary, setSummary] = useState(null);
  const [editor, setEditor] = useState(null);
  const [message, setMessage] = useState('');
  const trigger = useRef(null);
  const searchParams = new URLSearchParams(filters).toString();
  const listKey = `${revision}:${searchParams}`;

  useEffect(() => {
    const media = window.matchMedia(compactQuery);
    const resize = () => setCompact(media.matches);
    media.addEventListener('change', resize);
    return () => media.removeEventListener('change', resize);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      request(`${directoryPath}/directory?${searchParams}`, { signal: controller.signal }).then(
        data => { if (!controller.signal.aborted) setSnapshot({ key: listKey, data }); },
        error => { if (!controller.signal.aborted) setSnapshot({ key: listKey, error: error.message }); },
      );
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [listKey, request, searchParams]);

  useEffect(() => {
    const controller = new AbortController();
    request(`${directoryPath}/summary`, { signal: controller.signal }).then(
      data => { if (!controller.signal.aborted) setSummary({ data }); },
      error => { if (!controller.signal.aborted) setSummary({ error: error.message }); },
    );
    return () => controller.abort();
  }, [request, revision]);

  const current = snapshot?.key === listKey ? snapshot : null;
  const metrics = summaryCards.map(([key, label, icon, tone, description]) => [key, label, summary?.data ? count.format(summary.data[key]) : null, icon, tone, description]);
  const rows = current?.data?.rows || [];
  const total = current?.data?.total || 0;
  const pages = Math.max(1, Math.ceil(total / filters.size));
  const detailId = selected ?? (!compact ? rows[0]?.id : null);
  const offset = (filters.page - 1) * filters.size;

  function refresh() {
    if (detailId) setSelected(detailId);
    setRevision(value => value + 1);
  }

  function changeFilter(name, value) {
    setFilters(currentFilters => ({ ...currentFilters, [name]: value, page: name === 'page' ? value : 1 }));
    setSelected(null);
    setMessage('');
  }

  function open(id, event) {
    trigger.current = event.currentTarget;
    setSelected(id);
  }

  function close() {
    setSelected('');
    window.requestAnimationFrame(() => trigger.current?.isConnected && trigger.current.focus({ preventScroll: true }));
  }

  function save(profile, updated) {
    setEditor(null);
    if (!updated) setFilters({ query: '', gender: 'all', state: 'all', created: 'all', page: 1, size: filters.size });
    setSelected(profile.id);
    setRevision(value => value + 1);
    setMessage(updated ? 'Đã cập nhật hồ sơ bệnh nhân.' : 'Đã tạo hồ sơ bệnh nhân. Có thể đăng ký khám tại quầy từ hồ sơ này.');
  }

  return <section className="staff-day staff-records" aria-labelledby="staff-record-title">
    <header className="staff-page-heading staff-day-heading">
      <div><h1 id="staff-record-title">Hồ sơ bệnh nhân</h1><p>Tra cứu và cập nhật thông tin hành chính của bệnh nhân.</p></div>
      <button className="staff-button staff-button-secondary staff-day-refresh" type="button" onClick={refresh}><Icon name="refresh" size={17} />Làm mới</button>
    </header>
    <StaffDayMetrics label="Tổng hợp hồ sơ bệnh nhân" items={metrics} loading={!summary} Icon={Icon} />
    {message && <p className="staff-record-message" role="status">{message}</p>}
    {summary?.error && <p className="staff-record-save-error" role="alert">{summary.error}</p>}
    <div className="staff-record-filters" role="group" aria-label="Bộ lọc hồ sơ">
      <label className="staff-record-filter staff-record-search"><Icon name="search" size={18} /><input type="search" maxLength={80} aria-label="Tìm bệnh nhân"
        placeholder="Tìm mã BN, họ tên, số điện thoại…" value={filters.query} onChange={event => changeFilter('query', event.target.value)} /></label>
      <label className="staff-record-filter"><Icon name="patients" size={18} /><span>Giới tính</span><select aria-label="Giới tính" value={filters.gender} onChange={event => changeFilter('gender', event.target.value)}>
        <option value="all">Tất cả</option>{Object.entries(genderLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="staff-record-filter"><Icon name="folder" size={18} /><span>Trạng thái hồ sơ</span><select aria-label="Trạng thái hồ sơ" value={filters.state} onChange={event => changeFilter('state', event.target.value)}>
        <option value="all">Tất cả</option><option value="complete">Đầy đủ</option><option value="incomplete">Thiếu thông tin</option><option value="today">Có lịch hẹn hôm nay</option></select></label>
      <label className="staff-record-filter"><Icon name="appointments" size={18} /><span>Ngày tạo</span><select aria-label="Ngày tạo" value={filters.created} onChange={event => changeFilter('created', event.target.value)}>
        <option value="all">Tất cả thời gian</option><option value="today">Hôm nay</option><option value="month">Tháng này</option></select></label>
      <button className="staff-button staff-button-primary staff-record-add" type="button" onClick={() => setEditor({})}><Icon name="user-plus" size={17} />Thêm bệnh nhân</button>
    </div>
    <div className={`staff-record-layout${detailId && !compact ? ' has-detail' : ''}`}>
      <StaffDayPanel id="staff-record-list-title" label={<>Danh sách hồ sơ bệnh nhân{current?.data && <span className="staff-record-count">({count.format(total)})</span>}</>} icon="reception" Icon={Icon}>
        <div className="staff-record-list" aria-busy={!current}>
          {!current && <p className="staff-day-empty" role="status">Đang tải hồ sơ…</p>}
          {current?.error && <div role="alert" className="staff-record-detail-error">{current.error} <button className="staff-link-button" type="button" onClick={refresh}>Thử lại</button></div>}
          {current?.data && !rows.length && <p className="staff-day-empty" role="status">Không tìm thấy hồ sơ phù hợp.</p>}
          {rows.length > 0 && <div className="staff-table-scroll"><table className="staff-day-table staff-record-table">
            <thead><tr><th scope="col">Mã BN</th><th scope="col">Họ tên</th><th scope="col">Ngày sinh</th><th scope="col" className="staff-record-extra">Giới tính</th>
              <th scope="col" className="staff-record-extra">SĐT</th><th scope="col" className="staff-record-extra">Lịch hẹn gần nhất</th><th scope="col">Trạng thái</th></tr></thead>
            <tbody>{rows.map(row => <tr key={row.id} className={detailId === row.id ? 'is-selected' : ''}>
              <th scope="row"><button className="staff-link-button staff-day-code" type="button" onClick={event => open(row.id, event)}>{patientCode(row.id)}</button></th>
              <td><strong>{row.full_name || 'Chưa cập nhật'}</strong></td><td className="staff-record-date">{formatDate(row.date_of_birth)}</td>
              <td className="staff-record-extra">{genderLabel[row.gender] || '—'}</td><td className="staff-record-extra staff-record-date">{row.phone || '—'}</td>
              <td className="staff-record-extra staff-record-date">{row.latest?.code ? <button type="button" className="staff-link-button staff-record-visit" onClick={() => onAppointments(row.latest)}
                aria-label={`Xem lịch hẹn ${row.latest.code} của ${row.full_name}`}>{formatDate(row.latest.appointment_date)}<small>{appointmentTime(row.latest)}</small></button>
                : row.latest ? `${formatDate(row.latest.appointment_date)} · ${appointmentTime(row.latest)}` : '—'}</td>
              <td><ProfileBadge profile={row} /></td>
            </tr>)}</tbody>
          </table></div>}
        </div>
        {current?.data && <div className="staff-appt-pagination staff-record-pagination">
          <span role="status">Hiển thị {rows.length ? count.format(offset + 1) : '0'} – {rows.length ? count.format(offset + rows.length) : '0'} trên {count.format(total)}</span>
          <label><span>Số dòng</span><select aria-label="Số hồ sơ mỗi trang" value={filters.size} onChange={event => changeFilter('size', Number(event.target.value))}>
            {[10, 20, 50].map(size => <option key={size} value={size}>{size} / trang</option>)}</select></label>
          <nav aria-label="Phân trang hồ sơ"><button type="button" aria-label="Trang trước" disabled={filters.page === 1} onClick={() => changeFilter('page', filters.page - 1)}><Icon name="previous" size={15} /></button>
            {staffPageNumbers(filters.page, pages).map(item => typeof item === 'number' ? <button type="button" key={item} aria-label={`Trang ${item}`}
              aria-current={filters.page === item ? 'page' : undefined} onClick={() => changeFilter('page', item)}>{count.format(item)}</button> : <span key={item}>…</span>)}
            <button type="button" aria-label="Trang sau" disabled={filters.page >= pages} onClick={() => changeFilter('page', filters.page + 1)}><Icon name="next" size={15} /></button></nav>
        </div>}
      </StaffDayPanel>
      {detailId && <StaffPatientDetail key={detailId} id={detailId} compact={compact} today={today} revision={revision} request={request} formatDate={formatDate}
        onClose={close} onEdit={profile => setEditor({ profile })} onAppointments={onAppointments} onBook={onBook} Icon={Icon} />}
    </div>
    {editor && <StaffPatientEditor patient={editor.profile} request={request} today={today} onSave={save} onClose={() => setEditor(null)} Icon={Icon} />}
  </section>;
}
