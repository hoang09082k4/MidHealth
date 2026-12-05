import { useEffect, useRef, useState } from 'react';
import { formatScheduleDate, parseScheduleDate } from './schedule_input_format';
import './personal_schedule_requests.css';

const weekdays = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const tones = { approved: 'green', partially_approved: 'green', pending: 'blue', rejected: 'red', returned: 'amber', revision_required: 'amber' };
const dayOfWeek = date => new Date(`${date}T00:00:00Z`).getUTCDay();
const dayText = date => date?.split('-').reverse().join('/') || '—';
const addDays = (date, days) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
const clock = value => value?.slice(0, 5) || '';
export const requestSlotTime = row => `${clock(row.start_time)} – ${clock(row.end_time)}`;
export const requestDateRange = (from, to) => from === to ? dayText(from) : `${dayText(from)} – ${dayText(to)}`;

export function RequestDateInput({ id, min, max, value, onChange }) {
  return <div className="personal-request-date">
    <input id={id} lang="vi-VN" type="date" required min={min} max={max} value={value} onChange={event => onChange(event.target.value)} />
    {value && <span aria-hidden="true">{dayText(value)}</span>}
  </div>;
}

export function ScheduleDateInput({ id, label, min, max, value, onChange, Icon }) {
  const [entry, setEntry] = useState(null);
  const text = useRef(null);
  const native = useRef(null);
  const display = entry?.date === value ? entry.text : formatScheduleDate(value);
  const update = next => {
    const date = parseScheduleDate(next);
    setEntry({ text: next, date });
    onChange(date);
  };
  useEffect(() => {
    const invalid = display && (!value || (min && value < min) || (max && value > max));
    text.current.setCustomValidity(invalid ? 'Nhập ngày hợp lệ theo định dạng dd/MM/yyyy và trong phạm vi cho phép.' : '');
  }, [display, value, min, max]);
  return <div className="doctor-time-control">
    <input ref={text} id={id} type="text" inputMode="numeric" required placeholder="dd/MM/yyyy" maxLength={10} value={display}
      onChange={event => update(event.target.value)} onBlur={() => { if (value) setEntry(null); }} />
    <input ref={native} className="personal-request-native-clock" type="date" min={min} max={max} value={value}
      tabIndex={-1} aria-hidden="true" onChange={event => { setEntry(null); onChange(event.target.value); }} />
    <button type="button" className="doctor-time-picker-toggle" aria-label={`Chọn ${label.toLocaleLowerCase('vi')}`} onClick={() => {
      try { if (native.current?.showPicker) return native.current.showPicker(); } catch { /* Use the visible text field. */ }
      text.current?.focus();
    }}><Icon name="schedule" /></button>
  </div>;
}

export function useRequestSchedule({ api, today, timeNow, active, revision, doctorId }) {
  const [schedule, setSchedule] = useState(null);
  const [retry, setRetry] = useState(0);
  const weekStart = addDays(today, -((dayOfWeek(today) + 6) % 7));
  const weekEnd = addDays(weekStart, 6);
  const rangeEnd = addDays(today, 29);
  const key = `${doctorId}/${weekStart}/${rangeEnd}/${revision}/${retry}`;
  useEffect(() => {
    if (!active) return;
    let current = true;
    api(`/api/doctor/slots?${new URLSearchParams({ from: weekStart, to: rangeEnd })}`)
      .then(data => { if (current) setSchedule({ key, slots: data.slots || [] }); })
      .catch(error => { if (current) setSchedule({ key, error: error.message }); });
    return () => { current = false; };
  }, [active, api, key, weekStart, rangeEnd]);
  const snapshot = schedule?.key === key ? schedule : null;
  const openSlots = (snapshot?.slots || []).filter(slot => slot.is_active);
  const upcoming = openSlots.filter(slot => slot.slot_date > today || (slot.slot_date === today && clock(slot.end_time) > timeNow));
  return {
    upcoming, rangeEnd, loading: !snapshot, error: snapshot?.error,
    changeable: upcoming.filter(slot => slot.slot_date > today || clock(slot.start_time) > timeNow),
    publishedThisWeek: snapshot?.slots ? openSlots.filter(slot => slot.slot_date <= weekEnd).length : null,
    onRetry: () => setRetry(value => value + 1),
  };
}

export function RequestStatus({ status, labels }) {
  return <span className="personal-badge" data-tone={tones[status] || 'gray'}>{labels[status] || status}</span>;
}

export function RequestSlotField({ id, schedule, value, fallbackLabel, onChange, onCalendar }) {
  const { changeable, loading, error, onRetry } = schedule;
  return <>
    <select id={id} required value={value} onChange={event => onChange(changeable.find(slot => slot.id === event.target.value) || null)}>
      <option value="">{loading ? 'Đang tải khung giờ…' : 'Chọn khung giờ đã công bố'}</option>
      {value && !changeable.some(slot => slot.id === value) && <option value={value}>{fallbackLabel || 'Khung giờ đang điều chỉnh'}</option>}
      {changeable.map(slot => <option key={slot.id} value={slot.id}>{dayText(slot.slot_date)} · {requestSlotTime(slot)}</option>)}
    </select>
    <small className="personal-request-slot-help">
      {error ? <span role="alert">{error} <button type="button" className="personal-request-link" onClick={onRetry}>Thử lại</button></span>
        : !loading && !changeable.length && !value ? <span>Chưa có khung giờ sắp tới để điều chỉnh.</span> : null}
      <button type="button" className="personal-request-link" onClick={onCalendar}>Chọn từ lịch cá nhân</button>
    </small>
  </>;
}

