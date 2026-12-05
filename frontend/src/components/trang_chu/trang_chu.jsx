import { fallbackCatalog } from '../../lib/catalog';
import { ClinicContact, useClinic } from '../../lib/clinic';
import { MidHealthIcon } from '../dung_chung/midhealth_icon';
import TheBacSi from '../the_hien_thi/the_bac_si';
import TheChuyenKhoa from '../the_hien_thi/the_chuyen_khoa';
import TimKiemDatKham from './tim_kiem_dat_kham';

const bookingSteps = [
  ['user', 'Chọn bác sĩ', 'Tìm chuyên khoa phù hợp với nhu cầu của bạn.'],
  ['calendar', 'Chọn lịch hẹn', 'Xem ngày và khung giờ phòng khám còn tiếp nhận.'],
  ['clipboard', 'Điền thông tin', 'Chọn hồ sơ người khám; có thể ghi lý do đến khám nếu muốn.'],
  ['file', 'Nhận phiếu khám', 'Kiểm tra lịch hẹn và lưu phiếu trong tài khoản.'],
];

const bookingBenefits = [
  ['calendar', 'Đặt lịch dễ dàng', 'Chọn bác sĩ và thời gian phù hợp.'],
  ['medical', 'Xem hồ sơ bác sĩ', 'Tìm hiểu chuyên khoa và kinh nghiệm.'],
  ['heart', 'Theo dõi sau khám', 'Xem phiếu khám trong tài khoản.'],
];

function TrangChu({ catalog = fallbackCatalog, onBookDoctor, onSelectSpecialty, onOpenBookingOverview, onOpenPublicInfo }) {
  const clinic = useClinic();
  const doctors = catalog.doctors.filter(item => item.homepageFeatured !== false).slice(0, 6);
  return <>
    <section className="hero home-original-hero">
      <div className="hero-content">
        <h1>Đặt khám tại {clinic.name === 'MidHealth'
          ? <span>Mid<span className="hero-brand-green">Health</span></span>
          : <span>{clinic.name}</span>}</h1>
        <p>Chọn bác sĩ, khung giờ khám và nhận số thứ tự trước khi đến phòng khám.</p>
        <TimKiemDatKham
          catalog={catalog}
          clinic={clinic}
          onBookDoctor={onBookDoctor}
          onSelectSpecialty={onSelectSpecialty}
          onOpenBookingOverview={onOpenBookingOverview}
        />
        <ul className="hero-benefits">
          {bookingBenefits.map(([icon, title, description]) => (
            <li key={icon}>
              <MidHealthIcon name={icon} size={26} />
              <div><strong>{title}</strong><small>{description}</small></div>
            </li>
          ))}
        </ul>
      </div>
      <div className="hero-banner-visual" aria-hidden="true">
        <picture className="hero-team-visual"><source srcSet="/image_chung/midhealth-doctor-team.webp" type="image/webp" /><img src="/image_chung/image_banner.png" alt="" fetchPriority="high" /></picture>
        <span className="hero-medical-mark"><MidHealthIcon name="plus" size={30} /></span>
      </div>
    </section>
    <TheChuyenKhoa specialties={catalog.specialties} onSelectSpecialty={onSelectSpecialty} onBrowseSpecialties={() => onOpenBookingOverview('specialty')} />
    {doctors.length > 0 && <section className="content-section home-featured-doctors" id="doctor">
      <div className="plain-head">
        <div>
          <h2>Đội ngũ bác sĩ của {clinic.name}</h2>
          <p>Tìm hiểu chuyên môn, chọn bác sĩ và xem lịch tiếp nhận tại phòng khám.</p>
        </div>
      </div>
      {doctors.length ? <div className="doctor-directory-grid">{doctors.map(doctor => <TheBacSi key={doctor.id} doctor={doctor} onBook={onBookDoctor} />)}</div>
        : <p className="clinic-empty">Thông tin đội ngũ bác sĩ đang được cập nhật.</p>}
      <div className="section-footer-action"><button className="pill-button" onClick={() => onOpenBookingOverview('doctor')}>Xem tất cả bác sĩ →</button></div>
    </section>}
    <section className="content-section clinic-process">
      <div className="section-head"><h2>Đặt lịch trong vài bước</h2><p>Chuẩn bị thông tin của bạn, phòng khám sẽ tiếp nhận theo lịch hẹn.</p></div>
      <ol>
        {bookingSteps.map(([icon, title, description]) => (
          <li key={icon}>
            <span className="clinic-process-icon"><MidHealthIcon name={icon} size={24} /></span>
            <strong>{title}</strong>
            <span>{description}</span>
          </li>
        ))}
      </ol>
      <button className="clinic-secondary" onClick={() => onOpenPublicInfo('huong-dan-dat-kham')}><MidHealthIcon name="file" />Xem hướng dẫn</button>
    </section>
    <section className="content-section home-clinic-contact" id="lien-he">
      <div className="section-head"><h2>Đến với {clinic.name}</h2><p>Thông tin liên hệ và giờ tiếp nhận của phòng khám.</p></div>
      <ClinicContact />
      {clinic.onlineBooking?.enabled !== false && catalog.bookingAvailable && (clinic.cover || clinic.shortDescription) &&
        <div className="section-footer-action"><button type="button" className="clinic-primary" onClick={() => onOpenBookingOverview('doctor')}>Đặt lịch khám</button></div>}
    </section>
  </>;
}
export default TrangChu;
