import { useEffect, useRef, useState } from 'react';
import { FormField } from './clinical_workspace_components';
import { formatScheduleDate, parseScheduleDate, parseScheduleTime } from './schedule_input_format';

const timeLabel = value => value?.slice(0, 5) || '—';
const newDraft = date => ({ date: formatScheduleDate(date), startTime: '07:30', endTime: '08:00', capacity: 1 });
const minutesOf = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const clockWithSeconds = time => time?.length === 5 ? `${time}:00` : time;

function useSlotDay(loadSlots, doctorId, date, revision) {
  const [result, setResult] = useState(null);
  const key = `${doctorId}/${date}/${revision}`;
  useEffect(() => {
    if (!doctorId || !date) return undefined;
    let active = true;
    loadSlots(doctorId, date).then(
      data => { if (active) setResult({ key, slots: data.slots || [] }); },
      cause => { if (active) setResult({ key, error: cause.message }); },
    );
    return () => { active = false; };
  }, [doctorId, date, key, loadSlots]);
  return result?.key === key ? result : null;
}

function SlotDayContext({ date, loading, result, openSlots, overlap, onRetry, Icon }) {
  return <aside className="department-slot-context" aria-labelledby="department-slot-context-title">
    <header><Icon name="schedule" /><div>
      <h3 id="department-slot-context-title">Lịch trong ngày</h3>
      {date && <span>{formatScheduleDate(date)}</span>}
    </div></header>
    {!date ? <p>Chọn ngày khám để xem các khung giờ đã mở.</p>
      : loading ? <p role="status">Đang tải lịch trong ngày…</p>
        : result?.error ? <div className="department-slot-context-error">
          <p>Chưa tải được lịch trong ngày.</p>
          <button type="button" onClick={onRetry}>Thử lại</button>
        </div> : openSlots.length ? <ul aria-label="Khung giờ đang mở">{openSlots.map(slot => (
          <li key={slot.id} className={slot.id === overlap?.id ? 'is-overlap' : undefined}>
            <span>{timeLabel(slot.start_time)} – {timeLabel(slot.end_time)}</span>
            {slot.id === overlap?.id && <small>Trùng giờ</small>}
          </li>
        ))}</ul> : <p>Chưa có khung giờ khác đang mở.</p>}
  </aside>;
}

