import BieuTuongLogo from './bieu_tuong_logo';
import './trang_dang_tai.css';

export default function TrangDangTai({
  title = 'Đang tải trang',
  message,
  label,
  compact = false,
}) {
  return (
    <div className={compact ? 'mh-loading mh-loading-compact' : 'mh-loading'} role="status" aria-live="polite">
      <div className="mh-loading-card">
        {!compact && <div className="mh-loading-brand"><BieuTuongLogo /></div>}
        <span className="mh-loading-mark" aria-hidden="true">MH<span /></span>
        <div className="mh-loading-copy">
          {label && <p className="mh-loading-label">{label}</p>}
          <p className="mh-loading-title">{title}</p>
          {message && <p className="mh-loading-message">{message}</p>}
        </div>
        <div className="mh-loading-progress" aria-hidden="true"><span /></div>
      </div>
    </div>
  );
}
