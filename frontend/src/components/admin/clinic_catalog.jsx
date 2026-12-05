import { useEffect, useMemo, useRef, useState } from 'react';
import { catalogCacheKey } from '../../lib/catalog';
import { AdminAvatar, AdminEmptyState, AdminIcon, AdminPageHeader, AdminSectionHeader, AdminStatusBadge } from './admin_ui';
import './clinic_catalog.css';

const pageSizes = [8, 15, 25, 50];
const clinicToday = () => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const formatNumber = value => Number(value || 0).toLocaleString('vi-VN');
const formatFee = value => value == null || value === '' ? 'Dùng giá chuyên khoa' : new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(Number(value));
const formatDmy = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}` : '';
const parseDmy = value => {
  const match = String(value || '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return '';
  const [, day, month, year] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() + 1 !== Number(month) || date.getUTCDate() !== Number(day)) return '';
  return `${year}-${month}-${day}`;
};
const blank = kind => ({ kind, name: '', birthDate: '', birthDateText: '', title: '', specialtyId: '', contactEmail: '', contactPhone: '', image: '', intro: '', workplace: '', yearsExperience: '', consultationFee: '', education: '', expertise: '', licenseNumber: '', licenseIssuedOn: '', licenseIssuer: '', licenseExpiresOn: '', isActive: true, homepageFeatured: true, homepageOrder: 100 });
const profileCode = id => `#${String(id || '').slice(0, 8).toUpperCase()}`;
const accountRoleName = role => role === 'head' ? 'Trưởng khoa' : 'Bác sĩ';
const normalizeSearch = value => String(value || '').toLocaleLowerCase('vi').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
const experienceLabel = value => value == null || value === '' ? 'Chưa cập nhật' : `${formatNumber(value)} năm`;

function fromDoctor(doctor) {
  return {
    ...blank('doctor'), id: doctor.id, name: doctor.full_name || '', birthDate: doctor.birth_date || '', birthDateText: formatDmy(doctor.birth_date),
    title: doctor.title || '', specialtyId: doctor.specialty_id || '', contactEmail: doctor.contact_email || '', contactPhone: doctor.contact_phone || '',
    image: doctor.avatar_url || '', intro: doctor.intro || '', workplace: doctor.workplace_text || '', yearsExperience: doctor.years_experience ?? '',
    consultationFee: doctor.consultation_fee ?? '', education: doctor.education || '', expertise: doctor.expertise || '', licenseNumber: doctor.license_number || '',
    licenseIssuedOn: doctor.license_issued_on || '', licenseIssuer: doctor.license_issuer || '', licenseExpiresOn: doctor.license_expires_on || '',
    isActive: doctor.is_active !== false, homepageFeatured: doctor.homepage_featured !== false, homepageOrder: doctor.homepage_order ?? 100,
  };
}

function fromSpecialty(specialty) {
  return { ...blank('specialty'), id: specialty.id, name: specialty.name || '', image: specialty.image_url || '', consultationFee: specialty.consultation_fee ?? '', isActive: specialty.is_active !== false };
}

function ClinicStatus({ active }) {
  return <AdminStatusBadge className="catalog-status" status={active ? 'active' : 'inactive'} label={active ? 'Đang hoạt động' : 'Tạm ngưng'} tone={active ? 'success' : 'warning'} />;
}

function ActionMenu({ label, children, compact = true }) {
  const trigger = useRef(null);
  const menu = useRef(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const panel = menu.current;
    function toggle(event) { setExpanded(event.newState === 'open'); }
    function dismiss() { if (panel.matches(':popover-open')) panel.hidePopover(); }
    panel.addEventListener('toggle', toggle);
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    return () => {
      panel.removeEventListener('toggle', toggle);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismiss, true);
    };
  }, []);

  function openMenu(event) {
    event.stopPropagation();
    const panel = menu.current;
    if (panel.matches(':popover-open')) { panel.hidePopover(); return; }
    panel.showPopover();
    const anchor = trigger.current.getBoundingClientRect();
    const { width, height } = panel.getBoundingClientRect();
    panel.style.left = Math.min(innerWidth - width - 8, Math.max(8, anchor.right - width)) + 'px';
    panel.style.top = (innerHeight - anchor.bottom >= height + 12 ? anchor.bottom + 5 : Math.max(8, anchor.top - height - 5)) + 'px';
    panel.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  }

  return <>
    <button ref={trigger} className={compact ? 'catalog-row-menu' : 'admin-button'} type="button" aria-label={`Thao tác: ${label}`}
      aria-expanded={expanded} title="Thao tác" onClick={openMenu}><AdminIcon name="more" size={17} />{!compact && 'Khác'}</button>
    <div ref={menu} popover="auto" className="catalog-actions-popover" onClick={event => {
      event.stopPropagation();
      if (event.target.closest('button') && menu.current?.matches(':popover-open')) menu.current.hidePopover();
    }}>{children}</div>
  </>;
}

function Stat({ label, value, icon, tone = 'blue', onClick, selected }) {
  const Element = onClick ? 'button' : 'article';
  return <Element className={`catalog-stat tone-${tone}`} type={onClick ? 'button' : undefined} onClick={onClick} aria-pressed={onClick ? selected : undefined}>
    <span className="catalog-stat-icon"><AdminIcon name={icon} size={20} /></span>
    <span><span>{label}</span><strong>{formatNumber(value)}</strong></span>
  </Element>;
}

function Pagination({ page, pageSize, total, onPageChange, onPageSizeChange }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const visiblePages = Array.from({ length: pages }, (_, index) => index + 1)
    .filter(value => pages <= 6 || value === 1 || value === pages || Math.abs(page - value) <= 1);
  return <footer className="clinic-catalog-pagination">
    <span>{total ? `Hiển thị ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} trên ${formatNumber(total)} hồ sơ` : 'Chưa có hồ sơ phù hợp'}</span>
    <div>
      <label>Mỗi trang <select aria-label="Số hồ sơ mỗi trang" value={pageSize} onChange={event => onPageSizeChange(Number(event.target.value))}>
        {pageSizes.map(size => <option key={size} value={size}>{size}</option>)}
      </select></label>
      {pages > 1 && <nav aria-label="Phân trang danh mục">
        <button type="button" disabled={page <= 1} onClick={() => onPageChange(page - 1)} aria-label="Trang trước">‹</button>
        {visiblePages.map((value, index) => <span key={value}>
          {index > 0 && value - visiblePages[index - 1] > 1 && <span className="catalog-page-gap" aria-hidden="true">…</span>}
          <button type="button" aria-current={value === page ? 'page' : undefined} aria-label={`Trang ${value}`} onClick={() => onPageChange(value)}>{value}</button>
        </span>)}
        <button type="button" disabled={page >= pages} onClick={() => onPageChange(page + 1)} aria-label="Trang sau">›</button>
      </nav>}
    </div>
  </footer>;
}

function FilterToolbar({ children, className = '' }) {
  return <div className={`clinic-catalog-filters ${className}`.trim()}>{children}</div>;
}

function SearchField({ value, onChange, placeholder, label }) {
  return <label className="clinic-catalog-search"><span className="sr-only">{label}</span><AdminIcon name="search" size={17} /><input type="search" value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} aria-label={label} /></label>;
}

