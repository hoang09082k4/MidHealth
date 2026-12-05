import { useEffect, useMemo, useRef, useState } from 'react';
import { makeSchedulePlan, maxAdvanceDays, maxPlanDays, maxPlanShifts, planModeLabels, scheduleDate } from '../../../../shared/schedule_proposal_plan.mjs';
import { FormField } from './clinical_workspace_components';
import { SchedulePeriodPicker } from './department_schedule';
import { ScheduleDateInput, RequestHistory, RequestScheduleFeed, RequestStatus, requestDateRange, requestSlotTime, useRequestSchedule } from './personal_schedule_requests';
import { ProposalSlotGroups, proposalPath, proposalPeriod, proposalSize, proposalStatuses, useScheduleProposalDetail } from './schedule_proposal_details';
import { ProposalShiftTemplates, shiftPresets } from './schedule_proposal_fields';
import ScheduleProposalPreview from './schedule_proposal_preview';

const weekdays = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const dayIndex = date => new Date(date).getUTCDay();
const clock = value => value?.slice(0, 5) || '';
const dateLabel = date => requestDateRange(date, date);
const modeLabels = { single: 'Một ngày', range: 'Nhiều ngày', weekly: 'Định kỳ' };
const newShift = (id, type = 'morning') => ({ id, ...shiftPresets[type], duration: 30, capacity: 1 });
const newPlan = today => ({ mode: 'single', startDate: scheduleDate(today, 1), endDate: scheduleDate(today, 1),
  weekdays: [1, 2, 3, 4, 5], shifts: [newShift('1')], overrides: {} });
const clockFormat = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dateFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' });
const dateTime = value => value ? dateFormat.format(new Date(value)) + ' · ' + clockFormat.format(new Date(value)) : '—';
const payload = body => ({ method: 'POST', body: JSON.stringify(body) });

async function readScheduleView(api, path, options, isValid) {
  try {
    const data = await api(path, options);
    if (!isValid(data)) throw new Error('API lịch trả về dữ liệu không hợp lệ. Kiểm tra phiên bản máy chủ rồi thử lại.');
    return data;
  } catch (error) {
    if (error.status === 405 && !error.code) throw new Error('API lịch đang chạy phiên bản cũ. Cập nhật và khởi động lại backend MidHealth rồi tải lại.');
    throw error;
  }
}

function proposalId() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

const calendarLabels = { published: 'Đã công bố', preview: 'Đang soạn', pending: 'Chờ duyệt', leaves: 'Lịch nghỉ' };
function CalendarEvents({ state, events }) {
  if (!events.length) return null;
  if (state === 'leaves') return <div className="proposal-calendar-event" data-state={state}>
    {events.some(row => row.status === 'approved') ? 'Nghỉ đã ghi nhận' : 'Nghỉ chờ duyệt'}
  </div>;
  const groups = new Map();
  for (const row of events) {
    const label = row.shiftName || row.shift_name || calendarLabels[state];
    const key = row.shiftId || label;
    if (!groups.has(key)) groups.set(key, { label, slots: [] });
    groups.get(key).slots.push(row);
  }
  return [...groups.entries()].map(([key, { label, slots }]) => <details className="proposal-calendar-event" data-state={state} key={key}>
    <summary title={`${calendarLabels[state]} · ${label} · ${slots.length} khung giờ`}>{label} · {slots.length}</summary>
    <ul>{slots.map((row, index) => <li key={row.key || row.id || index}>
      {requestSlotTime(row)}{row.action === 'update' ? ' · Đổi lịch' : ''}
    </li>)}</ul>
  </details>);
}

