import { useRef, useState } from 'react';
import { appointmentOrder, awaitsReception, StaffAppointmentTime, StaffDayMetrics, StaffDayPanel } from './staff_overview';

const modes = [
  ['code', 'Mã lịch hẹn', 'Nhập mã lịch hẹn hoặc mã bệnh nhân'],
  ['name', 'Họ tên', 'Nhập họ tên bệnh nhân'],
  ['phone', 'Số điện thoại', 'Nhập số điện thoại đã đăng ký'],
];
const visitLabels = { pending: 'Chờ xác nhận', confirmed: 'Đã xác nhận', completed: 'Đã khám', cancelled: 'Đã hủy', no_show: 'Không đến' };
const stepLabels = ['Tra cứu lịch hẹn', 'Xác minh bệnh nhân', 'Hoàn tất phí khám', 'Check-in'];
const paymentNeedsReview = row => row.payment_review_required || ['pending', 'refunded'].includes(row.payment_status);
const hasIssue = row => row.status !== 'cancelled' && (row.clinician_absent || row.status === 'no_show' || paymentNeedsReview(row) || row.amount_due == null);
const patientName = row => row.patient?.full_name || row.patient_name || 'Người bệnh';
const serviceName = row => row.follow_up_from_appointment_id ? 'Tái khám' : row.specialty_name ? `Khám ${row.specialty_name}` : 'Khám bệnh';
const formatTime = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function IntakeTable({ rows, today, onOpen, onPatient, Icon }) {
  return <div className="staff-table-scroll"><table className="staff-day-table staff-intake-table">
    <thead><tr><th>STT</th><th>Mã lịch hẹn</th><th>Họ và tên bệnh nhân</th><th>Giờ khám</th>
      <th className="staff-day-desktop-column">Bác sĩ</th><th className="staff-day-desktop-column">Dịch vụ</th><th className="staff-intake-desktop-status">Trạng thái</th><th>Thao tác</th></tr></thead>
    <tbody>{rows.map((row, index) => {
      const status = row.clinician_absent ? 'Bác sĩ vắng' : row.status === 'no_show' ? 'Không đến'
        : paymentNeedsReview(row) ? 'Cần đối soát' : row.checked_in_at ? 'Đã tiếp nhận'
          : row.appointment_date === today && awaitsReception(row) ? 'Chờ tiếp nhận' : visitLabels[row.status];
      return <tr key={row.id}>
        <td>{index + 1}</td><td><button type="button" className="staff-link-button staff-day-code" onClick={() => onOpen(row)}>{row.code}</button></td>
        <th scope="row">{patientName(row)}<small className="staff-intake-mobile-status">{status || '—'}</small></th><td><StaffAppointmentTime row={row} Icon={Icon} />
          {row.appointment_date !== today && <small className="staff-intake-result-date">{row.appointment_date.split('-').reverse().join('/')}</small>}
        </td><td className="staff-day-desktop-column">{row.doctors?.full_name || '—'}</td><td className="staff-day-desktop-column">{serviceName(row)}</td>
        <td className="staff-intake-desktop-status"><span className={`staff-day-badge tone-${hasIssue(row) ? 'red' : row.checked_in_at ? 'green' : 'amber'}`}><i />{status || '—'}</span></td>
        <td><div className="staff-day-row-actions">
          <button type="button" className="tone-green" aria-label={`${awaitsReception(row) && row.appointment_date === today ? 'Tiếp nhận' : 'Mở lịch'} ${patientName(row)}`}
            onClick={() => onOpen(row)}><Icon name="user-plus" size={15} />{awaitsReception(row) && row.appointment_date === today ? 'Tiếp nhận' : 'Mở lịch'}</button>
          <button type="button" className="tone-blue" aria-label={`Xem hồ sơ ${patientName(row)}`} onClick={() => onPatient(row)}><Icon name="folder" size={15} />Xem hồ sơ</button>
        </div></td>
      </tr>;
    })}</tbody>
  </table></div>;
}

