import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { requireCompletePasswordReset } from '../../lib/admin_api';
import { AdminAvatar, AdminIcon, AdminPageHeader, AdminStatusBadge } from './admin_ui';
import './admin_accounts.css';

const roles = {
  doctor: ['Bác sĩ', 'medical', 'info'],
  head: ['Trưởng khoa', 'users', 'success'],
  staff: ['Nhân viên', 'clipboard', 'warning'],
  admin: ['Quản trị viên', 'settings', 'violet'],
  patient: ['Bệnh nhân', 'user', 'neutral'],
};
const states = { active: 'Hoạt động', disabled: 'Tạm khóa', pending: 'Chờ xử lý' };
const statuses = ['', 'active', 'disabled', 'pending'];
const roleKeys = Object.keys(roles);
const staffRoles = ['doctor', 'head', 'staff'];
const pageSizes = [10, 20, 50];
const emptyFilters = { search: '', role: '', status: '', specialty: '', provider: '', linkage: '' };
const zone = 'Asia/Ho_Chi_Minh';
const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFormatter = new Intl.DateTimeFormat('vi-VN', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dateFormatter = new Intl.DateTimeFormat('vi-VN', { timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric' });
const number = value => Number(value || 0).toLocaleString('vi-VN');
const normalize = value => String(value || '').toLocaleLowerCase('vi').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
const roleName = role => roles[role]?.[0] || role || 'Chưa xác định';
const accountName = account => account?.full_name || account?.email || 'Chưa cập nhật';
const isClinical = account => ['doctor', 'head'].includes(account.role);
const isCatalog = account => account.auth_provider === 'catalog' || account.status === 'catalog_managed';
const canChange = (account, adminId) => account.id !== adminId && !isCatalog(account);
const phoneDigits = value => String(value || '').replace(/\D/g, '').replace(/^84(?=\d{9}$)/, '0');

function timestamp(value, relative = false) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return '—';
  const time = timeFormatter.format(date);
  if (relative) {
    const day = dayFormatter.format(date);
    if (day === dayFormatter.format(new Date())) return 'Hôm nay, ' + time;
    if (day === dayFormatter.format(new Date(Date.now() - 86_400_000))) return 'Hôm qua, ' + time;
  }
  return dateFormatter.format(date) + ', ' + time;
}

function allowedRoles(account) {
  if (isClinical(account)) return account.doctor_id ? ['doctor', 'head'] : [];
  return ['patient', 'staff', 'admin'];
}

function RoleBadge({ role }) {
  return <AdminStatusBadge status={role} label={roleName(role)} tone={roles[role]?.[2] || 'neutral'} />;
}

function StateBadge({ account }) {
  const status = account.status;
  return <AdminStatusBadge className="account-state-badge" status={status} label={isCatalog(account) ? 'Hồ sơ nội bộ' : states[status]} />;
}

function AccountDialog({ children, title, inline = false, busy = false, closeOnBackdrop = true, onClose, className = '' }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    const wide = window.matchMedia('(min-width: 1420px)');
    function show() {
      if (dialog.open) dialog.close();
      if (inline && wide.matches) dialog.show();
      else dialog.showModal();
    }
    show();
    if (inline) wide.addEventListener('change', show);
    return () => {
      if (inline) wide.removeEventListener('change', show);
      dialog.close();
    };
  }, [inline]);
  return <dialog ref={ref} aria-label={title} className={'account-dialog ' + className}
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onKeyDown={event => { if (event.key === 'Escape' && !busy && !event.currentTarget.matches(':modal')) onClose(); }}
    onClick={event => {
      if (!closeOnBackdrop || busy || event.target !== event.currentTarget || !event.currentTarget.matches(':modal')) return;
      const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onClose();
    }}>
    <header><h2>{title}</h2><button type="button" className="admin-button admin-button-quiet" aria-label="Đóng cửa sổ" disabled={busy} onClick={onClose}><AdminIcon name="close" size={18} /></button></header>
    {children}
  </dialog>;
}

function PasswordField({ label, name, value, onChange, onBlur, error, hint }) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const message = error || hint;
  return <div className="account-password-field">
    <label htmlFor={id}>{label}</label>
    <div className="account-password-control">
      <input id={id} required type={visible ? 'text' : 'password'} name={name} autoComplete="new-password" minLength={8} maxLength={128}
        aria-invalid={error ? true : undefined} aria-describedby={message ? id + '-message' : undefined}
        value={value} onBlur={onBlur} onChange={event => onChange(event.target.value)} />
      <button type="button" aria-label={(visible ? 'Ẩn ' : 'Hiện ') + label.toLocaleLowerCase('vi')} aria-controls={id}
        onClick={() => setVisible(value => !value)}>{visible ? 'Ẩn' : 'Hiện'}</button>
    </div>
    {message && <small id={id + '-message'} className={error ? 'account-field-error' : 'account-field-hint'}>{message}</small>}
  </div>;
}

function Credentials({ result, onClose }) {
  const [visible, setVisible] = useState(false);
  const [copied, setCopied] = useState('');
  async function copy(value, label) {
    try { await navigator.clipboard.writeText(value); setCopied(label); }
    catch { setCopied('Không thể sao chép. Hãy chọn và sao chép nội dung thủ công.'); }
  }
  return <AccountDialog title="Đã tạo tài khoản" onClose={onClose} className="account-form-dialog">
    <section className="account-form-body">
      <p>Chuyển thông tin đăng nhập cho đúng người dùng qua kênh riêng.</p>
      <label>Email đăng nhập<span className="account-credential-line"><input readOnly value={result.email} /><button type="button" className="admin-button" onClick={() => copy(result.email, 'Đã sao chép email.')}>Sao chép</button></span></label>
      {result.password && <label>Mật khẩu đăng nhập<span className="account-credential-line">
        <input readOnly type={visible ? 'text' : 'password'} value={result.password} />
        <button type="button" className="admin-button" onClick={() => setVisible(value => !value)}>{visible ? 'Ẩn' : 'Hiện'}</button>
        <button type="button" className="admin-button" onClick={() => copy(result.password, 'Đã sao chép mật khẩu.')}>Sao chép</button>
      </span></label>}
      {copied && <small role="status">{copied}</small>}
    </section>
    <footer><button type="button" className="admin-button admin-button-primary" onClick={onClose}>Hoàn tất</button></footer>
  </AccountDialog>;
}

