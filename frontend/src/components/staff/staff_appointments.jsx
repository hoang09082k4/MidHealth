import { useEffect, useRef, useState } from 'react';
import { downloadCsv } from '../../lib/download_csv';
import { appointmentOrder, appointmentTime, awaitsReception, StaffAppointmentTime, StaffDayMetrics } from './staff_overview';
import StaffAppointmentDetails from './staff_appointment_details';
import { staffPageNumbers, staffPatientName, staffPaymentStatus, staffServiceLabel } from './staff_visit';

const compactQuery = '(max-width: 1310px)';
const states = {
  pending: ['Chờ xác nhận', 'amber'], confirmed: ['Đã xác nhận', 'green'], checked_in: ['Đã tiếp nhận', 'blue'],
  completed: ['Đã khám', 'green'], cancelled: ['Đã hủy', 'red'], no_show: ['Không đến', 'neutral'],
};
const tabs = ['all', 'pending', 'confirmed', 'checked_in', 'cancelled'];
const normalized = value => String(value || '').trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
const statusKey = row => row.checked_in_at && ['pending', 'confirmed', 'completed'].includes(row.status) ? 'checked_in' : row.status;
export const statusBadge = row => states[row.status === 'completed' ? 'completed' : statusKey(row)] || ['Chưa cập nhật', 'neutral'];
const digits = value => String(value || '').replace(/\D/g, '').replace(/^84(?=\d{9}$)/, '0');

function paymentBadge(row) {
  const { key, label, tone } = staffPaymentStatus(row);
  return [label, key === 'unpaid' ? 'neutral' : tone];
}

function matchesStatus(row, status) {
  if (status === 'all') return true;
  if (status === 'waiting') return awaitsReception(row);
  if (status === 'completed') return row.status === 'completed';
  return statusKey(row) === status;
}

function Badge({ value }) {
  return <span className={`staff-day-badge tone-${value[1]}`}><i />{value[0]}</span>;
}