function ProposalCalendar({ api, today, anchor, onAnchor, selected, onSelect, revision, compiled, Icon, calendarRef }) {
  const from = scheduleDate(anchor, -((dayIndex(anchor) + 6) % 7));
  const to = scheduleDate(from, 6);
  const key = `${from}/${revision}`;
  const [data, setData] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    readScheduleView(api, `${proposalPath}/calendar?${new URLSearchParams({ from, to })}`, { method: 'GET' },
      data => data && ['published', 'pending', 'leaves'].every(key => Array.isArray(data[key]))).then(
      value => { if (active) setData({ key, retry, value }); },
      error => { if (active) setData({ key, retry, error: error.message }); },
    );
    return () => { active = false; };
  }, [api, from, to, key, retry]);
  const current = data?.key === key && data.retry === retry ? data : null;
  const dates = Array.from({ length: 7 }, (_, index) => scheduleDate(from, index));
  const live = current?.value;
  const empty = live && !live.published.length && !live.pending.length && !live.leaves.length
    && !compiled.slots.some(slot => slot.date >= from && slot.date <= to);
  return <section ref={calendarRef} className="personal-panel proposal-calendar" aria-label="Lịch tuần của bác sĩ">
    <header><h2><Icon name="schedule" />Lịch tuần</h2>
      <div className="proposal-week-controls">
        <button type="button" className="head-schedule-icon" aria-label="Tuần trước" onClick={() => onAnchor(scheduleDate(anchor, -7))}><Icon name="chevron-left" /></button>
        <SchedulePeriodPicker label={requestDateRange(from, to)} value={anchor} ariaLabel="Chọn tuần xem lịch" onChange={value => value && onAnchor(value)} Icon={Icon} />
        <button type="button" className="head-schedule-icon" aria-label="Tuần sau" onClick={() => onAnchor(scheduleDate(anchor, 7))}><Icon name="chevron-right" /></button>
        <button type="button" className="personal-request-link" onClick={() => onAnchor(today)}>Hôm nay</button>
      </div>
    </header>
    <ul className="proposal-calendar-legend">{Object.entries(calendarLabels).map(([state, label]) => <li key={state} data-state={state}>{label}</li>)}</ul>
    {!current && <p className="proposal-quiet" role="status">Đang tải lịch tuần…</p>}
    {current?.error && <div className="proposal-status" data-tone="warning"><p role="alert">{current.error}</p>
      <button type="button" className="personal-request-link" onClick={() => setRetry(retry + 1)}>Thử lại</button></div>}
    {empty && <p className="proposal-quiet" role="status">Tuần này chưa có lịch khám hoặc ngày nghỉ.</p>}
    <div className="proposal-calendar-grid">{dates.map(date => {
      const preview = compiled.slots.filter(slot => slot.date === date)
        .map(slot => ({ ...slot, start_time: slot.startTime, end_time: slot.endTime }));
      const hasPlan = compiled.days.some(day => day.date === date);
      const label = <><span>{weekdays[dayIndex(date)]}</span><strong>{dateLabel(date)}</strong></>;
      return <article key={date} data-today={date === today || undefined} data-selected={selected === date || undefined}>
        {hasPlan ? <button type="button" aria-pressed={date === selected} aria-label={`Xem ngày ${dateLabel(date)}`}
          onClick={() => onSelect(date)}>{label}</button> : <div className="proposal-calendar-day-label">{label}</div>}
        <CalendarEvents state="leaves" events={(live?.leaves || []).filter(leave => leave.start_date <= date && date <= leave.end_date)} />
        <CalendarEvents state="published" events={(live?.published || []).filter(slot => slot.slot_date === date)} />
        <CalendarEvents state="pending" events={(live?.pending || []).filter(slot => slot.slot_date === date)} />
        <CalendarEvents state="preview" events={preview} />
      </article>;
    })}</div>
  </section>;
}

