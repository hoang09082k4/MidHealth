import { useState } from 'react';
import { MidHealthIcon } from '../dung_chung/midhealth_icon';

const SPECIALTY_PREVIEW_LIMIT = 8;
const ASSET_PATH_LIMIT = 2048;

function resolveAssetPath(prefix, value = '') {
  const path = String(value || '').trim();
  if (!path) return '';
  if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(path)) return path;
  if (/^data:?image/i.test(path)) return '';
  if (path.length > ASSET_PATH_LIMIT && !/^(https?:)?\/\//i.test(path)) return '';
  if (/^(https?:)?\/\//i.test(path) || path.startsWith('/')) return path;
  return `${String(prefix || '').replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

function TheChuyenKhoa({ specialties = [], onSelectSpecialty, onBrowseSpecialties }) {
  const visibleSpecialties = specialties.filter(specialty => !/ti[eê]m\s*ch[uủ]ng/i.test(specialty.name || ''));
  const [isExpanded, setIsExpanded] = useState(false);
  const hasMoreSpecialties = visibleSpecialties.length > SPECIALTY_PREVIEW_LIMIT;
  const displayedSpecialties = isExpanded ? visibleSpecialties : visibleSpecialties.slice(0, SPECIALTY_PREVIEW_LIMIT);

  const handleSelect = (event, specialty) => {
    if (!onSelectSpecialty) return;
    event.preventDefault();
    onSelectSpecialty(specialty);
  };

  return <section className="content-section specialty-section" id="specialty">
    <div className="plain-head">
      <div>
        <h2>Chuyên khoa nổi bật</h2>
        <p>Chọn chuyên khoa để xem bác sĩ và khung giờ khám.</p>
      </div>
      {onBrowseSpecialties && <button className="specialty-browse" type="button" onClick={onBrowseSpecialties}>Xem tất cả chuyên khoa<MidHealthIcon name="arrowRight" /></button>}
    </div>

    <div className="specialty-grid">
      {displayedSpecialties.map((specialty, index) => {
        const image = resolveAssetPath('/images_chuyen_khoa', specialty.image);
        return <a className="specialty-item" href="#specialty-search" key={specialty.id || `${specialty.name}-${index}`} onClick={event => handleSelect(event, specialty)}>
          <span className="specialty-item-visual" aria-hidden="true">
            {image ? <img src={image} alt="" loading="lazy" /> : <MidHealthIcon name="medical" size={28} />}
          </span>
          <span className="specialty-item-label">{specialty.name}</span>
        </a>;
      })}
    </div>
    {!visibleSpecialties.length && <p className="clinic-empty">Chuyên khoa của phòng khám đang được cập nhật.</p>}
    {hasMoreSpecialties && <div className="specialty-actions"><button className="specialty-toggle" type="button" onClick={() => setIsExpanded(current => !current)}>{isExpanded ? 'Thu gọn' : 'Xem thêm'}<span className={isExpanded ? 'toggle-arrow up' : 'toggle-arrow'} aria-hidden="true" /></button></div>}
  </section>;
}

export default TheChuyenKhoa;
