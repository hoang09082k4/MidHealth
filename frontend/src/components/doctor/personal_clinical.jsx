import { useState } from 'react';
import { createPortal } from 'react-dom';
import { SchedulePeriodPicker } from './department_schedule';
import './personal_care.css';

const shortDate = value => value?.split('-').reverse().join('/') || '—';
const time = value => value ? value.slice(0, 5) : '';
const timestamp = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' });
const clock = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });
const states = {
  waiting: ['Chờ khám', 'amber'], in_progress: ['Đang khám', 'blue'], completed: ['Hoàn thành', 'green'],
  referred: ['Đã chuyển khoa', 'blue'], exam_completed: ['Đã khám', 'green'],
  unreceived: ['Chờ check-in lượt chuyển', 'gray'],
};
const one = value => Array.isArray(value) ? value[0] : value;

export function personalEncounter(item, doctorId, date) {
  const encounters = (item.clinical_encounters || []).filter(encounter => encounter.doctor_id === doctorId);
  const preferred = encounters.filter(encounter => {
    const slotDate = one(encounter.appointment_slots)?.slot_date;
    return !date || (slotDate || item.appointment_date) === date;
  });
  const candidates = preferred.length ? preferred : encounters;
  return candidates.find(encounter => encounter.status === 'in_progress')
    || candidates.find(encounter => encounter.status === 'waiting') || candidates.find(encounter => encounter.status === 'completed');
}

function referralCheckIn(item, encounter) {
  const date = one(encounter?.appointment_slots)?.slot_date;
  return date && date > item.appointment_date ? encounter.referral_checked_in_at : item.checked_in_at;
}

function stage(item, encounter) {
  if (item.status === 'completed') return 'completed';
  if (encounter?.status === 'completed') {
    return item.outgoingReferrals?.some(referral => referral.status !== 'completed') ? 'referred' : 'exam_completed';
  }
  if (encounter?.status === 'in_progress') return 'in_progress';
  return referralCheckIn(item, encounter) ? 'waiting' : 'unreceived';
}

function Stage({ state }) {
  const [label, tone] = states[state];
  return <span className="personal-badge" data-tone={tone}>{label}</span>;
}

function patientMeta(item) {
  const profile = one(item.patient_medical_profiles);
  const visitDate = item.doctor_schedule_date || item.appointment_date;
  const birth = profile?.date_of_birth;
  const age = birth && visitDate && birth <= visitDate
    ? Number(visitDate.slice(0, 4)) - Number(birth.slice(0, 4)) - Number(visitDate.slice(5) < birth.slice(5)) : null;
  const gender = ({ female: 'Nữ', male: 'Nam', other: 'Khác' })[profile?.gender];
  const code = item.queue_tickets?.[0]?.patient_code;
  return { code, demographics: [gender, age != null ? `${age} tuổi` : ''].filter(Boolean).join(', ') };
}

export function clinicalAllergy(item) {
  const profile = one(item.patient_medical_profiles) || {};
  const recorded = profile.allergies?.trim();
  if (recorded) {
    if (/^Người bệnh xác nhận chưa ghi nhận dị ứng \(\d{4}-\d{2}-\d{2}\)\.$/u.test(recorded)) return { text: recorded, tone: 'green' };
    if (/^Tình trạng dị ứng chưa xác định khi rà soát ngày \d{4}-\d{2}-\d{2}\.$/u.test(recorded)) return { text: recorded, tone: 'gray' };
    return { text: recorded, tone: 'red' };
  }
  if (profile.allergy_status === 'known') return { text: 'Có dị ứng · chưa ghi chi tiết', tone: 'red' };
  if (profile.allergy_status === 'none_reported') return { text: 'Người bệnh xác nhận chưa ghi nhận dị ứng', tone: 'green' };
  return { text: profile.allergy_status === 'unknown' ? 'Chưa xác định' : 'Chưa xác minh', tone: 'gray' };
}

export function UrgentHandoff({ encounter, Icon }) {
  if (!encounter?.urgent_handoff) return null;
  return <div className="doctor-urgent-handoff" role="alert">
    <strong><Icon name="alert" /> Ưu tiên tiếp nhận khẩn cấp</strong>
    <p>{encounter.urgent_handoff_reason || 'Đề nghị đánh giá trực tiếp.'}</p>
  </div>;
}

export function PersonalVisitIdentity({ item, encounter, Icon }) {
  const { code, demographics } = patientMeta(item);
  const birth = one(item.patient_medical_profiles)?.date_of_birth;
  return <header className="personal-visit-identity">
    <span className="personal-avatar"><Icon name="profile" /></span>
    <div><h2 id="doctor-visit-title" tabIndex={-1}>{item.patient_name || 'Người bệnh'}</h2>
      <small>{[code && `Mã BN: ${code}`, birth && `Ngày sinh: ${shortDate(birth)}`, demographics].filter(Boolean).join('  |  ') || 'Chưa có mã bệnh nhân và ngày sinh'}</small>
    </div>
    <Stage state={stage(item, encounter)} />
  </header>;
}

