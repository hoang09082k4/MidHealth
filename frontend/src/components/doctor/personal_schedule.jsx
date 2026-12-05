import { useEffect, useState } from 'react';
import { SchedulePeriodPicker } from './department_schedule';
import './personal_care.css';

const weekdays = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const modeLabels = { week: 'Tuần', day: 'Ngày', month: 'Tháng' };
const requestLabels = {
  pending: ['Chờ duyệt', 'amber'], approved: ['Đã duyệt', 'green'], returned: ['Cần bổ sung', 'amber'],
  partially_approved: ['Duyệt một phần', 'green'],
  revision_required: ['Cần bổ sung', 'amber'], rejected: ['Từ chối', 'red'], withdrawn: ['Đã rút', 'gray'],
};
const shift = (date, days) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
const display = date => date.split('-').reverse().join('/');
const short = date => display(date).slice(0, 5);
const weekdayIndex = date => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
const booked = slot => slot.total_booked_count ?? slot.booked_count ?? 0;
const hm = time => time?.slice(0, 5) || '';
const slotTime = slot => [hm(slot.start_time), hm(slot.end_time)].filter(Boolean).join(' – ');
const session = slot => hm(slot.start_time) < '12:00' ? 'morning' : 'afternoon';
const dateTime = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });

function period(anchor, mode) {
  if (mode === 'day') return { from: anchor, to: anchor, gridFrom: anchor, days: 1, label: display(anchor) };
  if (mode === 'week') {
    const from = shift(anchor, -weekdayIndex(anchor));
    const to = shift(from, 6);
    return { from, to, gridFrom: from, days: 7, label: `${display(from)} – ${display(to)}` };
  }
  const from = `${anchor.slice(0, 7)}-01`;
  const end = new Date(`${from}T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return { from, to: end.toISOString().slice(0, 10), gridFrom: shift(from, -weekdayIndex(from)),
    days: Math.ceil((weekdayIndex(from) + end.getUTCDate()) / 7) * 7, label: `Tháng ${Number(anchor.slice(5, 7))}/${anchor.slice(0, 4)}` };
}

function countSessions(slots) {
  return new Set(slots.filter(slot => slot.is_active).map(slot => `${slot.slot_date}/${session(slot)}`)).size;
}

export function PersonalScheduleHeader({ tab, onNavigate, Icon }) {
  return <div className="personal-screen personal-care-header">
    <header className="personal-heading"><div className="head-page-heading"><div>
      <h1>Lịch làm việc cá nhân</h1><p>Theo dõi lịch đã công bố, đề xuất ca khám và gửi yêu cầu thay đổi hoặc nghỉ.</p>
    </div></div></header>
    <nav className="personal-care-nav" aria-label="Nghiệp vụ lịch cá nhân">
      {[['schedule', 'Lịch cá nhân', 'schedule'], ['proposals', 'Đề xuất lịch khám', 'appointments'], ['leave', 'Yêu cầu thay đổi & nghỉ', 'clock']]
        .map(([key, label, icon]) => <button type="button" key={key} aria-current={key === tab ? 'page' : undefined}
          onClick={() => onNavigate(key)}><Icon name={icon} />{label}</button>)}
    </nav>
  </div>;
}

function SlotButton({ slot, onClick, selected, Icon }) {
  return <button type="button" className="personal-slot-chip" data-session={slot.is_active ? session(slot) : 'closed'}
    aria-pressed={selected} onClick={() => onClick(slot)}>
    <strong>{slotTime(slot)}</strong>
    <small><Icon name="patients" />{booked(slot)} lịch{slot.is_active ? '' : ' · Đã đóng'}</small>
  </button>;
}

export default function PersonalSchedule({ anchor, onDateChange, today, timeNow, api, proposals, leaves,
  proposalsError, leaveError, revision, onNavigate, onPropose, Icon }) {
  const [mode, setMode] = useState('week');
  const [selectedId, setSelectedId] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [upcoming, setUpcoming] = useState(null);
  const [retry, setRetry] = useState(0);
  const range = period(anchor, mode);
  const previousFrom = mode === 'week' ? shift(range.from, -7) : range.from;
  const key = `${previousFrom}/${range.to}/${revision}/${retry}`;
  useEffect(() => {
    let active = true;
    api(`/api/doctor/slots?${new URLSearchParams({ from: previousFrom, to: range.to })}`)
      .then(data => { if (active) setSnapshot({ key, slots: data.slots }); })
      .catch(error => { if (active) setSnapshot({ key, error: error.message }); });
    return () => { active = false; };
  }, [api, key, previousFrom, range.to]);
  useEffect(() => {
    let active = true;
    api(`/api/doctor/slots?${new URLSearchParams({ from: today, to: shift(today, 30) })}`)
      .then(data => { if (active) setUpcoming({ slots: data.slots }); })
      .catch(error => { if (active) setUpcoming({ error: error.message }); });
    return () => { active = false; };
  }, [api, today, revision, retry]);

  const current = snapshot?.key === key ? snapshot : null;
  const slots = (current?.slots || []).filter(slot => slot.slot_date >= range.from && slot.slot_date <= range.to);
  const selected = slots.find(slot => slot.id === selectedId);
  const open = slots.filter(slot => slot.is_active);
  const sessions = countSessions(slots);
  const previous = mode === 'week' && current?.slots ? countSessions(current.slots.filter(slot => slot.slot_date < range.from)) : null;
  const days = new Set(open.map(slot => slot.slot_date)).size;
  const next = (upcoming?.slots || []).filter(slot => slot.is_active
    && (slot.slot_date > today || hm(slot.end_time || slot.start_time) > timeNow)).slice(0, 3);
  const requests = [
    ...proposals.filter(item => item.status !== 'draft').map(item => ({
      ...item, date: item.slot_date, at: item.submitted_at, tab: item.action === 'update' ? 'leave' : 'proposals',
      title: item.action === 'update' ? 'Yêu cầu thay đổi khung giờ' : item.mode ? 'Đề xuất ca khám' : 'Đề xuất mở khung giờ',
    })),
    ...leaves.map(item => ({ ...item, date: item.start_date, at: item.created_at, tab: 'leave', title: 'Yêu cầu nghỉ' })),
  ].sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))).slice(0, 3);
  const dates = Array.from({ length: range.days }, (_, index) => shift(range.gridFrom, index));
  const counts = [
    ['schedule', `Buổi làm việc trong ${modeLabels[mode].toLowerCase()}`, current?.slots ? sessions : null,
      previous != null ? `${sessions > previous ? '+' : ''}${sessions - previous} so với tuần trước (${previous})` : '', 'blue'],
    ['check', 'Khung giờ đã công bố', current?.slots ? open.length : null, current?.slots ? `${days} ngày có lịch` : '', 'green'],
    ['appointments', 'Đề xuất chờ duyệt', proposalsError ? null : proposals.filter(item => item.status === 'pending').length, '', 'amber'],
    ['swap', 'Yêu cầu nghỉ chờ duyệt', leaveError ? null : leaves.filter(item => item.status === 'pending').length, '', 'blue'],
  ];
  function changeDate(date) {
    if (date) { onDateChange(date); setSelectedId(null); }
  }
  function move(direction) {
    if (mode !== 'month') { changeDate(shift(anchor, direction * (mode === 'week' ? 7 : 1))); return; }
    const nextMonth = new Date(`${range.from}T00:00:00Z`);
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + direction);
    changeDate(nextMonth.toISOString().slice(0, 10));
  }
  function chooseDay(date, id = null) { onDateChange(date); setMode('day'); setSelectedId(id); }
  const isLeave = date => leaves.some(item => item.status === 'approved' && item.start_date <= date && item.end_date >= date);
  const choose = slot => setSelectedId(value => value === slot.id ? null : slot.id);

  return <section className="personal-screen">
    <div className="personal-schedule-layout">
      <div className="personal-schedule-column">
        <div className="personal-tools">
          <div className="personal-segments" role="group" aria-label="Chế độ lịch làm việc">
            {Object.entries(modeLabels).map(([value, label]) => <button type="button" key={value} aria-pressed={mode === value}
              onClick={() => { setMode(value); setSelectedId(null); }}>{label}</button>)}
          </div>
          <button type="button" aria-label="Kỳ trước" onClick={() => move(-1)}><Icon name="chevron-left" /></button>
          <SchedulePeriodPicker label={range.label} value={anchor} ariaLabel="Ngày xem lịch làm việc" onChange={changeDate} Icon={Icon} />
          <button type="button" aria-label="Kỳ sau" onClick={() => move(1)}><Icon name="chevron-right" /></button>
          <button type="button" onClick={() => changeDate(today)}>Hôm nay</button>
          <button type="button" aria-label="Làm mới lịch làm việc" onClick={() => setRetry(value => value + 1)}><Icon name="refresh" /></button>
        </div>
        <div className="personal-schedule-legend">
          <span><i data-session="morning" />Ca sáng · trước 12:00</span>
          <span><i data-session="afternoon" />Ca chiều · từ 12:00</span>
          <span><i data-session="closed" />Đóng hoặc nghỉ</span>
        </div>
        <section className="personal-panel">
          <header><h2><Icon name="schedule" />Lịch làm việc {modeLabels[mode].toLowerCase()}</h2>
            <span className="personal-count">{current?.slots ? `${slots.reduce((sum, item) => sum + booked(item), 0)} lịch hẹn` : '—'}</span>
          </header>
          <p className="personal-range-label">{range.label}</p>
          {!current ? <p className="personal-empty" role="status">Đang tải khung giờ…</p>
            : current.error ? <div className="personal-empty" role="alert">{current.error} <button onClick={() => setRetry(value => value + 1)}>Thử lại</button></div>
              : mode === 'month' ? <div className="personal-calendar-scroll" tabIndex={0} role="region" aria-label="Lịch tháng">
                <div className="personal-calendar-month">
                  {weekdays.map(label => <strong key={label}>{label}</strong>)}
                  {dates.map(date => {
                    const within = date >= range.from && date <= range.to;
                    const count = slots.filter(slot => slot.slot_date === date && slot.is_active).length;
                    return <button key={date} type="button" disabled={!within} aria-label={`${display(date)}, ${count} khung giờ mở`}
                      data-today={date === today || undefined} onClick={() => chooseDay(date)}>
                      <strong>{Number(date.slice(-2))}</strong><small>{count ? `${count} khung giờ` : within && isLeave(date) ? 'Nghỉ đã duyệt' : '—'}</small>
                    </button>;
                  })}
                </div>
              </div> : mode === 'week' ? <div className="personal-table-scroll" tabIndex={0} role="region" aria-label="Lịch tuần">
                <table className="personal-calendar-week"><thead><tr><th scope="col">Thời gian</th>
                  {dates.map((date, index) => <th scope="col" key={date} data-today={date === today || undefined}>
                    <button type="button" onClick={() => chooseDay(date)}>{weekdays[index]}<small>{short(date)}</small></button>
                  </th>)}
                </tr></thead><tbody>
                  {[['morning', 'Ca sáng'], ['afternoon', 'Ca chiều']].map(([value, label]) => <tr key={value}>
                    <th scope="row">{label}</th>{dates.map(date => {
                      const rows = slots.filter(slot => slot.slot_date === date && session(slot) === value);
                      return <td key={date}>{rows.length ? <div className="personal-slot-stack">
                        {rows.map(slot => <SlotButton key={slot.id} slot={slot} selected={selectedId === slot.id} onClick={choose} Icon={Icon} />)}
                      </div> : <span className="personal-no-slot">{isLeave(date) ? 'Nghỉ' : '—'}</span>}</td>;
                    })}
                  </tr>)}
                </tbody></table>
              </div> : slots.length ? <div className="personal-slot-day">
                {slots.map(slot => <SlotButton key={slot.id} slot={slot} selected={selectedId === slot.id} onClick={choose} Icon={Icon} />)}
              </div> : <p className="personal-empty">{isLeave(anchor) ? 'Ngày nghỉ đã được duyệt.' : 'Chưa có khung giờ trong ngày này.'}</p>}
        </section>
        {selected && <section className="personal-panel personal-slot-detail">
          <header><h2>Chi tiết khung giờ</h2><button type="button" onClick={() => setSelectedId(null)} aria-label="Đóng chi tiết khung giờ"><Icon name="close" /></button></header>
          <dl><div><dt>Ngày làm việc</dt><dd>{display(selected.slot_date)}</dd></div>
            <div><dt>Giờ làm việc</dt><dd>{slotTime(selected)}</dd></div>
            <div><dt>Trạng thái</dt><dd>{selected.is_active ? 'Đã công bố' : 'Đã đóng'}</dd></div>
            <div><dt>Sức chứa</dt><dd>{booked(selected)} / {selected.capacity} đã đặt</dd></div>
            <div><dt>Lượt chuyển đến</dt><dd>{selected.referral_count ?? 0}</dd></div></dl>
          {(selected.slot_date > today || (selected.slot_date === today && hm(selected.start_time) > timeNow)) &&
            <button type="button" className="personal-primary" onClick={() => onPropose(selected)}><Icon name="swap" />Đề xuất đổi khung giờ</button>}
        </section>}
      </div>
      <div className="personal-schedule-column">
        <div className="personal-schedule-metrics">{counts.map(([icon, label, value, note, tone]) => <div className="personal-panel" key={label}>
          <span className="personal-kpi-icon" data-tone={tone}><Icon name={icon} /></span><div><small>{label}</small><strong>{value ?? '—'}</strong>
            {note && <small>{note}</small>}</div>
        </div>)}</div>
        <section className="personal-panel">
          <header><h2><Icon name="appointments" />Lịch sắp tới</h2></header>
          {upcoming?.error ? <p role="alert" className="personal-empty">{upcoming.error}</p> : next.length ? <ul className="personal-schedule-feed">
            {next.map(slot => <li key={slot.id}><button type="button" onClick={() => chooseDay(slot.slot_date, slot.id)}>
              <span className="personal-schedule-day">{weekdays[weekdayIndex(slot.slot_date)]}<small>{short(slot.slot_date)}</small></span>
              <span><strong>{slotTime(slot)}</strong><small>{booked(slot)} lịch hẹn</small></span><Icon name="chevron-right" />
            </button></li>)}
          </ul> : <p className="personal-empty">{upcoming ? 'Chưa có khung giờ sắp tới.' : 'Đang tải lịch sắp tới…'}</p>}
        </section>
        <section className="personal-panel">
          <header><h2><Icon name="clinical" />Lịch sử đề xuất gần đây</h2></header>
          {(proposalsError || leaveError) && <p className="personal-empty" role="alert">{proposalsError || leaveError}</p>}
          {requests.length ? <ul className="personal-schedule-feed">{requests.map(item => {
            const [label, tone] = requestLabels[item.status] || [item.status, 'gray'];
            return <li key={`${item.tab}-${item.id}`}><button type="button" onClick={() => onNavigate(item.tab)}>
              <span><strong>{item.title}{item.date ? ` · ${short(item.date)}` : ''}</strong>
                {item.at && <small>Gửi {dateTime.format(new Date(item.at))}</small>}</span><span className="personal-badge" data-tone={tone}>{label}</span>
            </button></li>;
          })}</ul> : !(proposalsError || leaveError) && <p className="personal-empty">Chưa ghi nhận đề xuất hay yêu cầu nghỉ.</p>}
        </section>
      </div>
    </div>
  </section>;
}
