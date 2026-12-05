import { useEffect, useRef, useState } from 'react';
import { EmptyState } from './clinical_workspace_components';
import './department_directory.css';

const count = value => value == null ? '—' : value.toLocaleString('vi-VN');
const dateLabel = date => date?.split('-').reverse().join('/') || '—';
const shortCode = id => id.split('-')[0].toUpperCase();
const searchText = value => value.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/\s+/g, ' ');
const statuses = { active: 'Đang hoạt động', leave: 'Nghỉ phép', paused: 'Tạm ngưng' };
const pageSizes = [7, 10, 20];

function DoctorAvatar({ doctor }) {
  const abbreviation = doctor.name.trim().split(/\s+/).slice(-2).map(word => word[0]).join('').toLocaleUpperCase('vi');
  return <span className="directory-avatar" aria-hidden="true">
    {abbreviation}
    {doctor.avatar && <img src={doctor.avatar} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true; }} />}
  </span>;
}

function DoctorStatus({ status }) {
  return <span className={`directory-status is-${status}`}><i aria-hidden="true" />{statuses[status]}</span>;
}

function ProfileDialog({ doctor, weekStart, weekEnd, Icon, onClose, onSchedule, onAppointments }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    const trigger = document.activeElement;
    dialog.showModal();
    closeRef.current.focus();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return <dialog className="directory-dialog" ref={dialogRef} aria-labelledby="directory-profile-heading" onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="directory-profile">
      <header className="directory-profile-header">
        <DoctorAvatar doctor={doctor} />
        <div><h2 id="directory-profile-heading">{doctor.name}</h2><p>{doctor.title}</p><DoctorStatus status={doctor.status} /></div>
        <button ref={closeRef} type="button" className="directory-icon-button" aria-label="Đóng hồ sơ bác sĩ" onClick={onClose}><Icon name="close" /></button>
      </header>
      <section className="directory-profile-section" aria-labelledby="directory-profile-info">
        <h3 id="directory-profile-info">Thông tin chuyên môn</h3>
        <dl>
          <div><dt>Mã bác sĩ</dt><dd className="directory-full-code">{doctor.id.toUpperCase()}</dd></div>
          <div><dt>Chuyên khoa</dt><dd>{doctor.specialty || 'Chưa cập nhật'}</dd></div>
          {doctor.expertise && <div><dt>Chuyên môn</dt><dd>{doctor.expertise}</dd></div>}
          {doctor.education && <div><dt>Đào tạo</dt><dd>{doctor.education}</dd></div>}
          {doctor.experience != null && <div><dt>Kinh nghiệm</dt><dd>{count(doctor.experience)} năm</dd></div>}
        </dl>
      </section>
      <section className="directory-profile-section" aria-labelledby="directory-profile-activity">
        <h3 id="directory-profile-activity">Lịch và hoạt động khám</h3>
        <dl>
          <div><dt>Buổi khám tuần này</dt><dd>{count(doctor.sessions)} buổi <small>{dateLabel(weekStart)} – {dateLabel(weekEnd)}</small></dd></div>
          <div><dt>Lượt hoàn thành tháng này</dt><dd>{count(doctor.visits)} lượt</dd></div>
        </dl>
      </section>
      {doctor.isActive && <footer className="directory-profile-footer">
        <button type="button" onClick={() => onAppointments(doctor.id)}><Icon name="appointments" />Lịch hẹn hôm nay</button>
        <button type="button" className="doctor-primary-action" onClick={() => onSchedule(weekStart, doctor.id)}><Icon name="schedule" />Lịch làm việc</button>
      </footer>}
    </div>
  </dialog>;
}

function DirectoryPagination({ total, page, size, pages, onPage, onSize, Icon }) {
  const numbers = [...new Set([1, page - 1, page, page + 1, pages])]
    .filter(value => value >= 1 && value <= pages).sort((left, right) => left - right);
  return <footer className="directory-pagination">
    <p role="status">{total ? `Hiển thị ${count((page - 1) * size + 1)} – ${count(Math.min(page * size, total))} trên ${count(total)} bác sĩ` : 'Hiển thị 0 bác sĩ'}</p>
    <div>
      <label className="directory-select directory-page-size">
        <select aria-label="Số bác sĩ mỗi trang" value={size} onChange={event => onSize(Number(event.target.value))}>{pageSizes.map(value => <option key={value} value={value}>{value} / trang</option>)}</select>
        <Icon name="chevron-down" />
      </label>
      <nav className="directory-page-buttons" aria-label="Phân trang bác sĩ">
        <button type="button" className="directory-icon-button" aria-label="Trang trước" disabled={page <= 1} onClick={() => onPage(page - 1)}><Icon name="chevron-left" /></button>
        {numbers.map((value, index) => <span key={value}>
          {index > 0 && numbers[index - 1] < value - 1 && <span className="directory-page-gap" aria-hidden="true">…</span>}
          <button type="button" className="directory-icon-button" aria-label={`Trang ${value}`} aria-current={value === page ? 'page' : undefined} onClick={() => onPage(value)}>{value}</button>
        </span>)}
        <button type="button" className="directory-icon-button" aria-label="Trang sau" disabled={page >= pages} onClick={() => onPage(page + 1)}><Icon name="chevron-right" /></button>
      </nav>
    </div>
  </footer>;
}