function daysInScope(value, firstDay) {
  const date = new Date(value);
  return value && !Number.isNaN(date.getTime()) && dayFormatter.format(date) >= firstDay;
}

function AccountStats({ rows, filter, onSelect }) {
  const firstDay = dayFormatter.format(new Date(Date.now() - 6 * 86_400_000));
  return <div className="account-metrics" aria-label="Số liệu tài khoản theo vai trò">
    {staffRoles.concat('admin').map(role => {
      const members = rows.filter(account => account.role === role && !isCatalog(account));
      const count = members.filter(account => daysInScope(account.created_at, firstDay)).length;
      const [label, icon, tone] = roles[role];
      return <button type="button" key={role} className={'account-metric tone-' + tone} aria-pressed={filter === role} onClick={() => onSelect(role)}>
        <span className="account-metric-icon"><AdminIcon name={icon} size={20} /></span><span><span>{label}</span>
          <strong>{number(members.length)}</strong><small>{count ? '+' : ''}{number(count)} tạo trong 7 ngày</small></span>
      </button>;
    })}
  </div>;
}

function AccountPages({ page, pageSize, total, onChange, onSize }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const visible = Array.from({ length: pages }, (_, index) => index + 1)
    .filter(value => pages <= 6 || value === 1 || value === pages || Math.abs(value - page) <= 1);
  return <footer className="accounts-pagination">
    <span>{total ? `Hiển thị ${number((page - 1) * pageSize + 1)}–${number(Math.min(page * pageSize, total))} trên ${number(total)} tài khoản` : '0 tài khoản'}</span>
    <div>
      <label>Mỗi trang <select aria-label="Số tài khoản mỗi trang" value={pageSize} onChange={event => onSize(Number(event.target.value))}>
        {pageSizes.map(size => <option value={size} key={size}>{size}</option>)}
      </select></label>
      {pages > 1 && <nav aria-label="Phân trang tài khoản">
        <button type="button" aria-label="Trang trước" disabled={page <= 1} onClick={() => onChange(page - 1)}>‹</button>
        {visible.map((value, index) => <span key={value}>
          {index > 0 && value - visible[index - 1] > 1 && <span aria-hidden="true">…</span>}
          <button type="button" aria-current={value === page ? 'page' : undefined} aria-label={'Trang ' + value} onClick={() => onChange(value)}>{value}</button>
        </span>)}
        <button type="button" aria-label="Trang sau" disabled={page >= pages} onClick={() => onChange(page + 1)}>›</button>
      </nav>}
    </div>
  </footer>;
}

const roleAccess = {
  admin: ['Trang quản trị', 'Lịch hẹn, lịch làm việc, danh mục và tài khoản', 'Báo cáo, nhật ký và cấu hình phòng khám'],
  doctor: ['Cổng bác sĩ', 'Lịch làm việc cá nhân và các lượt khám được phân công'],
  head: ['Cổng bác sĩ', 'Điều phối, duyệt lịch và xem báo cáo trong chuyên khoa'],
  staff: ['Cổng nhân viên', 'Đặt lịch tại quầy, tiếp nhận và các thao tác thu phí được phép'],
  patient: ['Cổng bệnh nhân', 'Đặt lịch và quản lý lịch hẹn, hồ sơ của mình'],
};

function AccountActivity({ request, account, onAudit, revision }) {
  const requestRef = useRef(request);
  requestRef.current = request;
  const [state, setState] = useState({ loading: true, events: [], error: '' });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setState({ loading: true, events: [], error: '' });
    requestRef.current('/api/admin/audit-events?page=1&pageSize=10&lite=1&accountId=' + encodeURIComponent(account.id))
      .then(data => { if (active) setState({ loading: false, events: data.events || [], error: '' }); })
      .catch(reason => { if (active) setState({ loading: false, events: [], error: reason.message || 'Không tải được nhật ký.' }); });
    return () => { active = false; };
  }, [account.id, retry, revision]);
  const labels = {
    user_updated: 'Cập nhật tài khoản', user_password_reset: 'Cấp lại mật khẩu',
    doctor_account_created: 'Tạo tài khoản bác sĩ', staff_account_created: 'Tạo tài khoản nhân viên',
    patient_account_created: 'Tạo tài khoản bệnh nhân',
  };
  const items = state.events.slice(0, 4).map(event => ({
    id: event.id, title: labels[event.event_type] || 'Sự kiện tài khoản', at: event.created_at,
    detail: [event.actor_email || 'Hệ thống', event.metadata?.reason].filter(Boolean).join(' · '), icon: 'history',
  }));
  if (account.last_login_at) items.push({ id: 'last-login', title: 'Đăng nhập gần nhất', at: account.last_login_at, icon: 'external' });
  items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return <section className="account-detail-section">
    <header><h3>Hoạt động gần đây</h3>{onAudit && <button className="account-detail-link" type="button" onClick={() => onAudit(account)}>Xem tất cả</button>}</header>
    {state.loading && <p role="status">Đang tải nhật ký…</p>}
    {state.error && <p role="alert">Chưa tải được nhật ký. <button className="account-detail-link" type="button" onClick={() => setRetry(value => value + 1)}>Thử lại</button></p>}
    {!state.loading && !state.error && !items.length && <p>Chưa có hoạt động được ghi nhận.</p>}
    {items.length > 0 && <ol className="account-timeline">{items.slice(0, 5).map(item => <li key={item.id}>
      <span><AdminIcon name={item.icon} size={16} /></span><div><strong>{item.title}</strong>
        <small>{item.detail && item.detail + ' · '}<time dateTime={item.at}>{timestamp(item.at, true)}</time></small></div>
    </li>)}</ol>}
  </section>;
}

