import { ClinicalProgress, PersonalVisitIdentity, UrgentHandoff, clinicalAllergy } from './personal_clinical';
import './personal_visit_sections.css';

export const visitTabs = [
  ['summary', 'Tóm tắt', 'clinical'], ['exam', 'Thăm khám', 'stethoscope'],
  ['diagnosis', 'Chẩn đoán', 'stethoscope'], ['treatment', 'Điều trị & đơn thuốc', 'pill'], ['review', 'Tổng kết', 'check-square'],
];

const vitals = [
  ['temperature', 'Nhiệt độ', '°C'], ['pulse', 'Mạch', 'lần/phút'], ['bloodPressure', 'Huyết áp', 'mmHg'],
  ['respiratoryRate', 'Nhịp thở', 'lần/phút'], ['oxygenSaturation', 'SpO₂', '%'],
];

export function PersonalVisitTabs({ step, onChange, busy, Icon }) {
  return <div role="tablist" aria-label="Các phần phiếu khám" className="personal-visit-tabs">
    {visitTabs.map(([key, label, icon], index) => <button key={key} type="button" role="tab" id={`personal-visit-tab-${key}`}
      aria-selected={key === step} aria-controls={`personal-visit-panel-${key}`} tabIndex={key === step ? 0 : -1} disabled={busy}
      onClick={() => onChange(key)} onKeyDown={event => {
        const last = visitTabs.length - 1;
        const destination = { ArrowLeft: index === 0 ? last : index - 1, ArrowRight: index === last ? 0 : index + 1, Home: 0, End: last }[event.key];
        if (destination === undefined) return;
        event.preventDefault();
        const [next] = visitTabs[destination];
        onChange(next);
        event.currentTarget.parentElement.querySelectorAll('[role="tab"]')[destination]?.focus();
      }}><Icon name={icon} />{label}</button>)}
  </div>;
}

export function PersonalVisitPlaceholder({ loading, filtered, onOpenAppointments, Icon }) {
  return <section className="personal-panel personal-exam-placeholder" aria-labelledby="personal-exam-placeholder-title">
    <header className="personal-visit-identity">
      <span className="personal-avatar"><Icon name="profile" /></span>
      <div><h2 id="personal-exam-placeholder-title">Phiếu khám</h2><small>Chưa chọn bệnh nhân</small></div>
    </header>
    <VisitTabLinks Icon={Icon} />
    <div className="personal-exam-placeholder-body">
      <span className="personal-avatar"><Icon name="clinical" /></span>
      <strong role="status">{loading ? 'Đang tải hàng chờ…' : filtered ? 'Không tìm thấy bệnh nhân phù hợp' : 'Chưa có bệnh nhân đã tiếp nhận'}</strong>
      {!loading && !filtered && <><p>Phiếu khám sẽ hiện sau khi quầy tiếp nhận xác nhận check-in.</p>
        <button type="button" onClick={onOpenAppointments}><Icon name="appointments" />Mở lịch khám</button></>}
    </div>
  </section>;
}

function VisitTabLinks({ showSummary, onOpen, Icon }) {
  return <div className="personal-visit-tabs" role="group" aria-label="Các phần phiếu khám">
    {visitTabs.map(([key, label, icon]) => <button key={key} type="button" disabled={!onOpen || (showSummary && key === 'summary')}
      aria-current={showSummary && key === 'summary' ? 'true' : undefined} onClick={() => onOpen?.(key)}><Icon name={icon} />{label}</button>)}
  </div>;
}

export function PersonalVisitOverview({ item, encounter, note, acceptAction, resumeAction, onOpen, Icon }) {
  return <div className="personal-visit-overview">
    <PersonalVisitIdentity item={item} encounter={encounter} Icon={Icon} />
    <UrgentHandoff encounter={encounter} Icon={Icon} />
    {(acceptAction || resumeAction) && <div className="personal-visit-start">
      <p>{acceptAction ? 'Người bệnh đã tiếp nhận tại quầy và đang chờ bác sĩ.' : 'Bác sĩ đã tiếp nhận người bệnh vào khám.'}</p>
      {acceptAction || resumeAction}
    </div>}
    {!acceptAction && <VisitTabLinks showSummary onOpen={onOpen} Icon={Icon} />}
    {(item.delay_minutes > 0 || item.clinician_absent) && <p className="personal-visit-overview-notice" role="status">
      {[item.delay_minutes > 0 && `Trễ ${item.delay_minutes} phút`, item.clinician_absent && 'Bác sĩ vắng'].filter(Boolean).join(' · ')}
    </p>}
    <div className="personal-visit-panel"><PersonalVisitSummary item={item} encounter={encounter} note={note} Icon={Icon} /></div>
  </div>;
}