function CatalogDialog({ children, title, className, onClose, inline = false, busy = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    const wide = window.matchMedia('(min-width: 1420px)');
    function display() {
      if (dialog.open) dialog.close();
      if (inline && wide.matches) dialog.show();
      else dialog.showModal();
    }
    display();
    if (inline) wide.addEventListener('change', display);
    return () => {
      if (inline) wide.removeEventListener('change', display);
      dialog.close();
    };
  }, [inline]);

  return <dialog ref={ref} className={className} aria-label={title}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onKeyDown={event => { if (event.key === 'Escape' && !busy && !event.currentTarget.matches(':modal')) onClose(); }}
    onClick={event => {
      if (busy || event.target !== event.currentTarget || !event.currentTarget.matches(':modal')) return;
      const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onClose();
    }}>
    <header className="catalog-dialog-heading">
      <h2>{title}</h2>
      <button className="admin-button admin-button-quiet" type="button" aria-label="Đóng chi tiết" onClick={onClose} disabled={busy}><AdminIcon name="close" size={18} /></button>
    </header>
    {children}
  </dialog>;
}

function InspectorSection({ icon, title, children }) {
  return <section className="catalog-inspector-section"><AdminIcon name={icon} size={19} /><div><h3>{title}</h3>{children}</div></section>;
}

function ProfileFields({ fields }) {
  return <dl className="catalog-profile-fields">{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || 'Chưa cập nhật'}</dd></div>)}</dl>;
}

function SpecialtyBadge({ specialty }) {
  if (!specialty) return <span className="catalog-muted">Chưa phân công</span>;
  const key = String(specialty.id || specialty.name);
  const tone = [...key].reduce((sum, char) => sum + char.codePointAt(0), 0) % 5;
  return <span className="catalog-specialty-badge" data-tone={tone}>{specialty.name}</span>;
}

function AccountBadge({ account, available }) {
  const label = available ? account ? 'Đã liên kết' : 'Chưa liên kết' : 'Chưa xác định';
  return <span className={`catalog-account-badge${account ? ' is-linked' : ''}`}><AdminIcon name="user" size={14} />{label}</span>;
}