export default function DepartmentDirectory({ specialtyName, loadDirectory, onOpenSchedule, onOpenAppointments, Icon }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState('');
  const [title, setTitle] = useState('');
  const [schedule, setSchedule] = useState('');
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(pageSizes[0]);
  const [selectedId, setSelectedId] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    loadDirectory().then(result => { if (active) setData(result); })
      .catch(cause => { if (active) setError(cause.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadDirectory, revision]);

  const doctors = data?.doctors || [];
  const stats = data?.stats;
  const titles = [...new Set(doctors.map(doctor => doctor.title))].sort((left, right) => left.localeCompare(right, 'vi'));
  const term = searchText(keyword);
  const filtered = doctors.filter(doctor => (
    (!term || searchText(`${doctor.name} ${doctor.id}`).includes(term))
    && (!status || doctor.status === status)
    && (!title || doctor.title === title)
    && (!schedule || (doctor.sessions > 0 ? 'yes' : 'no') === schedule)
  ));
  const pages = Math.max(1, Math.ceil(filtered.length / size));
  const currentPage = Math.min(page, pages);
  const pageOffset = (currentPage - 1) * size;
  const selected = doctors.find(doctor => doctor.id === selectedId);
  const hasFilters = Boolean(keyword || status || title || schedule);
  const changeFilter = setter => event => { setter(event.target.value); setPage(1); };
  const resetFilters = () => { setKeyword(''); setStatus(''); setTitle(''); setSchedule(''); setPage(1); };
  const reload = () => setRevision(value => value + 1);
  const metrics = [
    ['Tổng số bác sĩ', stats?.doctors, 'patients', 'blue', stats ? `${count(stats.activeProfiles)} hồ sơ đang hoạt động` : 'Hồ sơ bác sĩ trong khoa'],
    ['Có lịch làm việc', stats?.scheduled, 'schedule', 'green', data ? `Tuần ${dateLabel(data.weekStart).slice(0, 5)} – ${dateLabel(data.weekEnd).slice(0, 5)}` : 'Tuần này'],
    ['Lượt khám tháng này', stats?.visits, 'stethoscope', 'violet', 'Lịch khám đã hoàn thành'],
    ['Lịch hẹn sắp tới', stats?.upcoming, 'appointments', 'amber', 'Đã xác nhận trong 7 ngày tới'],
  ];

  return <section className="department-directory" aria-labelledby="directory-heading">
    <header className="directory-header">
      <div className="head-page-heading">
        <span className="head-page-icon"><Icon name="patients" /></span>
        <div><h1 id="directory-heading">{specialtyName ? `Bác sĩ trong khoa ${specialtyName}` : 'Bác sĩ trong khoa'}</h1><p>Danh sách bác sĩ, thông tin chuyên môn và khối lượng công việc trong khoa.</p></div>
      </div>
      <button type="button" className="directory-icon-button" aria-label="Làm mới danh sách bác sĩ" title="Làm mới danh sách" onClick={reload} disabled={loading}><Icon name="refresh" /></button>
    </header>

    <div className="directory-metrics" aria-label="Số liệu bác sĩ trong khoa">
      {metrics.map(([label, value, icon, tone, description]) => <div className={`directory-metric tone-${tone}`} key={label}>
        <span className="directory-metric-icon"><Icon name={icon} /></span>
        <div><h2>{label}</h2><strong>{count(value)}</strong><small>{description}</small></div>
      </div>)}
    </div>

    <div className="directory-filters" role="group" aria-label="Bộ lọc bác sĩ">
      <div className="directory-field directory-search">
        <label htmlFor="department-doctor-search">Tìm kiếm</label>
        <div><Icon name="search" /><input type="search" id="department-doctor-search" placeholder="Tìm theo tên, mã bác sĩ…" value={keyword} onChange={changeFilter(setKeyword)} /></div>
      </div>
      <div className="directory-field">
        <label htmlFor="department-doctor-status">Trạng thái</label>
        <div className="directory-select"><select id="department-doctor-status" value={status} onChange={changeFilter(setStatus)}>
          <option value="">Tất cả trạng thái</option>
          {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select><Icon name="chevron-down" /></div>
      </div>
      <div className="directory-field">
        <label htmlFor="department-doctor-title">Chức danh</label>
        <div className="directory-select"><select id="department-doctor-title" value={title} onChange={changeFilter(setTitle)}>
          <option value="">Tất cả chức danh</option>
          {titles.map(value => <option key={value} value={value}>{value}</option>)}
        </select><Icon name="chevron-down" /></div>
      </div>
      <div className="directory-field">
        <label htmlFor="department-doctor-schedule">Lịch làm việc</label>
        <div className="directory-select"><select id="department-doctor-schedule" value={schedule} onChange={changeFilter(setSchedule)}>
          <option value="">Tất cả lịch làm việc</option><option value="yes">Có lịch tuần này</option><option value="no">Chưa có lịch tuần này</option>
        </select><Icon name="chevron-down" /></div>
      </div>
      {hasFilters && <button type="button" className="directory-reset" onClick={resetFilters}><Icon name="refresh" />Đặt lại</button>}
    </div>

    {error && <div className="directory-error" role="alert"><span>{error}</span><button type="button" className="directory-icon-button" onClick={reload}>Thử lại</button></div>}
    <div className="directory-list" aria-busy={loading}>
      {loading && !data ? <p className="directory-message" role="status">Đang tải danh sách bác sĩ…</p>
        : !data ? <p className="directory-message">Chưa tải được danh sách bác sĩ.</p>
        : !filtered.length ? <EmptyState title={hasFilters ? 'Không tìm thấy bác sĩ phù hợp' : 'Khoa chưa có hồ sơ bác sĩ'}
          description={hasFilters ? 'Thử đổi từ khóa hoặc bộ lọc.' : undefined}
          action={hasFilters && <button type="button" className="directory-reset" onClick={resetFilters}>Xóa bộ lọc</button>} />
        : <table className="directory-table" aria-label="Danh sách bác sĩ trong khoa">
          <thead><tr>
            <th scope="col" className="directory-index">#</th><th scope="col">Bác sĩ</th>
            <th scope="col" className="directory-code">Mã bác sĩ</th><th scope="col" className="directory-expertise">Chuyên môn</th>
            <th scope="col" className="directory-title-col">Chức danh</th><th scope="col" className="directory-sessions">Lịch tuần này</th>
            <th scope="col" className="directory-visits">Lượt khám (tháng)</th><th scope="col">Trạng thái</th><th scope="col" className="directory-actions-col">Tác vụ</th>
          </tr></thead>
          <tbody>{filtered.slice(pageOffset, pageOffset + size).map((doctor, index) => <tr key={doctor.id}>
            <td className="directory-index">{count(pageOffset + index + 1)}</td>
            <th scope="row">
              <div className="directory-identity">
                <DoctorAvatar doctor={doctor} />
                <div><button type="button" className="directory-doctor-name" onClick={() => setSelectedId(doctor.id)}>{doctor.name}</button>
                  <small>{doctor.title}</small><small className="directory-mobile-workload">{count(doctor.sessions)} buổi tuần này · {count(doctor.visits)} lượt tháng này</small>
                </div>
              </div>
            </th>
            <td className="directory-code" title={doctor.id}>{shortCode(doctor.id)}</td>
            <td className="directory-expertise"><span title={doctor.expertise || doctor.specialty}>{doctor.expertise || doctor.specialty || '—'}</span></td>
            <td className="directory-title-col">{doctor.title}</td>
            <td className="directory-sessions"><span className={`directory-session-badge${doctor.sessions ? ' has-sessions' : ''}`}><Icon name="schedule" />{count(doctor.sessions)} buổi</span></td>
            <td className="directory-visits">{count(doctor.visits)}</td>
            <td><DoctorStatus status={doctor.status} /></td>
            <td className="directory-actions-col"><div className="directory-row-actions">
              <button type="button" className="directory-icon-button" aria-label={`Xem hồ sơ ${doctor.name}`} title="Xem hồ sơ" onClick={() => setSelectedId(doctor.id)}><Icon name="eye" /></button>
              {doctor.isActive && <button type="button" className="directory-icon-button" aria-label={`Xem lịch làm việc của ${doctor.name}`} title="Xem lịch làm việc" onClick={() => onOpenSchedule(data.weekStart, doctor.id)}><Icon name="schedule" /></button>}
            </div></td>
          </tr>)}</tbody>
        </table>}
      {data && <DirectoryPagination total={filtered.length} page={currentPage} size={size} pages={pages} Icon={Icon}
        onPage={setPage} onSize={value => { setSize(value); setPage(1); }} />}
    </div>
    {selected && <ProfileDialog doctor={selected} weekStart={data.weekStart} weekEnd={data.weekEnd} Icon={Icon}
      onClose={() => setSelectedId('')} onSchedule={onOpenSchedule} onAppointments={onOpenAppointments} />}
  </section>;
}