function AccountDetails({ account, doctor, specialty, phone, request, revision, adminId, canReset, onEdit, onReset, onDoctor, onAudit, onClose }) {
  const editable = canChange(account, adminId);
  const rows = [
    ['Vai trò', <RoleBadge role={account.role} />], ['Chuyên khoa', specialty?.name],
    ['Số điện thoại', phone], ['Ngày tạo', timestamp(account.created_at)],
    ['Cập nhật cuối', timestamp(account.updated_at, true)], ['Đăng nhập cuối', timestamp(account.last_login_at, true)],
  ];
  return <AccountDialog title="Chi tiết tài khoản" inline onClose={onClose} className="account-inspector">
    <div className="account-inspector-body">
      <div className="account-profile">
        <AdminAvatar name={accountName(account)} image={account.avatar_url || doctor?.avatar_url} size="large" />
        <div><strong>{accountName(account)}</strong><small>{account.email}</small><StateBadge account={account} /></div>
      </div>
      {editable && <div className="account-detail-actions">
        <button type="button" className="admin-button" disabled={!allowedRoles(account).some(role => role !== account.role)} onClick={() => onEdit('role', [account])}>Đổi vai trò</button>
        <button type="button" className="admin-button" onClick={() => onEdit(account.status === 'active' ? 'lock' : 'unlock', [account])}>
          {account.status === 'active' ? 'Khóa tài khoản' : account.status === 'pending' ? 'Kích hoạt' : 'Mở khóa'}
        </button>
        {staffRoles.includes(account.role) && account.auth_provider === 'password' && <button
          type="button" className="admin-button" disabled={!canReset || account.status !== 'active'}
          title={!canReset ? 'Chưa kết nối Firebase Admin' : account.status !== 'active' ? 'Cần kích hoạt tài khoản trước' : undefined} onClick={() => onReset(account)}>Cấp lại mật khẩu</button>}
      </div>}
      <section className="account-detail-section">
        <header><h3>Thông tin cơ bản</h3></header>
        <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || '—'}</dd></div>)}</dl>
      </section>
      {isClinical(account) && <section className="account-detail-section">
        <header><h3>Hồ sơ liên kết</h3></header>
        {doctor ? <div className="account-doctor-link">
          <AdminAvatar name={doctor.full_name} image={doctor.avatar_url} size="small" />
          <div><strong>{doctor.full_name}</strong>{specialty?.name && <small>{specialty.name}</small>}</div>
          {onDoctor && <button type="button" className="admin-button" onClick={() => onDoctor(doctor)}>Xem hồ sơ</button>}
        </div> : <p>{account.doctor_id ? 'Chưa tải được hồ sơ bác sĩ liên kết.' : 'Chưa liên kết hồ sơ bác sĩ.'}</p>}
      </section>}
      <section className="account-detail-section">
        <header><h3>Quyền theo vai trò</h3></header>
        {isCatalog(account) ? <p>Hồ sơ nội bộ được quản lý tại Bác sĩ &amp; chuyên khoa.</p>
          : account.status !== 'active' ? <p>Tài khoản chưa được truy cập cổng làm việc khi ở trạng thái này.</p>
            : <ul className="account-access-list">{(roleAccess[account.role] || []).map(label => <li key={label}><AdminIcon name="check" size={15} />{label}</li>)}</ul>}
      </section>
      <AccountActivity key={account.id} request={request} account={account} onAudit={onAudit} revision={revision} />
    </div>
  </AccountDialog>;
}