export default function ClinicCatalog({ request, uploadImage, onSaved, accounts = [], doctorAccountsAvailable = false, onManageAccount, onOpenSchedule, searchSelection }) {
  const [data, setData] = useState({ doctors: [], specialties: [] });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [activeTab, setActiveTab] = useState(() => searchSelection?.type === 'specialty' ? 'specialties' : 'doctors');
  const [doctorSearch, setDoctorSearch] = useState(() => searchSelection?.type === 'doctor' ? searchSelection.label : '');
  const [doctorSpecialty, setDoctorSpecialty] = useState('');
  const [doctorStatus, setDoctorStatus] = useState('all');
  const [specialtySearch, setSpecialtySearch] = useState(() => searchSelection?.type === 'specialty' ? searchSelection.label : '');
  const [specialtyStatus, setSpecialtyStatus] = useState('all');
  const [doctorSort, setDoctorSort] = useState('full_name');
  const [sortDirection, setSortDirection] = useState('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(pageSizes[0]);
  const [editor, setEditor] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [detailTab, setDetailTab] = useState('overview');
  const [form, setForm] = useState(() => blank('doctor'));
  const [initialForm, setInitialForm] = useState(() => blank('doctor'));
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState('');
  const [imageFileName, setImageFileName] = useState('');
  const [imageLoading, setImageLoading] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [statusTarget, setStatusTarget] = useState(null);
  const [statusError, setStatusError] = useState('');
  const loadVersion = useRef(0);
  const openedFromSearch = useRef(false);
  const imageInputRef = useRef(null);
  const imageReaderRef = useRef(null);
  const requestRef = useRef(request);
  requestRef.current = request;

  async function load({ silent = false } = {}) {
    const version = ++loadVersion.current;
    if (!silent) setLoading(true);
    setLoadError('');
    try {
      const result = await requestRef.current();
      if (version !== loadVersion.current) return false;
      setData({ doctors: result.doctors || [], specialties: result.specialties || [] });
      return true;
    } catch (error) {
      if (version === loadVersion.current) setLoadError(error.message || 'Không thể tải danh mục bác sĩ và chuyên khoa.');
      return false;
    } finally { if (version === loadVersion.current) setLoading(false); }
  }

  useEffect(() => {
    load();
    return () => { loadVersion.current += 1; imageReaderRef.current?.abort(); };
  }, []);

  const linkedAccounts = useMemo(() => new Map(accounts.filter(account => account.doctor_id).map(account => [account.doctor_id, account])), [accounts]);
  const specialtiesById = useMemo(() => new Map(data.specialties.map(item => [item.id, item])), [data.specialties]);
  const doctors = useMemo(() => {
    const query = normalizeSearch(doctorSearch.trim());
    const phoneQuery = /^[\d\s()+.-]+$/.test(query) ? query.replace(/\D/g, '') : '';
    return [...data.doctors].filter(doctor => {
      const specialty = specialtiesById.get(doctor.specialty_id);
      const matchesPhone = phoneQuery.length >= 2 && String(doctor.contact_phone || '').replace(/\D/g, '').includes(phoneQuery);
      const matchesSearch = !query || matchesPhone || [
        doctor.full_name, doctor.id, profileCode(doctor.id), doctor.contact_email, linkedAccounts.get(doctor.id)?.email, specialty?.name,
      ].some(value => normalizeSearch(value).includes(query));
      const matchesSpecialty = !doctorSpecialty || doctor.specialty_id === doctorSpecialty;
      const matchesStatus = doctorStatus === 'all' || (doctorStatus === 'active' ? doctor.is_active : !doctor.is_active);
      return matchesSearch && matchesSpecialty && matchesStatus;
    }).sort((left, right) => {
      if (doctorSort === 'experience') {
        if (left.years_experience == null) return right.years_experience == null ? 0 : 1;
        if (right.years_experience == null) return -1;
        return (left.years_experience - right.years_experience) * (sortDirection === 'asc' ? 1 : -1);
      }
      const a = doctorSort === 'specialty' ? specialtiesById.get(left.specialty_id)?.name || '' : left.full_name || '';
      const b = doctorSort === 'specialty' ? specialtiesById.get(right.specialty_id)?.name || '' : right.full_name || '';
      return a.localeCompare(b, 'vi') * (sortDirection === 'asc' ? 1 : -1);
    });
  }, [data.doctors, specialtiesById, linkedAccounts, doctorSearch, doctorSpecialty, doctorStatus, doctorSort, sortDirection]);

  const specialties = useMemo(() => data.specialties.filter(specialty => {
    const query = normalizeSearch(specialtySearch.trim());
    return (!query || [specialty.name, specialty.id, profileCode(specialty.id)].some(value => normalizeSearch(value).includes(query)))
      && (specialtyStatus === 'all' || (specialtyStatus === 'active' ? specialty.is_active : !specialty.is_active));
  }).map(specialty => {
    const specialtyDoctors = data.doctors.filter(doctor => doctor.specialty_id === specialty.id);
    const headAccount = specialtyDoctors.map(doctor => linkedAccounts.get(doctor.id)).find(account => account?.role === 'head' && account.status === 'active');
    return {
      ...specialty,
      doctorCount: specialtyDoctors.length,
      head: headAccount ? specialtyDoctors.find(doctor => doctor.id === headAccount.doctor_id) : null,
    };
  }).sort((left, right) => left.name.localeCompare(right.name, 'vi')), [data, specialtySearch, specialtyStatus, linkedAccounts]);

  const pageRows = activeTab === 'doctors' ? doctors : specialties;
  const totalPages = Math.max(1, Math.ceil(pageRows.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageItems = pageRows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);
  useEffect(() => {
    if (loading || loadError || !searchSelection || openedFromSearch.current) return;
    openedFromSearch.current = true;
    const kind = searchSelection.type === 'specialty' ? 'specialty' : 'doctor';
    const results = kind === 'doctor' ? doctors : specialties;
    const index = results.findIndex(item => searchSelection.id ? item.id === searchSelection.id
      : (kind === 'doctor' ? item.full_name : item.name) === searchSelection.label);
    if (index >= 0) {
      setViewing({ kind, id: results[index].id });
      setPage(Math.floor(index / pageSize) + 1);
    }
  }, [loading, loadError, searchSelection, doctors, specialties, pageSize]);

  function clearImageSelection() {
    imageReaderRef.current?.abort();
    imageReaderRef.current = null;
    if (imageInputRef.current) imageInputRef.current.value = '';
    setImageDataUrl(''); setImageFileName(''); setImageLoading(false);
  }

  function changeForm(key, value) {
    setForm(current => ({ ...current, [key]: value }));
    setFormError('');
  }

  function openEditor(kind, entry = null, specialtyId = '') {
    clearImageSelection();
    const next = kind === 'doctor' ? entry ? fromDoctor(entry) : { ...blank('doctor'), specialtyId } : entry ? fromSpecialty(entry) : blank('specialty');
    setForm(next); setInitialForm(next); setEditor({ kind, id: entry?.id || '' });
    if (entry) setViewing({ kind, id: entry.id });
    setFormError(''); setConfirmDiscard(false); setNotice('');
  }

  function closeEditor(force = false) {
    const isDirty = JSON.stringify(form) !== JSON.stringify(initialForm) || Boolean(imageDataUrl);
    if (!force && isDirty) { setConfirmDiscard(true); return; }
    clearImageSelection(); setEditor(null); setFormError(''); setConfirmDiscard(false);
  }

  function openDetail(kind, entry) {
    if (kind === 'doctor' && activeTab !== 'doctors') {
      setActiveTab('doctors');
      setDoctorSearch(entry.full_name || profileCode(entry.id));
      setDoctorSpecialty('');
      setDoctorStatus('all');
      setPage(1);
    }
    setViewing({ kind, id: entry.id });
    setDetailTab('overview');
  }

  function doctorPayload(source, isActive = source.isActive) {
    const birthDate = parseDmy(source.birthDateText) || source.birthDate || '';
    return {
      ...source, kind: 'doctor', birthDate, isActive,
      yearsExperience: source.yearsExperience === '' ? '' : Number(source.yearsExperience),
      consultationFee: source.consultationFee === '' ? '' : Number(source.consultationFee),
      homepageOrder: source.homepageOrder === '' ? '' : Number(source.homepageOrder),
    };
  }

  async function saveEntry(event) {
    event.preventDefault();
    if (!editor || busy || imageLoading) return;
    if (editor.kind === 'doctor') {
      const birthDate = parseDmy(form.birthDateText);
      if (!form.name.trim() || !birthDate || birthDate > clinicToday()) { setFormError('Nhập họ tên và ngày sinh hợp lệ theo định dạng DD/MM/YYYY.'); return; }
      if (!form.specialtyId || !data.specialties.some(item => item.id === form.specialtyId && item.is_active)) { setFormError('Chọn một chuyên khoa đang hoạt động.'); return; }
      if (form.consultationFee !== '' && (!Number.isInteger(Number(form.consultationFee)) || Number(form.consultationFee) < 0 || Number(form.consultationFee) > 100000000)) { setFormError('Phí khám riêng phải là số nguyên từ 0 đến 100.000.000 đồng.'); return; }
    } else if (!form.name.trim()) { setFormError('Nhập tên chuyên khoa.'); return; }

    setBusy(true); setFormError(''); setNotice('');
    try {
      const uploadedImage = imageDataUrl ? await uploadImage({ kind: editor.kind, dataUrl: imageDataUrl }) : null;
      if (imageDataUrl && !uploadedImage?.url) throw new Error('Kho ảnh không trả về đường dẫn hợp lệ.');
      const payload = editor.kind === 'doctor' ? doctorPayload(form) : { ...form, kind: 'specialty', consultationFee: Number(form.consultationFee) };
      payload.image = uploadedImage?.url || form.image;
      delete payload.birthDateText;
      const saved = await requestRef.current(payload);
      const title = editor.kind === 'doctor' ? 'hồ sơ bác sĩ' : 'chuyên khoa';
      setNotice(`Đã ${editor.id ? 'cập nhật' : 'tạo'} ${title}.`);
      if (!editor.id) {
        selectTab(editor.kind === 'doctor' ? 'doctors' : 'specialties', { keepNotice: true });
        if (editor.kind === 'doctor') {
          setDoctorSearch(form.name.trim()); setDoctorSpecialty(''); setDoctorStatus('all');
        } else {
          setSpecialtySearch(form.name.trim()); setSpecialtyStatus('all');
        }
      }
      clearImageSelection();
      setEditor(null);
      if (saved?.id || editor.id) setViewing({ kind: editor.kind, id: saved?.id || editor.id });
      try { sessionStorage.removeItem(catalogCacheKey); } catch { /* Browser storage may be disabled. */ }
      window.dispatchEvent(new Event('midhealth:catalog-updated'));
      const refreshResult = onSaved ? Promise.resolve().then(onSaved).then(value => value !== false).catch(() => false) : Promise.resolve(true);
      const [loaded, refreshed] = await Promise.all([load(), refreshResult]);
      if (!loaded || !refreshed) setNotice(`Đã lưu ${title}, nhưng cần tải lại để đồng bộ dữ liệu.`);
    } catch (error) { setFormError(error.message || 'Không thể lưu danh mục.'); }
    finally { setBusy(false); }
  }

  async function changeStatus(kind, entry) {
    if (busy) return;
    setBusy(true); setStatusError('');
    try {
      await requestRef.current({ kind, id: entry.id, isActive: !entry.is_active });
      setStatusTarget(null);
      try { sessionStorage.removeItem(catalogCacheKey); } catch { /* Browser storage may be disabled. */ }
      window.dispatchEvent(new Event('midhealth:catalog-updated'));
      setNotice(`${kind === 'doctor' ? 'Bác sĩ' : 'Chuyên khoa'} đã ${entry.is_active ? 'tạm ẩn' : 'kích hoạt'}.`);
      const [loaded, refreshed] = await Promise.all([load({ silent: true }), Promise.resolve().then(() => onSaved?.()).catch(() => false)]);
      if (!loaded || refreshed === false) setNotice('Đã lưu trạng thái nhưng cần tải lại để đồng bộ danh sách.');
    } catch (error) { setStatusError(error.message || 'Không thể cập nhật trạng thái.'); }
    finally { setBusy(false); }
  }

  function selectTab(value, { keepNotice = false } = {}) {
    if (value === activeTab) return;
    setActiveTab(value); setPage(1); setViewing(null); setDetailTab('overview');
    if (!keepNotice) setNotice('');
  }

  const activeDoctors = data.doctors.filter(item => item.is_active).length;
  const selectedDoctor = viewing?.kind === 'doctor' ? data.doctors.find(item => item.id === viewing.id) : null;
  const selectedSpecialty = viewing?.kind === 'specialty' ? data.specialties.find(item => item.id === viewing.id) : null;
  const selectedDoctorAccount = selectedDoctor ? linkedAccounts.get(selectedDoctor.id) : null;
  const formAccount = editor?.kind === 'doctor' && editor.id ? linkedAccounts.get(editor.id) : null;

  function resetPage() {
    setPage(1);
    setViewing(null);
  }

  function resetFilters(status = 'all') {
    if (activeTab === 'doctors') {
      setDoctorSearch('');
      setDoctorSpecialty('');
      setDoctorStatus(status);
    } else {
      setSpecialtySearch('');
      setSpecialtyStatus(status);
    }
    resetPage();
  }

  function sortHeader(field, label) {
    const sorted = doctorSort === field;
    return <th scope="col" role="columnheader" aria-sort={sorted ? sortDirection === 'asc' ? 'ascending' : 'descending' : 'none'}>
      <button type="button" onClick={() => {
        setDoctorSort(field);
        setSortDirection(sorted && sortDirection === 'asc' ? 'desc' : 'asc');
        resetPage();
      }}>
        {label}<span aria-hidden="true">{sorted ? sortDirection === 'asc' ? '↑' : '↓' : '↕'}</span>
      </button>
    </th>;
  }

  function requestStatus(kind, entry) {
    setStatusError('');
    setStatusTarget({ kind, entry });
  }

  function rowActions(kind, entry, hasAccount) {
    const isDoctor = kind === 'doctor';
    return <ActionMenu label={isDoctor ? entry.full_name : entry.name}>
      <button type="button" onClick={() => openDetail(kind, entry)}>{isDoctor ? 'Xem hồ sơ' : 'Xem chuyên khoa'}</button>
      <button type="button" onClick={() => openEditor(kind, entry)}>Chỉnh sửa</button>
      {isDoctor && onOpenSchedule && <button type="button" onClick={() => onOpenSchedule(entry.id)}>Lịch làm việc</button>}
      {isDoctor && doctorAccountsAvailable && onManageAccount && <button type="button" onClick={() => onManageAccount(entry)}>{hasAccount ? 'Quản lý tài khoản' : 'Cấp tài khoản'}</button>}
      <button type="button" disabled={busy} onClick={() => requestStatus(kind, entry)}>{entry.is_active ? 'Tạm ẩn' : 'Kích hoạt'}</button>
    </ActionMenu>;
  }

  function renderList() {
    const isDoctors = activeTab === 'doctors';
    const filtered = isDoctors ? doctorSearch || doctorSpecialty || doctorStatus !== 'all' : specialtySearch || specialtyStatus !== 'all';
    const activeSpecialties = data.specialties.filter(item => item.is_active).length;
    const columns = isDoctors ? 7 : 6;
    return <section className="catalog-browse" aria-labelledby="catalog-browse-title">
      <AdminPageHeader className="catalog-browse-header" titleId="catalog-browse-title"
        title={<><span className="catalog-title-icon"><AdminIcon name="users" size={23} /></span>Bác sĩ &amp; chuyên khoa</>}
        description="Quản lý hồ sơ bác sĩ, chuyên khoa và phân công hoạt động khám." />

      <nav className="catalog-section-tabs" aria-label="Danh mục nhân sự y tế">
        <button type="button" aria-current={isDoctors ? 'page' : undefined} onClick={() => selectTab('doctors')}><AdminIcon name="user" size={17} />Danh sách bác sĩ</button>
        <button type="button" aria-current={!isDoctors ? 'page' : undefined} onClick={() => selectTab('specialties')}><AdminIcon name="layers" size={17} />Chuyên khoa</button>
      </nav>

      {!loading && !loadError && <div className="catalog-metrics" aria-label="Tổng quan danh mục">
        {isDoctors ? <>
          <Stat label="Tổng bác sĩ" icon="users" value={data.doctors.length} onClick={() => resetFilters()} selected={!filtered} />
          <Stat label="Đang hoạt động" icon="medical" value={activeDoctors} tone="green" onClick={() => resetFilters('active')} selected={doctorStatus === 'active'} />
          <Stat label="Tạm ngưng" icon="pause" value={data.doctors.length - activeDoctors} tone="amber" onClick={() => resetFilters('inactive')} selected={doctorStatus === 'inactive'} />
          <Stat label="Tổng chuyên khoa" icon="layers" value={data.specialties.length} tone="violet" onClick={() => selectTab('specialties')} />
        </> : <>
          <Stat label="Tổng chuyên khoa" icon="layers" value={data.specialties.length} tone="violet" onClick={() => resetFilters()} selected={!filtered} />
          <Stat label="Đang hoạt động" icon="medical" value={activeSpecialties} tone="green" onClick={() => resetFilters('active')} selected={specialtyStatus === 'active'} />
          <Stat label="Tạm ngưng" icon="pause" value={data.specialties.length - activeSpecialties} tone="amber" onClick={() => resetFilters('inactive')} selected={specialtyStatus === 'inactive'} />
          <Stat label="Bác sĩ đã phân khoa" icon="users" value={data.doctors.filter(item => specialtiesById.has(item.specialty_id)).length} onClick={() => selectTab('doctors')} />
        </>}
      </div>}

      <section className="catalog-list-card" aria-label={isDoctors ? 'Danh sách bác sĩ' : 'Danh sách chuyên khoa'}>
        <FilterToolbar className={isDoctors ? 'catalog-doctor-filters' : 'catalog-specialty-filters'}>
          {isDoctors ? <>
            <SearchField value={doctorSearch} onChange={value => { setDoctorSearch(value); resetPage(); }}
              label="Tìm bác sĩ theo tên, mã, số điện thoại hoặc email" placeholder="Tên, mã hồ sơ, SĐT hoặc email…" />
            <label><span>Chuyên khoa</span><select aria-label="Lọc chuyên khoa" value={doctorSpecialty} onChange={event => { setDoctorSpecialty(event.target.value); resetPage(); }}>
              <option value="">Tất cả chuyên khoa</option>{data.specialties.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>
          </> : <SearchField value={specialtySearch} onChange={value => { setSpecialtySearch(value); resetPage(); }} label="Tìm chuyên khoa" placeholder="Tên hoặc mã chuyên khoa…" />}
          <label><span>Trạng thái</span><select aria-label={isDoctors ? 'Lọc trạng thái bác sĩ' : 'Lọc trạng thái chuyên khoa'}
            value={isDoctors ? doctorStatus : specialtyStatus} onChange={event => {
              (isDoctors ? setDoctorStatus : setSpecialtyStatus)(event.target.value); resetPage();
            }}>
            <option value="all">Tất cả trạng thái</option><option value="active">Đang hoạt động</option><option value="inactive">Tạm ngưng</option>
          </select></label>
          <div className="catalog-filter-actions">
            {filtered && <button type="button" className="admin-button catalog-reset-button" aria-label="Xóa bộ lọc" title="Xóa bộ lọc" onClick={() => resetFilters()}><AdminIcon name="refresh" size={16} /></button>}
            <button className="admin-button admin-button-primary" type="button" disabled={loading || Boolean(loadError)}
              onClick={() => openEditor(isDoctors ? 'doctor' : 'specialty', null, doctorSpecialty)}><AdminIcon name="plus" size={17} />{isDoctors ? 'Thêm bác sĩ' : 'Thêm chuyên khoa'}</button>
          </div>
        </FilterToolbar>

        <div className="catalog-table-scroll" aria-busy={loading}>
          <table className={`catalog-list-table ${isDoctors ? 'catalog-doctor-table' : 'catalog-specialty-table'}`} role="table">
            <thead role="rowgroup"><tr role="row">{isDoctors ? <>
              <th scope="col" role="columnheader">#</th>{sortHeader('full_name', 'Bác sĩ')}{sortHeader('specialty', 'Chuyên khoa')}{sortHeader('experience', 'Kinh nghiệm')}
              <th scope="col" role="columnheader">Trạng thái</th><th scope="col" role="columnheader">Tài khoản</th>
            </> : <>
              <th scope="col" role="columnheader">Chuyên khoa</th><th scope="col" role="columnheader">Trưởng khoa</th>
              <th scope="col" role="columnheader">Bác sĩ</th><th scope="col" role="columnheader">Phí khám</th><th scope="col" role="columnheader">Trạng thái</th>
            </>}<th scope="col" role="columnheader"><span className="sr-only">Thao tác</span></th></tr></thead>
            <tbody role="rowgroup">
              {loading ? <tr role="row" className="catalog-table-message"><td colSpan={columns} role="cell"><p role="status">Đang tải danh mục…</p></td></tr>
                : loadError ? null
                  : !pageItems.length ? <tr role="row" className="catalog-table-message"><td colSpan={columns} role="cell">
                    <AdminEmptyState title={filtered ? 'Không tìm thấy hồ sơ phù hợp' : isDoctors ? 'Chưa có hồ sơ bác sĩ' : 'Chưa có chuyên khoa'}
                      description={filtered ? 'Thử từ khóa khác hoặc xóa bộ lọc.' : isDoctors ? 'Thêm bác sĩ sau khi có chuyên khoa đang hoạt động.' : 'Thêm chuyên khoa để phân công bác sĩ.'}
                      action={filtered ? <button className="admin-button" type="button" onClick={() => resetFilters()}>Xóa bộ lọc</button> : undefined} />
                  </td></tr> : pageItems.map((item, index) => {
                    const kind = isDoctors ? 'doctor' : 'specialty';
                    const selected = viewing?.kind === kind && viewing.id === item.id;
                    const account = isDoctors ? linkedAccounts.get(item.id) : null;
                    const name = isDoctors ? item.full_name : item.name;
                    return <tr role="row" key={item.id} className={selected ? 'is-selected' : undefined}
                      onClick={event => { if (!event.target.closest('button, a')) openDetail(kind, item); }}>
                      {isDoctors && <td role="cell" className="catalog-row-index">{(currentPage - 1) * pageSize + index + 1}</td>}
                      <td role="cell" className="catalog-row-profile">
                        <button className="catalog-name-button" type="button" aria-haspopup="dialog" aria-expanded={selected}
                          onClick={event => { event.stopPropagation(); openDetail(kind, item); }}>
                          <AdminAvatar name={name} image={isDoctors ? item.avatar_url : item.image_url} size="small" />
                          <span><strong>{name || 'Chưa cập nhật'}</strong><small>{profileCode(item.id)}</small></span>
                        </button>
                      </td>
                      {isDoctors ? <>
                        <td role="cell" className="catalog-row-specialty"><SpecialtyBadge specialty={specialtiesById.get(item.specialty_id)} /></td>
                        <td role="cell" className="catalog-row-meta">{experienceLabel(item.years_experience)}</td>
                        <td role="cell" className="catalog-row-status"><ClinicStatus active={item.is_active} /></td>
                        <td role="cell" className="catalog-row-account"><AccountBadge account={account} available={doctorAccountsAvailable} /></td>
                      </> : <>
                        <td role="cell" className="catalog-row-specialty">{item.head?.full_name || 'Chưa phân công Trưởng khoa'}</td>
                        <td role="cell" className="catalog-row-meta">{formatNumber(item.doctorCount)} bác sĩ</td>
                        <td role="cell" className="catalog-row-account">{formatFee(item.consultation_fee)}</td>
                        <td role="cell" className="catalog-row-status"><ClinicStatus active={item.is_active} /></td>
                      </>}
                      <td role="cell" className="catalog-row-actions">{rowActions(kind, item, Boolean(account))}</td>
                    </tr>;
                  })}
            </tbody>
          </table>
        </div>
        {!loading && !loadError && <Pagination page={currentPage} pageSize={pageSize} total={pageRows.length}
          onPageChange={value => { setPage(value); setViewing(null); }} onPageSizeChange={value => { setPageSize(value); resetPage(); }} />}
      </section>
    </section>;
  }

  function renderDoctorDetail(doctor) {
    const specialty = specialtiesById.get(doctor.specialty_id);
    const account = selectedDoctorAccount;
    return <CatalogDialog title="Thông tin bác sĩ" className="catalog-inspector" onClose={() => setViewing(null)} inline>
      <div className="catalog-inspector-body">
        <div className="catalog-inspector-profile">
          <AdminAvatar name={doctor.full_name} image={doctor.avatar_url} size="large" />
          <div><h3>{doctor.full_name || 'Chưa cập nhật'}</h3><ClinicStatus active={doctor.is_active} />
            <p>Mã hồ sơ {profileCode(doctor.id)}</p>
          </div>
        </div>
        <div className="catalog-inspector-actions">
          <button className="admin-button catalog-edit-button" type="button" onClick={() => openEditor('doctor', doctor)}><AdminIcon name="edit" size={16} />Chỉnh sửa</button>
          {onOpenSchedule && <button className="admin-button" type="button" onClick={() => onOpenSchedule(doctor.id)}><AdminIcon name="calendar" size={16} />Lịch làm việc</button>}
          <ActionMenu label={doctor.full_name} compact={false}>
            {doctorAccountsAvailable && onManageAccount && <button type="button" onClick={() => onManageAccount(doctor)}>{account ? 'Quản lý tài khoản' : 'Cấp tài khoản'}</button>}
            <button type="button" disabled={busy} onClick={() => requestStatus('doctor', doctor)}>{doctor.is_active ? 'Tạm ẩn hồ sơ' : 'Kích hoạt hồ sơ'}</button>
          </ActionMenu>
        </div>
        <nav className="catalog-section-tabs catalog-inspector-tabs" aria-label="Nội dung hồ sơ bác sĩ">
          {[['overview', 'Tổng quan'], ['profile', 'Hồ sơ chi tiết']].map(([key, label]) => (
            <button key={key} type="button" aria-current={detailTab === key ? 'page' : undefined} onClick={() => setDetailTab(key)}>{label}</button>
          ))}
        </nav>
        {detailTab === 'overview' ? <>
          <InspectorSection icon="medical" title="Chuyên khoa"><SpecialtyBadge specialty={specialty} /></InspectorSection>
          <InspectorSection icon="calendar" title="Kinh nghiệm"><strong className="catalog-experience">{experienceLabel(doctor.years_experience)}</strong></InspectorSection>
          <InspectorSection icon="file" title="Giấy phép hành nghề">
            <ProfileFields fields={[
              ['Số giấy phép', doctor.license_number], ['Ngày cấp', formatDmy(doctor.license_issued_on)],
              ['Nơi cấp', doctor.license_issuer], ['Ngày hết hạn', formatDmy(doctor.license_expires_on)],
            ]} />
          </InspectorSection>
          <InspectorSection icon="user" title="Tài khoản liên kết">
            <AccountBadge account={account} available={doctorAccountsAvailable} />
            {account && <ProfileFields fields={[
              ['Email', account.email], ['Tên hiển thị', account.full_name], ['Vai trò', accountRoleName(account.role)],
              ['Trạng thái', <AdminStatusBadge status={account.status} />],
            ]} />}
            {doctorAccountsAvailable && onManageAccount && <button className="admin-button catalog-account-action" type="button" onClick={() => onManageAccount(doctor)}>
              <AdminIcon name={account ? 'external' : 'plus'} size={15} />{account ? 'Quản lý tài khoản' : 'Cấp tài khoản'}
            </button>}
          </InspectorSection>
        </> : <>
          <InspectorSection icon="users" title="Thông tin liên hệ"><ProfileFields fields={[
            ['Ngày sinh', <>{formatDmy(doctor.birth_date) || 'Chưa cập nhật'}{doctor.birth_date_estimated && <small>Ngày sinh tạm, cần xác minh</small>}</>],
            ['Email', doctor.contact_email], ['Số điện thoại', doctor.contact_phone], ['Nơi công tác', doctor.workplace_text],
          ]} /></InspectorSection>
          <InspectorSection icon="file" title="Thông tin chuyên môn"><ProfileFields fields={[
            ['Chức danh', doctor.title], ['Đào tạo', doctor.education], ['Lĩnh vực chuyên sâu', doctor.expertise], ['Giới thiệu', doctor.intro],
          ]} /></InspectorSection>
          <InspectorSection icon="settings" title="Hiển thị và phí khám"><ProfileFields fields={[
            ['Phí khám', formatFee(doctor.consultation_fee ?? specialty?.consultation_fee)],
            ['Trang chủ', doctor.homepage_featured ? 'Đang hiển thị · Ưu tiên ' + formatNumber(doctor.homepage_order ?? 100) : 'Không hiển thị'],
          ]} /></InspectorSection>
        </>}
      </div>
    </CatalogDialog>;
  }

  function renderSpecialtyDetail(specialty) {
    const assigned = data.doctors.filter(doctor => doctor.specialty_id === specialty.id);
    const head = assigned.find(doctor => {
      const account = linkedAccounts.get(doctor.id);
      return account?.role === 'head' && account.status === 'active';
    });
    return <CatalogDialog title="Thông tin chuyên khoa" className="catalog-inspector" onClose={() => setViewing(null)} inline>
      <div className="catalog-inspector-body">
        <div className="catalog-inspector-profile">
          <AdminAvatar name={specialty.name} image={specialty.image_url} size="large" />
          <div><h3>{specialty.name}</h3><ClinicStatus active={specialty.is_active} /><p>Mã chuyên khoa {profileCode(specialty.id)}</p></div>
        </div>
        <div className="catalog-inspector-actions">
          <button className="admin-button catalog-edit-button" type="button" onClick={() => openEditor('specialty', specialty)}><AdminIcon name="edit" size={16} />Chỉnh sửa</button>
          {specialty.is_active && <button className="admin-button" type="button" onClick={() => openEditor('doctor', null, specialty.id)}><AdminIcon name="plus" size={16} />Thêm bác sĩ</button>}
          <ActionMenu label={specialty.name} compact={false}>
            <button type="button" disabled={busy} onClick={() => requestStatus('specialty', specialty)}>{specialty.is_active ? 'Tạm ẩn chuyên khoa' : 'Kích hoạt chuyên khoa'}</button>
          </ActionMenu>
        </div>
        <InspectorSection icon="medical" title="Hoạt động khám"><ProfileFields fields={[
          ['Phí mặc định', formatFee(specialty.consultation_fee)],
          ['Bác sĩ hoạt động', formatNumber(assigned.filter(doctor => doctor.is_active).length) + ' / ' + formatNumber(assigned.length)],
        ]} /></InspectorSection>
        <InspectorSection icon="user" title="Trưởng khoa">
          {head ? <button className="catalog-name-button" type="button" onClick={() => openDetail('doctor', head)}>
            <AdminAvatar name={head.full_name} image={head.avatar_url} size="small" /><span><strong>{head.full_name}</strong><small>{linkedAccounts.get(head.id)?.email}</small></span>
          </button> : <p className="catalog-muted">{doctorAccountsAvailable ? 'Chưa phân công Trưởng khoa.' : 'Chưa xác định được tài khoản Trưởng khoa.'}</p>}
        </InspectorSection>
        <InspectorSection icon="users" title="Bác sĩ trong chuyên khoa">
          {assigned.length ? <div className="catalog-assigned-list">{assigned.map(doctor => (
            <div key={doctor.id}><button className="catalog-name-button" type="button" onClick={() => openDetail('doctor', doctor)}>
              <AdminAvatar name={doctor.full_name} image={doctor.avatar_url} size="small" /><span><strong>{doctor.full_name}</strong><small>{doctor.title || 'Bác sĩ'}</small></span>
            </button><ClinicStatus active={doctor.is_active} /></div>
          ))}</div> : <p className="catalog-muted">Chưa có bác sĩ trong chuyên khoa.</p>}
        </InspectorSection>
      </div>
    </CatalogDialog>;
  }

  function renderEditor() {
    const isDoctor = editor.kind === 'doctor';
    const hasUnsavedChanges = JSON.stringify(form) !== JSON.stringify(initialForm) || Boolean(imageDataUrl);
    return <section className="clinic-catalog-editor">
      <div className="clinic-catalog-detail-breadcrumb"><button type="button" onClick={() => closeEditor()}>Bác sĩ và chuyên khoa</button><span>/</span><span>{isDoctor ? 'Bác sĩ' : 'Chuyên khoa'}</span><span>/</span><strong>{editor.id ? 'Chỉnh sửa' : 'Thêm mới'}</strong></div>
      <AdminPageHeader eyebrow={isDoctor ? 'HỒ SƠ CHUYÊN MÔN' : 'DANH MỤC PHÒNG KHÁM'} title={isDoctor ? editor.id ? 'Chỉnh sửa hồ sơ bác sĩ' : 'Thêm bác sĩ mới' : editor.id ? 'Chỉnh sửa chuyên khoa' : 'Thêm chuyên khoa mới'} description={isDoctor ? 'Nhập thông tin đã được xác minh. Tài khoản đăng nhập được quản lý riêng tại mục Tài khoản.' : 'Chỉ nhập thông tin đang được sử dụng trong danh mục phòng khám.'} actions={<button type="button" className="admin-button admin-button-quiet" onClick={() => closeEditor()}><AdminIcon name="arrowLeft" size={16} />Quay lại danh sách</button>} />
      <form className="clinic-catalog-editor-form" onSubmit={saveEntry}>
        <div className="clinic-catalog-editor-layout">
          <div className="clinic-catalog-editor-main">
            {isDoctor ? <>
              <section className="clinic-catalog-form-card"><AdminSectionHeader title="01. Thông tin cá nhân" description="Thông tin dùng để nhận diện và liên hệ với bác sĩ." /><div className="clinic-catalog-form-grid">
                <label>Họ và tên <span aria-hidden="true">*</span><input required minLength="2" maxLength="160" autoComplete="name" value={form.name} onChange={event => changeForm('name', event.target.value)} placeholder="Nhập họ tên bác sĩ" /></label>
                <label>Ngày sinh <span aria-hidden="true">*</span><div className="clinic-catalog-date-control"><input required inputMode="numeric" pattern="\d{2}/\d{2}/\d{4}" value={form.birthDateText} onChange={event => { const birthDateText = event.target.value; changeForm('birthDateText', birthDateText); changeForm('birthDate', parseDmy(birthDateText)); }} placeholder="DD/MM/YYYY" aria-label="Ngày sinh theo định dạng ngày tháng năm" /><button type="button" aria-label="Mở lịch chọn ngày sinh" onClick={event => { const picker = event.currentTarget.nextElementSibling; if (picker?.showPicker) picker.showPicker(); else picker?.focus(); }}><AdminIcon name="calendar" size={17} /></button><input className="clinic-catalog-native-date" type="date" max={clinicToday()} value={parseDmy(form.birthDateText) || ''} aria-hidden="true" tabIndex={-1} onChange={event => { const birthDateText = formatDmy(event.target.value); changeForm('birthDateText', birthDateText); changeForm('birthDate', event.target.value); }} /></div><small>Định dạng ngày/tháng/năm. Ngày sinh dùng để tạo thông tin đăng nhập bác sĩ.</small></label>
                <label>Email liên hệ<input type="email" maxLength="254" autoComplete="email" value={form.contactEmail} onChange={event => changeForm('contactEmail', event.target.value)} placeholder="Email liên hệ của bác sĩ" /></label>
                <label>Số điện thoại<input type="tel" inputMode="tel" maxLength="20" autoComplete="tel" value={form.contactPhone} onChange={event => changeForm('contactPhone', event.target.value)} placeholder="Số điện thoại liên hệ" /></label>
              </div></section>
              <section className="clinic-catalog-form-card"><AdminSectionHeader title="02. Thông tin chuyên môn" description="Các nội dung dài được bố trí riêng để dễ nhập và rà soát." /><div className="clinic-catalog-form-grid">
                <label>Chuyên khoa <span aria-hidden="true">*</span><select required value={form.specialtyId} onChange={event => changeForm('specialtyId', event.target.value)}><option value="">Chọn chuyên khoa</option>{data.specialties.filter(item => item.is_active || item.id === form.specialtyId).map(item => <option key={item.id} value={item.id} disabled={!item.is_active}>{item.name}{!item.is_active ? ' · Tạm ẩn' : ''}</option>)}</select>{!data.specialties.some(item => item.is_active) && <small>Trước tiên cần tạo hoặc kích hoạt một chuyên khoa.</small>}</label>
                <label>Chức danh<input maxLength="100" value={form.title} onChange={event => changeForm('title', event.target.value)} placeholder="Ví dụ: Bác sĩ chuyên khoa I" /></label>
                <label>Số năm kinh nghiệm<input type="number" min="0" max="80" step="1" value={form.yearsExperience} onChange={event => changeForm('yearsExperience', event.target.value)} placeholder="Nhập số năm" /></label>
                <label>Số giấy phép hành nghề<input maxLength="100" value={form.licenseNumber} onChange={event => changeForm('licenseNumber', event.target.value)} placeholder="Nhập theo hồ sơ đã xác minh" /></label>
                <label>Nơi cấp giấy phép<input maxLength="160" value={form.licenseIssuer} onChange={event => changeForm('licenseIssuer', event.target.value)} /></label>
                <label>Ngày cấp giấy phép<input type="date" max={clinicToday()} value={form.licenseIssuedOn} onChange={event => changeForm('licenseIssuedOn', event.target.value)} /></label>
                <label>Ngày hết hạn giấy phép<input type="date" min={form.licenseIssuedOn || undefined} value={form.licenseExpiresOn} onChange={event => changeForm('licenseExpiresOn', event.target.value)} /></label>
                <label className="is-wide">Đào tạo và bằng cấp<textarea maxLength="500" rows="3" value={form.education} onChange={event => changeForm('education', event.target.value)} placeholder="Trường đào tạo, chuyên ngành, văn bằng…" /></label>
                <label className="is-wide">Lĩnh vực chuyên sâu<textarea maxLength="500" rows="3" value={form.expertise} onChange={event => changeForm('expertise', event.target.value)} placeholder="Các lĩnh vực chuyên môn đã được xác nhận…" /></label>
                <label className="is-wide">Giới thiệu<textarea maxLength="5000" rows="4" value={form.intro} onChange={event => changeForm('intro', event.target.value)} placeholder="Nội dung giới thiệu hiển thị trên website phòng khám" /></label>
              </div></section>
              <section className="clinic-catalog-form-card"><AdminSectionHeader title="03. Phân công và hiển thị" description="Hồ sơ bác sĩ được tạo riêng với tài khoản đăng nhập." /><div className="clinic-catalog-form-grid">
                <label>Nơi công tác<input maxLength="160" value={form.workplace} onChange={event => changeForm('workplace', event.target.value)} placeholder="Mặc định: MidHealth" /></label>
                <label>Phí khám riêng (VNĐ)<input type="number" min="0" max="100000000" step="1" value={form.consultationFee} onChange={event => changeForm('consultationFee', event.target.value)} placeholder="Để trống để dùng phí chuyên khoa" /><small>Phí riêng của bác sĩ được ưu tiên; lịch cũ giữ mức phí đã chốt khi đặt.</small></label>
                <label>Thứ tự hiển thị trên trang chủ<input type="number" required min="0" max="10000" step="1" value={form.homepageOrder} onChange={event => changeForm('homepageOrder', event.target.value)} /><small>Số nhỏ hiển thị trước trong nhóm bác sĩ được chọn.</small></label>
                <label>Trạng thái hồ sơ<select value={String(form.isActive)} onChange={event => changeForm('isActive', event.target.value === 'true')}><option value="true">Đang hoạt động</option><option value="false">Tạm ẩn</option></select></label>
                <label className="clinic-catalog-checkbox"><input type="checkbox" checked={form.homepageFeatured} onChange={event => changeForm('homepageFeatured', event.target.checked)} /><span>Hiển thị bác sĩ trên trang chủ</span></label>
              </div></section>
            </> : <section className="clinic-catalog-form-card"><AdminSectionHeader title="Thông tin chuyên khoa" description="Nhập tên và mức phí mặc định đang áp dụng tại phòng khám." /><div className="clinic-catalog-form-grid">
              <label>Tên chuyên khoa <span aria-hidden="true">*</span><input required minLength="2" maxLength="160" value={form.name} onChange={event => changeForm('name', event.target.value)} placeholder="Nhập tên chuyên khoa" /></label>
              <label>Phí khám mặc định (VNĐ) <span aria-hidden="true">*</span><input required type="number" min="0" max="100000000" step="1" value={form.consultationFee} onChange={event => changeForm('consultationFee', event.target.value)} /><small>Áp dụng khi bác sĩ chưa có mức phí khám riêng.</small></label>
              <label className="is-wide">Trạng thái<select value={String(form.isActive)} onChange={event => changeForm('isActive', event.target.value === 'true')}><option value="true">Đang hoạt động</option><option value="false">Tạm ẩn</option></select>{data.doctors.some(doctor => doctor.specialty_id === form.id && doctor.is_active) && <small>Không thể tạm ẩn khi còn bác sĩ đang hoạt động trong chuyên khoa.</small>}</label>
            </div></section>}
          </div>
          <aside className="clinic-catalog-editor-aside">
            <section className="clinic-catalog-form-card clinic-catalog-photo-card"><AdminSectionHeader title={isDoctor ? 'Ảnh đại diện' : 'Ảnh chuyên khoa'} /><AdminAvatar name={form.name} image={imageDataUrl || form.image} size="large" className="clinic-catalog-form-avatar" /><input ref={imageInputRef} className="clinic-catalog-file-input" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
              const file = event.target.files?.[0]; if (!file) return;
              if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { setFormError('Chỉ hỗ trợ ảnh JPG, PNG hoặc WebP.'); event.target.value = ''; return; }
              if (file.size > 4 * 1024 * 1024) { setFormError('Ảnh phải nhỏ hơn 4 MB.'); event.target.value = ''; return; }
              imageReaderRef.current?.abort(); setImageDataUrl(''); setImageFileName(''); setImageLoading(true); setFormError('');
              const reader = new FileReader(); imageReaderRef.current = reader;
              reader.onload = () => { if (imageReaderRef.current !== reader) return; imageReaderRef.current = null; setImageLoading(false); setImageDataUrl(String(reader.result || '')); setImageFileName(file.name); };
              reader.onerror = () => { if (imageReaderRef.current !== reader) return; imageReaderRef.current = null; setImageLoading(false); setFormError('Không thể đọc ảnh. Hãy thử lại.'); };
              reader.onabort = () => { if (imageReaderRef.current === reader) { imageReaderRef.current = null; setImageLoading(false); } };
              reader.readAsDataURL(file);
            }} />
              <button className="admin-button admin-button-secondary clinic-catalog-upload-button" type="button" disabled={busy || imageLoading} onClick={() => imageInputRef.current?.click()}><AdminIcon name="upload" size={16} />{imageLoading ? 'Đang đọc ảnh…' : imageFileName ? 'Đổi ảnh' : 'Tải ảnh lên'}</button>
              <small>JPG, PNG hoặc WebP · tối đa 4 MB. Ảnh tải lên khi lưu hồ sơ.</small>
              {(imageDataUrl || form.image) && <button type="button" className="clinic-catalog-remove-image" onClick={() => { setImageDataUrl(''); setImageFileName(''); changeForm('image', ''); if (imageInputRef.current) imageInputRef.current.value = ''; }}>Bỏ ảnh</button>}
            </section>
            {isDoctor ? <>
              <section className="clinic-catalog-form-card"><AdminSectionHeader title="Tài khoản đăng nhập" />{formAccount ? <div className="clinic-catalog-account-card"><AdminStatusBadge status={formAccount.role} label={accountRoleName(formAccount.role)} /><strong>{formAccount.email}</strong><AdminStatusBadge status={formAccount.status === 'active' ? 'active' : 'disabled'} /></div> : <div className="clinic-catalog-account-card"><strong>{editor.id ? 'Chưa liên kết tài khoản' : 'Tạo hồ sơ trước'}</strong><p>{doctorAccountsAvailable ? 'Sau khi lưu hồ sơ, có thể cấp tài khoản và đặt vai trò trong mục Tài khoản.' : 'Quy trình cấp tài khoản hiện chưa khả dụng.'}</p>{editor.id && doctorAccountsAvailable && <button type="button" className="admin-button admin-button-secondary" onClick={() => onManageAccount?.(data.doctors.find(item => item.id === editor.id))}>Mở mục Tài khoản</button>}</div>}</section>
              <section className="clinic-catalog-form-card clinic-catalog-publish-note"><AdminSectionHeader title="Lưu ý nghiệp vụ" /><p>Ngày sinh và họ tên đã xác minh cần có trước khi cấp thông tin đăng nhập. Phí riêng của bác sĩ chỉ áp dụng cho lịch được tạo sau khi lưu.</p></section>
            </> : <section className="clinic-catalog-form-card clinic-catalog-publish-note"><AdminSectionHeader title="Bảo toàn dữ liệu" /><p>Chuyên khoa đang có bác sĩ hoạt động sẽ không thể tạm ẩn. Không xóa chuyên khoa để giữ lịch sử và phân công.</p></section>}
          </aside>
        </div>
        {formError && <p className="clinic-catalog-form-error" role="alert">{formError}</p>}
        <footer className="clinic-catalog-form-footer"><span>{hasUnsavedChanges ? 'Có thay đổi chưa lưu' : 'Thông tin được lưu sau khi xác nhận'}</span><div><button className="admin-button admin-button-secondary" type="button" disabled={busy || imageLoading} onClick={() => closeEditor()}>Hủy</button><button className="admin-button admin-button-primary" type="submit" disabled={busy || imageLoading || (isDoctor && !data.specialties.some(item => item.is_active))}>{busy ? 'Đang lưu…' : isDoctor ? editor.id ? 'Lưu hồ sơ' : 'Tạo bác sĩ' : editor.id ? 'Lưu chuyên khoa' : 'Tạo chuyên khoa'}</button></div></footer>
      </form>
      {confirmDiscard && <div className="clinic-catalog-confirm-backdrop" role="presentation"><section className="clinic-catalog-confirm" role="alertdialog" aria-modal="true" aria-labelledby="clinic-catalog-discard-title"><h3 id="clinic-catalog-discard-title">Bỏ thay đổi chưa lưu?</h3><p>Các nội dung vừa nhập sẽ không được lưu.</p><div><button className="admin-button admin-button-quiet" type="button" onClick={() => setConfirmDiscard(false)}>Tiếp tục chỉnh sửa</button><button className="admin-button admin-button-danger" type="button" onClick={() => closeEditor(true)}>Bỏ thay đổi</button></div></section></div>}
    </section>;
  }

  const inspector = !editor && (selectedDoctor || selectedSpecialty);
  return <div className={`clinic-catalog-workspace${inspector ? ' has-inspector' : ''}`}>
    <div className="catalog-main">
      {notice && !editor && <div className="clinic-catalog-notice" role="status"><span>{notice}</span><button type="button" aria-label="Ẩn thông báo" onClick={() => setNotice('')}><AdminIcon name="close" size={16} /></button></div>}
      {loadError && !editor && <div className="clinic-catalog-error" role="alert"><div><strong>Không tải được danh mục</strong><span>{loadError}</span></div><button className="admin-button" type="button" disabled={loading} onClick={() => load()}>{loading ? 'Đang tải…' : 'Thử lại'}</button></div>}
      {editor ? renderEditor() : renderList()}
    </div>
    {inspector && (selectedDoctor ? renderDoctorDetail(selectedDoctor) : renderSpecialtyDetail(selectedSpecialty))}
    {statusTarget && <CatalogDialog title={statusTarget.entry.is_active ? 'Tạm ẩn hồ sơ' : 'Kích hoạt hồ sơ'}
      className="catalog-status-dialog" busy={busy} onClose={() => setStatusTarget(null)}>
      <form onSubmit={event => { event.preventDefault(); changeStatus(statusTarget.kind, statusTarget.entry); }}>
        <section>
          <p>{statusTarget.kind === 'doctor' ? statusTarget.entry.full_name : statusTarget.entry.name}</p>
          {statusTarget.entry.is_active && <small>{statusTarget.kind === 'doctor'
            ? 'Hồ sơ sẽ ngừng hiển thị và nhận lịch mới.' : 'Chuyên khoa sẽ ngừng hiển thị trong danh mục đặt khám.'}</small>}
          {statusError && <p className="clinic-catalog-form-error" role="alert">{statusError}</p>}
        </section>
        <footer><button type="button" className="admin-button" disabled={busy} onClick={() => setStatusTarget(null)}>Hủy</button>
          <button type="submit" className={`admin-button ${statusTarget.entry.is_active ? 'admin-button-danger' : 'admin-button-primary'}`} disabled={busy}>
            {busy ? 'Đang lưu…' : statusTarget.entry.is_active ? 'Tạm ẩn' : 'Kích hoạt'}
          </button>
        </footer>
      </form>
    </CatalogDialog>}
  </div>;
}
