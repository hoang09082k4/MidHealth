import AdminSchedule from './admin_schedule';
import ClinicSettings from './clinic_settings';
import ClinicCatalog from './clinic_catalog';
import ClinicReport from './clinic_report';
import AdminAppointments from './admin_appointments';
import AdminAccounts from './admin_accounts';
import AdminAudit from './admin_audit';
import { auditDescription } from './admin_audit_data';
import AdminOverview, { AdminOverviewSearch } from './admin_overview';
import { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { firebaseAuth } from '../../lib/firebase';
import { apiBaseUrl } from '../../lib/api_base';
import { adminApiRequest } from '../../lib/admin_api';
import { AdminAvatar, AdminIcon } from './admin_ui';
import TrangDangTai from '../dung_chung/trang_dang_tai';
import BieuTuongLogo, { MidHealthBrandMark } from '../dung_chung/bieu_tuong_logo';

const adminApiBaseUrl = apiBaseUrl;
const ADMIN_USERNAME = 'mid';
const ADMIN_AUTH_EMAIL = 'mid@admin.midhealth.local';
function adminLoginEmail(value = '') {
  const username = value.trim();
  return username.toLowerCase() === ADMIN_USERNAME ? ADMIN_AUTH_EMAIL : username;
}
function adminDisplayName(value = '') {
  return value.toLowerCase() === ADMIN_AUTH_EMAIL ? ADMIN_USERNAME : value;
}
function clinicToday() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function validateAdminEmail(value = '') {
  const email = adminLoginEmail(value);
  if (!email) return 'Vui lòng nhập tên đăng nhập.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Tên đăng nhập chưa hợp lệ.';
  return '';
}

function PasswordVisibilityIcon({ visible }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2.7 12s3.4-6.5 9.3-6.5 9.3 6.5 9.3 6.5-3.4 6.5-9.3 6.5S2.7 12 2.7 12Z" />
    <circle cx="12" cy="12" r="2.7" />
    {!visible && <path d="m4 4 16 16" />}
  </svg>;
}

function formatNumber(value) {
  return new Intl.NumberFormat('vi-VN').format(Number(value || 0));
}

function formatMoney(value) {
  return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(Number(value || 0));
}

async function adminRequest(path, token, options = {}) {
  return adminApiRequest(`${adminApiBaseUrl}${path}`, token, options, adminApiFetch);
}

async function loginAdminWithBackend(email, password) {
  const response = await adminApiFetch(`${apiBaseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, portal: 'admin' }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.message || 'Không thể đăng nhập admin qua backend.');
  }
  if (!payload.data?.idToken) {
    throw new Error('Backend đăng nhập thành công nhưng không trả Firebase ID token.');
  }
  return payload.data;
}

async function adminApiFetch(url, options) {
  try {
    return await fetch(url, options);
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error('Không kết nối được máy chủ quản trị. Hãy kiểm tra backend đang chạy và tải lại trang.');
    }
    throw error;
  }
}

async function loginAdminWithFirebase(email, password) {
  const credential = await signInWithEmailAndPassword(firebaseAuth, email, password);
  const idToken = await credential.user.getIdToken();
  return {
    idToken,
    email: credential.user.email || email,
    displayName: credential.user.displayName || credential.user.email || email,
  };
}

const ADMIN_PAGES = {
  dashboard: { title: 'Tổng quan hệ thống', description: 'Theo dõi hoạt động phòng khám và các việc cần xử lý.' },
  appointments: { title: 'Lịch hẹn', description: 'Theo dõi lịch khám, thanh toán và tiếp nhận người bệnh.' },
  schedule: { title: 'Lịch làm việc', description: 'Theo dõi lịch đã công bố của bác sĩ trên toàn phòng khám.' },
  'clinic-catalog': { title: 'Bác sĩ & chuyên khoa', description: 'Cập nhật hồ sơ bác sĩ và danh mục chuyên khoa của phòng khám.' },
  users: { title: 'Tài khoản', description: 'Cấp và quản lý quyền truy cập của người dùng phòng khám.' },
  reports: { title: 'Báo cáo', description: 'Phân tích lịch khám, kết quả chuyên môn và khoản thu đã ghi nhận.' },
  clinic: { title: 'Thông tin phòng khám', description: 'Cập nhật thông tin liên hệ và cách vận hành phòng khám.' },
  audit: { title: 'Nhật ký hoạt động', description: 'Tra cứu các thao tác đã được hệ thống ghi nhận.' },
};

const ADMIN_NAV_GROUPS = [
  { label: 'Tổng quan', items: [['dashboard', 'Tổng quan', 'grid']] },
  { label: 'Vận hành khám', items: [['appointments', 'Lịch hẹn', 'calendar'], ['schedule', 'Lịch làm việc', 'clock'], ['clinic-catalog', 'Bác sĩ & chuyên khoa', 'medical']] },
  { label: 'Người dùng', items: [['users', 'Tài khoản', 'users']] },
  { label: 'Thống kê & kiểm soát', items: [['reports', 'Báo cáo', 'chart'], ['audit', 'Nhật ký hoạt động', 'history']] },
  { label: 'Cấu hình', items: [['clinic', 'Thông tin phòng khám', 'settings']] },
];

function describeOverviewEvent(event) {
  return {
    title: event.title || 'Hoạt động quản trị',
    detail: event.message || auditDescription(event),
  };
}

export default function AdminDashboard({ onBackHome }) {
  const [authReady, setAuthReady] = useState(false);
  const [adminUser, setAdminUser] = useState(null);
  const [backendToken, setBackendToken] = useState('');
  const [adminChecked, setAdminChecked] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [loginErrors, setLoginErrors] = useState({});
  const [dashboard, setDashboard] = useState(null);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [appointmentFilterRequest, setAppointmentFilterRequest] = useState(null);
  const [catalogSearchSelection, setCatalogSearchSelection] = useState(null);
  const [accountSelection, setAccountSelection] = useState(null);
  const [auditAccount, setAuditAccount] = useState(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [overviewPeriod, setOverviewPeriod] = useState(7);
  const [overviewRetry, setOverviewRetry] = useState(0);
  const [dashboardRevision, setDashboardRevision] = useState(0);
  const [scheduleDoctorId, setScheduleDoctorId] = useState('');

  function openAppointments(selection = {}) {
    setAppointmentFilterRequest(typeof selection === 'string' ? { status: selection } : selection);
    setActiveTab('appointments');
    setMobileSidebarOpen(false);
  }

  function navigateFromOverview(tab) {
    if (tab === 'users') setAccountSelection({ createDoctor: true });
    if (tab === 'audit') setAuditAccount(null);
    setActiveTab(tab);
  }

  function openDoctorAccountManagement(doctor) {
    const linked = doctor && dashboard?.users?.find(account => account.doctor_id === doctor.id);
    setAccountSelection(linked ? { accountId: linked.id, email: linked.email }
      : doctor ? { createDoctor: true, doctorId: doctor.id } : null);
    setActiveTab('users');
  }

  const [loading, setLoading] = useState(false);
  const [actionId, setActionId] = useState('');
  const [message, setMessage] = useState('');
  const [visitAction, setVisitAction] = useState(null);
  const [visitForm, setVisitForm] = useState({});
  const [visitPaymentSummary, setVisitPaymentSummary] = useState(null);
  const [visitPaymentLoading, setVisitPaymentLoading] = useState(false);
  const [rescheduleDoctors, setRescheduleDoctors] = useState([]);
  const [rescheduleSlots, setRescheduleSlots] = useState([]);
  const [rescheduleLoading, setRescheduleLoading] = useState(false);
  const rescheduleRequestVersion = useRef(0);
  const visitPaymentRequestVersion = useRef(0);
  const dashboardRequestVersion = useRef(0);
  const metrics = dashboard?.metrics || {};
  const currentAdminEmail = adminDisplayName(dashboard?.admin?.email || adminUser?.email || email);

  const visitCheckInBlocked = Boolean(visitAction?.action === 'check-in' && (
    visitPaymentLoading || !visitPaymentSummary || !visitForm.confirmFullPayment
    || !['pending', 'confirmed'].includes(visitAction.appointment.status)
    || visitAction.appointment.appointment_date !== clinicToday()
    || visitAction.appointment.clinician_absent
    || ['pending', 'refunded'].includes(visitAction.appointment.payment_status)
  ));

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(firebaseAuth, async (user) => {
      if (!active) return;
      if (!user) {
        setAdminUser(null);
        setBackendToken('');
        setAuthReady(true);
        return;
      }

      try {
        const idToken = await user.getIdToken(true);
        if (!active) return;
        setBackendToken(idToken);
        setAdminUser({
          email: user.email || '',
          displayName: user.displayName || user.email || '',
        });
        setEmail(adminDisplayName(user.email || ''));
      } catch {
        if (!active) return;
        setBackendToken('');
        setAdminUser(null);
      } finally {
        if (active) setAuthReady(true);
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  async function loadDashboard({ preserveOnError = false } = {}) {
    if (!backendToken) return false;
    const version = ++dashboardRequestVersion.current;
    setLoading(true);
    setMessage('');
    setAdminChecked(false);
    try {
      const data = await adminRequest('/api/admin/dashboard', backendToken);
      if (version !== dashboardRequestVersion.current) return;
      setDashboard(data);
      setDashboardRevision(value => value + 1);
      return true;
    } catch (error) {
      if (version !== dashboardRequestVersion.current) return;
      if (!preserveOnError) setDashboard(null);
      setMessage(error.message);
      return false;
    } finally {
      if (version === dashboardRequestVersion.current) {
        setAdminChecked(true);
        setLoading(false);
      }
    }
  }

  async function refreshOverview() {
    if (!await loadDashboard({ preserveOnError: true })) setOverviewRetry(value => value + 1);
  }

  useEffect(() => {
    if (adminUser || backendToken) loadDashboard();
  }, [adminUser, backendToken]);

  async function handleLogin(event) {
    event.preventDefault();
    const errors = {};
    const emailMessage = validateAdminEmail(email);
    if (emailMessage) errors.email = emailMessage;
    if (!password) errors.password = 'Vui lòng nhập mật khẩu.';
    if (Object.keys(errors).length) {
      setLoginErrors(errors);
      return;
    }
    setLoading(true);
    setMessage('');
    try {
      const data = await loginAdminWithFirebase(adminLoginEmail(email), password);
      setBackendToken(data.idToken);
      setAdminUser({
        email: data.email || email.trim(),
        displayName: data.displayName || data.appUser?.full_name || data.email || email.trim(),
      });
    } catch (error) {
      setMessage(error.message || 'Đăng nhập admin không thành công.');
    } finally {
      setLoading(false);
    }
  }

  const canLogin = !loading && !validateAdminEmail(email) && Boolean(password);

  async function handleLogout() {
    dashboardRequestVersion.current++;
    setLoading(false);
    setBackendToken('');
    setAdminUser(null);
    setDashboard(null);
    setMessage('');
    await signOut(firebaseAuth).catch(() => {});
  }

  async function updateAppointment(id, status, reason) {
    setActionId(id); setMessage('');
    try {
      await adminRequest('/api/admin/appointments/' + encodeURIComponent(id), backendToken, { method: 'PATCH', body: JSON.stringify({ status, reason }) });
      await loadDashboard();
      return true;
    } catch (error) { setMessage(error.message); return error.message; }
    finally { setActionId(''); }
  }

  async function submitVisitAction(event) {
    event.preventDefault();
    if (!visitAction) return;
    const { id, action } = visitAction;
    setActionId(id); setMessage('');
    try {
      const path = action === 'check-in' ? 'check-in' : action === 'reschedule' ? 'reschedule' : 'disruption';
      const payload = action === 'check-in' ? {
        ...visitForm,
        patientName: String(visitForm.patientName || '').trim(),
        amountReceived: visitPaymentSummary?.amount_due,
        confirmFullPayment: visitForm.confirmFullPayment === true,
      } : action === 'delay' || action === 'absent'
        ? { ...visitForm, reason: String(visitForm.reason || '').trim() }
        : visitForm;
      await adminRequest(`/api/admin/appointments/${id}/${path}`, backendToken, { method: 'POST', body: JSON.stringify(payload) });
      setVisitAction(null); setVisitForm({}); setVisitPaymentSummary(null);
      await loadDashboard();
    } catch (error) { setMessage(error.message); }
    finally { setActionId(''); }
  }

  function openVisitAction(appointment, action) {
    const requestVersion = ++rescheduleRequestVersion.current;
    const paymentRequest = ++visitPaymentRequestVersion.current;
    setMessage(''); setRescheduleLoading(action === 'reschedule'); setVisitAction({ id: appointment.id, action, appointment });
    setVisitPaymentSummary(null); setVisitPaymentLoading(action === 'check-in');
    setVisitForm(action === 'check-in' ? { patientName: '', phone: '', confirmFullPayment: false }
      : action === 'reschedule' ? { doctorId: '', fromDate: clinicToday(), slotId: '' }
        : { kind: action, minutes: 15, reason: '' });
    if (action === 'check-in') {
      adminRequest(`/api/admin/appointments/${appointment.id}/counter-payment`, backendToken)
        .then(summary => { if (paymentRequest === visitPaymentRequestVersion.current) setVisitPaymentSummary(summary); })
        .catch(error => { if (paymentRequest === visitPaymentRequestVersion.current) setMessage(error.message); })
        .finally(() => { if (paymentRequest === visitPaymentRequestVersion.current) setVisitPaymentLoading(false); });
    }
    if (action === 'reschedule') {
      setRescheduleLoading(true); setRescheduleSlots([]); setRescheduleDoctors([]);
      adminRequest('/api/doctors', backendToken).then(doctors => {
        if (requestVersion === rescheduleRequestVersion.current) setRescheduleDoctors((doctors || []).filter(doctor => doctor.specialtyId === appointment.specialty_id && doctor.bookable));
      }).catch(error => { if (requestVersion === rescheduleRequestVersion.current) setMessage(error.message); }).finally(() => { if (requestVersion === rescheduleRequestVersion.current) setRescheduleLoading(false); });
    }
  }

  async function loadRescheduleSlots(doctorId, fromDate) {
    const requestVersion = ++rescheduleRequestVersion.current;
    setRescheduleSlots([]);
    if (!doctorId) { setRescheduleLoading(false); return; }
    setRescheduleLoading(true); setMessage('');
    try {
      const params = new URLSearchParams({ days: '14', scope: 'admin' });
      if (fromDate) params.set('from', fromDate);
      const slots = await adminRequest(`/api/doctors/${encodeURIComponent(doctorId)}/slots?${params}`, backendToken);
      if (requestVersion === rescheduleRequestVersion.current) setRescheduleSlots((slots || []).filter(slot => slot.status !== 'full'));
    } catch (error) { if (requestVersion === rescheduleRequestVersion.current) setMessage(error.message); }
    finally { if (requestVersion === rescheduleRequestVersion.current) setRescheduleLoading(false); }
  }

  if (!authReady) {
    return <TrangDangTai label="Không gian quản trị" title="Đang kiểm tra phiên đăng nhập" />;
  }

  if (!adminUser && !backendToken) {
    return (
      <section className="admin-login-page admin-security-login" aria-labelledby="admin-login-title">
        <div className="admin-login-card">
          <div className="admin-auth-brand"><BieuTuongLogo showMark /></div>
          <button type="button" className="admin-back-link" onClick={onBackHome}><AdminIcon name="arrowLeft" size={17} /><span>Quay về trang chủ</span></button>
          <div className="admin-auth-intro">
            <span className="admin-lock-badge"><AdminIcon name="lock" size={14} />Quản trị phòng khám</span>
            <h1 id="admin-login-title">Đăng nhập quản trị</h1>
            <p>Dành cho đội ngũ được phân quyền quản lý phòng khám MidHealth.</p>
          </div>
          <form onSubmit={handleLogin} className="admin-login-form" noValidate aria-busy={loading}>
            <div className="admin-auth-control">
              <label htmlFor="admin-username">Tên đăng nhập hoặc email</label>
              <div className={`admin-auth-field${loginErrors.email ? ' has-error' : ''}`}>
                <AdminIcon name="user" size={18} />
                <input
                  id="admin-username"
                  type="text"
                  inputMode="text"
                  value={email}
                  onChange={(event) => {
                    const nextEmail = event.target.value;
                    setEmail(nextEmail);
                    setMessage('');
                    setLoginErrors((current) => ({ ...current, email: nextEmail ? validateAdminEmail(nextEmail) : '' }));
                  }}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck="false"
                  placeholder="Nhập tài khoản quản trị"
                  aria-invalid={Boolean(loginErrors.email)}
                  aria-describedby={loginErrors.email ? 'admin-username-error' : 'admin-username-hint'}
                />
              </div>
              {loginErrors.email
                ? <small className="field-error" id="admin-username-error">{loginErrors.email}</small>
                : <small className="admin-auth-hint" id="admin-username-hint">Sử dụng tài khoản quản trị đã được cấp.</small>}
            </div>
            <div className="admin-auth-control">
              <label htmlFor="admin-password">Mật khẩu</label>
              <div className={`admin-auth-field${loginErrors.password ? ' has-error' : ''}`}>
                <AdminIcon name="lock" size={18} />
                <input
                  id="admin-password"
                  type={passwordVisible ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    setMessage('');
                    setLoginErrors((current) => ({ ...current, password: '' }));
                  }}
                  autoComplete="current-password"
                  placeholder="Nhập mật khẩu"
                  aria-invalid={Boolean(loginErrors.password)}
                  aria-describedby={loginErrors.password ? 'admin-password-error' : undefined}
                />
                <button
                  className="admin-password-toggle"
                  type="button"
                  aria-label={passwordVisible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  aria-pressed={passwordVisible}
                  onClick={() => setPasswordVisible(value => !value)}
                ><PasswordVisibilityIcon visible={passwordVisible} /></button>
              </div>
              {loginErrors.password && <small className="field-error" id="admin-password-error">{loginErrors.password}</small>}
            </div>
            {message && <div className="admin-alert" role="alert"><AdminIcon name="info" size={18} /><span>{message}</span></div>}
            <button className="admin-login-submit" type="submit" disabled={!canLogin}>
              {loading ? <><span className="admin-button-spinner" aria-hidden="true" />Đang đăng nhập…</> : <>Đăng nhập<AdminIcon name="arrowRight" size={18} /> </>}
            </button>
          </form>
          <p className="admin-auth-footnote"><AdminIcon name="info" size={15} />Chỉ nhân sự được phân quyền mới có thể truy cập.</p>
        </div>
        <aside className="admin-login-panel admin-security-panel admin-auth-panel" aria-label="Thông tin về không gian quản trị MidHealth">
          <div className="admin-auth-panel-brand"><span><AdminIcon name="medical" size={18} /></span><span>MIDHEALTH <i aria-hidden="true">/</i> QUẢN TRỊ</span></div>
          <div className="admin-auth-panel-copy">
            <p className="admin-auth-panel-kicker">VẬN HÀNH PHÒNG KHÁM</p>
            <strong>Mọi công việc, trong một nơi.</strong>
            <p>Điều phối lịch khám và cập nhật hoạt động phòng khám với thông tin luôn trong tầm kiểm soát.</p>
          </div>
          <div className="admin-security-list" aria-label="Các công cụ quản trị">
            <div><span className="admin-auth-feature-icon"><AdminIcon name="calendar" size={19} /></span><span><strong>Lịch hẹn & tiếp nhận</strong><small>Theo dõi và xử lý lịch khám</small></span></div>
            <div><span className="admin-auth-feature-icon"><AdminIcon name="users" size={19} /></span><span><strong>Bác sĩ & chuyên khoa</strong><small>Quản lý đội ngũ và danh mục</small></span></div>
            <div><span className="admin-auth-feature-icon"><AdminIcon name="chart" size={19} /></span><span><strong>Báo cáo hoạt động</strong><small>Nắm bắt tình hình phòng khám</small></span></div>
          </div>
          <div className="admin-auth-panel-footer"><span aria-hidden="true" />Một không gian làm việc an toàn cho đội ngũ y tế</div>
        </aside>
      </section>
    );
  }

  if (!dashboard) {
    if (loading || !adminChecked) {
      return <TrangDangTai label="Không gian quản trị" title="Đang xác minh quyền quản trị" message="MidHealth đang chuẩn bị không gian làm việc của bạn." />;
    }
    return (
      <section className="admin-login-page admin-access-page" aria-labelledby="admin-access-title">
        <div className="admin-login-card">
          <div className="admin-auth-brand"><BieuTuongLogo showMark /></div>
          <button type="button" className="admin-back-link" onClick={onBackHome}><AdminIcon name="arrowLeft" size={17} /><span>Quay về trang chủ</span></button>
          <span className="admin-access-mark"><AdminIcon name="info" size={22} /></span>
          <span className="admin-eyebrow">Không thể xác minh quyền truy cập</span>
          <h1 id="admin-access-title">Chưa thể mở trang quản trị</h1>
          <p>
            Tài khoản hiện tại là <strong>{currentAdminEmail}</strong>. Tài khoản cần có quyền quản trị và đang hoạt động để mở trang này.
          </p>
          {message ? <div className="admin-alert" role="alert"><AdminIcon name="info" size={18} /><span>{message}</span></div> : null}
          <div className="admin-access-actions">
            <button type="button" onClick={loadDashboard} disabled={loading}>{loading ? 'Đang kiểm tra...' : 'Kiểm tra lại'}</button>
            <button type="button" onClick={handleLogout}>Đăng xuất để đổi tài khoản</button>
          </div>
        </div>
      </section>
    );
  }

  const activePage = ADMIN_PAGES[activeTab] || ADMIN_PAGES.dashboard;
  const requestAdmin = (path, options) => adminRequest(path, backendToken, options);
  const overviewRevision = `${dashboardRevision}:${overviewRetry}`;
  const adminName = dashboard.admin?.fullName || currentAdminEmail || 'Admin';
  const linkedDoctorIds = new Set((dashboard.users || []).map(user => user.doctor_id).filter(Boolean));
  const unlinkedDoctors = dashboard.doctorAccountsAvailable
    ? (dashboard.doctors || []).filter(doctor => doctor.is_active && !linkedDoctorIds.has(doctor.id)).length
    : null;

  return (
    <section className={`admin-shell${sidebarCollapsed ? ' is-collapsed' : ''}${mobileSidebarOpen ? ' is-mobile-open' : ''}`}>
      {mobileSidebarOpen && <button className="admin-mobile-backdrop" type="button" aria-label="Đóng menu quản trị" onClick={() => setMobileSidebarOpen(false)} />}
      <aside className="admin-sidebar">
        <div className="admin-brand-row">
          <button className="admin-brand" type="button" onClick={() => { setActiveTab('dashboard'); setMobileSidebarOpen(false); }} aria-label="MidHealth Administration">
            <strong className="admin-wordmark"><MidHealthBrandMark />Mid<span>Health</span></strong>
            <span className="admin-brand-caption">ADMIN WORKSPACE</span>
          </button>
          <button className="admin-sidebar-collapse" type="button"
            aria-label={sidebarCollapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
            onClick={() => setSidebarCollapsed(value => !value)}>
            <AdminIcon name="menu" />
            <span className="admin-sidebar-collapse-hint" aria-hidden="true">{sidebarCollapsed ? 'Mở rộng' : 'Thu gọn'}</span>
          </button>
        </div>
        <nav className="admin-primary-nav" aria-label="Điều hướng quản trị">
          {ADMIN_NAV_GROUPS.map(group => <div className="admin-nav-group" key={group.label}>
            <span className="admin-nav-label">{group.label}</span>
            {group.items.map(([tab, label, icon]) => <button key={tab} className={activeTab === tab ? 'active' : ''} type="button" title={sidebarCollapsed ? label : undefined} aria-current={activeTab === tab ? 'page' : undefined} onClick={() => {
              if (tab === 'appointments' && activeTab !== tab) openAppointments();
              else {
                if (tab === 'clinic-catalog' && activeTab !== tab) setCatalogSearchSelection(null);
                if (tab === 'schedule' && activeTab !== tab) setScheduleDoctorId('');
                if (tab === 'users' && activeTab !== tab) setAccountSelection(null);
                if (tab === 'audit' && activeTab !== tab) setAuditAccount(null);
                setActiveTab(tab);
                setMobileSidebarOpen(false);
              }
            }}>
              <AdminIcon name={icon} /><span className="admin-nav-text">{label}</span>
              {tab === 'appointments' && Number(metrics.pendingAppointments) > 0 && <small>{formatNumber(metrics.pendingAppointments)}</small>}
            </button>)}
          </div>)}
        </nav>
        <div className="admin-sidebar-account">
          <span className="admin-avatar">{String(currentAdminEmail || 'A').slice(0, 1).toUpperCase()}</span>
          <div><span>Quản trị viên</span><strong>{currentAdminEmail}</strong></div>
        </div>
      </aside>

      <main className="admin-main">
        <header className={`admin-topbar${activeTab === 'dashboard' ? ' is-overview' : ''}`}>
          <div className="admin-topbar-heading">
            <button className="admin-mobile-menu" type="button" aria-label="Mở điều hướng quản trị" aria-expanded={mobileSidebarOpen} onClick={() => setMobileSidebarOpen(value => !value)}><AdminIcon name="menu" /></button>
            {activeTab === 'dashboard' ? <AdminOverviewSearch request={requestAdmin} onAppointments={openAppointments} onCatalog={selection => {
              setCatalogSearchSelection(selection);
              setActiveTab('clinic-catalog');
            }} /> : <div>
              <div className="admin-breadcrumb"><span>Trang quản trị</span><span aria-hidden="true">/</span><strong>{activePage.title}</strong></div>
            </div>}
          </div>
          {activeTab === 'dashboard' ? <div className="admin-overview-toolbar-actions">
            <button className="admin-button admin-overview-bell" type="button" onClick={() => openAppointments('pending')}
              aria-label={`Lịch chờ xác nhận: ${formatNumber(metrics.pendingAppointments)}`}>
              <AdminIcon name="bell" size={21} />{Number(metrics.pendingAppointments) > 0 && <span>{formatNumber(metrics.pendingAppointments)}</span>}
            </button>
            <button className="admin-button admin-overview-website" type="button" onClick={onBackHome} aria-label="Website phòng khám">
              <AdminIcon name="external" size={17} /><span>Website phòng khám</span>
            </button>
            <details className="admin-overview-account" onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
            }} onKeyDown={event => {
              if (event.key !== 'Escape') return;
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }}>
              <summary aria-label="Tài khoản quản trị">
                <AdminAvatar name={adminName} size="small" />
                <span><strong>{adminName}</strong><small>Quản trị viên</small></span><AdminIcon name="chevron" size={16} />
              </summary>
              <button className="admin-button" type="button" onClick={handleLogout}><AdminIcon name="logout" size={17} />Đăng xuất</button>
            </details>
          </div> : <div className="admin-topbar-actions">
            <button className="admin-quick-notice" type="button" onClick={() => openAppointments('pending')} title="Mở lịch chờ xác nhận"><AdminIcon name="bell" /><span>Lịch chờ</span>{Number(metrics.pendingAppointments) > 0 && <small>{formatNumber(metrics.pendingAppointments)}</small>}</button>
            <button type="button" onClick={onBackHome}><AdminIcon name="external" /><span>Xem website</span></button>
            <button type="button" onClick={loadDashboard} disabled={loading}><AdminIcon name="refresh" /><span>{loading ? 'Đang tải...' : 'Làm mới'}</span></button>
            <button className="admin-logout-button" type="button" onClick={handleLogout}><AdminIcon name="logout" /><span>Đăng xuất</span></button>
          </div>}
        </header>

        {message ? <div className="admin-alert">{message}</div> : null}

        {activeTab === 'dashboard' && <AdminOverview
          request={requestAdmin}
          revision={overviewRevision}
          metrics={metrics}
          unlinkedDoctors={unlinkedDoctors}
          hasDemoData={Number(dashboard.demoData?.appointments) > 0}
          period={overviewPeriod}
          onPeriodChange={setOverviewPeriod}
          onRefresh={refreshOverview}
          refreshing={loading}
          onOpenAppointments={openAppointments}
          onNavigate={navigateFromOverview}
          describeEvent={describeOverviewEvent}
        />}

        {activeTab === 'schedule' && <AdminSchedule request={requestAdmin} initialDoctorId={scheduleDoctorId} revision={dashboardRevision} onOpenAppointment={openAppointments} />}
        {activeTab === 'reports' && <ClinicReport request={requestAdmin} revision={dashboardRevision} />}
        {activeTab === 'clinic' && <ClinicSettings profile={dashboard.clinic} request={payload => adminRequest('/api/admin/clinic', backendToken, { method: 'PUT', body: JSON.stringify(payload) })} uploadImage={payload => adminRequest('/api/admin/clinic/catalog/image', backendToken, { method: 'POST', body: JSON.stringify(payload) })} onSaved={() => loadDashboard({ preserveOnError: true })} onCancel={() => setActiveTab('dashboard')} />}
        {activeTab === 'clinic-catalog' && <ClinicCatalog accounts={dashboard.users || []} doctorAccountsAvailable={dashboard.doctorAccountsAvailable} searchSelection={catalogSearchSelection} request={payload => adminRequest('/api/admin/clinic/catalog', backendToken, payload ? { method: 'POST', body: JSON.stringify(payload) } : {})} uploadImage={payload => adminRequest('/api/admin/clinic/catalog/image', backendToken, { method: 'POST', body: JSON.stringify(payload) })} onSaved={() => loadDashboard({ preserveOnError: true })} onManageAccount={openDoctorAccountManagement} onOpenSchedule={doctorId => { setScheduleDoctorId(doctorId); setActiveTab('schedule'); }} />}

        {activeTab === 'appointments' && <AdminAppointments
          request={(path, options) => adminRequest(path, backendToken, options)}
          metrics={metrics}
          doctors={dashboard.doctors || []}
          visitWorkflowAvailable={dashboard.visitWorkflowAvailable}
          onVisitAction={openVisitAction}
          onUpdateStatus={updateAppointment}
          onBookingCreated={() => loadDashboard({ preserveOnError: true })}
          filterRequest={appointmentFilterRequest}
          revision={dashboardRevision}
        />}

        {activeTab === 'users' && <AdminAccounts
          request={requestAdmin} accounts={dashboard.users || []} doctors={dashboard.doctors || []}
          adminId={dashboard.admin.id} doctorAccountsAvailable={dashboard.doctorAccountsAvailable}
          firebaseAdminConfigured={dashboard.firebaseAdminConfigured} selection={accountSelection} revision={dashboardRevision}
          onRefresh={() => loadDashboard({ preserveOnError: true })}
          onViewDoctor={doctor => {
            setCatalogSearchSelection({ type: 'doctor', id: doctor.id, label: doctor.full_name });
            setActiveTab('clinic-catalog');
          }}
          onViewAudit={account => { setAuditAccount(account); setActiveTab('audit'); }} />}
        {activeTab === 'audit' && <AdminAudit key={auditAccount?.id || 'all'} account={auditAccount} request={requestAdmin} revision={dashboardRevision} />}
      </main>
      {visitAction && (
        <div className="app-confirm-backdrop">
          <form className="app-confirm-modal admin-visit-form" role="dialog" aria-modal="true" onSubmit={submitVisitAction}>
            <header><h2>{visitAction.action === 'check-in' ? 'Đối chiếu bệnh nhân' : visitAction.action === 'reschedule' ? 'Chuyển lịch khám' : visitAction.action === 'delay' ? 'Thông báo bác sĩ trễ' : 'Thông báo bác sĩ vắng'}</h2></header>
            <section>
              <p>Mã phiếu: {visitAction.appointment.queue_tickets?.[0]?.appointment_code || '—'} · {visitAction.appointment.patient_name}</p>
              {visitAction.action === 'check-in' && <>
                <p>Đối chiếu họ tên và số điện thoại đăng ký của người bệnh. Check-in chỉ hoàn tất sau khi đối soát và thu đủ toàn bộ phí khám tại quầy.</p>
                {visitPaymentLoading && <p role="status">Đang đối chiếu các khoản thanh toán…</p>}
                {visitPaymentSummary && <div className="admin-counter-payment-summary">
                  <div><span>Phí khám</span><strong>{formatMoney(visitAction.appointment.final_amount)}</strong></div>
                  <div><span>Đã ghi nhận</span><strong>{formatMoney(visitPaymentSummary.amount_paid)}</strong></div>
                  <div><span>Còn phải thu</span><strong>{formatMoney(visitPaymentSummary.amount_due)}</strong></div>
                </div>}
                {['pending', 'refunded'].includes(visitAction.appointment.payment_status) && <p role="alert">Giao dịch đang chờ hoặc đã hoàn tiền. Hãy đối soát trước khi thu thêm tại quầy.</p>}
                {visitAction.appointment.appointment_date !== clinicToday() && <p role="alert">Chỉ tiếp nhận vào đúng ngày khám đã hẹn.</p>}
                {visitAction.appointment.clinician_absent && <p role="alert">Bác sĩ đang được ghi nhận vắng mặt; chưa thể check-in.</p>}
                <label>Họ tên do bệnh nhân cung cấp<input required minLength="2" maxLength="160" autoComplete="off" value={visitForm.patientName || ''} onChange={e => setVisitForm({ ...visitForm, patientName: e.target.value })} /></label>
                <label>Số điện thoại đã đăng ký<input required type="tel" inputMode="tel" maxLength="20" autoComplete="off" placeholder="Ví dụ: 0901234567" value={visitForm.phone || ''} onChange={e => setVisitForm({ ...visitForm, phone: e.target.value })} /></label>
                <label className="admin-counter-payment-confirm"><input type="checkbox" checked={visitForm.confirmFullPayment === true} onChange={e => setVisitForm({ ...visitForm, confirmFullPayment: e.target.checked })} />
                  <span>{Number(visitPaymentSummary?.amount_due || 0) > 0
                    ? `Tôi xác nhận đã thu đủ ${formatMoney(visitPaymentSummary.amount_due)} còn lại tại quầy.`
                    : 'Tôi đã đối chiếu hồ sơ và xác nhận người bệnh đã thanh toán đủ phí khám.'}</span>
                </label>
              </>}
              {visitAction.action === 'delay' && <><label>Số phút trễ dự kiến<input type="number" min="1" max="240" required value={visitForm.minutes || ''} onChange={e => setVisitForm({ ...visitForm, minutes: Number(e.target.value) })} /></label><label>Lý do bác sĩ trễ<textarea required minLength={5} maxLength={500} value={visitForm.reason || ''} onChange={e => setVisitForm({ ...visitForm, reason: e.target.value })} placeholder="Ghi rõ nguyên nhân và hướng dẫn người bệnh." /></label></>}
              {visitAction.action === 'absent' && <><p>Hệ thống sẽ lưu ngoại lệ, gửi thông báo trong MidHealth và giữ lịch để phòng khám liên hệ đổi lịch hoặc hủy theo chính sách thanh toán.</p><label>Lý do bác sĩ vắng<textarea required minLength={5} maxLength={500} value={visitForm.reason || ''} onChange={e => setVisitForm({ ...visitForm, reason: e.target.value })} placeholder="Ghi rõ lý do và kế hoạch liên hệ người bệnh." /></label></>}
              {visitAction.action === 'reschedule' && <>
                <p>Chỉ chuyển sang bác sĩ cùng chuyên khoa và giờ còn chỗ. Hãy xác nhận giờ mới với bệnh nhân trước khi lưu. Mã phiếu và khoản đã thanh toán được giữ nguyên.</p>
                <label>Bác sĩ thay thế<select required value={visitForm.doctorId || ''} onChange={e => { const doctorId = e.target.value; setVisitForm({ ...visitForm, doctorId, slotId: '' }); loadRescheduleSlots(doctorId, visitForm.fromDate); }}><option value="">Chọn bác sĩ</option>{rescheduleDoctors.map(doctor => <option key={doctor.id} value={doctor.id}>{doctor.name}</option>)}</select></label>
                {!rescheduleLoading && !rescheduleDoctors.length && <p>Chưa có bác sĩ cùng chuyên khoa đang nhận lịch. Vui lòng liên hệ bệnh nhân để thống nhất phương án khác.</p>}
                <label>Tìm lịch từ ngày<input type="date" min={clinicToday()} value={visitForm.fromDate || ''} onChange={e => { const fromDate = e.target.value; setVisitForm({ ...visitForm, fromDate, slotId: '' }); loadRescheduleSlots(visitForm.doctorId, fromDate); }} /></label>
                <label>Khung giờ mới<select required value={visitForm.slotId || ''} onChange={e => setVisitForm({ ...visitForm, slotId: e.target.value })}><option value="">{rescheduleLoading ? 'Đang tải...' : 'Chọn khung giờ'}</option>{rescheduleSlots.filter(slot => slot.id !== visitAction.appointment.appointment_slot_id).map(slot => <option key={slot.id} value={slot.id}>{slot.date} · {slot.label} · còn {slot.capacity - slot.bookedCount} chỗ</option>)}</select></label>
                {!rescheduleLoading && visitForm.doctorId && !rescheduleSlots.length && <p>Không có khung giờ còn chỗ trong 14 ngày. Thử ngày khác hoặc liên hệ bệnh nhân để hủy.</p>}
              </>}
              {message && <p role="alert">{message}</p>}
            </section>
            <footer><button type="button" onClick={() => { rescheduleRequestVersion.current++; visitPaymentRequestVersion.current++; setVisitAction(null); setVisitPaymentSummary(null); setVisitPaymentLoading(false); setMessage(''); setRescheduleLoading(false); }}>Đóng</button><button className="confirm" disabled={actionId === visitAction.id || rescheduleLoading || visitCheckInBlocked} type="submit">{actionId === visitAction.id ? 'Đang lưu...' : visitAction.action === 'check-in' ? visitAction.appointment.checked_in_at ? 'Xác nhận thu đủ phí' : 'Thu đủ phí và check-in' : 'Xác nhận'}</button></footer>
          </form>
        </div>
      )}
    </section>
  );
}