export function VisitSection({ step, id, children }) {
  if (!step) return children;
  return <section role="tabpanel" id={`personal-visit-panel-${id}`} data-visit-panel={id}
    aria-labelledby={`personal-visit-tab-${id}`} hidden={step !== id} className="personal-visit-panel">{children}</section>;
}

export function PersonalDiagnosticFields({ value = {}, onChange, preliminary, investigations }) {
  return <div className="personal-diagnostic-grid">
    {preliminary}
    <label className="personal-visit-card">Mã ICD-10<input value={value.icd10 || ''} maxLength={20} onChange={event => onChange('icd10', event.target.value.toUpperCase())} placeholder="Nhập mã nếu đã xác định" /></label>
    <label className="personal-visit-card personal-diagnosis-confirmed">Chẩn đoán xác định<textarea rows={2} maxLength={500} value={value.diagnosisText || ''} onChange={event => onChange('diagnosisText', event.target.value)} /></label>
    <label className="personal-visit-card">Chẩn đoán phân biệt<textarea rows={2} maxLength={500} value={value.differential || ''} onChange={event => onChange('differential', event.target.value)} /></label>
    <div className="personal-visit-card personal-visit-field">
      <label htmlFor="personal-visit-severity">Mức độ bệnh</label>
      <select id="personal-visit-severity" value={value.severity || ''} onChange={event => onChange('severity', event.target.value)}>
        <option value="">Chưa ghi nhận</option><option value="Nhẹ">Nhẹ</option><option value="Trung bình">Trung bình</option><option value="Nặng">Nặng</option>
      </select>
    </div>
    <label className="personal-visit-card">Yếu tố nguy cơ<textarea rows={2} maxLength={500} value={value.risks || ''} onChange={event => onChange('risks', event.target.value)} /></label>
    {investigations}
  </div>;
}

export function VisitReferralFields({ note, specialties, slots, loading, error, date, minDate, maxDate, onChange, onReload, Icon }) {
  const selectedSlot = slots.find(slot => slot.id === note.nextSlotId);
  const formatDate = value => value.split('-').reverse().join('/');
  return <fieldset className="doctor-entry-group personal-referral-fields">
    <legend>Khám thêm chuyên khoa</legend>
    <p>Chọn khoa, lịch tiếp nhận và ghi lý do để bàn giao khi lưu kết quả khám.</p>
    <label>Khoa tiếp nhận<select value={note.nextSpecialtyId} onChange={event => onChange({
      nextSpecialtyId: event.target.value, nextSlotId: '', referralDiscussed: false,
      ...(event.target.value ? {} : { referralReason: '', nextDate: '' }),
    })}>
      <option value="">Không cần khám thêm chuyên khoa</option>
      {specialties.map(specialty => <option key={specialty.id} value={specialty.id}>{specialty.name}</option>)}
    </select></label>
    {!specialties.length && <p>Không có chuyên khoa khác phù hợp để chọn cho lượt này.</p>}
    {note.nextSpecialtyId && <>
      <div className="personal-referral-slot-fields">
        <label>Ngày dự kiến tiếp nhận<input type="date" required min={minDate} max={maxDate} value={date}
          onChange={event => onChange({ nextDate: event.target.value, nextSlotId: '', referralDiscussed: false })} /></label>
        <label>Bác sĩ và giờ tiếp nhận<select required value={note.nextSlotId} disabled={loading || Boolean(error) || !date}
          onChange={event => onChange({ nextSlotId: event.target.value, referralDiscussed: false })}>
          <option value="">{loading ? 'Đang tải khung giờ…' : 'Chọn khung giờ còn chỗ'}</option>
          {slots.map(slot => <option key={slot.id} value={slot.id}>
            {slot.doctor_name} · {slot.start_time?.slice(0, 5)}–{slot.end_time?.slice(0, 5)} · Còn {slot.available_count} chỗ
          </option>)}
        </select></label>
      </div>
      <div className="personal-referral-slot-status">
        {error ? <small role="alert">{error}</small> : !loading && !slots.length && <small role="status">{date
          ? `Ngày ${formatDate(date)} chưa có khung giờ còn chỗ. Hãy chọn ngày khác.` : 'Chọn ngày tiếp nhận.'}</small>}
        <button type="button" disabled={!date || loading} onClick={onReload}><Icon name="refresh" />Tải lại khung giờ</button>
      </div>
      <label>Lý do chuyển khám<textarea required rows={2} maxLength={500} value={note.referralReason}
        onChange={event => onChange({ referralReason: event.target.value, referralDiscussed: false })} /></label>
      <label className="personal-referral-confirm"><input type="checkbox" required checked={note.referralDiscussed}
        disabled={!selectedSlot || loading || Boolean(error) || !note.referralReason.trim()}
        onChange={event => onChange({ referralDiscussed: event.target.checked })} />
        <span>Đã trao đổi lý do chuyển và giờ tiếp nhận với người bệnh</span></label>
    </>}
  </fieldset>;
}

