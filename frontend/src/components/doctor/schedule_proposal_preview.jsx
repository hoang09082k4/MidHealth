import { useState } from 'react';
import { ProposalShiftFields } from './schedule_proposal_fields';
import { requestDateRange } from './personal_schedule_requests';
import { conflictLabels } from './schedule_proposal_details';

const weekday = new Intl.DateTimeFormat('vi-VN', { weekday: 'long', timeZone: 'UTC' });
const number = new Intl.NumberFormat('vi-VN');
const visibleDays = 7;
const issue = (slot, conflicts) => slot.error || conflictLabels[conflicts[slot.key]];

function SchedulePreviewShift({ day, shift, conflicts, onShift, onSlot, Icon }) {
  const [editing, setEditing] = useState(null);
  const [slotIndex, setSlotIndex] = useState(-1);
  const [error, setError] = useState('');
  const id = `preview-${day.date}-${shift.id}`;
  const included = shift.slots.filter(slot => !slot.excluded);
  const issueCount = shift.excluded ? 0 : included.filter(slot => issue(slot, conflicts)).length;
  const apply = event => {
    event.preventDefault();
    const message = onShift(editing);
    setError(message || '');
    if (!message) setEditing(null);
  };
  return <details className="proposal-preview-shift">
    <summary>
      <span className="proposal-preview-summary-copy">
        <strong>{shift.name}</strong>
        <small>{shift.startTime} – {shift.endTime} · {shift.excluded ? 'Đã loại ca' : `${included.length} khung giờ`}</small>
      </span>
      {issueCount > 0 && <small className="proposal-conflict">{issueCount} cần xử lý</small>}
      <Icon name="chevron-down" />
    </summary>
    <div className="proposal-preview-shift-body">
      <div className="proposal-inline-actions">
        <label className="proposal-include"><input type="checkbox" checked={!shift.excluded}
          onChange={event => onShift({ excluded: !event.target.checked })} />Giữ ca khám</label>
        {!shift.excluded && <button type="button" className="personal-request-link"
          onClick={() => {
            setError('');
            setEditing(editing ? null : { startTime: shift.startTime, endTime: shift.endTime, duration: shift.duration, capacity: shift.capacity });
          }}>{editing ? 'Đóng chỉnh ca' : 'Chỉnh ca ngày này'}</button>}
      </div>
      {editing && !shift.excluded && <form className="proposal-inline-form" onSubmit={apply}>
        <ProposalShiftFields id={id} values={editing} onChange={(key, value) => setEditing({ ...editing, [key]: value })} />
        <small className="proposal-quiet">Đổi giờ hoặc thời lượng sẽ sinh lại khung giờ của ca.</small>
        {error && <p role="alert" className="proposal-conflict">{error}</p>}
        <button className="secondary" type="submit">Áp dụng cho ca này</button>
      </form>}
      {!shift.excluded && <>
        {shift.remainder > 0 && <small className="proposal-quiet">Còn dư {shift.remainder} phút cuối ca.</small>}
        <ul className="proposal-edit-slots">{shift.slots.map(slot => <li key={slot.key} data-excluded={slot.excluded || undefined}>
          <div className="proposal-slot-line">
            <label className="proposal-include"><input type="checkbox" checked={!slot.excluded} aria-label={`Giữ khung ${slot.startTime}`}
              onChange={event => onSlot(slot.index, { excluded: !event.target.checked })} />
              <span><strong>{slot.startTime} – {slot.endTime}</strong> · {slot.capacity} chỗ</span>
            </label>
            {!slot.excluded && <button type="button" className="personal-request-link" aria-label={`Sửa khung ${slot.startTime}`}
              aria-expanded={slotIndex === slot.index} onClick={() => setSlotIndex(slotIndex === slot.index ? -1 : slot.index)}>
              {slotIndex === slot.index ? 'Xong' : 'Sửa'}
            </button>}
          </div>
          {!slot.excluded && issue(slot, conflicts) && <small className="proposal-conflict">{issue(slot, conflicts)}</small>}
          {!slot.excluded && slotIndex === slot.index && <ProposalShiftFields id={`${id}-${slot.index}`} values={slot} slot
            onChange={(key, value) => onSlot(slot.index, { [key]: value })} />}
        </li>)}</ul>
      </>}
    </div>
  </details>;
}

function DayCapacity({ day, capacity, onChange }) {
  const [draft, setDraft] = useState('');
  const id = `capacity-${day}`;
  return <form className="proposal-day-capacity" onSubmit={event => {
    event.preventDefault();
    if (draft) { onChange(Number(draft)); setDraft(''); }
  }}>
    <label htmlFor={id}>Sức chứa mặc định</label>
    <div className="proposal-day-capacity-controls">
      <input id={id} type="number" required min="1" max="100" value={draft} placeholder={capacity ?? 'Theo ca'}
        onChange={event => setDraft(event.target.value)} />
      <button className="personal-request-link" type="submit" disabled={!draft}>Áp dụng</button>
      {capacity != null && <button className="personal-request-link" type="button" onClick={() => onChange(null)}>Theo ca</button>}
    </div>
  </form>;
}

