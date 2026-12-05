import { useState } from 'react';

const statusLabels = {
  pending: 'Chờ xử lý',
  pending_review: 'Chờ duyệt',
  confirmed: 'Đã xác nhận',
  completed: 'Hoàn thành',
  paid: 'Đã thanh toán',
  unpaid: 'Chưa thanh toán',
  failed: 'Thất bại',
  refunded: 'Đã hoàn tiền',
  cancelled: 'Đã hủy',
  no_show: 'Không đến',
  active: 'Đang hoạt động',
  disabled: 'Đã khóa',
  inactive: 'Tạm ẩn',
  doctor: 'Bác sĩ',
  head: 'Trưởng khoa',
};

const statusTones = {
  pending: 'warning', pending_review: 'warning', unpaid: 'warning',
  confirmed: 'info', doctor: 'info',
  completed: 'success', paid: 'success', active: 'success',
  failed: 'danger', cancelled: 'neutral', no_show: 'neutral', disabled: 'neutral', inactive: 'neutral',
  refunded: 'violet', head: 'violet',
};

export function AdminStatusBadge({ status, label, tone, className = '' }) {
  const value = String(status || '');
  const display = label || statusLabels[value] || value || 'Chưa xác định';
  return <span className={`admin-status-badge tone-${tone || statusTones[value] || 'neutral'} ${className}`.trim()}>{display}</span>;
}

export function AdminAvatar({ name = '', image, size = 'medium', className = '' }) {
  const [failedImage, setFailedImage] = useState(null);
  const initials = String(name).trim().split(/\s+/).slice(-2).map(part => part[0]).join('').toLocaleUpperCase('vi') || 'MH';
  return <span className={`admin-avatar admin-avatar-${size} ${className}`.trim()} aria-label={name || 'Hồ sơ'}>
    {image && image !== failedImage
      ? <img key={image} src={image} alt="" loading="lazy" onError={() => setFailedImage(image)} />
      : <span aria-hidden="true">{initials}</span>}
  </span>;
}

export function AdminPageHeader({ eyebrow, title, description, actions, titleId, className = '' }) {
  return <header className={`admin-page-header ${className}`.trim()}>
    <div className="admin-page-header-copy">
      {eyebrow && <span className="admin-page-eyebrow">{eyebrow}</span>}
      <h2 id={titleId}>{title}</h2>
      {description && <p>{description}</p>}
    </div>
    {actions && <div className="admin-page-header-actions">{actions}</div>}
  </header>;
}

export function AdminSectionHeader({ title, description, actions, aside, className = '' }) {
  return <header className={`admin-section-header ${className}`.trim()}>
    <div><h3>{title}</h3>{description && <p>{description}</p>}</div>
    {actions && <div className="admin-section-header-actions">{actions}</div>}
    {aside && <aside>{aside}</aside>}
  </header>;
}

export function AdminEmptyState({ title, description, action, className = '' }) {
  return <div className={`admin-empty-state ${className}`.trim()}>
    <strong>{title}</strong>
    {description && <p>{description}</p>}
    {action}
  </div>;
}

export { MidHealthIcon as AdminIcon } from '../dung_chung/midhealth_icon';
