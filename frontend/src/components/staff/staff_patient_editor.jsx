import { useEffect, useRef, useState } from 'react';

export default function StaffPatientEditor({ patient, today, request, onClose, onSave, Icon }) {
  const dialog = useRef(null);
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState({
    fullName: patient?.full_name || '', birthDate: patient?.date_of_birth || '', gender: patient?.gender || '',
    phone: patient?.phone || '', email: patient?.email || '', address: patient?.address || '',
    healthInsuranceNumber: patient?.health_insurance_number || '',
  });

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, []);

  const field = name => ({ value: draft[name], onChange: event => setDraft({ ...draft, [name]: event.target.value }) });

  async function submit(event) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError('');
    try {
      const phone = draft.phone.replace(/[\s()+.-]/g, '').replace(/^84(?=\d{9}$)/, '0');
      const saved = await request(patient ? `/api/staff/patients/${patient.id}` : '/api/staff/patients', {
        method: patient ? 'PATCH' : 'POST', body: JSON.stringify({ ...draft, phone, expectedUpdatedAt: patient?.updated_at }),
      });
      onSave(saved, Boolean(patient));
    } catch (failure) {
      setError(failure.message);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return <dialog ref={dialog} className="staff-record-dialog staff-record-editor" aria-labelledby="staff-record-editor-title"
    onCancel={event => { event.preventDefault(); if (!inFlight.current) onClose(); }}>
    <header className="staff-record-card-header"><h2 id="staff-record-editor-title"><Icon name={patient ? 'edit' : 'user-plus'} />{patient ? 'Cập nhật hồ sơ' : 'Thêm bệnh nhân'}</h2>
      <button className="staff-record-icon" type="button" aria-label="Đóng biểu mẫu" disabled={saving} onClick={onClose}><Icon name="close" size={17} /></button></header>
    <form onSubmit={submit}>
      <fieldset disabled={saving} className="staff-record-editor-fields">
        <label className="staff-record-wide"><span>Họ và tên</span><input required autoFocus minLength={2} maxLength={120} {...field('fullName')} /></label>
        <label><span>Ngày sinh</span><input type="date" required max={today} {...field('birthDate')} /></label>
        <label><span>Giới tính</span><select aria-label="Giới tính" required {...field('gender')}><option value="">Chọn giới tính</option><option value="female">Nữ</option><option value="male">Nam</option><option value="other">Khác</option></select></label>
        <label><span>Số điện thoại</span><input type="tel" required maxLength={25} autoComplete="off" {...field('phone')} /></label>
        <label><span>Mã thẻ BHYT</span><input maxLength={24} autoComplete="off" {...field('healthInsuranceNumber')} /></label>
        <label className="staff-record-wide"><span>Email liên hệ</span><input type="email" autoComplete="off" maxLength={254} {...field('email')} /></label>
        <label className="staff-record-wide"><span>Địa chỉ</span><input autoComplete="off" maxLength={300} {...field('address')} /></label>
      </fieldset>
      {error && <p className="staff-record-save-error" role="alert">{error}</p>}
      <footer className="staff-record-actions">
        <button className="staff-button staff-button-secondary" type="button" onClick={onClose} disabled={saving}>Hủy</button>
        <button className="staff-button staff-button-primary" type="submit" disabled={saving}>{saving ? 'Đang lưu…' : patient ? 'Lưu hồ sơ' : 'Tạo hồ sơ'}</button>
      </footer>
    </form>
  </dialog>;
}