function VisitCard({ title, icon, Icon, children, className = '' }) {
  return <section className={`personal-visit-card ${className}`.trim()}>
    <h3><Icon name={icon} />{title}</h3>{children}
  </section>;
}

export function PersonalVisitSummary({ item, encounter, note, Icon }) {
  const allergy = clinicalAllergy(item);
  const complaint = note.chiefComplaint || item.reason || item.patient_note;
  const symptoms = note.symptoms || encounter?.symptoms;
  return <>
    <div className="personal-visit-cards personal-summary-intake">
      <VisitCard title="Lý do khám" icon="clinical" Icon={Icon}><p>{complaint || 'Chưa ghi nhận'}</p></VisitCard>
      <VisitCard title="Triệu chứng hiện tại" icon="stethoscope" Icon={Icon}><p>{symptoms || 'Chưa ghi nhận'}</p></VisitCard>
    </div>
    <VisitCard title="Dấu hiệu sinh tồn" icon="activity" Icon={Icon} className="personal-summary-vitals">
      <dl className="personal-visit-vitals">{vitals.map(([key, label, unit]) => <div key={key}>
        <dt>{label}</dt><dd>{note[key] || '—'} {note[key] && !String(note[key]).includes(unit) && <small>{unit}</small>}</dd>
      </div>)}</dl>
    </VisitCard>
    <div className="personal-visit-cards">
      <VisitCard title="Dị ứng" icon="info" Icon={Icon}>
        <p className="personal-visit-allergy" data-tone={allergy.tone}>{allergy.text}</p>
      </VisitCard>
      <VisitCard title="Tổng quan nhanh" icon="clinical" Icon={Icon}><p>{note.examination || symptoms || complaint || 'Chưa ghi nhận'}</p></VisitCard>
    </div>
    <VisitCard title="Tiến trình lượt khám" icon="clock" Icon={Icon}><ClinicalProgress item={item} encounter={encounter} compact /></VisitCard>
    <div className="personal-visit-advice personal-summary-assessment"><Icon name="info" /><div><strong>Nhận định sơ bộ</strong>
      <p>{note.assessment || note.diagnosis || encounter?.provisional_diagnosis || 'Chưa ghi nhận'}</p></div></div>
  </>;
}

export function VisitPrescription({ item, canPrescribe, onPrescribe, showDraftAction = false, Icon }) {
  const medicines = item.prescription_items || [];
  const order = Array.isArray(item.doctor_prescription_orders) ? item.doctor_prescription_orders[0] : item.doctor_prescription_orders;
  const noPrescription = order?.prescription_status === 'not_indicated';
  return <VisitCard title="Toa thuốc" icon="pill" Icon={Icon} className="personal-prescription-card">
    {medicines.length ? <div className="personal-table-scroll" tabIndex={0} aria-label="Thuốc trong đơn">
      <table><thead><tr><th scope="col">#</th><th scope="col">Tên thuốc</th><th scope="col">Hàm lượng</th><th scope="col">Liều dùng</th><th scope="col">Tần suất</th><th scope="col">Đường dùng</th><th scope="col">Thời gian</th></tr></thead>
        <tbody>{medicines.map((medicine, index) => <tr key={medicine.id || index}><td>{index + 1}</td><td><strong>{medicine.medicine_name}</strong></td><td>{medicine.strength || '—'}</td>
          <td>{medicine.dosage || '—'}</td><td>{medicine.frequency || '—'}</td><td>{medicine.route || '—'}</td><td>{medicine.duration || '—'}</td></tr>)}</tbody>
      </table>
    </div> : <p>{noPrescription ? 'Đã ghi nhận quyết định không kê thuốc.' : 'Chưa có đơn thuốc cho lượt khám.'}</p>}
    {canPrescribe && <button type="button" className="personal-primary" onClick={onPrescribe}>{medicines.length ? 'Cập nhật đơn thuốc' : 'Kê đơn'}</button>}
    {showDraftAction && !canPrescribe && <button type="button" disabled title="Lưu kết quả khám và xử lý các chỉ định cận lâm sàng trước khi kê đơn">Kê đơn</button>}
  </VisitCard>;
}

