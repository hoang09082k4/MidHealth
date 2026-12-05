import { doctorImagePath } from '../../lib/doctor_images';
import { MidHealthIcon } from '../dung_chung/midhealth_icon';

function TheBacSi({ doctor, onBook, compact = false }) {
  const canBook = doctor.bookable !== false;
  const actionLabel = canBook ? 'Xem hồ sơ & lịch khám' : 'Chưa mở đặt lịch';
  const avatar = (
    <span className="doctor-avatar" aria-hidden="true">
      <img src={doctorImagePath(doctor)} alt="" loading="lazy" onError={event => { event.currentTarget.onerror = null; event.currentTarget.src = '/image_chung/doctor-placeholder.svg'; }} />
    </span>
  );

  if (compact) {
    return (
      <button className="doctor-suggestion" type="button" disabled={!canBook} onClick={() => onBook?.(doctor)} aria-label={`${doctor.name} · ${actionLabel}`}>
        {avatar}
        <span className="doctor-suggestion-label"><strong>{doctor.name}</strong><small>{doctor.specialty}</small></span>
        {canBook ? <MidHealthIcon name="arrowRight" /> : <small className="doctor-suggestion-status">{actionLabel}</small>}
      </button>
    );
  }

  const summary = doctor.shortDescription || (doctor.yearsExperience != null
    ? `${doctor.yearsExperience} năm kinh nghiệm`
    : doctor.workplace || 'Bác sĩ của phòng khám');
  return (
    <article className="doctor-card">
      {avatar}
      <div className="doctor-card-body">
        <h3>{doctor.name}</h3>
        <p>{doctor.specialty}</p>
        <small style={doctor.shortDescription ? { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' } : undefined}>{summary}</small>
      </div>
      <button className="card-action" type="button" disabled={!canBook} onClick={() => onBook?.(doctor)}>
        {actionLabel}
        <MidHealthIcon name="arrowRight" />
      </button>
    </article>
  );
}

export default TheBacSi;
