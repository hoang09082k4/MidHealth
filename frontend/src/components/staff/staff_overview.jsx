import { useState } from 'react';

const dateLabel = date => date.split('-').reverse().join('/');
const timestamp = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const activityDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' });
export const appointmentTime = row => row.appointment_time_text?.match(/\d{1,2}:\d{2}/)?.[0] || row.appointment_time?.slice(0, 5) || '—';
const money = value => `${new Intl.NumberFormat('vi-VN').format(value)} ₫`;
const openStatuses = ['pending', 'confirmed'];

export const awaitsReception = row => openStatuses.includes(row.status) && !row.checked_in_at && !row.clinician_absent;

function visitStatus(row) {
  if (row.clinician_absent) return ['Bác sĩ vắng', 'amber'];
  return row.status === 'confirmed' ? ['Đã xác nhận', 'green'] : ['Chờ xác nhận', 'amber'];
}

export function appointmentOrder(row) {
  return row.appointment_start_time || row.appointment_time || appointmentTime(row).padStart(5, '0');
}

export function StaffDayPanel({ id, label, icon, Icon, action, children }) {
  return <section className="staff-panel staff-day-panel" aria-labelledby={id}>
    <header className="staff-day-panel-header"><h2 id={id}><Icon name={icon} />{label}</h2>{action}</header>
    {children}
  </section>;
}

export function StaffDayMetrics({ label, items, loading, onSelect, selected, disabled, Icon }) {
  const Card = onSelect ? 'button' : 'article';
  return <section className="staff-day-metrics" aria-label={label} aria-busy={loading}>
    {items.map(([key, title, value, icon, tone, description]) => <Card key={key} className={`staff-metric-card tone-${tone}`}
      {...(onSelect && { type: 'button', 'aria-pressed': selected === key, disabled, onClick: () => onSelect(key) })}>
      <span className="staff-metric-icon"><Icon name={icon} size={25} /></span>
      <span className="staff-metric-copy"><span>{title}</span><strong>{value ?? '—'}</strong><small>{description}</small></span>
    </Card>)}
  </section>;
}

export function StaffAppointmentTime({ row, Icon }) {
  return <span className="staff-day-time"><Icon name="clock" size={14} />{appointmentTime(row)}</span>;
}