function CreateAccountForm({ doctors, doctorAccountsAvailable, initialDoctorId, initialKind = 'staff', request, onCreated, onClose }) {
  const id = useId();
  const [kind, setKind] = useState(initialKind === 'doctor' && !doctorAccountsAvailable ? 'staff' : initialKind);
  const [form, setForm] = useState({
    doctorId: initialDoctorId || '', role: 'doctor', fullName: '', email: '', phone: '', birthDate: '', gender: '', password: '', confirmPassword: '',
  });
  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState('');
  const pending = useRef(false);
  const serverErrorRef = useRef(null);
  const clinical = kind === 'doctor';
  const patient = kind === 'patient';
  const fullName = form.fullName.trim();
  const email = form.email.trim();
  const phone = phoneDigits(form.phone);
  const today = dayFormatter.format(new Date());
  const errors = {
    ...(clinical
      ? { doctorId: doctors.some(doctor => doctor.id === form.doctorId) ? '' : 'Chọn hồ sơ bác sĩ để liên kết.' }
      : {
        fullName: fullName.length < 2 || fullName.length > 120 ? 'Họ tên cần từ 2 đến 120 ký tự.' : '',
        email: email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? 'Nhập địa chỉ email hợp lệ.' : '',
      }),
    ...(patient ? {
      phone: /^0[35789]\d{8}$/.test(phone) ? '' : 'Nhập số điện thoại di động Việt Nam hợp lệ.',
      birthDate: form.birthDate && form.birthDate <= today ? '' : 'Chọn ngày sinh hợp lệ.',
      gender: form.gender ? '' : 'Chọn giới tính.',
    } : {}),
    password: form.password.length < 8 || form.password.length > 128 ? 'Mật khẩu cần từ 8 đến 128 ký tự.' : '',
    confirmPassword: !form.confirmPassword ? 'Nhập lại mật khẩu.' : form.confirmPassword !== form.password ? 'Mật khẩu nhập lại chưa khớp.' : '',
  };
  const errorFor = key => (submitted || touched[key] ? errors[key] : '');
  const touch = key => setTouched(current => ({ ...current, [key]: true }));
  useEffect(() => { if (serverError) serverErrorRef.current?.focus(); }, [serverError]);
  const change = (key, value) => {
    setForm(current => ({ ...current, [key]: value }));
    setServerError('');
  };

  function chooseKind(value) {
    setKind(value);
    setForm(current => ({ ...current, password: '', confirmPassword: '' }));
    setTouched({});
    setSubmitted(false);
    setServerError('');
  }

  function fieldProps(key) {
    return {
      name: key, id: id + '-' + key, required: true, value: form[key],
      'aria-invalid': errorFor(key) ? true : undefined,
      'aria-describedby': errorFor(key) ? id + '-' + key + '-error' : undefined,
      onChange: event => change(key, event.target.value), onBlur: () => touch(key),
    };
  }

  function fieldError(key) {
    const message = errorFor(key);
    return message ? <small id={id + '-' + key + '-error'} className="account-field-error">{message}</small> : null;
  }

  async function submit(event) {
    event.preventDefault();
    if (pending.current || (clinical && (!doctorAccountsAvailable || !doctors.length))) return;
    setSubmitted(true);
    setServerError('');
    const invalid = Object.keys(errors).find(key => errors[key]);
    if (invalid) {
      event.currentTarget.elements.namedItem(invalid)?.focus();
      return;
    }
    const payload = clinical ? { doctorId: form.doctorId, role: form.role, password: form.password }
      : { fullName, email, password: form.password, ...(patient ? { phone, birthDate: form.birthDate, gender: form.gender } : {}) };
    pending.current = true;
    setBusy(true);
    try {
      const result = await request('/api/admin/' + kind + '-accounts', { method: 'POST', body: JSON.stringify(payload) });
      onCreated(result);
    } catch (reason) { setServerError(reason.message || 'Không thể tạo tài khoản.'); }
    finally { pending.current = false; setBusy(false); }
  }

  return <AccountDialog title="Tạo tài khoản" className="account-form-dialog account-create-dialog" busy={busy} closeOnBackdrop={false} onClose={onClose}>
    <form onSubmit={submit} noValidate aria-busy={busy}>
      <fieldset className="account-form-body" disabled={busy}>
        <fieldset className="account-create-type">
          <legend>Loại tài khoản</legend>
          <div className="account-create-types">
            <label>
              <input type="radio" name="accountKind" value="staff" checked={kind === 'staff'} onChange={() => chooseKind('staff')} />
              <span className="account-create-type-icon"><AdminIcon name="clipboard" size={19} /></span>
              <span><strong>Nhân viên</strong><small>Cổng nhân viên</small></span>
            </label>
            <label>
              <input type="radio" name="accountKind" value="doctor" checked={clinical} disabled={!doctorAccountsAvailable} onChange={() => chooseKind('doctor')} />
              <span className="account-create-type-icon"><AdminIcon name="medical" size={19} /></span>
              <span><strong>Bác sĩ / Trưởng khoa</strong><small>{doctorAccountsAvailable ? 'Liên kết hồ sơ bác sĩ' : 'Chưa hỗ trợ cấp tài khoản'}</small></span>
            </label>
            <label>
              <input type="radio" name="accountKind" value="patient" checked={patient} onChange={() => chooseKind('patient')} />
              <span className="account-create-type-icon"><AdminIcon name="user" size={19} /></span>
              <span><strong>Bệnh nhân</strong><small>Tạo hồ sơ bệnh nhân</small></span>
            </label>
          </div>
        </fieldset>
        {clinical ? <div className="account-create-identity">
          <div className="account-create-fields">
            <div><label htmlFor={id + '-doctorId'}>Hồ sơ bác sĩ</label>
              <select {...fieldProps('doctorId')} disabled={!doctors.length}>
                <option value="">{doctors.length ? 'Chọn hồ sơ bác sĩ' : 'Không còn hồ sơ khả dụng'}</option>
                {doctors.map(doctor => <option key={doctor.id} value={doctor.id}>{doctor.full_name}</option>)}
              </select>{fieldError('doctorId')}</div>
            <div><label htmlFor={id + '-role'}>Vai trò</label>
              <select id={id + '-role'} value={form.role} disabled={!doctors.length} onChange={event => change('role', event.target.value)}>
                <option value="doctor">Bác sĩ</option><option value="head">Trưởng khoa</option>
              </select></div>
          </div>
          <p className="account-field-hint">{doctors.length
            ? 'Hệ thống tạo email đăng nhập từ họ tên và năm sinh trong hồ sơ.'
            : 'Tất cả bác sĩ đang hoạt động đã có tài khoản hoặc chưa có hồ sơ đủ điều kiện.'}</p>
        </div> : <div className="account-create-fields">
          <div><label htmlFor={id + '-fullName'}>Họ tên</label>
            <input {...fieldProps('fullName')} autoComplete="off" minLength={2} maxLength={120} placeholder="Nhập họ và tên" />
            {fieldError('fullName')}</div>
          <div><label htmlFor={id + '-email'}>Email đăng nhập</label>
            <input {...fieldProps('email')} type="email" autoComplete="off" maxLength={254} placeholder={patient ? 'Địa chỉ email của bệnh nhân' : 'ten@midhealth.vn'} />
            {fieldError('email')}</div>
          {patient && <>
            <div><label htmlFor={id + '-phone'}>Số điện thoại</label>
              <input {...fieldProps('phone')} type="tel" inputMode="tel" autoComplete="off" maxLength={20} placeholder="Nhập số điện thoại" />
              {fieldError('phone')}</div>
            <div className="account-create-demographics">
              <div><label htmlFor={id + '-birthDate'}>Ngày sinh</label>
                <input {...fieldProps('birthDate')} type="date" max={today} />
                {fieldError('birthDate')}</div>
              <div><label htmlFor={id + '-gender'}>Giới tính</label>
                <select {...fieldProps('gender')}><option value="">Chọn</option><option value="female">Nữ</option><option value="male">Nam</option><option value="other">Khác</option></select>
                {fieldError('gender')}</div>
            </div>
          </>}
        </div>}
        {(!clinical || doctors.length > 0) && <div className="account-create-fields">
          <PasswordField name="password" label="Mật khẩu" hint="Tối thiểu 8 ký tự." error={errorFor('password')}
            value={form.password} onBlur={() => touch('password')} onChange={value => change('password', value)} />
          <PasswordField name="confirmPassword" label="Nhập lại mật khẩu" error={errorFor('confirmPassword')}
            value={form.confirmPassword} onBlur={() => touch('confirmPassword')} onChange={value => change('confirmPassword', value)} />
        </div>}
        {serverError && <p className="accounts-error" ref={serverErrorRef} role="alert" tabIndex={-1}>{serverError}</p>}
      </fieldset>
      <footer><button type="button" className="admin-button" disabled={busy} onClick={onClose}>Hủy</button>
        <button type="submit" className="admin-button admin-button-primary" disabled={busy || (kind === 'doctor' && !doctors.length)}>{busy ? 'Đang tạo…' : 'Tạo tài khoản'}</button></footer>
    </form>
  </AccountDialog>;
}