export default function PersonalScheduleProposals({ api, today, timeNow, doctorId, clinicName, specialtyName, onSaved, initialId, Icon }) {
  const [plan, setPlan] = useState(() => newPlan(today));
  const [note, setNote] = useState('');
  const [identity, setIdentity] = useState(() => ({ id: proposalId(), version: 0, parentProposalId: null }));
  const [date, setDate] = useState('');
  const [anchor, setAnchor] = useState(plan.startDate);
  const [selection, setSelection] = useState(initialId || '');
  const [revision, setRevision] = useState(0);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyResult, setHistoryResult] = useState(null);
  const [check, setCheck] = useState(null);
  const [busy, setBusy] = useState('');
  const [feedback, setFeedback] = useState(null);
  const form = useRef(null);
  const calendarRef = useRef(null);
  const workSchedule = useRequestSchedule({ api, today, timeNow, doctorId, revision, active: true });
  const compiled = useMemo(() => makeSchedulePlan(plan, today), [plan, today]);
  const localErrors = compiled.slots.filter(slot => slot.error).length;
  const canCheck = !compiled.error && !localErrors && Boolean(compiled.slots.length);
  const checked = check?.plan === plan && check.revision === revision ? check : null;
  const conflictCount = Object.keys(checked?.conflicts || {}).length;
  const detailRecord = useScheduleProposalDetail(api, selection, revision);
  const detail = detailRecord?.data;
  const historyKey = `${historyPage}/${revision}`;
  const historyRecord = historyResult?.key === historyKey ? historyResult : null;
  const historyData = historyRecord?.data;

  useEffect(() => {
    const refreshOnReturn = () => {
      if (document.visibilityState === 'visible') setRevision(value => value + 1);
    };
    document.addEventListener('visibilitychange', refreshOnReturn);
    return () => document.removeEventListener('visibilitychange', refreshOnReturn);
  }, []);

  useEffect(() => {
    let active = true;
    api(`${proposalPath}?${new URLSearchParams({ action: 'create', page: historyPage })}`).then(
      data => { if (active) setHistoryResult({ key: historyKey, data }); },
      error => { if (active) setHistoryResult({ key: historyKey, error: error.message }); },
    );
    return () => { active = false; };
  }, [api, historyKey, historyPage]);

  useEffect(() => {
    if (!canCheck) return;
    let active = true;
    const timer = window.setTimeout(() => readScheduleView(api, `${proposalPath}/preview`, payload({ plan }),
      data => data?.conflicts && typeof data.conflicts === 'object' && !Array.isArray(data.conflicts)).then(
      value => { if (active) setCheck({ plan, revision, conflicts: value.conflicts }); },
      error => { if (active) setCheck({ plan, revision, error: error.message }); },
    ), 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [api, canCheck, plan, revision]);

  const startOn = startDate => {
    setPlan(current => ({ ...current, startDate, endDate: current.endDate < startDate ? startDate : current.endDate }));
    if (startDate) setAnchor(startDate);
    setDate('');
  };
  const editTemplate = (id, key, value) => {
    const old = plan.shifts.find(shift => shift.id === id);
    const regenerate = ['startTime', 'endTime', 'duration'].includes(key) && String(old[key]) !== String(value);
    const overrides = { ...plan.overrides };
    let resetSlots = false;
    if (regenerate) {
      for (const [date, day] of Object.entries(overrides)) {
        const shift = day?.shifts?.[id];
        if (!shift || key in shift || !Object.keys(shift.slots || {}).length) continue;
        overrides[date] = { ...day, shifts: { ...day.shifts, [id]: { ...shift, slots: {} } } };
        resetSlots = true;
      }
    }
    setPlan({ ...plan, overrides, shifts: plan.shifts.map(shift => shift.id === id ? { ...shift, [key]: value } : shift) });
    if (resetSlots) setFeedback({ text: 'Đã sinh lại các khung giờ của ca theo cấu hình mới.' });
  };
  const patchDay = (day, update) => ({ ...plan, overrides: { ...plan.overrides, [day]: { ...plan.overrides[day], ...update } } });
  const editShift = (day, id, change) => {
    const shifts = plan.overrides[day]?.shifts || {};
    const previous = shifts[id] || {};
    const minutesChanged = ['startTime', 'endTime', 'duration'].some(key => key in change && String(change[key]) !== String(previous[key] ?? plan.shifts.find(shift => shift.id === id)?.[key]));
    const next = patchDay(day, { shifts: { ...shifts, [id]: { ...previous, ...(minutesChanged ? { slots: {} } : {}), ...change } } });
    const error = makeSchedulePlan(next, today).error;
    if (!error) setPlan(next);
    return error;
  };
  const editSlot = (day, id, index, change) => {
    const slots = plan.overrides[day]?.shifts?.[id]?.slots || {};
    return editShift(day, id, { slots: { ...slots, [index]: { ...slots[index], ...change } } });
  };
  const loadEditor = (row, fork = false) => {
    const startDate = row.slot_date || scheduleDate(today, 1);
    const selectedPlan = row.plan || { ...newPlan(today), startDate, endDate: startDate,
      shifts: [{ ...newShift('1'), startTime: clock(row.start_time), endTime: clock(row.end_time), capacity: row.capacity,
        duration: Math.round((Date.parse(`2000-01-01T${row.end_time}Z`) - Date.parse(`2000-01-01T${row.start_time}Z`)) / 60000) }] };
    setPlan(selectedPlan); setNote(row.request_note || '');
    setIdentity(fork ? { id: proposalId(), version: 0, parentProposalId: row.id }
      : { id: row.id, version: row.version, parentProposalId: row.parent_proposal_id });
    setAnchor(selectedPlan.startDate || startDate); setDate('');
    setFeedback(null);
    form.current?.scrollIntoView({ block: 'start' });
  };
  const reset = (keepWeek = false) => {
    const next = newPlan(today);
    setPlan(next); setNote(''); setIdentity({ id: proposalId(), version: 0, parentProposalId: null });
    if (!keepWeek) setAnchor(next.startDate);
    setDate('');
  };
  const save = async mode => {
    if (busy || (mode === 'submit' && (!canCheck || !checked || checked.error || conflictCount))) return;
    setBusy(mode); setFeedback(null);
    try {
      const row = await api(proposalPath, payload({ ...identity, plan, mode, note }));
      if (mode === 'submit') reset(true);
      else setIdentity(current => ({ ...current, version: row.version }));
      setFeedback({ text: mode === 'submit' ? 'Đã gửi đề xuất lịch.' : 'Đã lưu bản nháp.' });
      setSelection(row.id);
      setHistoryPage(1);
      setRevision(value => value + 1);
      onSaved();
    } catch (error) {
      setFeedback({ text: error.message, error: true });
      setRevision(value => value + 1);
    } finally { setBusy(''); }
  };
  const history = (historyData?.proposals || []).map(row => ({ ...row, key: row.id, title: planModeLabels[row.mode] || 'Bổ sung khung giờ' }));
  const historyError = historyRecord?.error;
  const dateField = <FormField label={plan.mode === 'single' ? 'Ngày khám' : 'Từ ngày'} htmlFor="proposal-date" required>
    <ScheduleDateInput key={identity.id} id="proposal-date" label={plan.mode === 'single' ? 'Ngày khám' : 'Từ ngày'}
      value={plan.startDate} min={today} max={scheduleDate(today, maxAdvanceDays)} onChange={startOn} Icon={Icon} />
  </FormField>;
  return <div className="personal-screen proposal-workspace">
    <div className="proposal-main">
      <form className="personal-panel personal-request-form proposal-editor" ref={form} onSubmit={event => { event.preventDefault(); save('submit'); }}>
        <header><h2><Icon name="appointments" />{identity.parentProposalId ? 'Chỉnh sửa đề xuất' : 'Tạo đề xuất lịch khám'}</h2>
          {(identity.version > 0 || identity.parentProposalId) && <button type="button" className="personal-request-link" disabled={Boolean(busy)} onClick={() => reset()}>Đề xuất mới</button>}
        </header>
        {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'doctor-error' : 'doctor-notice'}>{feedback.text}</p>}
        <fieldset className="personal-request-fields proposal-config" disabled={Boolean(busy)}>
          <div className="personal-request-full proposal-context-fields" data-single={plan.mode === 'single' || undefined}>
            <FormField label="Cơ sở / phòng khám">
              <span className="personal-request-value"><Icon name="building" />{clinicName}</span>
            </FormField>
            {plan.mode === 'single' && dateField}
            <FormField label="Chuyên khoa">
              <span className="personal-request-value"><Icon name="stethoscope" />{specialtyName}</span>
            </FormField>
          </div>
          <fieldset className="personal-request-full proposal-modes">
            <legend>Phạm vi áp dụng</legend>
            {Object.entries(modeLabels).map(([value, label]) => <label key={value}>
              <input type="radio" name="proposal-mode" value={value} checked={plan.mode === value}
                onChange={() => { setPlan({ ...plan, mode: value }); setDate(''); }} /><span>{label}</span>
            </label>)}
          </fieldset>
          {plan.mode !== 'single' && dateField}
          {plan.mode !== 'single' && <FormField label="Đến ngày" htmlFor="proposal-last-date" required >
            <ScheduleDateInput key={identity.id} id="proposal-last-date" label="Đến ngày" value={plan.endDate} min={plan.startDate || today}
              max={scheduleDate(today, maxAdvanceDays)} onChange={endDate => setPlan({ ...plan, endDate })} Icon={Icon} />
          </FormField>}
          {plan.mode === 'weekly' && <fieldset className="personal-request-full proposal-weekdays"><legend>Ngày làm việc trong tuần</legend>
            {[1, 2, 3, 4, 5, 6, 0].map(index => <label key={index}><input type="checkbox" checked={plan.weekdays.includes(index)}
              onChange={event => setPlan({ ...plan, weekdays: event.target.checked ? [...plan.weekdays, index] : plan.weekdays.filter(day => day !== index) })} />{weekdays[index]}</label>)}
          </fieldset>}
          <ProposalShiftTemplates shifts={plan.shifts} onChange={editTemplate} limit={maxPlanShifts} Icon={Icon}
            onAdd={type => setPlan({ ...plan, shifts: [...plan.shifts, newShift(proposalId(), type)] })}
            onRemove={id => setPlan({ ...plan, shifts: plan.shifts.filter(shift => shift.id !== id) })} />
          <FormField label="Ghi chú" className="personal-request-full" htmlFor="proposal-note" hint={`${note.length}/200 ký tự`}>
            <textarea id="proposal-note" rows="2" maxLength={200} value={note} onChange={event => setNote(event.target.value)} />
          </FormField>
        </fieldset>
        <footer className="personal-request-actions">
          <p className="personal-request-info"><Icon name="info" />Các khung giờ được công bố sau khi trưởng khoa duyệt.</p>
          <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => save('draft')}><Icon name="clinical" />
            {busy === 'draft' ? 'Đang lưu…' : 'Lưu nháp'}
          </button>
          <button type="submit" className="personal-primary" disabled={Boolean(busy) || !canCheck || !checked || Boolean(checked.error) || conflictCount > 0}>
            {busy === 'submit' ? 'Đang gửi…' : 'Gửi đề xuất lịch'}
          </button>
        </footer>
      </form>
      <div className="proposal-history">
      <RequestHistory title="Lịch sử đề xuất lịch khám" Icon={Icon} rows={history} loading={!historyRecord} error={historyError} expandable={false}
        selectedKey={selection} onSelect={setSelection} onRefresh={() => setRevision(value => value + 1)}
        columns={[
          { label: 'Hình thức', render: row => row.title },
          { label: 'Ngày áp dụng', render: proposalPeriod },
          { label: 'Phạm vi', render: proposalSize },
          { label: 'Cập nhật', render: row => dateTime(row.status === 'draft' ? row.updated_at : row.submitted_at) },
          { label: 'Trạng thái', render: row => <RequestStatus status={row.status} labels={proposalStatuses} /> },
        ]}
        detail={selection && <article className="personal-request-detail" aria-label="Chi tiết đề xuất lịch khám">
          {!detail && <p role={detailRecord?.error ? 'alert' : 'status'}>{detailRecord?.error || 'Đang tải đề xuất…'}</p>}
          {detail && <>
            <header><h3>{proposalPeriod(detail)}</h3><RequestStatus status={detail.status} labels={proposalStatuses} /></header>
            <p>{proposalSize(detail)}{detail.approved_slot_count > 0 && ` · Đã công bố ${detail.approved_slot_count} khung giờ`}</p>
            {detail.request_note && <p>{detail.request_note}</p>}
            {detail.decision_note && <p><strong>Phản hồi của trưởng khoa</strong> · {detail.decision_note}</p>}
            {detail.decided_at && <small>{dateTime(detail.decided_at)}</small>}
            {detail.slots.length > 0 && <ProposalSlotGroups proposal={detail} />}
            {detail.status === 'draft' && <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => loadEditor(detail)}>Mở bản nháp</button>}
            {detail.status === 'returned' && (detail.revision_id
              ? <button type="button" className="secondary" onClick={() => setSelection(detail.revision_id)}>Xem bản chỉnh sửa</button>
              : <button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => loadEditor(detail, true)}>Chỉnh sửa và gửi lại</button>)}
          </>}
        </article>}
        footer={historyData?.total > historyData?.pageSize && <nav className="proposal-week-controls" aria-label="Trang lịch sử đề xuất">
          <button type="button" className="personal-request-link" disabled={historyPage === 1} onClick={() => setHistoryPage(historyPage - 1)}>Trang trước</button>
          <span>Trang {historyPage} / {Math.ceil(historyData.total / historyData.pageSize)}</span>
          <button type="button" className="personal-request-link" disabled={historyPage * historyData.pageSize >= historyData.total}
            onClick={() => setHistoryPage(historyPage + 1)}>Trang sau</button>
        </nav>} />
      </div>
    </div>
      <aside className="proposal-rail" aria-label="Tổng quan lịch làm việc">
        <div className="personal-request-stats">
          <article className="personal-request-stat" data-tone="amber">
            <span><Icon name="clock" /></span><div>Đề xuất chờ duyệt<strong>{historyData?.pending ?? '—'}</strong></div>
          </article>
          <article className="personal-request-stat" data-tone="green">
            <span><Icon name="check" /></span><div>Khung giờ đã công bố<strong>{workSchedule.publishedThisWeek ?? '—'}</strong><small>Trong tuần này</small></div>
          </article>
        </div>
        <ScheduleProposalPreview compiled={compiled} selected={date} checked={checked} canCheck={canCheck} overrides={plan.overrides} busy={busy}
          onSelect={day => { setDate(date === day ? '' : day); setAnchor(day); }}
          onRetry={() => setRevision(value => value + 1)} onDay={(day, update) => setPlan(patchDay(day, update))}
          onShift={editShift} onSlot={editSlot} Icon={Icon} />
        <RequestScheduleFeed Icon={Icon} schedule={workSchedule} today={today} onCalendar={day => {
          setAnchor(day);
          calendarRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        }} />
        <section className="personal-panel personal-request-rules">
          <header><h2><Icon name="check" />Quy tắc đề xuất</h2></header>
          <ul>
            <li><Icon name="check" /><span>Chọn tối đa {maxPlanDays} ngày trong phạm vi {maxAdvanceDays} ngày tới.</span></li>
            <li><Icon name="check" /><span>Mỗi khung giờ dài từ 5 phút và nhận từ 1 đến 100 bệnh nhân.</span></li>
          </ul>
        </section>
      </aside>
    <ProposalCalendar api={api} today={today} anchor={anchor} onAnchor={setAnchor} selected={date}
      onSelect={setDate} revision={revision} compiled={compiled} Icon={Icon} calendarRef={calendarRef} />
  </div>;
}