export default function StaffOverview({ date, today, onDateChange, rows, loading, error, onRefresh,
  onAppointments, onReception, onPatient, onNavigate, Icon }) {
  const [expandedActivity, setExpandedActivity] = useState(false);
  const day = [...(rows || [])].sort((left, right) => appointmentOrder(left).localeCompare(appointmentOrder(right)));
  const waiting = day.filter(awaitsReception);
  const received = day.filter(row => Boolean(row.checked_in_at));
  const outstanding = day.filter(row => !['cancelled', 'no_show'].includes(row.status) && row.amount_due > 0);
  const activePayments = day.filter(row => !['cancelled', 'no_show'].includes(row.status) && !row.payment_review_required);
  const reviewCount = day.filter(row => !['cancelled', 'no_show'].includes(row.status) && row.payment_review_required).length;
  const paidInPart = activePayments.filter(row => row.amount_due > 0 && (row.deposit_paid > 0 || row.amount_paid > 0));
  const paymentCards = [
    ['Đã thanh toán', activePayments.filter(row => row.amount_due === 0).length, 'check', 'green'],
    [paidInPart.every(row => row.deposit_paid > 0) ? 'Đã đặt cọc' : 'Đã thu một phần', paidInPart.length, 'deposit', 'blue'],
    ['Chưa thanh toán', activePayments.filter(row => row.amount_due > 0 && !row.deposit_paid && !row.amount_paid).length, 'alert', 'red'],
  ];
  const activity = day.flatMap(row => [
    { id: `${row.id}-checkin`, at: row.checked_in_at, label: `Tiếp nhận ${row.patient_name}`, detail: `Mã hẹn ${row.code}`, icon: 'user-plus', tone: 'green' },
    { id: `${row.id}-payment`, at: row.full_payment_confirmed_at, label: `Xác nhận đủ phí ${row.code}`,
      detail: row.amount_paid > 0 ? money(row.amount_paid) : '', icon: 'payments', tone: 'blue' },
  ].filter(item => item.at)).sort((left, right) => Date.parse(right.at) - Date.parse(left.at));
  const upcoming = day.filter(row => !row.checked_in_at && openStatuses.includes(row.status));
  const quickActions = [
    ['Tra cứu lịch hẹn', 'search', 'blue', () => onAppointments()],
    ['Tiếp nhận bệnh nhân', 'user-plus', 'green', () => onNavigate('reception')],
    ['Thu phí', 'payments', 'blue', () => onNavigate('payments')],
    ['Xem hồ sơ', 'folder', 'violet', () => onNavigate('patients')],
  ];
  const metrics = [
    ['appointments', date === today ? 'Lịch hẹn hôm nay' : 'Lịch hẹn trong ngày', rows ? day.length : null, 'appointments', 'blue', 'Tổng số lịch trong ngày'],
    ['waiting', 'Chờ tiếp nhận', rows ? waiting.length : null, 'reception', 'amber', 'Lịch chưa check-in'],
    ['received', 'Đã tiếp nhận', rows ? received.length : null, 'check', 'green', 'Lịch đã check-in'],
    ['due', 'Cần thu phí', rows ? outstanding.length : null, 'payments', 'blue', 'Lịch còn số dư'],
  ];
  const viewAll = (label, onClick) => <button type="button" className="staff-link-button staff-day-view-all" aria-label={label} onClick={onClick}>
    Xem tất cả <Icon name="arrow" size={14} />
  </button>;
  const empty = label => <p className="staff-day-empty">{error ? 'Chưa tải được dữ liệu.' : loading ? 'Đang tải…' : label}</p>;

  return <section className="staff-day" aria-labelledby="staff-overview-title" aria-busy={loading}>
    <header className="staff-page-heading staff-day-heading">
      <div><h1 id="staff-overview-title">Tổng quan lễ tân</h1><p>Theo dõi tiếp nhận bệnh nhân, lịch hẹn và thu phí trong ngày.</p></div>
      <div className="staff-day-controls">
        <label className="staff-day-picker"><Icon name="appointments" size={17} /><span>{date === today ? 'Hôm nay, ' : ''}{dateLabel(date)}</span><Icon name="chevron" size={15} />
          <input type="date" aria-label="Ngày xem tổng quan lễ tân" value={date} onChange={event => { if (event.target.value) { setExpandedActivity(false); onDateChange(event.target.value); } }} />
        </label>
        <button className="staff-button staff-button-secondary staff-day-refresh" type="button" disabled={loading} onClick={onRefresh}><Icon name="refresh" size={17} />Làm mới</button>
      </div>
    </header>
    <StaffDayMetrics label="Chỉ số tiếp nhận" items={metrics} loading={loading} Icon={Icon} />
    {error && <p role="alert" className="staff-error-state">{error}</p>}
    <div className="staff-day-grid">
      <StaffDayPanel id="staff-day-schedule" label="Lịch hẹn sắp đến" icon="appointments" Icon={Icon}
        action={viewAll('Xem tất cả lịch hẹn trong ngày', () => onAppointments())}>
        {upcoming.length ? <div className="staff-table-scroll"><table className="staff-day-table">
          <thead><tr><th>Mã lịch hẹn</th><th>Họ và tên bệnh nhân</th><th>Thời gian</th><th className="staff-day-desktop-column">Bác sĩ</th><th>Trạng thái</th></tr></thead>
          <tbody>{upcoming.slice(0, 8).map(row => {
            const [status, tone] = visitStatus(row);
            return <tr key={row.id}>
              <th scope="row"><button className="staff-link-button staff-day-code" type="button" onClick={() => onAppointments(row)}>{row.code}</button></th>
              <td>{row.patient_name || '—'}</td><td><StaffAppointmentTime row={row} Icon={Icon} /></td><td className="staff-day-desktop-column">{row.doctors?.full_name || 'Chưa phân công'}</td>
              <td><span className={`staff-day-badge tone-${tone}`}><i />{status}</span></td>
            </tr>;
          })}</tbody>
        </table></div> : empty('Không có lịch chờ đến khám trong ngày.')}
      </StaffDayPanel>
      <div className="staff-day-side">
        <StaffDayPanel id="staff-day-shortcuts" label="Tiếp nhận nhanh" icon="bolt" Icon={Icon}>
          <div className="staff-day-shortcuts">{quickActions.map(([label, icon, tone, action]) => <button className={`tone-${tone}`} key={label} type="button" onClick={action}>
            <Icon name={icon} size={25} /><span>{label}</span>
          </button>)}</div>
        </StaffDayPanel>
        <StaffDayPanel id="staff-day-payment" label="Tình trạng thanh toán" icon="payments" Icon={Icon}>
          <div className="staff-day-payment">{paymentCards.map(([label, count, icon, tone]) => <div className={`tone-${tone}`} key={label}>
            <Icon name={icon} size={22} /><div><b>{label}</b><strong>{rows ? count : '—'}</strong><small>Lịch khám</small></div>
          </div>)}</div>
          {reviewCount > 0 && <p className="staff-day-review">{reviewCount} lịch cần đối soát thanh toán</p>}
        </StaffDayPanel>
        <StaffDayPanel id="staff-day-activity" label="Hoạt động gần đây" icon="clock" Icon={Icon}
          action={activity.length > 3 && <button type="button" className="staff-link-button staff-day-view-all" aria-expanded={expandedActivity} onClick={() => setExpandedActivity(value => !value)}>
            {expandedActivity ? 'Thu gọn' : 'Xem tất cả'} <Icon name="arrow" size={14} />
          </button>}>
          {activity.length ? <ol className="staff-day-activity">{(expandedActivity ? activity : activity.slice(0, 3)).map(item => <li key={item.id}>
            <span className={`tone-${item.tone}`}><Icon name={item.icon} size={17} /></span><div><b>{item.label}</b>{item.detail && <small>{item.detail}</small>}</div>
            <time dateTime={item.at}>{activityDate.format(new Date(item.at)) !== date && `${dateLabel(activityDate.format(new Date(item.at)))} · `}{timestamp.format(new Date(item.at))}</time>
          </li>)}</ol> : empty('Chưa có hoạt động tiếp nhận hoặc xác nhận phí.')}
        </StaffDayPanel>
      </div>
    </div>
    <StaffDayPanel id="staff-day-queue" label="Bệnh nhân chờ tiếp nhận" icon="reception" Icon={Icon}
      action={viewAll('Xem tất cả bệnh nhân chờ tiếp nhận', () => onAppointments(null, 'waiting'))}>
      {waiting.length ? <div className="staff-table-scroll"><table className="staff-day-table staff-day-queue">
        <thead><tr><th>Thứ tự</th><th>Họ và tên bệnh nhân</th><th>Thời gian hẹn</th><th className="staff-day-desktop-column">Chuyên khoa</th><th>Thao tác</th></tr></thead>
        <tbody>{waiting.slice(0, 4).map((row, index) => <tr key={row.id}>
          <td>{index + 1}</td><th scope="row">{row.patient_name || '—'}</th><td><StaffAppointmentTime row={row} Icon={Icon} /></td><td className="staff-day-desktop-column">{row.specialty_name || '—'}</td>
          <td><div className="staff-day-row-actions">
            {date === today && <button className="tone-green" type="button" aria-label={`Tiếp nhận ${row.patient_name}`} onClick={() => onReception(row)}><Icon name="user-plus" size={15} />Tiếp nhận</button>}
            <button className="tone-blue" type="button" aria-label={`Xem hồ sơ ${row.patient_name}`} onClick={() => onPatient(row)}><Icon name="folder" size={15} />Xem hồ sơ</button>
          </div></td>
        </tr>)}</tbody>
      </table></div> : empty('Không có lịch chờ tiếp nhận trong ngày.')}
    </StaffDayPanel>
  </section>;
}
