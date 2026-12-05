import { useEffect, useRef, useState } from 'react';
import { appointmentOrder, StaffDayMetrics, StaffDayPanel } from './staff_overview';
import { staffPageNumbers, staffPatientName, staffPaymentStatus, staffServiceLabel } from './staff_visit';
import StaffPaymentDetail, { hasCollectibleBalance, paymentMethods, StaffPaymentBadge } from './staff_payment_detail';

const compactQuery = '(max-width: 1160px)';
const statusFilters = [
  ['all', 'Tất cả'], ['due', 'Cần thu'], ['unpaid', 'Chưa thanh toán'], ['paid', 'Đã thanh toán'],
  ['deposit', 'Đã đặt cọc'], ['partial', 'Đã thu một phần'], ['review', 'Cần đối soát'], ['unknown', 'Chưa đối chiếu'], ['free', 'Không phát sinh phí'],
];
const normalized = value => String(value || '').trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');

export default function StaffPayments({ date, today, rows, loading, error, request, createRequestKey, listRevision, onDateChange, onRefresh, formatDate, money, Icon }) {
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState('all');
  const [method, setMethod] = useState('all');
  const [size, setSize] = useState(8);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [compact, setCompact] = useState(() => window.matchMedia(compactQuery).matches);
  const trigger = useRef(null);

  useEffect(() => {
    const media = window.matchMedia(compactQuery);
    const change = () => setCompact(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);

  const day = rows || [];
  const term = normalized(keyword);
  const metrics = [
    ['due', date === today ? 'Cần thu hôm nay' : 'Cần thu trong ngày', day.filter(hasCollectibleBalance).length, 'appointments', 'blue', 'Lịch còn mở và có số dư'],
    ['paid', 'Đã thanh toán đủ', day.filter(row => staffPaymentStatus(row).key === 'paid').length, 'check', 'green', 'Lịch khám đã thanh toán đủ'],
    ['deposit', 'Đã đặt cọc', day.filter(row => staffPaymentStatus(row).key === 'deposit').length, 'deposit', 'blue', 'Lịch đã đặt cọc và còn số dư'],
    ['review', 'Cần đối soát', day.filter(row => staffPaymentStatus(row).key === 'review').length, 'alert', 'amber', 'Lịch có giao dịch cần kiểm tra'],
  ].map(([key, label, count, icon, tone, description]) => [key, label, rows ? count : null, icon, tone, description]);
  const filtered = day.filter(row => (status === 'all' || (status === 'due' ? hasCollectibleBalance(row) : staffPaymentStatus(row).key === status))
    && (method === 'all' || (method === 'none' ? !row.payment_methods?.length : row.payment_methods?.includes(method)))
    && (!term || [row.code, row.patient_code, row.patient_name, staffPatientName(row)].some(value => normalized(value).includes(term))))
    .sort((left, right) => appointmentOrder(left).localeCompare(appointmentOrder(right)) || String(left.code).localeCompare(String(right.code)));
  const pageCount = Math.max(1, Math.ceil(filtered.length / size));
  const currentPage = Math.min(page, pageCount);
  const offset = (currentPage - 1) * size;
  const visible = filtered.slice(offset, offset + size);
  const selected = selectedId === null && !compact ? visible.find(row => hasCollectibleBalance(row) && staffPaymentStatus(row).key !== 'review') || visible[0]
    : day.find(row => row.id === selectedId);
  const hasFilters = Boolean(term || status !== 'all' || method !== 'all');

  function resetSelection() { setPage(1); setSelectedId(null); }
  function changeStatus(value) { setStatus(value); resetSelection(); }
  function changeDate(value) {
    if (!value || value === date) return;
    resetSelection();
    onDateChange(value);
  }
  function close() {
    setSelectedId('');
    window.requestAnimationFrame(() => trigger.current?.isConnected && trigger.current.focus({ preventScroll: true }));
  }
  function open(row, event) {
    trigger.current = event.currentTarget;
    setSelectedId(row.id);
  }
  function reloadSelected() {
    if (selected) setSelectedId(selected.id);
    onRefresh();
  }

  return <section className="staff-day staff-fee" aria-labelledby="staff-fee-title">
    <header className="staff-page-heading staff-day-heading">
      <div><h1 id="staff-fee-title">Thu phí</h1><p>Theo dõi khoản phải thu, đối chiếu giao dịch và xác nhận tiền mặt tại quầy.</p></div>
      <div className="staff-day-controls">
        <label className="staff-day-picker"><Icon name="appointments" size={17} /><span>{date === today ? 'Hôm nay, ' : ''}{formatDate(date)}</span>
          <Icon name="chevron" size={15} /><input type="date" aria-label="Ngày xem thu phí" value={date} disabled={saving} onChange={event => changeDate(event.target.value)} /></label>
        <button className="staff-button staff-button-secondary staff-day-refresh" type="button" disabled={loading || saving} onClick={reloadSelected}><Icon name="refresh" size={17} />Làm mới</button>
      </div>
    </header>
    <StaffDayMetrics label="Thống kê thu phí" items={metrics} loading={loading} Icon={Icon} selected={status} disabled={saving}
      onSelect={key => changeStatus(status === key ? 'all' : key)} />
    {error && <div className="staff-error-state" role="alert"><span>{error}</span><button type="button" className="staff-link-button" disabled={loading || saving} onClick={reloadSelected}>Thử lại</button></div>}
    <div className="staff-fee-filters" role="group" aria-label="Bộ lọc thu phí">
      <label className="staff-fee-filter"><Icon name="search" size={17} /><input type="search" value={keyword} aria-label="Tìm theo mã lịch, tên bệnh nhân hoặc mã bệnh nhân"
        placeholder="Tìm mã lịch, tên bệnh nhân, mã BN…" disabled={saving} onChange={event => { setKeyword(event.target.value); resetSelection(); }} /></label>
      <label className="staff-fee-filter"><Icon name="layers" size={17} /><span>Trạng thái thanh toán</span><select aria-label="Trạng thái thanh toán" value={status} disabled={saving}
        onChange={event => changeStatus(event.target.value)}>{statusFilters.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="staff-fee-filter"><Icon name="payments" size={17} /><span>Phương thức thanh toán</span><select aria-label="Lọc phương thức thanh toán" value={method} disabled={saving}
        onChange={event => { setMethod(event.target.value); resetSelection(); }}><option value="all">Tất cả</option>
        {Object.entries(paymentMethods).map(([value, label]) => <option key={value} value={value}>{label}</option>)}<option value="none">Chưa ghi nhận</option>
      </select></label>
    </div>
    <div className={`staff-fee-layout${selected && !compact ? ' has-detail' : ''}`}>
      <StaffDayPanel id="staff-fee-list" label="Danh sách thu phí" icon="payments" Icon={Icon}
        action={hasFilters && <button type="button" className="staff-link-button" disabled={saving} onClick={() => { setKeyword(''); setMethod('all'); changeStatus('all'); }}>Xóa bộ lọc</button>}>
        <div className="staff-fee-list-body" aria-busy={loading}>
          {visible.length > 0 ? <div className="staff-table-scroll"><table className="staff-day-table staff-fee-table">
            <thead><tr><th scope="col">Mã lịch</th><th scope="col">Bệnh nhân</th><th scope="col" className="staff-fee-desktop-cell">Dịch vụ</th>
              <th scope="col" className="staff-fee-desktop-cell staff-fee-money">Tổng phí</th><th scope="col" className="staff-fee-desktop-cell staff-fee-money">Đã thanh toán</th>
              <th scope="col" className="staff-fee-money">Còn thiếu</th><th scope="col">Trạng thái</th><th scope="col">Thao tác</th></tr></thead>
            <tbody>{visible.map(row => {
              const mayCollect = hasCollectibleBalance(row) && staffPaymentStatus(row).key !== 'review';
              return <tr key={row.id} className={row.id === selected?.id ? 'is-selected' : ''}>
                <th scope="row"><button className="staff-link-button staff-day-code" type="button" disabled={saving} onClick={event => open(row, event)}>{row.code}</button></th>
                <td><b>{staffPatientName(row)}</b>{row.patient_code && <small>Mã BN {row.patient_code}</small>}</td><td className="staff-fee-desktop-cell">{staffServiceLabel(row)}</td>
                <td className="staff-fee-desktop-cell staff-fee-money">{money(row.final_amount)}</td><td className="staff-fee-desktop-cell staff-fee-money">{money(row.amount_paid)}</td>
                <td className="staff-fee-money">{row.amount_due == null ? '—' : money(row.amount_due)}</td><td><StaffPaymentBadge row={row} /></td>
                <td><button className="staff-fee-row-button" type="button" disabled={saving} onClick={event => open(row, event)}>
                  <Icon name={mayCollect ? 'payments' : 'eye'} size={15} />{mayCollect ? 'Thu phí' : 'Chi tiết'}
                </button></td>
              </tr>;
            })}</tbody>
          </table></div> : <p className="staff-day-empty" role="status">{loading ? 'Đang tải lịch hẹn…' : error ? 'Chưa tải được danh sách.' : 'Không có lịch hẹn phù hợp.'}</p>}
        </div>
        <div className="staff-appt-pagination staff-fee-pagination">
          <span role="status">Hiển thị {visible.length ? offset + 1 : 0} – {offset + visible.length} trên {filtered.length} lịch</span>
          <nav aria-label="Phân trang thu phí"><button type="button" aria-label="Trang trước" disabled={saving || currentPage === 1} onClick={() => setPage(currentPage - 1)}><Icon name="previous" size={15} /></button>
            {staffPageNumbers(currentPage, pageCount).map(item => typeof item === 'number' ? <button type="button" key={item} aria-label={`Trang ${item}`} disabled={saving}
              aria-current={currentPage === item ? 'page' : undefined} onClick={() => setPage(item)}>{item}</button> : <span key={item}>…</span>)}
            <button type="button" aria-label="Trang sau" disabled={saving || currentPage === pageCount} onClick={() => setPage(currentPage + 1)}><Icon name="next" size={15} /></button></nav>
          <label><span>Số dòng</span><select aria-label="Số lịch thu phí mỗi trang" value={size} disabled={saving} onChange={event => { setSize(Number(event.target.value)); setPage(1); }}>
            {[8, 16, 32].map(value => <option key={value} value={value}>{value} / trang</option>)}
          </select></label>
        </div>
      </StaffDayPanel>
      {selected && <StaffPaymentDetail key={selected.id} row={selected} compact={compact} request={request} createRequestKey={createRequestKey} onSavingChange={setSaving}
        listRevision={listRevision} onRefreshList={reloadSelected} onClose={close} focusOnOpen={selectedId === selected.id} money={money} Icon={Icon} />}
    </div>
  </section>;
}