export default function ScheduleProposalPreview({ compiled, selected, onSelect, overrides, checked, canCheck, busy, onRetry, onDay, onShift, onSlot, Icon }) {
  const [showAll, setShowAll] = useState(false);
  const conflicts = checked?.conflicts || {};
  const activeDays = new Map();
  let totalCapacity = 0;
  let needsAttention = 0;
  for (const slot of compiled.slots) {
    if (!activeDays.has(slot.date)) activeDays.set(slot.date, { shifts: new Set(), count: 0, issues: 0 });
    const day = activeDays.get(slot.date);
    day.shifts.add(slot.shiftId);
    day.count += 1;
    if (issue(slot, conflicts)) { day.issues += 1; needsAttention += 1; }
    if (Number.isInteger(slot.capacity) && slot.capacity >= 1 && slot.capacity <= 100) totalCapacity += slot.capacity;
  }
  const shiftCount = [...activeDays.values()].reduce((sum, day) => sum + day.shifts.size, 0);
  const hasError = Boolean(compiled.error || checked?.error || needsAttention);
  const ready = canCheck && checked && !hasError;
  const message = compiled.error || checked?.error || (needsAttention ? `${number.format(needsAttention)} khung giờ cần xử lý.`
    : !compiled.slots.length ? 'Chọn ít nhất một khung giờ để gửi duyệt.' : ready
      ? 'Không phát hiện xung đột.' : 'Đang đối chiếu với lịch làm việc…');

  return <section className="personal-panel personal-request-form proposal-editor proposal-preview" aria-labelledby="proposal-preview-title">
    <header><h2 id="proposal-preview-title"><Icon name="eye" />Xem trước đề xuất</h2></header>
    <dl className="proposal-totals" aria-label="Tổng quan đề xuất">
      {[
        ['Ngày khám', activeDays.size], ['Ca khám', shiftCount], ['Khung giờ', compiled.slots.length], ['Tổng số chỗ', totalCapacity],
      ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{number.format(value)}</dd></div>)}
    </dl>
    <div className="proposal-status" data-tone={hasError ? 'warning' : ready ? 'success' : 'info'}>
      <p role={checked?.error ? 'alert' : 'status'}><Icon name={ready ? 'check' : 'info'} />{message}</p>
      {checked?.error && <button className="personal-request-link" type="button" onClick={onRetry}>Thử lại</button>}
    </div>
    {compiled.days.length > 0 && <div className="proposal-preview-days">
      {compiled.days.filter((day, index) => showAll || index < visibleDays || day.date === selected).map(day => {
        const expanded = day.date === selected;
        const summary = activeDays.get(day.date);
        const heading = `${weekday.format(new Date(day.date))}, ${requestDateRange(day.date, day.date)}`;
        return <article className="proposal-preview-day" key={day.date} data-open={expanded || undefined}>
          <button type="button" className="proposal-day-summary" aria-expanded={expanded} aria-controls={`day-${day.date}`} onClick={() => onSelect(day.date)}>
            <span className="proposal-preview-summary-copy">
              <strong>{heading}</strong>
              <small>{day.excluded ? 'Đã loại ngày' : `${summary?.shifts.size || 0} ca · ${summary?.count || 0} khung giờ`}</small>
            </span>
            {summary?.issues > 0 && <span className="proposal-conflict">{summary.issues} cần xử lý</span>}
            <Icon name="chevron-down" />
          </button>
          {expanded && <fieldset id={`day-${day.date}`} className="proposal-preview-day-body" disabled={Boolean(busy)}>
            <legend className="mh-visually-hidden">Điều chỉnh {heading}</legend>
            <div className="proposal-preview-actions">
              <label className="proposal-include"><input type="checkbox" checked={!day.excluded}
                onChange={event => onDay(day.date, { excluded: !event.target.checked })} />Giữ ngày khám</label>
              {!day.excluded && <DayCapacity key={day.date} day={day.date} capacity={overrides[day.date]?.capacity}
                onChange={capacity => onDay(day.date, { capacity })} />}
            </div>
            {!day.excluded && day.shifts.map(shift => <SchedulePreviewShift key={shift.id} day={day} shift={shift} conflicts={conflicts}
              onShift={change => onShift(day.date, shift.id, change)} onSlot={(index, change) => onSlot(day.date, shift.id, index, change)} Icon={Icon} />)}
          </fieldset>}
        </article>;
      })}
      {compiled.days.length > visibleDays && <button type="button" className="personal-request-link" onClick={() => setShowAll(!showAll)}>
        {showAll ? 'Thu gọn danh sách ngày' : `Xem tất cả ${compiled.days.length} ngày`}
      </button>}
    </div>}
  </section>;
}
