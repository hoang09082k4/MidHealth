import { createContext, useContext } from 'react';
import { MidHealthIcon } from '../components/dung_chung/midhealth_icon';

export const defaultClinic = {
  name: 'MidHealth', intro: '', address: '', phone: '', email: 'cskh@midhealth.vn',
  logo: '/image_chung/favicon.svg', cover: '', shortDescription: '', type: '', scale: '', website: '',
  hours: [], socialLinks: [], timezone: 'Asia/Ho_Chi_Minh', depositPercent: 30,
  onlineBooking: { enabled: true, minLeadMinutes: 0, maxAdvanceDays: null, gapMinutes: 0, dailyLimit: null },
};
export const clinicTypes = {
  multispecialty: 'Phòng khám đa khoa', specialty: 'Phòng khám chuyên khoa',
  family: 'Phòng khám bác sĩ gia đình', other: 'Cơ sở khám bệnh khác',
};
export const ClinicContext = createContext(defaultClinic);
export const useClinic = () => useContext(ClinicContext);

export function ClinicContact() {
  const clinic = useClinic();
  const hasIdentity = clinic.cover || clinic.shortDescription || clinicTypes[clinic.type];
  return <>
    {hasIdentity && <div className="clinic-public-identity">
      {clinic.cover && <img src={clinic.cover} alt={`Ảnh phòng khám ${clinic.name}`} loading="lazy" />}
      {(clinic.shortDescription || clinicTypes[clinic.type]) && <div>
        {clinicTypes[clinic.type] && <strong>{clinicTypes[clinic.type]}</strong>}
        {clinic.shortDescription && <p>{clinic.shortDescription}</p>}
      </div>}
    </div>}
    <div className="clinic-contact-grid">
    <div><h3><span className="clinic-contact-icon"><MidHealthIcon name="pin" /></span>Địa chỉ phòng khám</h3><p>{clinic.address || 'Địa chỉ đang được cập nhật.'}</p>
      {clinic.address && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(clinic.address)}`} target="_blank" rel="noreferrer">Xem đường đi</a>}</div>
    <div><h3><span className="clinic-contact-icon"><MidHealthIcon name="phone" /></span>Liên hệ</h3>{clinic.phone ? <p><a href={`tel:${clinic.phone.replace(/[^+\d]/g, '')}`}>{clinic.phone}</a></p> : <p>Số điện thoại đang được cập nhật.</p>}
      {clinic.email && <p><a href={`mailto:${clinic.email}`}>{clinic.email}</a></p>}
      {clinic.website?.startsWith('https://') && <p><a href={clinic.website} target="_blank" rel="noreferrer">Website phòng khám</a></p>}</div>
    <div><h3><span className="clinic-contact-icon"><MidHealthIcon name="clock" /></span>Giờ làm việc</h3>{clinic.hours?.length ? clinic.hours.map((hour, index) => <p key={index}>{hour.label}: {hour.time}</p>) : <p>Giờ làm việc đang được cập nhật. Xem lịch bác sĩ để chọn khung giờ đã mở.</p>}</div>
    </div>
  </>;
}