export function PersonalVisitReview({ item, note, checks, referral, onEdit, Icon }) {
  const pendingInvestigations = note.investigations.filter(row => row.status === 'pending').length;
  const ready = checks.every(check => check.done);
  const finalNote = Array.isArray(item.appointment_clinical_notes) ? item.appointment_clinical_notes[0] : item.appointment_clinical_notes;
  return <>
    <header className="personal-review-heading"><Icon name="appointments" /><div><h3>Tổng kết lượt khám</h3><p>Rà soát kết quả thăm khám, điều trị và kế hoạch theo dõi.</p></div></header>
    <div className="personal-visit-cards personal-review-overview">
      <VisitCard title="Chẩn đoán" icon="stethoscope" Icon={Icon}>
        <p className="personal-review-diagnosis" data-ready={Boolean(note.diagnosticDetails?.diagnosisText || finalNote?.diagnosis)}>{finalNote?.diagnosis || note.diagnosticDetails?.diagnosisText || note.diagnosis || 'Chưa ghi nhận'}</p>
        {note.diagnosticDetails?.icd10 && <small>Mã ICD-10 · {note.diagnosticDetails.icd10}</small>}
      </VisitCard>
      <VisitCard title="Trạng thái phiếu khám" icon="check" Icon={Icon}>
        <span className="personal-badge" data-tone={ready ? 'green' : 'amber'}>{ready ? 'Sẵn sàng lưu kết quả' : 'Cần bổ sung'}</span>
      </VisitCard>
    </div>
    <VisitCard title="Tóm tắt kết quả khám" icon="clinical" Icon={Icon} className="personal-review-row">
      <p>{[note.symptoms, note.examination].filter(Boolean).join('\n') || 'Chưa ghi nhận'}</p>
    </VisitCard>
    <VisitCard title="Kết quả cận lâm sàng" icon="list" Icon={Icon} className="personal-review-row">
      {note.investigations.length ? <ul>{note.investigations.map((row, index) => <li key={index}>
        <strong>{row.name || 'Chưa nhập tên chỉ định'}</strong> · {row.status === 'result_reviewed' ? row.result || 'Chưa ghi nội dung kết quả' : row.status === 'cancelled' ? 'Đã hủy / không thực hiện' : 'Chờ kết quả'}
      </li>)}</ul> : <p>Chưa ghi nhận chỉ định.</p>}
      {pendingInvestigations > 0 && <p className="personal-visit-advice">Còn {pendingInvestigations} chỉ định chờ kết quả. Cần cập nhật trước khi kê đơn hoặc kết luận hồ sơ.</p>}
    </VisitCard>
    <VisitCard title="Dặn dò sau khám" icon="info" Icon={Icon} className="personal-review-row">
      <p>{note.carePlan || 'Chưa ghi kế hoạch'}</p>
      {note.patientInstructions && <p>{note.patientInstructions}</p>}
      {note.followUp && <p><strong>Theo dõi / tái khám</strong> · {note.followUp}</p>}
    </VisitCard>
    {referral && <VisitCard title="Chuyển khám chuyên khoa" icon="appointments" Icon={Icon}>
      <p><strong>{referral.specialty}</strong>{referral.doctor && ` · ${referral.doctor} · ${referral.time}`}</p>
      {note.referralReason.trim() && <p>{note.referralReason.trim()}</p>}
    </VisitCard>}
    <VisitPrescription item={item} Icon={Icon} />
    <div className="personal-visit-cards">
    <VisitCard title="Hẹn tái khám" icon="appointments" Icon={Icon}>
      <p>{(finalNote?.follow_up_date || note.followUpDate)?.split('-').reverse().join('/') || 'Chưa ghi nhận lịch tái khám'}</p>
      {finalNote?.follow_up_purpose && <p>{finalNote.follow_up_purpose}</p>}
    </VisitCard>
    <VisitCard title="Kiểm tra trước khi lưu" icon="check" Icon={Icon}>
      <ul className="personal-visit-checks">{checks.map(check => <li key={check.label} data-ready={check.done}>
        <span>{check.done ? '✓' : '○'}</span><span>{check.label}</span>
        {!check.done && <button type="button" onClick={() => onEdit(check.tab)}>Bổ sung</button>}
      </li>)}</ul>
    </VisitCard>
    </div>
  </>;
}
