import { useEffect, useState } from 'react';
import { requestDateRange, requestSlotTime, RequestStatus } from './personal_schedule_requests';
import './schedule_proposals.css';

export const proposalPath = '/api/doctor/schedule-proposals';
export const proposalStatuses = {
  draft: 'Bản nháp', pending: 'Chờ duyệt', approved: 'Đã duyệt', partially_approved: 'Duyệt một phần',
  returned: 'Cần chỉnh sửa', rejected: 'Đã từ chối',
};
export const conflictLabels = {
  past: 'Khung giờ đã bắt đầu', horizon: 'Ngoài thời hạn lập lịch',
  leave: 'Trùng ngày nghỉ hoặc yêu cầu nghỉ đang chờ', published: 'Trùng lịch hiện có',
  pending: 'Trùng đề xuất khác đang chờ duyệt', overlap: 'Chồng lấn trong đề xuất',
};
export const proposalPeriod = row => row.slot_date ? requestDateRange(row.slot_date, row.last_slot_date || row.slot_date) : 'Chưa chọn lịch';
export const proposalSize = row => row.mode || row.plan
  ? `${row.day_count} ngày · ${row.shift_count} ca · ${row.slot_count} khung giờ`
  : requestSlotTime(row);

export function useScheduleProposalDetail(api, id, revision) {
  const [result, setResult] = useState(null);
  const key = `${id}/${revision}`;
  useEffect(() => {
    if (!id) return;
    let active = true;
    api(`${proposalPath}/${id}`).then(
      data => { if (active) setResult({ key, data }); },
      error => { if (active) setResult({ key, error: error.message }); },
    );
    return () => { active = false; };
  }, [api, id, key]);
  return result?.key === key ? result : null;
}

function groupSlots(slots) {
  const days = new Map();
  for (const slot of slots) {
    if (!days.has(slot.slot_date)) days.set(slot.slot_date, new Map());
    const shifts = days.get(slot.slot_date);
    if (!shifts.has(slot.shift_key)) shifts.set(slot.shift_key, []);
    shifts.get(slot.shift_key).push(slot);
  }
  return days;
}

export function ProposalSlotGroups({ proposal, selection, onToggle, disabled, conflicts = proposal.conflicts || {} }) {
  const days = groupSlots(proposal.slots || []);
  const selectable = slots => slots.filter(slot => !conflicts[slot.slot_key]).map(slot => slot.id);
  const bulk = (label, slots) => {
    const ids = selectable(slots);
    return onToggle && ids.length > 0 && <label className="proposal-select-group">
      <input type="checkbox" checked={ids.every(id => selection.has(id))} disabled={disabled}
        onChange={event => onToggle(ids, event.target.checked)} />{label}
    </label>;
  };
  return <div className="proposal-slot-groups">{[...days.entries()].map(([date, shifts], dayIndex) => {
    const daySlots = [...shifts.values()].flat();
    return <details key={date} open={dayIndex === 0 || undefined}>
      <summary>{requestDateRange(date, date)} · {daySlots.length} khung giờ</summary>
      <div className="proposal-slot-group-body">
        {bulk('Chọn cả ngày', daySlots)}
        {[...shifts.entries()].map(([key, slots]) => <fieldset key={key}>
          <legend>{slots[0].shift_name}</legend>
          {bulk('Chọn cả ca', slots)}
          {slots.map(slot => {
            const conflict = conflicts[slot.slot_key];
            const label = `${requestSlotTime(slot)} · ${slot.capacity} chỗ`;
            return <div className="proposal-slot-line" key={slot.id}>
              {onToggle ? <label><input type="checkbox" checked={selection.has(slot.id)} disabled={disabled || Boolean(conflict)}
                onChange={event => onToggle([slot.id], event.target.checked)} />{label}</label> : <span>{label}</span>}
              {conflict ? <small className="proposal-conflict">{conflictLabels[conflict]}</small>
                : !onToggle && <RequestStatus status={slot.status} labels={proposalStatuses} />}
            </div>;
          })}
        </fieldset>)}
      </div>
    </details>;
  })}</div>;
}
