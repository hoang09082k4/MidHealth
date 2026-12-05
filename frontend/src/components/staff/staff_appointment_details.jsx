import { useEffect, useRef, useState } from 'react';
import { appointmentTime } from './staff_overview';

const progressDate = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' });
const progressTime = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const actions = {
  confirm: { label: 'Xác nhận lịch', title: 'Xác nhận lịch hẹn', success: 'Đã xác nhận lịch hẹn.' },
  reschedule: { label: 'Đổi lịch', title: 'Chọn lịch mới', success: 'Đã đổi lịch và lưu khung giờ mới.' },
  cancel: { label: 'Hủy lịch', title: 'Xác nhận hủy lịch', success: 'Đã hủy lịch theo xác nhận của người bệnh.' },
};

function Timeline({ row, history, Icon }) {
  const confirmed = Boolean(history.confirmedAt || row.checked_in_at || ['confirmed', 'completed', 'no_show'].includes(row.status));
  const started = (row.clinical_encounters || []).map(encounter => encounter.accepted_at).filter(Boolean).sort()[0];
  const steps = [
    ['Đặt lịch hẹn', true, row.created_at],
    ['Xác nhận lịch hẹn', confirmed, history.confirmedAt],
  ];
  if (history.rescheduledAt) steps.push(['Đổi lịch hẹn', true, history.rescheduledAt]);
  if (row.status === 'cancelled') steps.push(['Đã hủy lịch', true, history.cancelledAt]);
  else if (row.status === 'no_show') steps.push(['Không đến khám', true]);
  else steps.push(['Đã tiếp nhận', Boolean(row.checked_in_at), row.checked_in_at], ['Khám bệnh', Boolean(started || row.status === 'completed'), started]);
  return <section className="staff-appt-timeline" aria-labelledby="staff-appt-timeline-title">
    <h3 id="staff-appt-timeline-title"><Icon name="check" size={18} />Tiến trình xử lý</h3>
    <ol>{steps.map(([label, done, time]) => <li key={label} className={done ? 'is-done' : ''}>
      <span aria-hidden="true">{done ? '✓' : ''}</span><div><b>{label}</b>
        {time ? <time dateTime={time}>{progressDate.format(new Date(time))} · {progressTime.format(new Date(time))}</time>
          : <small>{done ? 'Chưa có mốc thời gian' : 'Chưa thực hiện'}</small>}
      </div>
    </li>)}</ol>
  </section>;
}

