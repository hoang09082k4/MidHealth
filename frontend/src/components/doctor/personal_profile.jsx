import { doctorImagePath } from '../../lib/doctor_images';
import './personal_profile.css';

const emptyLabel = 'Chưa cập nhật';

function ProfileSection({ className, title, icon, Icon, children }) {
  return <section className={`doctor-profile-section ${className}`}>
    <h2><Icon name={icon} />{title}</h2>
    <div className="doctor-profile-section-body">{children}</div>
  </section>;
}

function ProfileField({ label, wide, children }) {
  return <label className={wide ? 'doctor-profile-field is-wide' : 'doctor-profile-field'}>
    <span>{label}</span>{children}
  </label>;
}

export default function DoctorPersonalProfile({
  doctor, profileAccount, draft, dirty, saving, avatarPreview, fee, birthDate,
  onChange, onAvatarChange, onAvatarRemove, onCancel, onSubmit, Icon,
}) {
  const field = (key) => ({ value: draft[key], onChange: event => onChange(key, event.target.value) });
  const avatar = avatarPreview || doctorImagePath({ image: draft.image });
  const code = doctor.id.split('-')[0].toUpperCase();
  const savedYears = doctor.years_experience;
  const professionalComplete = Boolean(doctor.title && doctor.specialty_name && doctor.license_number
    && savedYears != null && doctor.workplace_text && doctor.education && doctor.intro);
  const status = [
    { label: 'Thông tin chuyên môn', detail: professionalComplete ? 'Đã điền các thông tin chính' : 'Còn thông tin chưa cập nhật', ready: professionalComplete },
    { label: 'Email đăng nhập', detail: profileAccount.email || emptyLabel, ready: profileAccount.emailVerified,
      caption: profileAccount.emailVerified ? 'Đã xác minh' : 'Chưa xác minh' },
    { label: 'Số điện thoại liên hệ', detail: doctor.contact_phone || emptyLabel, ready: Boolean(doctor.contact_phone) },
  ];

  return <section className="doctor-personal-profile">
    <header className="doctor-profile-heading">
      <span className="doctor-profile-heading-icon"><Icon name="profile-id" /></span>
      <div><h1>Hồ sơ cá nhân</h1><p>Cập nhật thông tin chuyên môn và liên hệ của bác sĩ.</p></div>
    </header>
    <form onSubmit={onSubmit}>
      <fieldset className="doctor-profile-form-body" disabled={saving}>
        <section className="doctor-profile-identity" aria-label="Thông tin bác sĩ">
          <div className="doctor-profile-person">
            <img className="doctor-profile-photo" src={avatar} alt="" onError={event => {
              if (event.currentTarget.getAttribute('src') !== doctorImagePath()) event.currentTarget.src = doctorImagePath();
            }} />
            <div className="doctor-profile-person-copy">
              <h2>{doctor.full_name}</h2>
              <p>{doctor.specialty_name || 'Chưa cập nhật chuyên khoa'}</p>
              <div className="doctor-profile-photo-actions">
                <label className="doctor-profile-upload" title="JPG, PNG hoặc WebP · tối đa 4 MB">
                  {avatarPreview ? 'Đổi ảnh đã chọn' : 'Chọn ảnh đại diện'}
                  <input type="file" accept="image/jpeg,image/png,image/webp" onChange={onAvatarChange} />
                </label>
                {(avatarPreview || draft.image) && <button type="button" onClick={onAvatarRemove}>Xóa ảnh</button>}
              </div>
            </div>
          </div>
          <dl className="doctor-profile-identity-facts">
            <div><Icon name="profile-id" /><dt>Mã bác sĩ</dt><dd title={doctor.id}>{code}</dd></div>
            <div><Icon name="payment" /><dt>Phí khám</dt><dd>{fee}</dd></div>
            <div><Icon name="schedule" /><dt>Kinh nghiệm</dt><dd>{savedYears == null ? emptyLabel : `${savedYears} năm`}</dd></div>
            <div><Icon name="building" /><dt>Nơi công tác</dt><dd>{doctor.workplace_text || emptyLabel}</dd></div>
          </dl>
        </section>

        <div className="doctor-profile-grid">
          <ProfileSection className="doctor-profile-professional" title="Thông tin chuyên môn" icon="profile-education" Icon={Icon}>
            <div className="doctor-profile-fields">
              <ProfileField label="Chức danh"><input maxLength={100} {...field('title')} /></ProfileField>
              <ProfileField label="Chuyên khoa"><input value={doctor.specialty_name || emptyLabel} readOnly /></ProfileField>
              <ProfileField label="Số giấy phép hành nghề"><input value={doctor.license_number || emptyLabel} readOnly /></ProfileField>
              <ProfileField label="Số năm kinh nghiệm"><input type="number" min={0} max={80} {...field('yearsExperience')} /></ProfileField>
              <ProfileField label="Nơi công tác"><input maxLength={160} {...field('workplace')} /></ProfileField>
              <ProfileField label="Đào tạo, bằng cấp"><input maxLength={500} {...field('education')} /></ProfileField>
              <ProfileField label="Lĩnh vực chuyên sâu" wide><input maxLength={500} {...field('expertise')} /></ProfileField>
            </div>
            <p className="doctor-profile-hint">Họ tên, ngày sinh, chuyên khoa, giấy phép và phí khám do quản trị viên quản lý.</p>
          </ProfileSection>
          <ProfileSection className="doctor-profile-contact" title="Thông tin liên hệ" icon="profile" Icon={Icon}>
            <div className="doctor-profile-fields">
              <ProfileField label="Email liên hệ"><input type="email" maxLength={254} {...field('contactEmail')} /></ProfileField>
              <ProfileField label="Số điện thoại liên hệ"><input type="tel" maxLength={20} {...field('contactPhone')} /></ProfileField>
              <ProfileField label="Mô tả ngắn trên thẻ bác sĩ"><textarea rows={3} maxLength={240} {...field('shortDescription')} /></ProfileField>
            </div>
            <p className="doctor-profile-hint">Bệnh nhân có thể xem các thông tin này trên trang đặt khám.</p>
          </ProfileSection>
          <ProfileSection className="doctor-profile-status" title="Trạng thái hồ sơ" icon="info" Icon={Icon}>
            <ul className="doctor-profile-status-list">
              {status.map(({ label, detail, ready, caption }) => <li key={label}>
                <span className={ready ? 'is-ready' : ''}><Icon name={ready ? 'check' : 'info'} /></span>
                <div><strong>{label}</strong>
                  {caption && <small>{caption}</small>}
                  <small>{detail}</small></div>
              </li>)}
              {birthDate && <li><span><Icon name="schedule" /></span><div><strong>Ngày sinh</strong><small>{birthDate}</small></div></li>}
            </ul>
            <div className="doctor-profile-visibility"><Icon name="eye" />
              <div><strong>Hồ sơ công khai</strong><p>Bệnh nhân có thể xem thông tin chuyên môn của bạn trên MidHealth.</p></div>
            </div>
          </ProfileSection>
          <ProfileSection className="doctor-profile-intro" title="Giới thiệu" icon="profile-edit" Icon={Icon}>
            <ProfileField label="Nội dung giới thiệu"><textarea rows={3} maxLength={5000} aria-describedby="doctor-profile-intro-count" {...field('intro')} /></ProfileField>
            <p id="doctor-profile-intro-count" className="doctor-profile-count">{draft.intro.length} / 5.000</p>
          </ProfileSection>
          <footer className="doctor-personal-profile-actions">
            <button type="button" onClick={onCancel} disabled={!dirty}>Hủy thay đổi</button>
            <button type="submit" className="doctor-primary-action" disabled={!dirty}><Icon name="profile-save" />{saving ? 'Đang lưu…' : 'Lưu cập nhật'}</button>
          </footer>
          <details className="doctor-profile-workflow">
            <summary>Quy trình khám cá nhân</summary>
            <div>
              <p className="doctor-profile-hint">Ghi thứ tự ưu tiên, cách tiếp cận hoặc các mục cần lưu ý. Hướng dẫn này hiển thị trong phiếu khám của bạn.</p>
              <ProfileField label="Hướng dẫn quy trình của tôi"><textarea rows={4} maxLength={3000} {...field('clinicalWorkflowNotes')} /></ProfileField>
            </div>
          </details>
        </div>
      </fieldset>
    </form>
  </section>;
}