export default function StaffAppointments({ today, date, rows, loading, error, entry, request, onDateChange,
  onRefresh, onPatient, onReception, formatDate, Icon }) {
  const [status, setStatus] = useState(entry.status);
  const [doctor, setDoctor] = useState('');
  const [keyword, setKeyword] = useState('');
  const [size, setSize] = useState(12);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState(entry.id);
  const [focusTo, setFocusTo] = useState('detail');
  const [feedback, setFeedback] = useState('');
  const [compact, setCompact] = useState(() => window.matchMedia(compactQuery).matches);
  const trigger = useRef(null);
  const search = useRef(null);

  useEffect(() => {
    const media = window.matchMedia(compactQuery);
    const change = () => setCompact(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);

  const day = rows || [];
  const doctors = [...new Map(day.filter(row => row.doctor_id && row.doctors?.full_name).map(row => [row.doctor_id, row.doctors.full_name]))]
    .sort((left, right) => left[1].localeCompare(right[1], 'vi'));
  const counters = day.reduce((counts, row) => {
    const key = statusKey(row);
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, { all: day.length });
  const term = normalized(keyword);
  const number = /^[+\d\s().-]+$/.test(term) ? digits(term) : '';
  const filtered = day.filter(row => (!doctor || row.doctor_id === doctor) && matchesStatus(row, status) && (!term
    || [row.code, row.patient_code, staffPatientName(row), row.patient_name, row.doctors?.full_name].some(value => normalized(value).includes(term))
    || (number && [row.patient_phone, row.patient?.phone].some(value => digits(value).includes(number)))))
    .sort((left, right) => appointmentOrder(left).localeCompare(appointmentOrder(right)) || String(left.code).localeCompare(String(right.code)));
  const pageCount = Math.max(1, Math.ceil(filtered.length / size));
  const currentPage = Math.min(page, pageCount);
  const offset = (currentPage - 1) * size;
  const visible = filtered.slice(offset, offset + size);
  const selected = day.find(row => row.id === selectedId);
  const metrics = [
    ['all', date === today ? 'Tổng lịch hẹn hôm nay' : 'Tổng lịch hẹn trong ngày', 'appointments', 'blue', 'Tổng số lịch trong ngày'],
    ['pending', 'Chờ xác nhận', 'reception', 'amber', 'Lịch hẹn cần xác nhận'],
    ['confirmed', 'Đã xác nhận', 'check', 'green', 'Lịch hẹn đã xác nhận'],
    ['checked_in', 'Đã tiếp nhận', 'user-plus', 'blue', 'Lịch đã vào hàng đợi khám'],
  ].map(([key, label, icon, tone, description]) => [key, label, rows ? counters[key] || 0 : null, icon, tone, description]);

  function changeStatus(value) { setStatus(value); setPage(1); }
  function changeDate(value) {
    if (!value || value === date) return;
    setPage(1); setDoctor(''); setSelectedId(''); setFeedback(''); onDateChange(value);
  }
  function open(row, target, event) {
    trigger.current = event.currentTarget;
    setFocusTo(target);
    setSelectedId(row.id);
  }
  function close() {
    setSelectedId(''); setFocusTo('detail');
    window.requestAnimationFrame(() => (trigger.current?.isConnected ? trigger.current : search.current)?.focus({ preventScroll: true }));
  }
  function changed(message, targetDate) {
    setFeedback(message);
    if (targetDate && targetDate !== date) {
      onDateChange(targetDate); setDoctor(''); setStatus('all'); setKeyword(''); setPage(1);
    }
    onRefresh();
  }
  function exportList() {
    downloadCsv(`lich-hen-${date}.csv`, [
      ['Mã lịch hẹn', 'Ngày khám', 'Giờ hẹn', 'Bệnh nhân', 'Bác sĩ', 'Dịch vụ', 'Trạng thái', 'Thanh toán'],
      ...filtered.map(row => [row.code, formatDate(row.appointment_date), appointmentTime(row), staffPatientName(row),
        row.doctors?.full_name, staffServiceLabel(row), statusBadge(row)[0], paymentBadge(row)[0]]),
    ]);
  }

  return <section className="staff-day staff-appt" aria-labelledby="staff-appt-heading">
    <header className="staff-page-heading staff-day-heading"><div><h1 id="staff-appt-heading">Lịch hẹn</h1>
      <p>Theo dõi lịch hẹn, xác nhận, đổi lịch và hỗ trợ bệnh nhân trong ngày.</p></div>
      <div className="staff-day-controls"><label className="staff-day-picker"><Icon name="appointments" size={17} /><span>{date === today ? 'Hôm nay, ' : ''}{formatDate(date)}</span><Icon name="chevron" size={15} />
        <input type="date" value={date} aria-label="Ngày xem lịch hẹn" onChange={event => changeDate(event.target.value)} /></label></div>
    </header>
    <StaffDayMetrics label="Thống kê lịch hẹn" items={metrics} loading={loading} Icon={Icon} />
    {feedback && <p className="staff-appt-feedback" role="status">{feedback}</p>}
    {error && <div className="staff-error-state" role="alert"><span>{error}</span><button className="staff-link-button" type="button" onClick={onRefresh}>Thử lại</button></div>}
    <div className={`staff-appt-layout${selected && !compact ? ' has-detail' : ''}`}>
      <div className="staff-appt-main" aria-busy={loading}>
        <nav className="staff-appt-tabs" aria-label="Nhóm trạng thái lịch hẹn">
          {tabs.map(key => <button type="button" key={key} aria-pressed={status === key} onClick={() => changeStatus(key)}>
            {key === 'all' ? 'Tất cả' : states[key][0]} <span>({rows ? counters[key] || 0 : '—'})</span></button>)}
        </nav>
        <div className="staff-appt-filters" role="group" aria-label="Bộ lọc lịch hẹn">
          <label className="staff-appt-search"><Icon name="search" size={17} /><input type="search" ref={search} value={keyword} aria-label="Tìm theo mã lịch, tên bệnh nhân, số điện thoại"
            placeholder="Tìm mã lịch, tên bệnh nhân, số điện thoại…" onChange={event => { setKeyword(event.target.value); setPage(1); }} /></label>
          <label className="staff-appt-select"><Icon name="user-plus" size={16} /><select aria-label="Lọc theo bác sĩ" value={doctor} onChange={event => { setDoctor(event.target.value); setPage(1); }}>
            <option value="">Tất cả bác sĩ</option>{doctors.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>
          <label className="staff-appt-select"><Icon name="layers" size={16} /><select aria-label="Lọc theo trạng thái" value={status} onChange={event => changeStatus(event.target.value)}>
            <option value="all">Tất cả trạng thái</option>{Object.entries(states).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
            <option value="waiting">Chờ tiếp nhận</option>
          </select></label>
          <button type="button" className="staff-button staff-button-secondary staff-appt-export" disabled={loading || !filtered.length} onClick={exportList}><Icon name="download" size={16} />Xuất danh sách</button>
        </div>
        <div className="staff-table-scroll staff-appt-table-wrap"><table className="staff-day-table staff-appt-table">
          <thead><tr><th scope="col" className="staff-appt-desktop-cell">#</th><th scope="col">Mã lịch</th><th scope="col">Bệnh nhân</th><th scope="col">Giờ hẹn</th><th scope="col" className="staff-appt-desktop-cell">Bác sĩ</th>
            <th scope="col" className="staff-appt-desktop-cell">Dịch vụ</th><th scope="col">Trạng thái</th><th scope="col" className="staff-appt-desktop-cell">Thanh toán</th><th scope="col">Thao tác</th></tr></thead>
          <tbody>{visible.map((row, index) => <tr key={row.id} className={selectedId === row.id ? 'is-selected' : ''}>
            <td className="staff-appt-desktop-cell">{offset + index + 1}</td><th scope="row"><button type="button" className="staff-link-button staff-day-code" onClick={event => open(row, 'detail', event)}>{row.code}</button></th>
            <td>{staffPatientName(row)}</td><td><StaffAppointmentTime row={row} Icon={Icon} /></td><td className="staff-appt-desktop-cell">{row.doctors?.full_name || '—'}</td><td className="staff-appt-desktop-cell">{staffServiceLabel(row)}</td>
            <td><Badge value={statusBadge(row)} /></td><td className="staff-appt-desktop-cell"><Badge value={paymentBadge(row)} /></td><td><div className="staff-appt-row-actions">
              <button className="staff-appt-icon-button" type="button" aria-label={`Xem lịch ${row.code}`} onClick={event => open(row, 'detail', event)}><Icon name="eye" size={16} /></button>
              <button className="staff-appt-icon-button" type="button" aria-label={`Thao tác lịch ${row.code}`} onClick={event => open(row, 'actions', event)}><Icon name="more" size={16} /></button>
            </div></td>
          </tr>)}</tbody>
        </table>
          {!visible.length && <p className="staff-day-empty staff-appt-empty" role="status">{loading ? 'Đang tải lịch hẹn…' : error ? 'Chưa có dữ liệu lịch hẹn.' : 'Không có lịch hẹn phù hợp.'}</p>}
        </div>
        <div className="staff-appt-pagination">
          <label><span>Hiển thị</span><select aria-label="Số lịch hẹn mỗi trang" value={size} onChange={event => { setSize(Number(event.target.value)); setPage(1); }}>
            {[12, 24, 48].map(value => <option key={value} value={value}>{value} / trang</option>)}
          </select></label>
          <span role="status">{visible.length ? offset + 1 : 0} – {offset + visible.length} trên {filtered.length} lịch hẹn</span>
          <nav aria-label="Phân trang lịch hẹn">
            <button type="button" aria-label="Trang trước" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}><Icon name="previous" size={15} /></button>
            {staffPageNumbers(currentPage, pageCount).map(item => typeof item === 'number' ? <button key={item} type="button" aria-label={`Trang ${item}`} aria-current={item === currentPage ? 'page' : undefined} onClick={() => setPage(item)}>{item}</button> : <span key={item}>…</span>)}
            <button type="button" aria-label="Trang sau" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}><Icon name="next" size={15} /></button>
          </nav>
        </div>
      </div>
      {selected && <StaffAppointmentDetails key={selected.id} row={selected} today={today} compact={compact} focusTo={focusTo} request={request}
        onClose={close} onChanged={changed} onPatient={onPatient} onReception={onReception} status={statusBadge(selected)} payment={paymentBadge(selected)}
        service={staffServiceLabel(selected)} formatDate={formatDate} Icon={Icon} />}
    </div>
  </section>;
}