export function RequestHistory({ Icon, title, rows, columns, loading, error, selectedKey, onSelect, onRefresh, detail, footer, expandable = true }) {
  const [expanded, setExpanded] = useState(false);
  const selectedOutsidePreview = rows.slice(5).some(row => row.key === selectedKey);
  const visible = !expandable || expanded || selectedOutsidePreview ? rows : rows.slice(0, 5);
  return <section className="personal-panel personal-request-history">
    <header><h2><Icon name="clock" />{title}</h2><div>
      {expandable && rows.length > 5 && <button className="personal-request-link" type="button" onClick={() => {
        const showAll = visible.length < rows.length;
        setExpanded(showAll);
        if (!showAll && selectedOutsidePreview) onSelect('');
      }}>{visible.length < rows.length ? 'Xem tất cả' : 'Thu gọn'}</button>}
      <button type="button" className="personal-request-link" disabled={loading} aria-label="Làm mới lịch sử" onClick={onRefresh}><Icon name="refresh" /></button>
    </div></header>
    {rows.length ? <div className="personal-table-scroll"><table aria-label={title}>
      <thead><tr>{columns.map(({ label }) => <th key={label} scope="col">{label}</th>)}<th scope="col" aria-label="Chi tiết" /></tr></thead>
      <tbody>{visible.map(row => <tr key={row.key} className={selectedKey === row.key ? 'is-selected' : undefined}>
        {columns.map(({ label, render }) => <td key={label}>{render(row)}</td>)}
        <td><button className="personal-request-link" type="button" aria-label={`Xem chi tiết ${row.title}`} aria-expanded={selectedKey === row.key}
          onClick={() => onSelect(selectedKey === row.key ? '' : row.key)}><Icon name="eye" /></button></td>
      </tr>)}</tbody>
    </table></div> : <p className="personal-empty" role={error ? 'alert' : 'status'}>{loading ? 'Đang tải lịch sử…' : error || 'Chưa có yêu cầu trong lịch sử.'}</p>}
    {footer}
    {detail}
  </section>;
}

export function RequestScheduleFeed({ Icon, schedule, today, onCalendar }) {
  const next = schedule.upcoming.slice(0, 3);
  return <section className="personal-panel personal-request-feed">
      <header><h2><Icon name="schedule" />Lịch sắp tới</h2><button className="personal-request-link" type="button" onClick={() => onCalendar(today)}>Xem lịch <Icon name="chevron-right" /></button></header>
      {schedule.error ? <p className="personal-empty" role="alert">{schedule.error} <button className="personal-request-link" type="button" onClick={schedule.onRetry}>Thử lại</button></p>
        : next.length ? <ul className="personal-schedule-feed">{next.map(slot => <li key={slot.id}>
          <button type="button" onClick={() => onCalendar(slot.slot_date)}>
            <span className="personal-schedule-day">{weekdays[dayOfWeek(slot.slot_date)]}<small>{dayText(slot.slot_date).slice(0, 5)}</small></span>
            <span><strong>{clock(slot.start_time) < '12:00' ? 'Ca sáng' : 'Ca chiều'} · {requestSlotTime(slot)}</strong><small>{slot.booked_count ?? 0} lịch hẹn</small></span><Icon name="chevron-right" />
          </button>
        </li>)}</ul> : <p className="personal-empty">{schedule.loading ? 'Đang tải lịch sắp tới…' : 'Chưa có khung giờ sắp tới.'}</p>}
    </section>
}

export function LeaveRequestSidebar({ Icon, schedule, pending, leaves, today, recent, onRecent, onCalendar }) {
  const approvedDays = new Set();
  if (leaves) {
    for (const request of leaves.filter(row => row.status === 'approved' && row.end_date >= today && row.start_date <= schedule.rangeEnd)) {
      for (let day = request.start_date > today ? request.start_date : today; day <= request.end_date && day <= schedule.rangeEnd; day = addDays(day, 1)) approvedDays.add(day);
    }
  }
  return <aside className="personal-request-rail" aria-label="Tổng quan lịch làm việc">
    <div className="personal-request-stats">
      <article className="personal-request-stat" data-tone="blue">
        <span><Icon name="clock" /></span><div>Yêu cầu đang chờ<strong>{pending ?? '—'}</strong></div>
      </article>
      <article className="personal-request-stat" data-tone="green">
        <span><Icon name="check" /></span><div>Ngày nghỉ đã duyệt<strong>{leaves ? approvedDays.size : '—'}</strong><small>Trong 30 ngày tới</small></div>
      </article>
    </div>
    <RequestScheduleFeed Icon={Icon} schedule={schedule} today={today} onCalendar={onCalendar} />
    {recent.length > 0 && <section className="personal-panel personal-request-feed">
      <header><h2><Icon name="swap" />Thay đổi gần đây</h2></header>
      <ul className="personal-schedule-feed">{recent.slice(0, 3).map(row => <li key={row.key}><button type="button" onClick={() => onRecent(row.key)}>
        <span><strong>{row.title}</strong><small>{row.period}</small></span><RequestStatus status={row.status} labels={row.labels} /><Icon name="chevron-right" />
      </button></li>)}</ul>
    </section>}
    <section className="personal-panel personal-request-rules">
      <header><h2><Icon name="check" />Quy trình thay đổi lịch</h2></header>
      <ul>{[
        'Chọn điều chỉnh khung giờ để gửi yêu cầu cho một lịch đã công bố, hoặc chọn loại nghỉ và khoảng ngày áp dụng.',
        'Hệ thống kiểm tra lịch hẹn và lượt giữ chỗ bị ảnh hưởng trong thời gian nghỉ.',
        'Theo dõi quyết định và phản hồi của trưởng khoa trong lịch sử yêu cầu.',
      ].map(rule => <li key={rule}><Icon name="check" /><span>{rule}</span></li>)}</ul>
    </section>
  </aside>;
}