function ResetPasswordForm({ account, request, onSaved, onClose }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  async function submit(event) {
    event.preventDefault();
    if (pending.current) return;
    if (password !== confirm) { setError('Mật khẩu xác nhận chưa khớp.'); return; }
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await request('/api/admin/users/' + encodeURIComponent(account.id) + '/password-reset',
        { method: 'POST', body: JSON.stringify({ password }) });
      requireCompletePasswordReset(result);
      onSaved();
    } catch (reason) { setError(reason.message || 'Không thể cấp lại mật khẩu.'); }
    finally { pending.current = false; setBusy(false); }
  }
  return <AccountDialog title="Cấp lại mật khẩu" className="account-form-dialog" busy={busy} onClose={onClose}>
    <form onSubmit={submit}>
      <fieldset className="account-form-body" disabled={busy}>
        <div><strong>{accountName(account)}</strong><p>{account.email} · Các phiên cũ sẽ bị thu hồi sau khi cấp lại mật khẩu.</p></div>
        <PasswordField name="password" label="Mật khẩu mới" value={password} onChange={setPassword} />
        <PasswordField name="confirmPassword" label="Nhập lại mật khẩu mới" value={confirm} onChange={setConfirm} />
        {error && <p className="accounts-error" role="alert">{error}</p>}
      </fieldset>
      <footer><button className="admin-button" type="button" disabled={busy} onClick={onClose}>Hủy</button>
        <button className="admin-button admin-button-primary" type="submit" disabled={busy}>{busy ? 'Đang lưu…' : 'Cấp lại mật khẩu'}</button></footer>
    </form>
  </AccountDialog>;
}

function AccountChangeForm({ action, accounts, request, onResult, onClose }) {
  const [role, setRole] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(null);
  const pending = useRef(false);
  const targets = failed ? failed.map(item => item.account) : accounts;
  const choices = roleKeys.filter(value => targets.every(account => allowedRoles(account).includes(value))
    && targets.some(account => account.role !== value));
  const title = action === 'role' ? 'Đổi vai trò' : action === 'lock' ? 'Khóa tài khoản' : 'Kích hoạt tài khoản';
  async function submit(event) {
    event.preventDefault();
    if (pending.current || reason.trim().length < 5 || (action === 'role' && !choices.includes(role))) return;
    pending.current = true;
    setBusy(true);
    const failures = [];
    const applied = [];
    for (const account of targets) {
      if (action === 'role' && account.role === role) continue;
      const patch = action === 'role' ? { role } : { status: action === 'lock' ? 'disabled' : 'active' };
      try {
        const row = await request('/api/admin/users/' + encodeURIComponent(account.id),
          { method: 'PATCH', body: JSON.stringify({ ...patch, reason: reason.trim() }) });
        applied.push({ ...account, ...patch, updated_at: row?.updated_at || account.updated_at });
      } catch (error) { failures.push({ account, message: error.message || 'Không thể cập nhật.' }); }
    }
    setFailed(failures.length ? failures : null);
    setBusy(false);
    pending.current = false;
    onResult(applied, failures);
  }
  return <AccountDialog title={title} className="account-form-dialog" busy={busy} onClose={onClose}>
    <form onSubmit={submit}>
      <fieldset className="account-form-body" disabled={busy}>
        <strong>{targets.length === 1 ? accountName(targets[0]) : number(targets.length) + ' tài khoản đã chọn'}</strong>
        {action === 'role' && <label>Vai trò mới<select required value={role} onChange={event => setRole(event.target.value)}>
          <option value="">Chọn vai trò</option>{choices.map(value => <option value={value} key={value}>{roleName(value)}</option>)}
        </select></label>}
        <label>Lý do thay đổi<textarea rows={3} required minLength={5} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} placeholder="Nhập ít nhất 5 ký tự để lưu vào nhật ký" /></label>
        {failed && <ul className="accounts-error" role="alert">{failed.map(item => <li key={item.account.id}><strong>{accountName(item.account)}</strong> · {item.message}</li>)}</ul>}
      </fieldset>
      <footer><button className="admin-button" type="button" disabled={busy} onClick={onClose}>Đóng</button>
        <button className={'admin-button ' + (action === 'lock' ? 'admin-button-danger' : 'admin-button-primary')} type="submit"
          disabled={busy || reason.trim().length < 5 || (action === 'role' && !choices.includes(role))}>{busy ? 'Đang lưu…' : failed ? 'Thử lại tài khoản lỗi' : 'Xác nhận'}</button></footer>
    </form>
  </AccountDialog>;
}