export default function DepartmentSlotDialog({ selection, doctors, headId, today, clinicTime, getAbsence, loadSlots, saveSlot, onClose, onChanged, Icon }) {
  const dialog = useRef(null);
  const closeButton = useRef(null);
  const form = useRef(null);
  const dateInput = useRef(null);
  const nativeDate = useRef(null);
  const [doctorId, setDoctorId] = useState(selection.doctorId || doctors.find(doctor => doctor.id === headId)?.id || doctors[0]?.id || '');
  const [draft, setDraft] = useState(() => selection.mode === 'create' ? newDraft(selection.date) : null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [checked, setChecked] = useState(false);
  const date = selection.date;
  const absence = getAbsence(doctorId, date);
  const isDetail = selection.mode === 'detail';
  const editing = Boolean(draft);
  const editingId = draft?.id;
  const draftDate = draft ? parseScheduleDate(draft.date) : '';
  const startTime = draft ? parseScheduleTime(draft.startTime) : '';
  const endTime = draft ? parseScheduleTime(draft.endTime) : '';
  const validContextDate = draftDate && draftDate >= today ? draftDate : '';
  const current = useSlotDay(loadSlots, doctorId, isDetail ? date : '', revision);
  const draftDay = useSlotDay(loadSlots, doctorId, isDetail && validContextDate === date ? '' : validContextDate, revision);
  const context = isDetail && validContextDate === date ? current : draftDay;
  const openSlots = (context?.slots || []).filter(slot => slot.is_active && slot.id !== editingId);
  const duration = startTime && endTime ? minutesOf(endTime) - minutesOf(startTime) : 0;
  const overlap = duration > 0 && openSlots.find(slot => slot.start_time && slot.end_time
    && clockWithSeconds(slot.start_time) < clockWithSeconds(endTime)
    && clockWithSeconds(slot.end_time) > clockWithSeconds(startTime));
  const blockTime = Boolean(draft?.id && draft.occupied);
  const draftAbsence = Boolean(draftDate && getAbsence(doctorId, draftDate));
  const capacity = Number(draft?.capacity);
  const minimumCapacity = Math.max(1, draft?.occupied || 0);
  const capacityValid = Number.isInteger(capacity) && capacity >= minimumCapacity && capacity <= 100;
  const dateError = !draftDate ? 'Nhập ngày hợp lệ theo dạng DD/MM/YYYY.'
    : draftDate < today ? 'Chọn ngày hôm nay hoặc sau đó.' : '';
  const startError = !startTime ? 'Nhập giờ bắt đầu theo dạng HH:mm.'
    : draftDate === today && startTime <= clinicTime() ? 'Giờ bắt đầu đã qua. Chọn giờ muộn hơn.' : '';
  const endError = !endTime ? 'Nhập giờ kết thúc theo dạng HH:mm.'
    : startTime && duration <= 0 ? 'Giờ kết thúc phải sau giờ bắt đầu.' : '';

  useEffect(() => {
    const modal = dialog.current;
    const trigger = document.activeElement;
    modal.showModal();
    closeButton.current.focus();
    return () => {
      modal.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  const change = (field, value) => {
    setError('');
    setDraft(previous => ({ ...previous, [field]: value }));
  };
  const openEditor = slot => {
    setError('');
    setNotice('');
    setChecked(false);
    setDraft(slot ? {
      id: slot.id, date: formatScheduleDate(slot.slot_date), startTime: timeLabel(slot.start_time), endTime: timeLabel(slot.end_time),
      capacity: slot.capacity, occupied: slot.total_booked_count ?? slot.booked_count ?? 0,
    } : newDraft(date));
  };
  useEffect(() => {
    if (isDetail && editing) form.current?.scrollIntoView({ block: 'nearest' });
  }, [isDetail, editing, editingId]);

  const mutate = async (id, values, message, dismiss = false) => {
    if (busy || !doctorId) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await saveSlot(doctorId, id, values);
      if (dismiss) {
        onChanged(message, values.date, doctorId);
        onClose();
      } else {
        onChanged('');
        setDraft(null);
        setNotice(message);
        setRevision(value => value + 1);
      }
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  };

  const submit = event => {
    event.preventDefault();
    setChecked(true);
    const invalid = dateError || draftAbsence ? '#slot-date' : startError ? '#slot-start'
      : endError || overlap ? '#slot-end' : !capacityValid ? '#slot-capacity' : '';
    if (invalid) {
      window.requestAnimationFrame(() => form.current?.querySelector(invalid)?.focus());
      return;
    }
    mutate(editingId, { date: draftDate, startTime, endTime, capacity },
      editingId ? 'Đã cập nhật khung giờ.' : 'Đã mở khung giờ nhận khám.', !isDetail);
  };

  const openDatePicker = () => {
    try {
      if (nativeDate.current?.showPicker) { nativeDate.current.showPicker(); return; }
    } catch { /* The date can also be typed into the visible field. */ }
    dateInput.current?.focus();
  };

  return <dialog ref={dialog} className="department-slot-dialog" aria-labelledby="department-slot-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <header className="department-slot-header">
      <div className="department-slot-title-group">
        <span className="department-slot-title-icon"><Icon name="schedule" /></span>
        <div><h2 id="department-slot-title">{isDetail ? `Khung giờ ngày ${formatScheduleDate(date)}` : 'Tạo khung giờ'}</h2>
          {!isDetail && <p>Khung giờ nhận đặt lịch ngay sau khi được mở.</p>}</div>
      </div>
      <button type="button" ref={closeButton} className="head-schedule-icon" aria-label="Đóng cửa sổ lịch" onClick={onClose} disabled={busy}><Icon name="close" /></button>
    </header>
    <div className="department-slot-body">
      {notice && <p className="doctor-notice" role="status">{notice}</p>}
      {error && !draft && <p className="doctor-error" role="alert">{error}</p>}
      {isDetail && <>
        <p className="department-slot-doctor">{doctors.find(doctor => doctor.id === doctorId)?.full_name || 'Bác sĩ'}</p>
        {absence && <p className="department-slot-note">{absence === 'hold' ? 'Lịch đặt đang tạm giữ do yêu cầu nghỉ khẩn chưa được xử lý.' : 'Bác sĩ không nhận lịch trong ngày này.'}</p>}
        {!current ? <p role="status">Đang tải khung giờ…</p> : current.error ?
          <div className="department-slot-alert" role="alert"><span>{current.error}</span><button type="button" onClick={() => setRevision(value => value + 1)}>Thử lại</button></div> :
          current.slots.length ? <ul className="department-slot-list">{current.slots.map(slot => {
            const occupied = slot.total_booked_count ?? slot.booked_count ?? 0;
            const elapsed = date < today || (date === today && timeLabel(slot.start_time) <= clinicTime());
            return <li key={slot.id}>
              <div><strong>{timeLabel(slot.start_time)} – {timeLabel(slot.end_time)}</strong><small>{occupied}/{slot.capacity} đã giữ chỗ{slot.referral_count ? ` · ${slot.referral_count} lượt chuyển khoa` : ''}</small></div>
              <span className={`head-schedule-chip is-${slot.is_active && !absence ? 'morning' : 'closed'}`}>{slot.is_active ? absence ? 'Tạm giữ' : 'Đang mở' : 'Đã đóng'}</span>
              <div className="department-slot-actions">
                <button type="button" disabled={busy || elapsed || Boolean(absence)} onClick={() => openEditor(slot)}>Sửa</button>
                <button type="button" disabled={busy || elapsed || (slot.is_active ? occupied > 0 : Boolean(absence))}
                  title={slot.is_active && occupied > 0 ? 'Khung giờ đang có lượt giữ chỗ' : undefined}
                  onClick={() => mutate(slot.id, { isActive: !slot.is_active }, slot.is_active ? 'Đã đóng khung giờ.' : 'Đã mở lại khung giờ.')}>{slot.is_active ? 'Đóng' : 'Mở lại'}</button>
              </div>
            </li>;
          })}</ul> : <p>Chưa có khung giờ trong ngày này.</p>}
        {!draft && date >= today && !absence && <button type="button" className="doctor-primary-action department-slot-add" onClick={() => openEditor(null)}><Icon name="plus" />Thêm khung giờ</button>}
      </>}

      {draft && <form ref={form} className="department-slot-form" onSubmit={submit} noValidate>
        {isDetail && <h3>{draft.id ? 'Chỉnh sửa khung giờ' : 'Thêm khung giờ'}</h3>}
        <div className="department-slot-editor-grid">
          <div className="department-slot-fields">
            {!isDetail && <FormField label="Bác sĩ" htmlFor="department-slot-doctor" required>
              <select id="department-slot-doctor" required value={doctorId} onChange={event => { setDoctorId(event.target.value); setError(''); }} disabled={busy}>
                {doctors.map(doctor => <option key={doctor.id} value={doctor.id}>{doctor.full_name}</option>)}
              </select>
            </FormField>}
            <FormField label="Ngày khám" htmlFor="slot-date" required
              error={draftAbsence ? 'Bác sĩ không nhận lịch vào ngày đã chọn.' : (checked && dateError) || undefined}>
              {fieldProps => <div className="department-slot-input">
                <input {...fieldProps} ref={dateInput} id="slot-date" required inputMode="numeric" placeholder="DD/MM/YYYY" maxLength={10} value={draft.date}
                  disabled={busy || blockTime} onChange={event => change('date', event.target.value)}
                  onBlur={() => { if (draftDate && draft.date !== formatScheduleDate(draftDate)) change('date', formatScheduleDate(draftDate)); }} />
                <button type="button" className="department-slot-calendar-button" aria-label="Mở lịch chọn ngày khám" onClick={openDatePicker} disabled={busy || blockTime}>
                  <Icon name="schedule" />
                </button>
                <input ref={nativeDate} className="department-slot-native-date" type="date" lang="vi-VN" tabIndex={-1} aria-hidden="true"
                  min={today} value={draftDate} disabled={busy || blockTime} onChange={event => change('date', formatScheduleDate(event.target.value))} />
              </div>}
            </FormField>
            <div className="department-slot-time">
              {[['slot-start', 'Bắt đầu', 'startTime', checked && startError], ['slot-end', 'Kết thúc', 'endTime', checked && endError]].map(([id, label, field, fieldError]) => (
                <FormField key={id} label={label} htmlFor={id} required error={fieldError || undefined}>
                  {fieldProps => <div className="department-slot-input">
                    <input {...fieldProps} id={id} required inputMode="numeric" placeholder="HH:mm" maxLength={5} value={draft[field]} disabled={busy || blockTime}
                      onChange={event => change(field, event.target.value)}
                      onBlur={event => { const value = parseScheduleTime(event.target.value); if (value && value !== draft[field]) change(field, value); }} />
                    <span className="department-slot-input-icon"><Icon name="clock" /></span>
                  </div>}
                </FormField>
              ))}
            </div>
            {overlap && <p className="department-slot-overlap" role="alert">
              Trùng khung giờ {timeLabel(overlap.start_time)} – {timeLabel(overlap.end_time)}. Chọn giờ khác.
            </p>}
            <FormField label="Sức chứa" htmlFor="slot-capacity" required
              error={checked && !capacityValid ? `Nhập số nguyên từ ${minimumCapacity} đến 100.` : undefined}
              hint={blockTime ? `Đã có ${draft.occupied} lượt giữ chỗ. Giờ khám đã được khóa.` : undefined}>
              {fieldProps => <div className="department-slot-capacity">
                <input {...fieldProps} id="slot-capacity" required type="number" min={minimumCapacity} max="100"
                  value={draft.capacity} disabled={busy} onChange={event => change('capacity', event.target.value)} />
                <span>bệnh nhân</span>
              </div>}
            </FormField>
          </div>
          <SlotDayContext date={validContextDate} loading={!context && Boolean(doctorId && validContextDate)} result={context}
            openSlots={openSlots} overlap={overlap} onRetry={() => setRevision(value => value + 1)} Icon={Icon} />
        </div>
        {error && <p className="doctor-error" role="alert">{error}</p>}
        <footer>
          {duration > 0 && <span className="department-slot-duration"><Icon name="clock" />{duration} phút</span>}
          <div>
            <button type="button" className="secondary" disabled={busy} onClick={isDetail ? () => { setDraft(null); setError(''); } : onClose}>Hủy</button>
            <button className="doctor-primary-action" type="submit" disabled={busy || !doctorId || draftAbsence || Boolean(overlap)}>{busy ? 'Đang lưu…' : draft.id ? 'Lưu thay đổi' : 'Mở khung giờ'}</button>
          </div>
        </footer>
      </form>}
    </div>
  </dialog>;
}
