import { useEffect, useRef, useState } from 'react';
import { statusBadge } from './staff_appointments';
import { appointmentTime } from './staff_overview';

export const genderLabel = { male: 'Nam', female: 'Nữ', other: 'Khác' };
export const patientCode = id => `MHP-${id.replaceAll('-', '').slice(0, 12).toUpperCase()}`;

export function ProfileBadge({ profile }) {
  const complete = Boolean(profile.full_name && profile.phone);
  return <span className={`staff-day-badge tone-${complete ? 'green' : 'amber'}`}><i />{complete ? 'Đầy đủ' : 'Thiếu thông tin'}</span>;
}

export default function StaffPatientDetail({ id, compact, today, revision, request, formatDate, onClose, onEdit, onAppointments, onBook, Icon }) {
  const [result, setResult] = useState(null);
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [retry, setRetry] = useState(0);
  const dialog = useRef(null);
  const version = `${revision}:${page}:${retry}`;

  useEffect(() => {
    if (!compact) return;
    const element = dialog.current;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, [compact]);

  useEffect(() => {
    const controller = new AbortController();
    request(`/api/staff/patients/${id}?historyPage=${page}`, { signal: controller.signal }).then(
      data => { if (!controller.signal.aborted) setResult({ version, data }); },
      error => { if (!controller.signal.aborted) setResult({ version, error: error.message }); },
    );
    return () => controller.abort();
  }, [id, page, request, version]);

  const current = result?.version === version ? result : null;
  const profile = current?.data?.profile || (!current && result?.data?.profile);
  const visits = current?.data?.visits || [];
  const total = current?.data?.total ?? result?.data?.total ?? 0;
  const limit = expanded ? 5 : 3;
  const history = visits.slice(0, limit);
  const birth = profile?.date_of_birth;
  const age = birth ? Number(today.slice(0, 4)) - Number(birth.slice(0, 4)) - Number(today.slice(5) < birth.slice(5)) : null;
  const address = profile && [...new Set([profile.address, profile.ward, profile.district, profile.province].filter(Boolean))].join(', ');
  const details = profile ? [
    ['appointments', 'Ngày sinh', birth ? `${formatDate(birth)}${age >= 0 ? ` (${age} tuổi)` : ''}` : ''],
    ['patients', 'Giới tính', genderLabel[profile.gender]],
    ['phone', 'Số điện thoại', profile.phone],
    ['mail', 'Email', profile.email],
    ['pin', 'Địa chỉ', address],
    ['reception', 'Người liên hệ', profile.patient_guardians?.map(person => `${person.full_name} (${person.relationship}) · ${person.phone}`).join('\n')],
    ['folder', 'Mã thẻ BHYT', profile.health_insurance_number],
  ] : [];

  function toggleHistory() { setExpanded(!expanded); setPage(1); }

  const content = <>
    <header className="staff-record-card-header"><h2 id="staff-record-detail-title"><Icon name="patients" />Thông tin hồ sơ</h2>
      <button type="button" className="staff-record-icon" aria-label="Đóng thông tin hồ sơ" onClick={onClose}><Icon name="close" size={17} /></button></header>
    {!current && !profile && <p className="staff-day-empty" role="status">Đang tải hồ sơ…</p>}
    {current?.error && <div className="staff-record-detail-error" role="alert">{current.error} <button className="staff-link-button" type="button" onClick={() => setRetry(value => value + 1)}>Thử lại</button></div>}
    {profile && <>
      <div className="staff-record-identity"><span className="staff-record-avatar"><Icon name="patients" size={28} /></span><div>
        <h3>{profile.full_name || 'Chưa cập nhật họ tên'}</h3><span>Mã BN {patientCode(profile.id)}</span><ProfileBadge profile={profile} />
      </div></div>
      <dl className="staff-record-fields">{details.map(([icon, label, value]) => <div key={label}><dt><Icon name={icon} size={16} />{label}</dt><dd>{value || '—'}</dd></div>)}</dl>
      <section className="staff-record-history" aria-labelledby="staff-record-history-title">
        <div className="staff-record-history-header"><h3 id="staff-record-history-title"><Icon name="appointments" size={17} />{expanded ? 'Lịch sử đặt lịch' : 'Lịch sử đặt lịch gần đây'}</h3>
          {total > 3 && <button className="staff-link-button" type="button" aria-expanded={expanded} disabled={!current} onClick={toggleHistory}>{expanded ? 'Thu gọn' : 'Xem tất cả'}<Icon name={expanded ? 'chevron' : 'arrow'} size={14} /></button>}</div>
        {!current ? <p className="staff-day-empty" role="status">Đang tải lịch hẹn…</p> : history.length ? <ul>{history.map(visit => {
          const [label, tone] = statusBadge(visit);
          const date = `${formatDate(visit.appointment_date)} · ${appointmentTime(visit)}`;
          const record = <><span className="staff-record-history-icon"><Icon name="appointments" size={16} /></span><span><strong>{date}</strong><small>{visit.specialty_name ? `Khám ${visit.specialty_name}` : 'Khám bệnh'}{visit.code && ` · ${visit.code}`}</small></span>
            <span className={`staff-day-badge tone-${tone}`}><i />{label}</span></>;
          return <li key={visit.id}>{visit.code ? <button type="button" aria-label={`Xem lịch hẹn ${visit.code}`} onClick={() => onAppointments(visit)}>{record}</button> : <div>{record}</div>}</li>;
        })}</ul> : <p className="staff-day-empty">Chưa có lịch hẹn được ghi nhận.</p>}
        {expanded && total > 5 && <nav aria-label="Trang lịch sử đặt lịch" className="staff-record-history-pages">
          <button className="staff-record-icon" type="button" aria-label="Lịch sử trang trước" disabled={!current || page === 1} onClick={() => setPage(page - 1)}><Icon name="previous" size={16} /></button>
          <span>{page} / {Math.ceil(total / 5)}</span>
          <button className="staff-record-icon" type="button" aria-label="Lịch sử trang sau" disabled={!current || page * 5 >= total} onClick={() => setPage(page + 1)}><Icon name="next" size={16} /></button>
        </nav>}
      </section>
      <footer className="staff-record-actions">
        <button className="staff-button staff-button-primary" type="button" disabled={!current} onClick={() => onEdit(profile)}><Icon name="edit" size={16} />Cập nhật hồ sơ</button>
        <button className="staff-button staff-button-secondary" type="button" disabled={!current} onClick={() => onBook(profile)}><Icon name="appointments" size={16} />Đăng ký khám</button>
      </footer>
    </>}
  </>;

  return compact ? <dialog ref={dialog} className="staff-record-detail staff-record-dialog" aria-labelledby="staff-record-detail-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>{content}</dialog>
    : <section className="staff-record-detail" aria-labelledby="staff-record-detail-title">{content}</section>;
}