export default function StaffAppointmentDetails({ row, today, compact, focusTo, request, onClose, onPatient, onReception, onChanged,
  status, payment, service, formatDate, Icon }) {
  const [action, setAction] = useState('');
  const [reason, setReason] = useState('');
  const [patientConsent, setPatientConsent] = useState(false);
  const [newDate, setNewDate] = useState(today);
  const [newSlotId, setNewSlotId] = useState('');
  const [slotResult, setSlotResult] = useState(null);
  const [timeline, setTimeline] = useState({});
  const [timelineError, setTimelineError] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const drawer = useRef(null);
  const actionHeading = useRef(null);
  const closeButton = useRef(null);

  useEffect(() => {
    if (!compact) return;
    const dialog = drawer.current;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, [compact]);

  useEffect(() => {
    const target = focusTo === 'actions' ? actionHeading.current || closeButton.current : closeButton.current;
    target?.focus({ preventScroll: focusTo !== 'actions' });
  }, [focusTo, compact]);

  useEffect(() => {
    const controller = new AbortController();
    request(`/api/staff/appointments/${row.id}/timeline`, { signal: controller.signal }).then(
      data => { if (!controller.signal.aborted) { setTimeline(data); setTimelineError(false); } },
      () => { if (!controller.signal.aborted) setTimelineError(true); },
    );
    return () => controller.abort();
  }, [request, row.id, row.status, row.appointment_slot_id]);

  useEffect(() => {
    if (action !== 'reschedule' || !newDate) return;
    const controller = new AbortController();
    request(`/api/staff/slots?date=${encodeURIComponent(newDate)}`, { signal: controller.signal }).then(
      slots => { if (!controller.signal.aborted) setSlotResult({ date: newDate, slots }); },
      cause => { if (!controller.signal.aborted) setSlotResult({ date: newDate, error: cause.message }); },
    );
    return () => controller.abort();
  }, [action, newDate, request]);

  const patient = row.patient;
  const name = patient?.full_name || row.patient_name || 'Người bệnh';
  const birthDate = patient?.date_of_birth || '';
  const age = birthDate && birthDate <= today ? Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4)) - Number(today.slice(5) < birthDate.slice(5)) : null;
  const gender = { female: 'Nữ', male: 'Nam', other: 'Khác' }[patient?.gender];
  const mayChange = ['pending', 'confirmed'].includes(row.status) && !row.checked_in_at;
  const paymentOnly = Boolean(row.checked_in_at && !row.full_payment_confirmed_at && row.status === 'confirmed');
  const mayReceive = row.appointment_date === today && !row.clinician_absent && (mayChange || paymentOnly);
  const currentSlots = slotResult?.date === newDate ? slotResult : null;
  const slots = (currentSlots?.slots || []).filter(slot => slot.id !== row.appointment_slot_id && slot.specialty_id === row.specialty_id);
  const needsConsent = ['cancel', 'reschedule'].includes(action);
  const canSave = reason.trim().length >= 5 && (!needsConsent || patientConsent) && (action !== 'reschedule' || slots.some(slot => slot.id === newSlotId));

  function beginAction(next) {
    setAction(next);
    setReason('');
    setError('');
    setPatientConsent(false);
    setNewSlotId('');
    if (next === 'reschedule') { setSlotResult(null); setNewDate(row.appointment_date < today ? today : row.appointment_date); }
  }

  async function submit(event) {
    event.preventDefault();
    if (!mayChange || !action || !canSave || saving) return;
    setSaving(true);
    setError('');
    try {
      await request(`/api/staff/appointments/${row.id}/actions`, {
        method: 'POST', body: JSON.stringify({ action, reason, patientConfirmed: patientConsent, newSlotId: action === 'reschedule' ? newSlotId : null }),
      });
      setAction('');
      onChanged(actions[action].success, action === 'reschedule' ? newDate : undefined);
    } catch (cause) { setError(cause.message); }
    finally { setSaving(false); }
  }

  const close = () => { if (!saving) onClose(); };
  const data = [
    ['Mã lịch hẹn', row.code, 'appointments'], ['Ngày khám', formatDate(row.appointment_date), 'appointments'],
    ['Giờ hẹn', appointmentTime(row), 'clock'], ['Bác sĩ', row.doctors?.full_name || 'Chưa phân công', 'user-plus'],
    ['Chuyên khoa', row.specialty_name || '—', 'layers'], ['Dịch vụ', service, 'layers'],
  ];
  const content = <section aria-label={`Chi tiết lịch ${row.code}`} className="staff-appt-detail-body">
    <header className="staff-appt-detail-heading"><h2 id="staff-appt-detail-title"><Icon name="appointments" />Chi tiết lịch hẹn</h2>
      <button type="button" className="staff-appt-icon-button" aria-label="Đóng chi tiết lịch hẹn" ref={closeButton} onClick={close} disabled={saving}><Icon name="close" size={17} /></button>
    </header>
    <div className="staff-appt-details-scroll">
      <div className="staff-appt-patient"><span><Icon name="patients" size={27} /></span><div><h3>{name}</h3>
        {(gender || age !== null) && <p>{[gender, age !== null ? `${age} tuổi` : ''].filter(Boolean).join(' · ')}</p>}
        {row.patient_code && <p>Mã BN <b>{row.patient_code}</b></p>}
      </div></div>
      <dl className="staff-appt-facts">{data.map(([label, value, icon]) => <div key={label}>
        <dt><Icon name={icon} size={15} />{label}</dt><dd>{value}</dd>
      </div>)}
        <div><dt><Icon name="check" size={15} />Trạng thái</dt><dd><span className={`staff-day-badge tone-${status[1]}`}><i />{status[0]}</span></dd></div>
        <div className="staff-appt-payment-line"><dt><Icon name="payments" size={15} />Thanh toán</dt><dd><span className={`staff-day-badge tone-${payment[1]}`}><i />{payment[0]}</span></dd></div>
      </dl>
      <Timeline row={row} history={timeline} Icon={Icon} />
      {timelineError && <p className="staff-appt-note">Chưa tải được lịch sử xử lý.</p>}
      {mayChange && <section className="staff-appt-manage">
        <h3 ref={actionHeading} tabIndex={-1}>Thao tác lịch hẹn</h3>
        <div className="staff-appt-manage-buttons">
          {Object.entries(actions).filter(([key]) => key !== 'confirm' || row.status === 'pending').map(([key, option]) =>
            <button type="button" key={key} disabled={saving} aria-pressed={action === key} className={`staff-button ${key === 'cancel' ? 'staff-button-danger' : 'staff-button-secondary'}`} onClick={() => beginAction(key)}>{option.label}</button>)}
        </div>
        {action && <form className="staff-appt-action-form" onSubmit={submit}>
          <h4>{actions[action].title}</h4>
          {action === 'reschedule' && <>
            <label><span>Ngày khám mới</span><input type="date" min={today} required value={newDate} disabled={saving} onChange={event => { setNewDate(event.target.value); setNewSlotId(''); setSlotResult(null); }} /></label>
            <label><span>Khung giờ còn trống cùng chuyên khoa</span><select required value={newSlotId} disabled={saving || !slots.length} onChange={event => setNewSlotId(event.target.value)}>
              <option value="">{!currentSlots && newDate ? 'Đang tải khung giờ…' : 'Chọn khung giờ'}</option>
              {slots.map(slot => <option key={slot.id} value={slot.id}>{slot.start_time.slice(0, 5)}–{slot.end_time.slice(0, 5)} · {slot.doctors?.full_name || 'Bác sĩ'}</option>)}
            </select></label>
            {currentSlots && !slots.length && <p className="staff-appt-note" role={currentSlots.error ? 'alert' : 'status'}>{currentSlots.error || 'Không có khung giờ còn chỗ trong ngày đã chọn.'}</p>}
          </>}
          <label><span>Lý do và nội dung đã trao đổi với người bệnh</span><textarea required minLength={5} maxLength={500} rows={3} value={reason} disabled={saving} onChange={event => setReason(event.target.value)} /></label>
          {needsConsent && <label className="staff-patient-confirmation"><input type="checkbox" checked={patientConsent} disabled={saving} onChange={event => setPatientConsent(event.target.checked)} /><span>Người bệnh đã đồng ý với thao tác này.</span></label>}
          {error && <p className="staff-appt-note is-error" role="alert">{error}</p>}
          <div className="staff-appt-manage-buttons"><button type="button" className="staff-button staff-button-secondary" disabled={saving} onClick={() => beginAction('')}>Quay lại</button>
            <button type="submit" className="staff-button staff-button-primary" disabled={!canSave || saving}>{saving ? 'Đang lưu…' : 'Xác nhận thao tác'}</button></div>
        </form>}
      </section>}
    </div>
    <footer className="staff-appt-detail-footer"><button type="button" className="staff-button staff-button-secondary" disabled={saving} onClick={() => onPatient(row)}><Icon name="folder" size={16} />Xem hồ sơ</button>
      {mayReceive && <button type="button" className="staff-button staff-appt-receive" disabled={saving} onClick={() => onReception(row)}><Icon name="user-plus" size={16} />{paymentOnly ? 'Hoàn tất phí' : 'Tiếp nhận'}</button>}
    </footer>
  </section>;

  return compact ? <dialog className="staff-appt-detail staff-appt-dialog" ref={drawer} aria-labelledby="staff-appt-detail-title" onCancel={event => { event.preventDefault(); close(); }}>{content}</dialog>
    : <aside className="staff-appt-detail" aria-labelledby="staff-appt-detail-title">{content}</aside>;
}