export default function StaffReception({ today, day, dayLoading, onRefresh, lookup, visit, cash, emergency, result, children,
  onOpen, onPatient, onSubmit, onClear, formatDate, money, Icon }) {
  const [showAll, setShowAll] = useState(false);
  const [showIssues, setShowIssues] = useState(false);
  const recentMenu = useRef(null);
  const rows = [...(day?.rows || [])].sort((left, right) => appointmentOrder(left).localeCompare(appointmentOrder(right)));
  const waiting = rows.filter(awaitsReception);
  const issues = rows.filter(hasIssue);
  const queue = showIssues ? issues : waiting;
  const recent = [...lookup.recent, ...(day?.rows || []).filter(row => !lookup.recent.some(item => item.id === row.id))].slice(0, 5);
  const row = visit.appointment;
  const referral = visit.referral;
  const hasSettledVisit = visit.checkedIn && !visit.paymentOnly;
  const step = !row && !result ? 0 : result?.emergency_transfer && !hasSettledVisit ? 2
    : result || hasSettledVisit ? 4 : !visit.identity ? 1 : !cash.confirmed || !cash.ready ? 2 : 3;
  const metrics = [
    ['Chờ tiếp nhận', waiting.length, 'reception', 'amber', 'Lịch chưa check-in'],
    ['Đã tiếp nhận hôm nay', rows.filter(item => item.checked_in_at).length, 'check', 'green', 'Đã chuyển vào hàng đợi bác sĩ'],
    ['Cần thu phí', rows.filter(item => item.amount_due > 0 && !['cancelled', 'no_show'].includes(item.status)).length, 'payments', 'blue', 'Lịch còn số dư'],
    ['Lịch có vấn đề', issues.length, 'alert', 'red', 'Cần kiểm tra trước khi tiếp nhận'],
  ].map(([label, count, icon, tone, description]) => [label, label, day?.rows ? count : null, icon, tone, description]);

  return <section className="staff-day staff-intake" aria-labelledby="staff-checkin-heading">
    <header className="staff-page-heading staff-day-heading">
      <div><h1 id="staff-checkin-heading">Tiếp nhận bệnh nhân</h1><p>Xác minh lịch hẹn, hoàn tất phí khám và chuyển bệnh nhân vào hàng đợi bác sĩ.</p></div>
      <button className="staff-button staff-button-secondary staff-day-refresh" type="button" disabled={lookup.busy || dayLoading} onClick={onRefresh}><Icon name="refresh" size={17} />Làm mới</button>
    </header>
    <StaffDayMetrics label="Thống kê tiếp nhận hôm nay" items={metrics} loading={dayLoading} Icon={Icon} />
    {day?.error && <p className="staff-error-state" role="alert">{day.error}</p>}
    {children}
    <ol className="staff-intake-steps" aria-label="Quy trình tiếp nhận">
      {stepLabels.map((label, index) => <li key={label} className={index < step ? 'is-complete' : index === step ? 'is-current' : ''} aria-current={index === step ? 'step' : undefined}>
        <span>{index < step ? '✓' : index + 1}</span><strong>{label}</strong>
      </li>)}
    </ol>

    <StaffDayPanel id="staff-intake-lookup" label="Tra cứu lịch hẹn" icon="search" Icon={Icon}>
      <form className="staff-intake-search" onSubmit={event => { event.preventDefault(); lookup.onSearch(); }}>
        <fieldset><legend className="staff-sr-only">Tìm theo</legend>{modes.map(([value, label]) => <label key={value}>
          <input type="radio" name="staff-lookup-mode" value={value} checked={lookup.mode === value} disabled={lookup.busy} onChange={() => lookup.onModeChange(value)} /><span>{label}</span>
        </label>)}</fieldset>
        <div className="staff-intake-input">
          <Icon name="search" size={17} /><input aria-label="Mã lịch, mã bệnh nhân, họ tên hoặc số điện thoại" value={lookup.value}
            placeholder={modes.find(([value]) => value === lookup.mode)?.[2]} inputMode={lookup.mode === 'phone' ? 'tel' : 'text'} autoComplete="off"
            maxLength={80} required disabled={lookup.busy} onChange={event => lookup.onChange(event.target.value)} />
          {lookup.value && <button type="button" aria-label="Xóa nội dung tra cứu" disabled={lookup.busy} onClick={onClear}><Icon name="close" size={16} /></button>}
        </div>
        <button className="staff-button staff-button-primary" type="submit" disabled={lookup.busy || !lookup.value.trim()}><Icon name="search" size={17} />Tra cứu</button>
        <details className="staff-intake-recent" ref={recentMenu}>
          <summary className="staff-button staff-button-secondary"><Icon name="clock" size={17} />Xem gần đây <Icon name="chevron" size={14} /></summary>
          <div className="staff-intake-recent-menu">
            {recent.length ? recent.map(item => <button key={item.id} type="button" disabled={lookup.busy} onClick={() => { recentMenu.current.open = false; onOpen(item); }}>
              <strong>{item.code}</strong><span>{patientName(item)}</span>
            </button>) : <p>Chưa có lịch hẹn trong ngày.</p>}
          </div>
        </details>
      </form>
      {lookup.error && <p className="staff-intake-message is-error" role="alert">{lookup.error}</p>}
      {lookup.notice && !lookup.error && <p className="staff-sr-only" role="status">{lookup.notice}</p>}
      {lookup.searched && !row && !lookup.error && (lookup.rows.length ? <>
        <h3 className="staff-intake-results-title">Kết quả tra cứu ({lookup.rows.length})</h3>
        <IntakeTable rows={lookup.rows} today={today} onOpen={onOpen} onPatient={onPatient} Icon={Icon} />
      </> : <p className="staff-day-empty" role="status">Không tìm thấy lịch hẹn phù hợp.</p>)}
    </StaffDayPanel>

    {result ? <aside className={`staff-reception-success ${result.emergency_transfer ? 'is-emergency' : ''}`} role="status">
      <span className="staff-reception-success-mark"><Icon name="check" size={22} /></span>
      <div className="staff-reception-success-copy"><h3>{result.emergency_transfer ? 'Đã bàn giao khẩn cấp' : result.paymentOnly ? 'Đã hoàn tất phí khám' : 'Tiếp nhận thành công'}</h3>
        <p>{result.code} · {patientName(result)} · {result.referral?.doctor_name || result.doctors?.full_name || 'Bác sĩ phụ trách'}</p>
        <small>{result.emergency_transfer ? `Chưa thu phí · Còn phải thu ${money(result.payment?.amount_due ?? result.amount_due)}`
          : result.payment?.amount_collected > 0 ? `Đã thu ${money(result.payment.amount_collected)}${result.payment.change_due ? ` · Tiền thừa ${money(result.payment.change_due)}` : ''}`
            : 'Đã đối chiếu đủ phí'}
          {(result.referral_checked_in_at || result.checked_in_at) && ` · Check-in ${formatTime.format(new Date(result.referral_checked_in_at || result.checked_in_at))}`}
          {result.queue_number ? ` · Số thứ tự ${result.queue_number}` : ''}</small>
      </div><button type="button" className="staff-button staff-button-secondary" onClick={onClear}>Tiếp nhận người tiếp theo</button>
    </aside> : row && <form className="staff-intake-visit" onSubmit={onSubmit}>
      {row.referral_checkins?.length > 0 && <label className="staff-intake-referrals"><span>Lượt khám chuyển khoa hôm nay</span><select value={referral?.id || ''} disabled={lookup.busy} onChange={event => visit.onReferralChange(event.target.value)}>
        <option value="">Tiếp nhận lịch hẹn gốc</option>{row.referral_checkins.map(item => <option key={item.id} value={item.id}>
          {item.specialty_name || 'Chuyên khoa'} · {item.doctor_name || 'Bác sĩ nhận'} · {item.start_time?.slice(0, 5)}{item.referral_checked_in_at ? ' · Đã check-in' : ''}
        </option>)}</select></label>}
      <div className="staff-intake-detail-grid">
        <StaffDayPanel id="staff-intake-patient" label="Thông tin bệnh nhân & lịch hẹn" icon="user-plus" Icon={Icon}>
          <div className="staff-intake-patient"><span><Icon name="patients" size={29} /></span><div><h3>{patientName(row)}</h3>
            {row.patient_code && <small>Mã BN <strong>{row.patient_code}</strong></small>}
          </div></div>
          <div className="staff-intake-facts"><dl>
            <div><dt>Ngày sinh</dt><dd>{formatDate(row.patient?.date_of_birth)}</dd></div>
            <div><dt>Giới tính</dt><dd>{({ female: 'Nữ', male: 'Nam', other: 'Khác' })[row.patient?.gender] || '—'}</dd></div>
            <div><dt>Số điện thoại</dt><dd>{row.patient?.phone || row.patient_phone || '—'}</dd></div>
          </dl><dl>
            <div><dt>Mã lịch hẹn</dt><dd>{row.code}</dd></div>
            <div><dt>Dịch vụ</dt><dd>{referral ? 'Khám chuyển khoa' : serviceName(row)}</dd></div>
            <div><dt>Bác sĩ</dt><dd>{referral?.doctor_name || row.doctors?.full_name || '—'}</dd></div>
            <div><dt>Chuyên khoa</dt><dd>{referral?.specialty_name || row.specialty_name || '—'}</dd></div>
            <div><dt>Ngày giờ khám</dt><dd>{formatDate(referral?.date || row.appointment_date)} · {referral?.start_time?.slice(0, 5) || row.appointment_time_text || '—'}</dd></div>
            <div><dt>Trạng thái</dt><dd><span className={`staff-day-badge tone-${visit.issue ? 'red' : visit.checkedIn || row.status === 'confirmed' ? 'green' : 'amber'}`}>
              <i />{visit.checkedIn ? 'Đã tiếp nhận' : referral ? 'Chờ tiếp nhận' : visitLabels[row.status] || '—'}</span></dd></div>
          </dl></div>
        </StaffDayPanel>

        <div className="staff-intake-details-side">
          <StaffDayPanel id="staff-intake-fees" label="Hoàn tất phí khám" icon="payments" Icon={Icon} action={<span className={`staff-day-badge tone-${cash.review ? 'red' : !cash.known || cash.due > 0 ? 'amber' : 'green'}`}>
            <i />{cash.review ? 'Cần đối soát' : !cash.known ? 'Chưa đối chiếu được' : cash.due === 0 ? 'Đã thanh toán đủ' : row.amount_paid > 0 ? 'Đã thu một phần' : 'Chưa thanh toán'}
          </span>}>
            <dl className="staff-intake-balances">
              <div><dt>Tổng phí khám</dt><dd>{money(row.final_amount)}</dd></div><div><dt>Đã đặt cọc</dt><dd>{money(row.deposit_paid)}</dd></div>
              <div><dt>Đã thanh toán</dt><dd>{money(row.amount_paid)}</dd></div><div className="staff-intake-due"><dt>Còn phải thu</dt><dd>{cash.known ? money(cash.due) : '—'}</dd></div>
            </dl>
            {cash.review ? <p className="staff-intake-message is-error" role="status">Giao dịch đang chờ hoặc đã hoàn tiền. Cần đối soát trước khi thu thêm.</p>
              : !cash.known ? <p className="staff-intake-message">Chưa tải được số dư. Làm mới để đối chiếu lại.</p>
                : cash.due > 0 && <div className="staff-intake-cash">
                  <div><span>Phương thức</span><strong><Icon name="payments" size={16} />Tiền mặt tại quầy</strong></div>
                  <label><span>Tiền mặt nhận</span><input aria-label="Tiền mặt nhận" value={cash.tender} type="number" min={cash.due} step="1" inputMode="numeric"
                    placeholder={String(cash.due)} disabled={lookup.busy || Boolean(visit.issue) || hasSettledVisit} onChange={event => cash.onTenderChange(event.target.value)} /></label>
                  <div><span>Tiền thừa trả lại</span><output>{money(Math.max(0, Number(cash.tender || 0) - cash.due))}</output></div>
                </div>}
          </StaffDayPanel>

          <StaffDayPanel id="staff-intake-conditions" label="Điều kiện tiếp nhận" icon="check" Icon={Icon}>
            <div className="staff-intake-checks">
              {visit.identityRequired ? <label className="staff-identity-confirm"><input type="checkbox" checked={visit.identity} disabled={lookup.busy}
                onChange={event => visit.onIdentityChange(event.target.checked)} /><span>Đã xác minh đúng bệnh nhân</span></label>
                : <span className="is-met"><Icon name="check" size={16} />Đã xác minh đúng bệnh nhân</span>}
              {hasSettledVisit ? <span className={cash.due === 0 ? 'is-met' : ''}><Icon name={cash.due === 0 ? 'check' : 'alert'} size={16} />{cash.due === 0 ? 'Đã đối chiếu thanh toán' : 'Còn phải thu'}</span>
                : <label className="staff-payment-confirm"><input type="checkbox" checked={cash.confirmed} disabled={lookup.busy || !cash.ready || !visit.identity || Boolean(visit.issue)}
                  onChange={event => cash.onConfirm(event.target.checked)} /><span>{cash.due > 0 ? 'Đã đối chiếu và nhận đủ tiền' : 'Đã đối chiếu thanh toán'}</span></label>}
              <span className={visit.issue ? '' : 'is-met'}><Icon name={visit.issue ? 'alert' : 'check'} size={16} />{visit.issue ? 'Lịch hẹn cần kiểm tra' : 'Lịch hẹn còn hiệu lực'}</span>
              <span className={visit.checkedIn ? '' : 'is-met'}><Icon name={visit.checkedIn ? 'clock' : 'check'} size={16} />{visit.checkedIn ? 'Đã check-in trước đó' : 'Chưa check-in trước đó'}</span>
            </div>
            {visit.issue && <p className="staff-intake-message" role="status">{visit.issue}</p>}
            {visit.error && <p className="staff-intake-message is-error" role="alert">{visit.error}</p>}
            <div className="staff-reception-footer staff-intake-footer">
              {!hasSettledVisit && <button className="staff-button staff-button-primary" type="submit" disabled={lookup.busy || !visit.canSubmit}><Icon name="check" size={18} />
                {visit.paymentOnly ? 'Xác nhận hoàn tất phí' : cash.due > 0 ? `Thu ${money(cash.due)} và check-in` : 'Xác nhận tiếp nhận'}</button>}
              <button className="staff-button staff-button-secondary" type="button" disabled={lookup.busy} onClick={onClear}><Icon name="close" size={16} />{hasSettledVisit ? 'Đóng lịch' : 'Hủy thao tác'}</button>
            </div>
            {emergency.visible && <details className="staff-intake-emergency"><summary>Bàn giao khẩn cấp</summary>
              <label className="staff-emergency-confirm"><input type="checkbox" checked={emergency.confirmed} disabled={lookup.busy} onChange={event => emergency.onConfirm(event.target.checked)} />
                <span>Chuyển nhân viên y tế ngay. Khoản phí còn lại được theo dõi tại quầy.</span></label>
              {emergency.confirmed && <><label className="staff-emergency-reason"><span>Lý do bàn giao</span><textarea aria-label="Lý do bàn giao khẩn cấp" rows={2} minLength={10} maxLength={500} value={emergency.reason} disabled={lookup.busy} onChange={event => emergency.onReasonChange(event.target.value)} /></label>
                {emergency.reasons.length > 0 && <p className="staff-intake-message">{emergency.reasons.join(' ')}</p>}
                <button className="staff-button staff-button-emergency" type="button" disabled={lookup.busy || !emergency.canSubmit} onClick={emergency.onSubmit}>Bàn giao khẩn cấp</button></>}
            </details>}
          </StaffDayPanel>
        </div>
      </div>
    </form>}

    <StaffDayPanel id="staff-intake-queue" label={showIssues ? 'Lịch có vấn đề trong ngày' : 'Danh sách chờ tiếp nhận trong ngày'} icon="reception" Icon={Icon}
      action={<div className="staff-intake-queue-actions">
        {(issues.length > 0 || showIssues) && <button className="staff-link-button" type="button" aria-pressed={showIssues} onClick={() => { setShowIssues(value => !value); setShowAll(false); }}>{showIssues ? 'Xem lịch chờ' : 'Xem lịch có vấn đề'}</button>}
        {queue.length > 4 && <button className="staff-link-button staff-day-view-all" type="button" aria-expanded={showAll} onClick={() => setShowAll(value => !value)}>{showAll ? 'Thu gọn' : 'Xem tất cả'} <Icon name="arrow" size={14} /></button>}
      </div>}>
      {queue.length ? <IntakeTable rows={showAll ? queue : queue.slice(0, 4)} today={today} onOpen={onOpen} onPatient={onPatient} Icon={Icon} />
        : <p className="staff-day-empty" role="status">{dayLoading ? 'Đang tải danh sách…' : day?.error ? 'Chưa tải được danh sách.'
          : showIssues ? 'Không có lịch cần kiểm tra.' : 'Không còn lịch chờ tiếp nhận trong ngày.'}</p>}
    </StaffDayPanel>
  </section>;
}
