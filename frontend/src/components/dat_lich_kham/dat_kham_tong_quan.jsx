import { useEffect, useMemo, useState } from 'react';
import { fallbackCatalog } from '../../lib/catalog';
import TheBacSi from '../the_hien_thi/the_bac_si';
import { useClinic } from '../../lib/clinic';
import { listAppointments } from '../../lib/appointments';

const normalizeText = (value = '') => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();

function TrangDatKhamTongQuan({ catalog = fallbackCatalog, initialSpecialty, activeTab = 'doctor', onBookDoctor, user }) {
  const clinic = useClinic();
  const [keyword, setKeyword] = useState('');
  const [specialty, setSpecialty] = useState(initialSpecialty?.name || '');
  const [recentFollowUps, setRecentFollowUps] = useState([]);
  const [alternativeDoctorIds, setAlternativeDoctorIds] = useState({});
  const [page, setPage] = useState(1);
  useEffect(() => { setSpecialty(initialSpecialty?.name || ''); setPage(1); }, [initialSpecialty?.name]);
  useEffect(() => {
    let active = true;
    setRecentFollowUps([]);
    if (!user) return () => { active = false; };
    listAppointments(user).then(items => {
      if (!active) return;
      const catalogNames = new Set([...catalog.specialties.map(item => item.name), ...catalog.doctors.map(item => item.specialty)].filter(Boolean));
      const linkedVisits = (items || []).filter(item => item.followUpFromAppointmentId);
      const followUpStatusPriority = { pending: 0, confirmed: 1, completed: 2 };
      const recommendations = (items || []).filter(item => item.rawStatus === 'completed' && item.visitResult?.followUpDate && item.visitResult?.followUpPurpose?.trim() && item.visitResult?.followUpInstructions?.trim())
        .slice(0, 30).map(item => ({
          id: item.id,
          doctorId: item.doctorId,
          patientName: item.patientName,
          patientProfileId: item.patientProfile?.id || '',
          followUpDate: item.visitResult.followUpDate,
          purpose: item.visitResult.followUpPurpose.trim(),
          instruction: item.visitResult.followUpInstructions.trim(),
          specialty: [...catalogNames].find(name => normalizeText(name) === normalizeText(item.department)) || '',
          date: item.dateValue,
          linkedAppointment: linkedVisits
            .filter(visit => visit.followUpFromAppointmentId === item.id && ['pending', 'confirmed', 'completed'].includes(visit.rawStatus))
            .sort((left, right) => followUpStatusPriority[left.rawStatus] - followUpStatusPriority[right.rawStatus])[0] || null,
        })).slice(0, 3);
      setRecentFollowUps(recommendations);
    }).catch(() => { if (active) setRecentFollowUps([]); });
    return () => { active = false; };
  }, [user, catalog.specialties, catalog.doctors]);
  const names = [...new Set([...catalog.specialties.map(item => item.name), ...catalog.doctors.map(item => item.specialty)].filter(Boolean))];
  const doctors = useMemo(() => catalog.doctors.filter(item => (
    (!specialty || normalizeText(item.specialty).includes(normalizeText(specialty)))
    && normalizeText(item.name + ' ' + item.specialty).includes(normalizeText(keyword))
  )), [catalog.doctors, specialty, keyword]);
  const pages = Math.ceil(doctors.length / 12);
  return <section className="booking-overview-page clinic-directory">
    <div className="section-head"><span className="clinic-eyebrow">{clinic.name}</span><h1>{activeTab === 'specialty' || initialSpecialty ? 'Đặt khám theo chuyên khoa' : 'Đội ngũ bác sĩ'}</h1><p>Chọn chuyên khoa, xem bác sĩ và đặt khung giờ khám tại phòng khám.</p></div>
    <div className="doctor-directory-filters">
      <label className="doctor-directory-search"><input type="search" aria-label="Tìm bác sĩ" placeholder="Tên bác sĩ hoặc chuyên khoa" value={keyword} onChange={event => { setKeyword(event.target.value); setPage(1); }} /></label>
      <select aria-label="Chuyên khoa" value={specialty} onChange={event => { setSpecialty(event.target.value); setPage(1); }}><option value="">Tất cả chuyên khoa</option>{names.map(name => <option key={name}>{name}</option>)}</select>
      {(keyword || specialty) && <button className="clinic-secondary" onClick={() => { setKeyword(''); setSpecialty(''); setPage(1); }}>Xóa bộ lọc</button>}
    </div>
    {recentFollowUps.length > 0 && <section className="booking-personal-followups" aria-labelledby="booking-followup-title">
      <h2 id="booking-followup-title">Tái khám theo dặn dò của bác sĩ</h2>
      <p>Chọn ngày từ ngày bác sĩ đề nghị trở đi. Lịch tái khám được liên kết với đúng hồ sơ và lần khám trước.</p>
      {recentFollowUps.map(item => {
        const previousDoctor = catalog.doctors.find(doctor => doctor.id === item.doctorId && doctor.bookable !== false);
        const alternatives = item.specialty ? catalog.doctors.filter(doctor => doctor.bookable !== false && doctor.id !== item.doctorId && normalizeText(doctor.specialty) === normalizeText(item.specialty)) : [];
        const selectedAlternative = alternatives.find(doctor => doctor.id === alternativeDoctorIds[item.id]);
        const appointment = item.linkedAppointment;
        const linkedStatus = appointment?.rawStatus === 'completed'
          ? `Đã tái khám ngày ${appointment.dateDisplay || appointment.dateValue || ''}.`
          : appointment?.rawStatus === 'pending'
            ? `Đã tạo lịch tái khám ngày ${appointment.dateDisplay || appointment.dateValue || ''}; đang chờ thanh toán cọc hoặc xác nhận.`
            : appointment ? `Đã đặt lịch tái khám ngày ${appointment.dateDisplay || appointment.dateValue || ''}.` : '';
        return <article key={item.id}>
          <div><strong>{item.patientName || 'Hồ sơ bệnh nhân'}{item.specialty ? ` · ${item.specialty}` : ''} · Tái khám từ {item.followUpDate.split('-').reverse().join('/')}</strong><p><b>Mục đích:</b> {item.purpose}</p><p>{item.instruction}</p></div>
          {appointment ? <p className="booking-followup-status" role="status">{linkedStatus} Xem trạng thái và đổi lịch tại Tài khoản → Lịch khám.</p> : <div className="booking-followup-actions">
            {previousDoctor && <button type="button" className="clinic-primary" disabled={!item.patientProfileId} title={!item.patientProfileId ? 'Lần khám trước chưa liên kết hồ sơ bệnh nhân đã lưu.' : undefined} onClick={() => onBookDoctor?.(previousDoctor, `Tái khám: ${item.purpose}. ${item.instruction}`, item.id, item.followUpDate, item.patientProfileId)}>Đặt lịch với bác sĩ cũ</button>}
            {!previousDoctor && alternatives.length > 0 && <><label>Chọn bác sĩ cùng chuyên khoa<select value={alternativeDoctorIds[item.id] || ''} onChange={event => setAlternativeDoctorIds(current => ({ ...current, [item.id]: event.target.value }))}><option value="">Chọn bác sĩ</option>{alternatives.map(doctor => <option key={doctor.id} value={doctor.id}>{doctor.name}</option>)}</select></label><button type="button" className="clinic-primary" disabled={!selectedAlternative || !item.patientProfileId} onClick={() => onBookDoctor?.(selectedAlternative, `Tái khám: ${item.purpose}. ${item.instruction}`, item.id, item.followUpDate, item.patientProfileId)}>Chọn lịch tái khám</button></>}
            {!previousDoctor && !alternatives.length && <p>Bác sĩ cũ hiện chưa mở lịch trực tuyến. Vui lòng liên hệ phòng khám để được sắp lịch theo đúng chuyên khoa.</p>}
            {!item.patientProfileId && <small>Chưa tìm thấy hồ sơ bệnh nhân gắn với lần khám này. Liên hệ phòng khám để được hỗ trợ đặt tái khám.</small>}
          </div>}
        </article>;
      })}
    </section>}
    <p className="clinic-result-count" role="status">{doctors.length} bác sĩ{specialty ? ` · ${specialty}` : ' của phòng khám'}</p>
    {doctors.length ? <div className="doctor-directory-grid">{doctors.slice((page - 1) * 12, page * 12).map(doctor => <TheBacSi key={doctor.id} doctor={doctor} onBook={onBookDoctor} />)}</div>
      : <div className="clinic-empty"><h2>{['unavailable', 'cached'].includes(catalog.source) ? 'Chưa tải được danh sách bác sĩ thật' : 'Chưa có bác sĩ phù hợp'}</h2><p>{['unavailable', 'cached'].includes(catalog.source) ? 'Dữ liệu bác sĩ chưa kết nối. Vui lòng thử tải lại hoặc liên hệ phòng khám; hệ thống không hiển thị hồ sơ mô phỏng như bác sĩ thật.' : 'Thử chuyên khoa khác hoặc liên hệ phòng khám để được hỗ trợ.'}</p></div>}
    {pages > 1 && <nav className="booking-pagination" aria-label="Phân trang bác sĩ"><button disabled={page <= 1} onClick={() => setPage(page - 1)}>Trước</button><span>{page} / {pages}</span><button disabled={page >= pages} onClick={() => setPage(page + 1)}>Tiếp</button></nav>}
    {catalog.services?.length > 0 && <section className="content-section"><div className="section-head"><h2>Chuyên khoa và chi phí khám</h2><p>Chi phí theo chuyên khoa, chưa áp dụng bảo hiểm.</p></div><div className="clinic-services">{catalog.services.filter(item => !specialty || item.name === specialty).map(item => <article key={item.id}><h3>{item.name}</h3><p>{new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(item.fee)}</p><button className="clinic-secondary" onClick={() => { setSpecialty(item.name); setPage(1); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Xem bác sĩ</button></article>)}</div></section>}
  </section>;
}
export default TrangDatKhamTongQuan;