export default function AdminAccounts({
  request, accounts, doctors, adminId, doctorAccountsAvailable, firebaseAdminConfigured,
  selection, revision = 0, onRefresh, onViewDoctor, onViewAudit,
}) {
  const requestRef = useRef(request);
  requestRef.current = request;
  const [directory, setDirectory] = useState({ doctors: [], specialties: [], patientContacts: [], error: false });
  const [changes, setChanges] = useState(new Map());
  const [filters, setFilters] = useState(emptyFilters);
  const [advanced, setAdvanced] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(pageSizes[0]);
  const [checked, setChecked] = useState(new Set());
  const [selectedId, setSelectedId] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState('');
  const [activityRevision, setActivityRevision] = useState(0);
  const checkAll = useRef(null);
  const refreshVersion = useRef(0);

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      requestRef.current('/api/admin/clinic/catalog'),
      requestRef.current('/api/admin/users/contacts'),
    ]).then(([catalog, contacts]) => {
      if (!active) return;
      setDirectory(current => ({
        doctors: catalog.status === 'fulfilled' ? catalog.value.doctors || [] : current.doctors,
        specialties: catalog.status === 'fulfilled' ? catalog.value.specialties || [] : current.specialties,
        patientContacts: contacts.status === 'fulfilled' ? contacts.value.patientContacts || [] : current.patientContacts,
        error: catalog.status === 'rejected' || contacts.status === 'rejected',
      }));
    });
    return () => { active = false; };
  }, [revision]);

  useEffect(() => {
    if (!selection) return;
    setFilters({ ...emptyFilters, search: selection.email || '' });
    setPage(1);
    setChecked(new Set());
    setSelectedId(selection.accountId || null);
    if (selection.createDoctor) setDialog({ kind: 'create', doctorId: selection.doctorId || '', accountKind: 'doctor' });
  }, [selection]);

  const doctorMap = useMemo(() => new Map([...doctors, ...directory.doctors].map(doctor => [doctor.id, doctor])), [doctors, directory.doctors]);
  const specialtyMap = useMemo(() => new Map(directory.specialties.map(item => [item.id, item])), [directory.specialties]);
  const patientPhones = useMemo(() => new Map(directory.patientContacts.map(row => [row.app_user_id, row.phone])), [directory.patientContacts]);
  const rows = useMemo(() => accounts.map(original => {
    const account = changes.get(original.id) || original;
    const doctor = doctorMap.get(account.doctor_id);
    return { account, doctor, specialty: specialtyMap.get(doctor?.specialty_id), phone: doctor?.contact_phone || patientPhones.get(account.id) || '' };
  }), [accounts, changes, doctorMap, specialtyMap, patientPhones]);
  const groups = useMemo(() => Object.fromEntries(roleKeys.map(role => [role, rows.filter(row => row.account.role === role).length])), [rows]);
  const linkedDoctorIds = useMemo(() => new Set(accounts.map(item => item.doctor_id).filter(Boolean)), [accounts]);
  const availableDoctors = doctors.filter(doctor => doctor.is_active && !linkedDoctorIds.has(doctor.id));
  const providers = [...new Set(rows.map(row => row.account.auth_provider).filter(Boolean))].sort();
  const query = normalize(filters.search.trim());
  const phoneQuery = /^[+\d().\s-]+$/.test(query) ? phoneDigits(query) : '';
  const filtered = rows.filter(({ account, doctor, specialty, phone }) => {
    const matchText = !query || [account.full_name, account.email, doctor?.full_name, specialty?.name].some(value => normalize(value).includes(query));
    const matchPhone = phoneQuery.length >= 3 && phoneDigits(phone).includes(phoneQuery);
    return (matchText || matchPhone) && (!filters.role || account.role === filters.role)
      && (!filters.status || account.status === filters.status)
      && (!filters.specialty || doctor?.specialty_id === filters.specialty)
      && (!filters.provider || account.auth_provider === filters.provider)
      && (!filters.linkage || (isClinical(account) && Boolean(account.doctor_id) === (filters.linkage === 'linked')));
  });
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const visible = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const eligible = visible.map(row => row.account).filter(account => canChange(account, adminId));
  const selectedRows = eligible.filter(account => checked.has(account.id));
  const selected = rows.find(row => row.account.id === selectedId);
  const selectable = eligible.length > 0;
  const allChecked = selectable && eligible.every(account => checked.has(account.id));
  const canBulkRole = roleKeys.some(role => selectedRows.length && selectedRows.every(account => allowedRoles(account).includes(role))
    && selectedRows.some(account => account.role !== role));
  const lockTargets = selectedRows.filter(account => account.status !== 'disabled');
  const unlockTargets = selectedRows.filter(account => account.status !== 'active');
  const activeFilter = Object.values(filters).some(Boolean);

  useEffect(() => {
    if (checkAll.current) checkAll.current.indeterminate = selectedRows.length > 0 && !allChecked;
  }, [selectedRows.length, allChecked]);

  function setFilter(key, value) {
    setFilters(current => ({ ...current, [key]: value }));
    setPage(1);
    setChecked(new Set());
    setSelectedId(null);
  }

  function gotoPage(value) {
    setPage(value);
    setChecked(new Set());
  }

  function toggle(account) {
    setChecked(current => {
      const next = new Set(current);
      if (next.has(account.id)) next.delete(account.id);
      else next.add(account.id);
      return next;
    });
  }

  function openEdit(action, targets) {
    if (!targets.length) return;
    setNotice('');
    setDialog({ kind: 'edit', action, targets });
  }

  function refresh() {
    setActivityRevision(value => value + 1);
    if (!onRefresh) return;
    const version = ++refreshVersion.current;
    function showRefreshError() {
      if (version === refreshVersion.current) setNotice(current => [current, 'Cần làm mới danh sách để đồng bộ dữ liệu.'].filter(Boolean).join(' '));
    }
    Promise.resolve().then(onRefresh).then(result => {
      if (version !== refreshVersion.current) return;
      if (result === true) setChanges(new Map());
      if (result === false) showRefreshError();
    }).catch(showRefreshError);
  }

  function changed(applied, failed) {
    if (applied.length) {
      setChanges(current => new Map([...current, ...applied.map(account => [account.id, account])]));
      setChecked(current => new Set([...current].filter(id => !applied.some(account => account.id === id))));
      setNotice(`Đã cập nhật ${number(applied.length)} tài khoản.`);
      refresh();
    }
    if (!failed.length) setDialog(null);
  }

  function created(result) {
    setNotice('Đã tạo tài khoản.');
    setDialog({ kind: 'credentials', result });
    if (result?.id) {
      setFilters({ ...emptyFilters, search: result.email || '' });
      gotoPage(1);
      setSelectedId(null);
    }
    refresh();
  }

  const providerName = value => ({ password: 'Email và mật khẩu', google: 'Google', 'google.com': 'Google', catalog: 'Hồ sơ nội bộ' }[value] || value);

  return <section className={`admin-accounts${selected ? ' has-inspector' : ''}`} aria-labelledby="admin-accounts-title">
    <div className="accounts-browse">
      <AdminPageHeader className="accounts-title" titleId="admin-accounts-title"
        title={<><span className="accounts-title-icon"><AdminIcon name="users" size={23} /></span>Tài khoản</>}
        description="Quản lý tài khoản đăng nhập, vai trò và hồ sơ liên kết."
        actions={<button className="admin-button admin-button-primary" type="button" onClick={() => setDialog({ kind: 'create', accountKind: filters.role === 'patient' ? 'patient' : 'staff' })}><AdminIcon name="plus" size={17} />Tạo tài khoản</button>} />
      {notice && <p className="accounts-notice" role="status">{notice}<button type="button" className="admin-button admin-button-quiet" aria-label="Ẩn thông báo" onClick={() => setNotice('')}><AdminIcon name="close" size={15} /></button></p>}
      <AccountStats rows={rows.map(row => row.account)} filter={filters.role} onSelect={value => setFilter('role', filters.role === value ? '' : value)} />

      <section className="accounts-list-card" aria-label="Danh sách tài khoản">
        <nav className="account-type-tabs" aria-label="Nhóm tài khoản">
          <button type="button" aria-current={!filters.role ? 'page' : undefined} onClick={() => setFilter('role', '')}>Tất cả <span>{number(rows.length)}</span></button>
          {roleKeys.map(role => <button type="button" key={role} aria-current={filters.role === role ? 'page' : undefined} onClick={() => setFilter('role', role)}>
            <AdminIcon name={roles[role][1]} size={15} />{roleName(role)} <span>{number(groups[role])}</span>
          </button>)}
        </nav>
        <div className="account-filters">
          <label className="account-directory-search"><span>Tìm kiếm</span>
            <span className="account-directory-search-field">
              <AdminIcon name="search" size={17} />
              <input type="search" aria-label="Tìm tài khoản" value={filters.search} maxLength={100} placeholder="Tên, email hoặc số điện thoại…" onChange={event => setFilter('search', event.target.value)} />
            </span>
          </label>
          <label><span>Trạng thái</span><select aria-label="Lọc trạng thái tài khoản" value={filters.status} onChange={event => setFilter('status', event.target.value)}>
            {statuses.map(status => <option key={status} value={status}>{states[status] || 'Tất cả trạng thái'}</option>)}
            <option value="catalog_managed">Hồ sơ nội bộ</option>
          </select></label>
          <label><span>Chuyên khoa</span><select aria-label="Lọc chuyên khoa" value={filters.specialty} onChange={event => setFilter('specialty', event.target.value)}>
            <option value="">Tất cả chuyên khoa</option>{directory.specialties.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          <div className="account-filter-actions">
            <button type="button" className="admin-button" aria-expanded={advanced} aria-controls="account-advanced-filters" onClick={() => setAdvanced(value => !value)}><AdminIcon name="settings" size={15} />Bộ lọc khác</button>
            {activeFilter && <button type="button" className="admin-button account-clear-filter" title="Xóa bộ lọc" aria-label="Xóa bộ lọc" onClick={() => {
              setFilters(emptyFilters); setChecked(new Set()); setPage(1);
            }}><AdminIcon name="refresh" size={16} /></button>}
          </div>
        </div>
        <div className="account-extra-filters" id="account-advanced-filters" hidden={!advanced}>
          <label>Phương thức đăng nhập<select value={filters.provider} onChange={event => setFilter('provider', event.target.value)}>
            <option value="">Tất cả phương thức</option>{providers.map(value => <option key={value} value={value}>{providerName(value)}</option>)}
          </select></label>
          <label>Liên kết hồ sơ bác sĩ<select value={filters.linkage} onChange={event => setFilter('linkage', event.target.value)}>
            <option value="">Tất cả hồ sơ</option><option value="linked">Đã liên kết</option><option value="unlinked">Chưa liên kết</option>
          </select></label>
        </div>
        {(filters.provider || filters.linkage) && !advanced && <p className="account-active-filters">Đang lọc thêm: {[filters.provider && providerName(filters.provider), filters.linkage && (filters.linkage === 'linked' ? 'Đã liên kết hồ sơ bác sĩ' : 'Chưa liên kết hồ sơ bác sĩ')].filter(Boolean).join(' · ')}</p>}
        {directory.error && <p className="account-active-filters" role="status">Một số thông tin chuyên khoa hoặc số điện thoại chưa tải được.</p>}

        <div className="account-table-scroll">
          <table className="accounts-table" role="table">
            <thead role="rowgroup"><tr role="row">
              <th scope="col" role="columnheader"><input type="checkbox" ref={checkAll} aria-label="Chọn tất cả tài khoản có thể sửa trên trang" disabled={!selectable}
                checked={allChecked} onChange={() => setChecked(new Set(allChecked ? [] : eligible.map(account => account.id)))} /></th>
              <th scope="col" role="columnheader">Người dùng</th><th scope="col" role="columnheader">Vai trò</th><th scope="col" role="columnheader">Chuyên khoa</th>
              <th scope="col" role="columnheader">Trạng thái</th><th scope="col" role="columnheader">Đăng nhập cuối</th>
              <th scope="col" role="columnheader"><span className="sr-only">Chi tiết</span></th>
            </tr></thead>
            <tbody role="rowgroup">{visible.length ? visible.map(({ account, doctor, specialty }) => <tr role="row" key={account.id}
              className={selectedId === account.id ? 'is-selected' : undefined} onClick={event => {
                if (!event.target.closest('button,input')) setSelectedId(account.id);
              }}>
              <td role="cell" className="account-cell-check"><input type="checkbox" aria-label={'Chọn ' + accountName(account)}
                disabled={!canChange(account, adminId)} checked={checked.has(account.id) && canChange(account, adminId)} onChange={() => toggle(account)} /></td>
              <td role="cell" className="account-cell-name">
                <button type="button" className="account-name-button" aria-haspopup="dialog" aria-expanded={selectedId === account.id} onClick={() => setSelectedId(account.id)}>
                  <AdminAvatar name={accountName(account)} image={account.avatar_url || doctor?.avatar_url} size="small" />
                  <span><strong>{accountName(account)}</strong><small>{account.email}</small>
                    {account.demo_data_batch_id && <small className="account-demo-label">Dữ liệu mô phỏng</small>}</span>
                </button>
              </td>
              <td role="cell" className="account-cell-role"><RoleBadge role={account.role} /></td>
              <td role="cell" className="account-cell-specialty">{specialty?.name || '—'}</td>
              <td role="cell" className="account-cell-state"><StateBadge account={account} /></td>
              <td role="cell" className="account-cell-login">{timestamp(account.last_login_at, true)}</td>
              <td role="cell" className="account-cell-more"><button className="account-row-more" type="button" aria-label={'Xem chi tiết ' + accountName(account)}
                onClick={() => setSelectedId(account.id)}><AdminIcon name="chevron" size={17} /></button></td>
            </tr>) : <tr role="row" className="account-empty-row"><td role="cell" colSpan={7}>
              <strong>{activeFilter ? 'Không tìm thấy tài khoản phù hợp' : 'Chưa có tài khoản'}</strong>
              <p>{activeFilter ? 'Thử đổi từ khóa hoặc bộ lọc.' : 'Tạo tài khoản để cấp quyền truy cập hệ thống.'}</p>
            </td></tr>}</tbody>
          </table>
        </div>
        {selectedRows.length > 0 && <div className="account-bulk-bar" aria-label="Thao tác tài khoản đã chọn">
          <strong>Đã chọn {number(selectedRows.length)} tài khoản</strong>
          <div>
            <button className="admin-button" type="button" disabled={!canBulkRole} onClick={() => openEdit('role', selectedRows)}>Đổi vai trò</button>
            {lockTargets.length > 0 && <button className="admin-button" type="button" onClick={() => openEdit('lock', lockTargets)}>Khóa ({number(lockTargets.length)})</button>}
            {unlockTargets.length > 0 && <button className="admin-button" type="button" onClick={() => openEdit('unlock', unlockTargets)}>Kích hoạt ({number(unlockTargets.length)})</button>}
            <button className="admin-button admin-button-quiet" type="button" onClick={() => setChecked(new Set())}>Bỏ chọn</button>
          </div>
        </div>}
        <AccountPages page={currentPage} pageSize={pageSize} total={filtered.length} onChange={gotoPage} onSize={value => { setPageSize(value); gotoPage(1); }} />
      </section>
    </div>
    {selected && <AccountDetails key={selected.account.id} {...selected} request={request}
      revision={revision + ':' + activityRevision} adminId={adminId} canReset={firebaseAdminConfigured}
      onClose={() => setSelectedId(null)} onEdit={openEdit} onReset={account => setDialog({ kind: 'reset', account })} onDoctor={onViewDoctor} onAudit={onViewAudit} />}
    {dialog?.kind === 'create' && <CreateAccountForm doctors={availableDoctors} doctorAccountsAvailable={doctorAccountsAvailable}
      initialDoctorId={dialog.doctorId} initialKind={dialog.accountKind} request={request} onCreated={created} onClose={() => setDialog(null)} />}
    {dialog?.kind === 'credentials' && <Credentials result={dialog.result} onClose={() => setDialog(null)} />}
    {dialog?.kind === 'reset' && <ResetPasswordForm account={dialog.account} request={request} onClose={() => setDialog(null)} onSaved={() => {
      setDialog(null); setNotice('Đã cấp lại mật khẩu và thu hồi các phiên đăng nhập cũ.'); refresh();
    }} />}
    {dialog?.kind === 'edit' && <AccountChangeForm action={dialog.action} accounts={dialog.targets} request={request} onClose={() => setDialog(null)} onResult={changed} />}
  </section>;
}