export function ClinicalProgress({ item, encounter, compact = false }) {
  const arrived = referralCheckIn(item, encounter);
  const activeState = stage(item, encounter);
  const finalNote = one(item.appointment_clinical_notes);
  const steps = [
    ['Tiếp nhận', arrived, Boolean(arrived)],
    [activeState === 'in_progress' ? 'Đang khám' : 'Thăm khám', encounter?.accepted_at, ['in_progress', 'completed'].includes(encounter?.status)],
    ['Lưu kết quả chuyên khoa', encounter?.completed_at, encounter?.status === 'completed'],
    ['Hoàn tất', finalNote?.entered_at, item.status === 'completed'],
  ];
  return <ol className={compact ? 'personal-visit-progress' : 'personal-timeline'}>
    {steps.map(([label, at, done], index) => {
      const active = index === 1 && activeState === 'in_progress';
      return <li key={label} data-state={active ? 'active' : done ? 'done' : 'pending'} aria-current={active ? 'step' : undefined}>
        <span aria-hidden="true">{done && !active ? '✓' : ''}</span>
        <div><strong>{label}</strong><small>{at ? (compact ? clock : timestamp).format(new Date(at)) : done ? 'Đã ghi nhận' : compact ? '—' : 'Chưa thực hiện'}</small></div>
      </li>;
    })}
  </ol>;
}

export function PersonalClinicalHeader({ date, today, onDateChange, onRefresh, loading, Icon }) {
  return <header className="personal-heading">
    <div className="head-page-heading"><div><h1>Khám bệnh</h1><p>Thực hiện thăm khám, ghi nhận chẩn đoán và hoàn tất hồ sơ khám cho bệnh nhân.</p></div></div>
    <div className="personal-heading-actions">
      <SchedulePeriodPicker value={date} label={`${date === today ? 'Hôm nay, ' : ''}${shortDate(date)}`}
        ariaLabel="Ngày khám" onChange={value => { if (value) onDateChange(value); }} Icon={Icon} />
      <button type="button" disabled={loading} onClick={onRefresh}><Icon name="refresh" />Làm mới</button>
    </div>
  </header>;
}

export function PersonalClinicalQueue({ items, selected, doctorId, date, search, onSearch, onSelect, Icon }) {
  const [searchOpen, setSearchOpen] = useState(false);
  const order = { in_progress: 0, waiting: 1, unreceived: 2, referred: 3, exam_completed: 4, completed: 5 };
  const rows = items.map(item => {
    const encounter = personalEncounter(item, doctorId, date);
    return { item, encounter, state: stage(item, encounter) };
  }).sort((a, b) => order[a.state] - order[b.state]);
  const count = rows.length;
  return <section className="personal-panel personal-exam-queue">
    <header><h2><Icon name="patients" />Bệnh nhân chờ khám</h2><div className="personal-queue-tools">
      <span className="personal-count">{count}<span className="mh-visually-hidden"> bệnh nhân</span></span>
      <button type="button" aria-label={searchOpen ? 'Đóng tìm bệnh nhân' : 'Tìm bệnh nhân'} aria-expanded={searchOpen}
        aria-controls="personal-exam-search" onClick={() => { if (searchOpen) onSearch(''); setSearchOpen(!searchOpen); }}><Icon name={searchOpen ? 'close' : 'search'} /></button>
    </div></header>
    <div id="personal-exam-search" hidden={!searchOpen}>
      {searchOpen && <label className="personal-search"><Icon name="search" /><input type="search" value={search} autoFocus
        placeholder="Tên hoặc số điện thoại…" aria-label="Tìm người bệnh trong ngày" onChange={event => onSearch(event.target.value)} /></label>}
    </div>
    {rows.length ? <ul>{rows.map(({ item, encounter, state }, index) => <li key={item.id}>
      <button type="button" aria-pressed={selected === item.id} onClick={() => onSelect(item)}>
        <span className="personal-queue-number">{index + 1}</span>
        <span className="personal-avatar"><Icon name="profile" /></span>
        <span className="personal-queue-patient"><strong>{item.patient_name || 'Người bệnh'}</strong>{patientMeta(item).demographics && <small>{patientMeta(item).demographics}</small>}</span>
        <span className="personal-queue-status"><small>{time(one(encounter?.appointment_slots)?.start_time || item.appointment_time_text) || '—'}</small>
          <Stage state={state} /></span>
      </button>
    </li>)}</ul> : <p className="personal-empty">{search.trim() ? 'Không tìm thấy bệnh nhân phù hợp.' : 'Chưa có bệnh nhân trong hàng chờ.'}</p>}
  </section>;
}

export function PersonalClinicalContext({ item, encounter, specialtyName, Icon }) {
  const heading = <header><h2><Icon name="profile" />Thông tin bệnh nhân</h2></header>;
  if (!item) return <aside className="personal-panel personal-exam-context" aria-label="Thông tin bệnh nhân">
    {heading}
    <p className="personal-empty">Chọn bệnh nhân từ hàng chờ để xem hồ sơ.</p>
    <h3><Icon name="appointments" />Thông tin lịch hẹn</h3><p className="personal-empty">—</p>
    <h3><Icon name="alert" />Cảnh báo & lưu ý</h3><p className="personal-empty">—</p>
    <h3><Icon name="clock" />Tiến trình khám</h3><p className="personal-empty">—</p>
  </aside>;
  const profile = one(item.patient_medical_profiles) || {};
  const slot = one(encounter?.appointment_slots);
  const allergy = clinicalAllergy(item);
  const { code, demographics } = patientMeta(item);
  const phone = profile.phone || item.patient_phone;
  return <aside className="personal-panel personal-exam-context" aria-label="Thông tin bệnh nhân">
    {heading}
    <div className="personal-exam-name">
      <span className="personal-avatar"><Icon name="profile" /></span>
      <div><strong>{item.patient_name || 'Người bệnh'}</strong>{demographics && <small>{demographics}</small>}{code && <small>Mã BN: {code}</small>}</div>
    </div>
    <dl>
      <div><dt><Icon name="appointments" />Ngày sinh</dt><dd>{shortDate(profile.date_of_birth)}</dd></div>
      <div><dt><Icon name="phone" />SĐT</dt><dd>{phone ? <a href={`tel:${phone.replace(/[^+\d]/g, '')}`}>{phone}</a> : '—'}</dd></div>
      <div><dt><Icon name="pin" />Địa chỉ</dt><dd>{[profile.address, profile.ward, profile.district, profile.province].filter(Boolean).join(', ') || '—'}</dd></div>
      <div><dt><Icon name="shield" />BHYT</dt><dd>{profile.health_insurance_number || 'Chưa ghi nhận'}</dd></div>
    </dl>
    <h3><Icon name="appointments" />Thông tin lịch hẹn</h3>
    <dl>
      <div><dt>Mã lịch hẹn</dt><dd>{item.queue_tickets?.[0]?.appointment_code || '—'}</dd></div>
      <div><dt>Thời gian</dt><dd>{shortDate(slot?.slot_date || item.appointment_date)} · {time(slot?.start_time || item.appointment_time_text) || '—'}</dd></div>
      <div><dt>Dịch vụ</dt><dd>{slot ? 'Khám chuyển khoa' : specialtyName ? `Khám ${specialtyName}` : 'Khám chuyên khoa'}</dd></div>
    </dl>
    {encounter?.referral_reason && <>
      <h3><Icon name="clinical" />Bàn giao chuyển khoa</h3>
      <dl>
        <div><dt>Lý do chuyển khám</dt><dd>{encounter.referral_reason}</dd></div>
        {encounter.referral_discussed_at && <div><dt>Đã trao đổi lịch chuyển</dt><dd>{timestamp.format(new Date(encounter.referral_discussed_at))}</dd></div>}
      </dl>
    </>}
    {!!item.outgoingReferrals?.length && <>
      <h3><Icon name="swap" />Chuyển khám đã gửi</h3>
      <ul className="personal-referral-list">{item.outgoingReferrals.map(referral => <li key={referral.id}>
        <strong>{referral.specialtyName}</strong>
        <small>{[referral.doctorName, referral.date && shortDate(referral.date), time(referral.time)].filter(Boolean).join(' · ')}</small>
        <Stage state={states[referral.status] ? referral.status : 'waiting'} />
        {referral.result && <details className="personal-guidance-fold"><summary>Xem kết quả chuyên khoa</summary>
          <dl>{[['Chẩn đoán', referral.result.diagnosis], ['Nhận định', referral.result.assessment], ['Kế hoạch', referral.result.carePlan]]
            .filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </details>}
      </li>)}</ul>
    </>}
    <h3><Icon name="alert" />Cảnh báo & lưu ý</h3>
    <div className="personal-exam-alerts">
      <p className="personal-exam-alert" data-tone={allergy.tone}><Icon name={allergy.tone === 'red' ? 'alert' : 'info'} /><span><strong>Dị ứng:</strong> {allergy.text}</span></p>
      {profile.medical_history && <p className="personal-exam-alert" data-tone="amber"><Icon name="info" /><span><strong>Tiền sử:</strong> {profile.medical_history}</span></p>}
      {profile.blood_group && <p><strong>Nhóm máu:</strong> {profile.blood_group}</p>}
    </div>
    <h3><Icon name="clock" />Tiến trình khám</h3>
    <ClinicalProgress item={item} encounter={encounter} />
  </aside>;
}

export function VisitEditor({ outlet, children }) {
  if (outlet) return createPortal(<div className="doctor-modal personal-inline-visit" role="region" aria-labelledby="doctor-visit-title">{children}</div>, outlet);
  return <div className="doctor-modal" role="dialog" aria-modal="true" aria-labelledby="doctor-visit-title">{children}</div>;
}
