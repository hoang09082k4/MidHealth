import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  setPersistence,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  updateProfile,
} from 'firebase/auth';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { saveRegistrationProfile } from '../../lib/appointments';
import {
  firebaseAuth,
  getGoogleRedirectResult,
  signInWithGooglePopup,
  signInWithGoogleRedirect,
} from '../../lib/firebase';
import { apiBaseUrl } from '../../lib/api_base';
import { useReferenceData } from '../../lib/reference_data';
import { MidHealthIcon } from '../dung_chung/midhealth_icon';

const patientBenefits = [
  ['calendar', 'Đặt lịch nhanh chóng', 'Tìm bác sĩ, chọn thời gian và đặt khám trong vài bước.'],
  ['clipboard', 'Quản lý hồ sơ sức khỏe', 'Lưu và tra cứu hồ sơ của người khám trong tài khoản.'],
  ['file', 'Xem kết quả trực tuyến', 'Theo dõi phiếu khám và kết quả đã được phòng khám cập nhật.'],
];

function AuthVisual() {
  return (
    <div className="auth-visual">
      <div className="auth-caption">
        <h1>Đặt khám <strong>DỄ DÀNG HƠN</strong> tại <b>MidHealth</b></h1>
        <p>Quản lý lịch hẹn, hồ sơ và theo dõi kết quả khám ngay trong tài khoản.</p>
        <ul className="auth-benefits">
          {patientBenefits.map(([icon, title, description]) => (
            <li key={icon}>
              <span className="auth-benefit-icon"><MidHealthIcon name={icon} size={24} /></span>
              <div><strong>{title}</strong><p>{description}</p></div>
            </li>
          ))}
        </ul>
      </div>
      <div className="auth-orbit">
        <div className="auth-bubble bubble-chat" aria-hidden="true"><MidHealthIcon name="user" size={26} /></div>
        <div className="auth-bubble bubble-video" aria-hidden="true"><MidHealthIcon name="medical" size={26} /></div>
        <div className="auth-bubble bubble-heart" aria-hidden="true"><MidHealthIcon name="heart" size={26} /></div>
        <div className="auth-bubble bubble-phone" aria-hidden="true"><MidHealthIcon name="calendar" size={24} /></div>
        <img className="auth-illustration" src="/image_chung/midhealth-health-record.webp" alt="" />
      </div>
    </div>
  );
}

const GOOGLE_AUTH_MODE_KEY = 'midhealth_google_auth_mode';
const initialProfile = {
  fullName: '',
  phone: '',
  dateOfBirth: '',
  citizenId: '',
  gender: 'male',
  email: '',
  ethnicity: 'Kinh',
  healthInsuranceNumber: '',
  province: '',
  district: '',
  ward: '',
  address: '',
  referralCode: '',
  occupation: '',
};

function email_hop_le(value = '') {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function thong_bao_email(value = '') {
  const email = value.trim();
  if (!email) return 'Vui lòng nhập email.';
  if (!email.includes('@')) return 'Email cần có ký tự @. Ví dụ: ten@gmail.com.';
  if (!email_hop_le(email)) return 'Email chưa đúng định dạng. Ví dụ: ten@gmail.com.';
  return '';
}

function chuan_hoa_so_dien_thoai(value = '') {
  return String(value || '').replace(/\D/g, '').slice(0, 10);
}

function thong_bao_so_dien_thoai(value = '') {
  const phone = chuan_hoa_so_dien_thoai(value);
  if (!phone) return 'Vui lòng nhập số điện thoại.';
  if (!/^0(3|5|7|8|9)\d{8}$/.test(phone)) return 'Xin vui lòng nhập đúng số điện thoại!';
  return '';
}

function thong_bao_mat_khau(value = '') {
  if (!value) return 'Vui lòng nhập mật khẩu.';
  if (value.length < 6) return 'Mật khẩu cần tối thiểu 6 ký tự.';
  return '';
}

async function goi_api(path, payload) {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    if (path === '/api/auth/login' && /INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND|USER_NOT_FOUND/i.test(`${data.code || ''} ${data.message || ''}`)) {
      throw new Error('Email hoặc mật khẩu không đúng. Vui lòng thử lại.');
    }
    throw new Error(data.message || 'Không thể xử lý yêu cầu.');
  }

  return data.data;
}

async function xac_minh_cong_benh_nhan(user, { allowIncomplete = false } = {}) {
  const token = await user.getIdToken(true);
  const query = allowIncomplete ? '?portal=patient&allowIncomplete=1&optional=1' : '?portal=patient&optional=1';
  const response = await fetch(`${apiBaseUrl}/api/auth/me${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await response.json().catch(() => ({}));
  if (data.data?.allowed === false) throw new Error(data.message || data.data.reason || 'PORTAL_ACCESS_DENIED');
  if (!response.ok) throw new Error(data.message || 'Tài khoản không thuộc cổng bệnh nhân.');
  return data.data;
}

function la_loi_ho_so_chua_hoan_tat(error) {
  const value = `${error?.code || ''} ${error?.message || ''}`;
  return value.includes('PATIENT_PROFILE_INCOMPLETE') || value.includes('chưa hoàn tất hồ sơ');
}

function cho_nguoi_dung_firebase_hien_tai(timeoutMs = 2500) {
  if (firebaseAuth.currentUser) return Promise.resolve(firebaseAuth.currentUser);

  return new Promise((resolve) => {
    let settled = false;
    let unsubscribe = () => {};
    const finish = (user) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timerId);
      unsubscribe();
      resolve(user || firebaseAuth.currentUser || null);
    };
    const timerId = window.setTimeout(() => finish(firebaseAuth.currentUser), timeoutMs);
    unsubscribe = onAuthStateChanged(firebaseAuth, finish, () => finish(null));
  });
}

function lay_thong_bao_loi(error) {
  const code = error?.code || '';
  if (code.includes('auth/operation-not-allowed')) return 'Firebase chưa bật phương thức đăng nhập Email/Password.';
  if (code.includes('auth/network-request-failed')) return 'Không kết nối được Firebase. Vui lòng kiểm tra mạng hoặc cấu hình Firebase.';

  if (['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].some((item) => code.includes(item))) {
    return 'Email hoặc mật khẩu không đúng. Vui lòng thử lại.';
  }
  if (/INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND|USER_NOT_FOUND/i.test(error?.message || '')) {
    return 'Email hoặc mật khẩu không đúng. Vui lòng thử lại.';
  }
  if (code.includes('auth/email-already-in-use')) return 'Email này đã được đăng ký.';
  if (code.includes('auth/weak-password')) return 'Mật khẩu cần tối thiểu 6 ký tự.';
  if (code.includes('auth/invalid-email')) return 'Email không hợp lệ.';
  if (code.includes('auth/missing-password')) return 'Vui lòng nhập mật khẩu.';
  if (code.includes('auth/popup-closed-by-user')) return 'Bạn đã đóng cửa sổ đăng nhập Google.';
  if (code.includes('auth/unauthorized-domain')) {
    return 'Tên miền hiện tại chưa được thêm vào Firebase Authentication. Hãy thêm localhost hoặc domain đang chạy web trong Authorized domains.';
  }
  if (code.includes('auth/account-exists-with-different-credential')) {
    return 'Email này đã tồn tại với phương thức đăng nhập khác.';
  }
  if (code.includes('auth/too-many-requests')) {
    return 'Bạn thao tác quá nhiều lần. Vui lòng thử lại sau.';
  }

  return error?.message || 'Có lỗi xảy ra. Vui lòng thử lại.';
}

function CacBuocDangKy({ step }) {
  const steps = ['1. Xác thực', '2. Mật khẩu', '3. Hồ sơ khám điện tử'];

  return (
    <div className="signup-steps">
      {steps.map((label, index) => (
        <div className={step === index + 1 ? 'active' : ''} key={label}>
          {label}
        </div>
      ))}
    </div>
  );
}

function DangNhapDangKy({ initialMode = 'signin', onBack, onAuthSuccess }) {
  const emailId = useId();
  const passwordId = useId();
  const otpInputRefs = useRef([]);
  const googleRedirectHandledRef = useRef(false);
  const submitInFlightRef = useRef(false);
  const [mode, setMode] = useState('signin');
  const [signupStep, setSignupStep] = useState(1);
  const [otpSent, setOtpSent] = useState(false);
  const [otpToken, setOtpToken] = useState('');
  const [resendAvailableAt, setResendAvailableAt] = useState(0);
  const [resendSeconds, setResendSeconds] = useState(0);
  const [googleSignupUser, setGoogleSignupUser] = useState(null);
  const [signupAuthUser, setSignupAuthUser] = useState(null);
  const [form, setForm] = useState({
    email: '',
    phone: '',
    password: '',
    remember: false,
    otp: '',
    profile: initialProfile,
  });
  const [message, setMessage] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [isLoading, setIsLoading] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const loginPersistence = form.remember ? browserLocalPersistence : browserSessionPersistence;
  useEffect(() => {
    if (!resendAvailableAt) {
      setResendSeconds(0);
      return undefined;
    }
    const updateCountdown = () => setResendSeconds(Math.max(0, Math.ceil((resendAvailableAt - Date.now()) / 1000)));
    updateCountdown();
    const timer = window.setInterval(updateCountdown, 1000);
    return () => window.clearInterval(timer);
  }, [resendAvailableAt]);
  const { addressData, ethnicGroups, occupations } = useReferenceData();
  const selectedProvince = useMemo(
    () => addressData.find((item) => item.name === form.profile.province || item.aliases?.includes(form.profile.province)),
    [addressData, form.profile.province],
  );

  useEffect(() => {
    setForm({
      email: '',
      phone: '',
      password: '',
      remember: false,
      otp: '',
      profile: initialProfile,
    });
  }, []);

  useEffect(() => {
    setPasswordVisible(false);
    if (initialMode === 'complete-profile') {
      const currentUser = firebaseAuth.currentUser;
      setMode('signup');
      setSignupStep(3);
      setSignupAuthUser(currentUser);
      setGoogleSignupUser(null);
      setForm((current) => ({
        ...current,
        email: currentUser?.email || current.email,
        profile: {
          ...current.profile,
          fullName: current.profile.fullName || currentUser?.displayName || '',
          email: currentUser?.email || current.profile.email,
        },
      }));
      setMessage('Tài khoản đã được tạo. Vui lòng hoàn tất lưu hồ sơ đăng ký.');
      return;
    }
    if (initialMode === 'signup-entry') {
      mo_form_dang_ky();
      return;
    }

    setMode('signin');
    setSignupStep(1);
    setOtpSent(false);
    setOtpToken('');
    setGoogleSignupUser(null);
    setSignupAuthUser(null);
    setMessage('');
  }, [initialMode]);

  useEffect(() => {
    if (googleRedirectHandledRef.current) return;
    googleRedirectHandledRef.current = true;

    let isMounted = true;

    const xu_ly_ket_qua_redirect = async () => {
      try {
        const redirectMode = sessionStorage.getItem(GOOGLE_AUTH_MODE_KEY) || '';
        const credential = await getGoogleRedirectResult();
        const fallbackUser = !credential && redirectMode ? await cho_nguoi_dung_firebase_hien_tai() : null;
        if ((!credential && !fallbackUser) || !isMounted) return;

        sessionStorage.removeItem(GOOGLE_AUTH_MODE_KEY);
        setMessage('');
        setIsLoading(true);
        await xu_ly_google_credential(credential || { user: fallbackUser }, redirectMode || 'signin');
      } catch (error) {
        if (isMounted) setMessage(lay_thong_bao_loi(error));
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };

    xu_ly_ket_qua_redirect();

    return () => {
      isMounted = false;
    };
  }, []);

  const cap_nhat_form = (field, value) => {
    const nextValue = field === 'phone' ? chuan_hoa_so_dien_thoai(value) : value;
    setForm((current) => ({
      ...current,
      [field]: nextValue,
      profile: field === 'email' ? { ...current.profile, email: nextValue } : current.profile,
    }));

    if (field === 'email') {
      setOtpSent(false);
      setOtpToken('');
      setResendAvailableAt(0);
      setGoogleSignupUser(null);
      setSignupAuthUser(null);
      setSignupStep(1);
    }
    setFieldErrors((current) => ({
      ...current,
      [field]: field === 'email' && nextValue ? thong_bao_email(nextValue)
        : field === 'phone' && value && nextValue !== value ? 'Xin vui lòng nhập đúng số điện thoại!'
          : field === 'phone' && nextValue ? thong_bao_so_dien_thoai(nextValue)
            : '',
    }));
  };

  const cap_nhat_ho_so = (field, value) => {
    const nextValue = field === 'phone' ? chuan_hoa_so_dien_thoai(value) : value;
    setForm((current) => ({
      ...current,
      profile: {
        ...current.profile,
        [field]: nextValue,
        ...(field === 'province' ? { district: '', ward: '' } : {}),
        ...(field === 'district' ? { ward: '' } : {}),
      },
    }));
    const phoneError = field === 'phone' && value && nextValue !== value
      ? 'Xin vui lòng nhập đúng số điện thoại!'
      : field === 'phone' && nextValue ? thong_bao_so_dien_thoai(nextValue) : '';
    setFieldErrors((current) => ({
      ...current,
      [`profile.${field}`]: phoneError,
    }));
  };

  const mo_form_dang_ky = () => {
    setPasswordVisible(false);
    setMode('signup-entry');
    setSignupStep(1);
    setOtpSent(false);
    setOtpToken('');
    setResendAvailableAt(0);
    setGoogleSignupUser(null);
    setSignupAuthUser(null);
    setMessage('');
    setForm((current) => ({ ...current, otp: '' }));
  };

  const gui_otp_dang_ky = async () => {
    const emailMessage = thong_bao_email(form.email);
    if (emailMessage) {
      setFieldErrors((current) => ({ ...current, email: emailMessage }));
      throw new Error(emailMessage);
    }

    await goi_api('/api/auth/otp/send', { email: form.email.trim() });
    setMode('signup');
    setSignupStep(1);
    setOtpSent(true);
    setResendAvailableAt(Date.now() + 60000);
    setOtpToken('');
    setForm((current) => ({ ...current, otp: '' }));
    setMessage('Đã gửi mã OTP đến Gmail. Vui lòng nhập mã để tiếp tục.');
  };

  const bat_dau_dang_ky = async () => {
    setMessage('');
    setIsLoading(true);

    try {
      await gui_otp_dang_ky();
    } catch (error) {
      setMessage(lay_thong_bao_loi(error));
      if (!form.email.trim()) {
        mo_form_dang_ky();
      }
    } finally {
      setIsLoading(false);
    }
  };

  const xac_thuc_otp = async () => {
    const verifiedOtp = await goi_api('/api/auth/otp/verify', {
      email: form.email.trim(),
      otp: form.otp.trim(),
    });
    setOtpToken(verifiedOtp.token);
    setSignupStep(2);
    setMessage('');
  };

  const hoan_tat_ho_so_google = async () => {
    const errors = validateSignupProfile();
    if (Object.keys(errors).length) {
      setFieldErrors((current) => ({ ...current, ...errors }));
      throw new Error('Vui lòng kiểm tra lại các ô thông tin màu đỏ.');
    }

    const profile = {
      ...form.profile,
      email: googleSignupUser.email || form.email.trim(),
      fullName: form.profile.fullName || googleSignupUser.displayName || '',
    };

    await updatePassword(googleSignupUser, form.password);
    await xac_minh_cong_benh_nhan(googleSignupUser, { allowIncomplete: true });
    await saveRegistrationProfile(googleSignupUser, profile);
    await xac_minh_cong_benh_nhan(googleSignupUser);
    return googleSignupUser;
  };

  const tao_mat_khau_google = async () => {
    setSignupStep(3);
    setMessage('');
  };

  const tao_tai_khoan_email = async () => {
    if (!otpToken) {
      throw new Error('Vui long xac minh OTP email truoc khi dang ky.');
    }

    setSignupStep(3);
    setMessage('');
  };

  const hoan_tat_ho_so_email = async () => {
    const errors = validateSignupProfile();
    if (Object.keys(errors).length) {
      setFieldErrors((current) => ({ ...current, ...errors }));
      throw new Error('Vui lòng kiểm tra lại các ô thông tin màu đỏ.');
    }

    let authUser = signupAuthUser;
    if (!authUser) {
      try {
        const credential = await createUserWithEmailAndPassword(
          firebaseAuth,
          form.email.trim(),
          form.password,
        );
        authUser = credential.user;
      } catch (error) {
        if (!error?.code?.includes('auth/email-already-in-use')) {
          throw error;
        }

        const credential = await signInWithEmailAndPassword(
          firebaseAuth,
          form.email.trim(),
          form.password,
        );
        authUser = credential.user;
      }
      setSignupAuthUser(authUser);
    }

    if (form.profile.fullName && authUser.displayName !== form.profile.fullName) {
      await updateProfile(authUser, { displayName: form.profile.fullName });
    }
    await xac_minh_cong_benh_nhan(authUser, { allowIncomplete: true });
    await saveRegistrationProfile(authUser, {
      ...form.profile,
      email: form.email.trim(),
      fullName: form.profile.fullName,
    }, otpToken);
    await xac_minh_cong_benh_nhan(authUser);
    return authUser;
  };

  const xu_ly_google_credential = async (credential, authMode = mode) => {
    if (!credential?.user) {
      throw new Error('Khong nhan duoc thong tin dang nhap Google. Vui long thu lai.');
    }

    const chuyen_sang_hoan_tat_ho_so_google = (googleUser, nextMessage) => {
      setGoogleSignupUser(googleUser);
      setSignupAuthUser(null);
      setMode('signup');
      setSignupStep(1);
      setOtpSent(false);
      setOtpToken('');
      setForm((current) => ({
        ...current,
        email: googleUser.email || '',
        otp: '',
        password: '',
        profile: {
          ...current.profile,
          email: googleUser.email || '',
          fullName: current.profile.fullName || googleUser.displayName || '',
        },
      }));
      setMessage(nextMessage);
    };

    if (authMode === 'signup-entry') {
      chuyen_sang_hoan_tat_ho_so_google(
        credential.user,
        'Google đã xác thực email. Bấm tiếp tục để tạo mật khẩu.',
      );
      return;
    }

    const idToken = await credential.user.getIdToken();
    const account = await goi_api('/api/auth/google', { idToken, portal: 'account' });
    const role = account?.appUser?.role;
    if (role === 'patient') {
      try {
        await xac_minh_cong_benh_nhan(credential.user);
      } catch (error) {
        if (la_loi_ho_so_chua_hoan_tat(error)) {
          chuyen_sang_hoan_tat_ho_so_google(
            credential.user,
            'Tài khoản Google đã đăng nhập. Vui lòng hoàn tất hồ sơ để sử dụng MidHealth.',
          );
          return;
        }
        throw error;
      }
    }
    onAuthSuccess(credential.user, role);
  };

  const dang_nhap_google = async () => {
    setMessage('');
    setIsLoading(true);

    try {
      sessionStorage.removeItem(GOOGLE_AUTH_MODE_KEY);
      if (mode === 'signin') await setPersistence(firebaseAuth, loginPersistence);
      const credential = await signInWithGooglePopup();
      await xu_ly_google_credential(credential, mode);
    } catch (error) {
      const code = error?.code || '';
      const shouldUseRedirect = [
        'auth/popup-blocked',
        'auth/cancelled-popup-request',
      ].some((item) => code.includes(item));

      if (shouldUseRedirect) {
        sessionStorage.setItem(GOOGLE_AUTH_MODE_KEY, mode);
        await signInWithGoogleRedirect();
        return;
      }

      setMessage(lay_thong_bao_loi(error));
    } finally {
      setIsLoading(false);
    }
  };

  const dang_nhap_email = async () => {
    const errors = validateLoginForm();
    if (Object.keys(errors).length) {
      setFieldErrors((current) => ({ ...current, ...errors }));
      throw new Error('Vui lòng kiểm tra lại email và mật khẩu.');
    }

    const account = await goi_api('/api/auth/login', {
      email: form.email.trim(),
      password: form.password,
      portal: 'account',
    });
    await setPersistence(firebaseAuth, loginPersistence);
    const credential = await signInWithEmailAndPassword(firebaseAuth, form.email.trim(), form.password);
    return { user: credential.user, role: account?.appUser?.role };
  };

  const handleOtpChange = (index, value) => {
    const digit = value.replace(/\D/g, '').slice(-1);
    const digits = form.otp.padEnd(6, ' ').split('');
    digits[index] = digit || ' ';
    const nextOtp = digits.join('').replace(/\s/g, '');
    setForm((current) => ({ ...current, otp: nextOtp }));

    if (digit && index < 5) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (submitInFlightRef.current) return;
    submitInFlightRef.current = true;
    setMessage('');
    setIsLoading(true);

    try {
      if (mode === 'signin') {
        setPasswordVisible(false);
        const { user: authUser, role } = await dang_nhap_email();
        try {
          if (role === 'patient') await xac_minh_cong_benh_nhan(authUser);
        } catch (error) {
          if (la_loi_ho_so_chua_hoan_tat(error)) {
            setSignupAuthUser(authUser);
            setGoogleSignupUser(null);
            setMode('signup');
            setSignupStep(3);
            setForm((current) => ({
              ...current,
              email: authUser.email || current.email,
              profile: {
                ...current.profile,
                email: authUser.email || current.profile.email,
                fullName: current.profile.fullName || authUser.displayName || '',
              },
            }));
            setMessage('Tài khoản đã đăng nhập. Vui lòng hoàn tất hồ sơ để sử dụng MidHealth.');
            return;
          }
          await signOut(firebaseAuth);
          throw error;
        }
        onAuthSuccess(authUser, role);
        return;
      }

      if (googleSignupUser && signupStep === 1) {
        setSignupStep(2);
        setMessage('');
        return;
      }

      if (signupStep === 1 && !otpSent) {
        await gui_otp_dang_ky();
        return;
      }

      if (signupStep === 1) {
        await xac_thuc_otp();
        return;
      }

      if (signupStep === 2) {
        if (googleSignupUser) {
          await tao_mat_khau_google();
          return;
        }

        await tao_tai_khoan_email();
        return;
      }

      const authUser = googleSignupUser
        ? await hoan_tat_ho_so_google()
        : await hoan_tat_ho_so_email();
      onAuthSuccess(authUser);
    } catch (error) {
      setMessage(lay_thong_bao_loi(error));
    } finally {
      submitInFlightRef.current = false;
      setIsLoading(false);
    }
  };

  const handleResetPassword = async () => {
    setMessage('');

    const emailMessage = thong_bao_email(form.email);
    if (emailMessage) {
      setFieldErrors((current) => ({ ...current, email: emailMessage }));
      setMessage(emailMessage);
      return;
    }

    try {
      await goi_api('/api/auth/password-reset', { email: form.email.trim() });
      setMessage('Đã gửi email đặt lại mật khẩu tới địa chỉ email của bạn.');
    } catch (error) {
      setMessage(lay_thong_bao_loi(error));
    }
  };

  const validateLoginForm = () => {
    const errors = {};
    const emailMessage = thong_bao_email(form.email);
    if (emailMessage) errors.email = emailMessage;
    if (!form.password) errors.password = 'Vui lòng nhập mật khẩu.';
    return errors;
  };

  const validateSignupProfile = () => {
    const errors = {};
    if (!form.profile.fullName.trim()) errors['profile.fullName'] = 'Vui lòng nhập họ và tên.';
    const phoneMessage = thong_bao_so_dien_thoai(form.profile.phone);
    if (phoneMessage) errors['profile.phone'] = phoneMessage;
    if (!form.profile.dateOfBirth.trim()) errors['profile.dateOfBirth'] = 'Vui lòng chọn ngày sinh.';
    if (!form.profile.province.trim()) errors['profile.province'] = 'Vui lòng chọn tỉnh/thành phố.';
    if (!form.profile.address.trim()) errors['profile.address'] = 'Vui lòng nhập địa chỉ cụ thể.';
    return errors;
  };

  const canSubmitSignupEmail = !isLoading && !thong_bao_email(form.email);
  const canSubmitSignupPassword = !isLoading && !thong_bao_mat_khau(form.password);
  const canFinishProfile = !isLoading && !Object.keys(validateSignupProfile()).length;

  const renderSignupStep = () => (
    <section className="signup-wizard-page">
      <form className="signup-wizard-card" onSubmit={handleSubmit} noValidate>
        <CacBuocDangKy step={signupStep} />

        {signupStep === 1 && (
          <div className="signup-step-content signup-otp-step">
            {googleSignupUser ? (
              <>
                <p>Google đã xác thực email {form.email}. Bấm tiếp tục để tạo mật khẩu cho tài khoản MidHealth.</p>
              </>
            ) : !otpSent ? (
              <>
                <p>Nhập Gmail để MidHealth gửi mã OTP xác thực tài khoản.</p>
                <input
                  className={fieldErrors.email ? 'signup-single-input has-error' : 'signup-single-input'}
                  type="text"
                  inputMode="email"
                  value={form.email}
                  onChange={(event) => cap_nhat_form('email', event.target.value)}
                  placeholder="Địa chỉ Gmail của bạn"
                />
                {fieldErrors.email && <small className="field-error">{fieldErrors.email}</small>}
              </>
            ) : (
              <>
                <p>Nhập mã OTP vừa được gửi đến Gmail {form.email}</p>
                <div className="otp-boxes">
                  {Array.from({ length: 6 }).map((_, index) => (
                    <input
                      key={index}
                      ref={(element) => { otpInputRefs.current[index] = element; }}
                      value={form.otp[index] || ''}
                      onChange={(event) => handleOtpChange(index, event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Backspace' && !form.otp[index] && index > 0) {
                          otpInputRefs.current[index - 1]?.focus();
                        }
                      }}
                      inputMode="numeric"
                      maxLength={1}
                    />
                  ))}
                </div>
              </>
            )}
            {message && <div className="auth-message">{message}</div>}
            <button type="submit" disabled={googleSignupUser ? isLoading : otpSent ? isLoading || form.otp.length < 6 : !canSubmitSignupEmail}>
              {isLoading ? 'Đang xử lý...' : googleSignupUser || otpSent ? 'Tiếp tục' : 'Gửi OTP'}
            </button>
            {!googleSignupUser && otpSent && (
              <div className="resend-otp">
                Không nhận được mã OTP?
                <button type="button" onClick={bat_dau_dang_ky} disabled={isLoading || resendSeconds > 0}>{resendSeconds > 0 ? `Gửi lại mã sau ${resendSeconds} giây` : 'Thử lại'}</button>
              </div>
            )}
          </div>
        )}

        {signupStep === 2 && (
          <div className="signup-step-content signup-password-step">
            <p>Nhập mật khẩu gồm tối thiểu 6 ký tự để bảo vệ hồ sơ khám điện tử của bạn và đăng nhập những lần sau.</p>
            <label>
              Mật khẩu
                <input
                  type="password"
                  className={fieldErrors.password ? 'has-error' : ''}
                  value={form.password}
                  onChange={(event) => {
                    cap_nhat_form('password', event.target.value);
                    setFieldErrors((current) => ({ ...current, password: event.target.value ? thong_bao_mat_khau(event.target.value) : '' }));
                  }}
                  placeholder="Tạo mật khẩu cho tài khoản"
                  minLength={6}
                />
                {fieldErrors.password && <small className="field-error">{fieldErrors.password}</small>}
            </label>
            {message && <div className="auth-message">{message}</div>}
            <button type="submit" disabled={!canSubmitSignupPassword}>
              {isLoading ? 'Đang xử lý...' : 'Tạo mật khẩu'}
            </button>
          </div>
        )}

        {signupStep === 3 && (
          <div className="signup-profile-step">
            <p>Tạo hồ sơ khám điện tử đầy đủ thông tin sẽ hỗ trợ việc khám chữa bệnh của bạn tốt hơn.</p>
            <div className="profile-form-grid">
              <div>
                <h3>Thông tin hồ sơ khám điện tử</h3>
                <label className={fieldErrors['profile.fullName'] ? 'has-field-error' : ''}>Họ và tên <span>*</span><input value={form.profile.fullName} onChange={(event) => cap_nhat_ho_so('fullName', event.target.value)} placeholder="Họ và tên" />{fieldErrors['profile.fullName'] && <small className="field-error">{fieldErrors['profile.fullName']}</small>}</label>
                <label className={fieldErrors['profile.phone'] ? 'has-field-error' : ''}>Số điện thoại <span>*</span><input inputMode="tel" value={form.profile.phone} onChange={(event) => cap_nhat_ho_so('phone', event.target.value)} placeholder="Số điện thoại" />{fieldErrors['profile.phone'] && <small className="field-error">{fieldErrors['profile.phone']}</small>}</label>
                <label className={fieldErrors['profile.dateOfBirth'] ? 'has-field-error' : ''}>Ngày sinh <span>*</span><input type="date" value={form.profile.dateOfBirth} onChange={(event) => cap_nhat_ho_so('dateOfBirth', event.target.value)} />{fieldErrors['profile.dateOfBirth'] && <small className="field-error">{fieldErrors['profile.dateOfBirth']}</small>}</label>
                <label>Số CMND/CCCD<input value={form.profile.citizenId} onChange={(event) => cap_nhat_ho_so('citizenId', event.target.value)} placeholder="Số CMND/CCCD" /></label>
                <div className={`gender-field ${''}`}>
                  <span>Giới tính</span>
                  <button className={form.profile.gender === 'male' ? 'active' : ''} type="button" onClick={() => cap_nhat_ho_so('gender', 'male')}>Nam</button>
                  <button className={form.profile.gender === 'female' ? 'active' : ''} type="button" onClick={() => cap_nhat_ho_so('gender', 'female')}>Nữ</button>
                </div>
                <label>Địa chỉ email của bạn<input type="text" value={form.email} disabled /></label>
                <label>Dân tộc<select value={form.profile.ethnicity} onChange={(event) => cap_nhat_ho_so('ethnicity', event.target.value)}>{ethnicGroups.map((item) => <option key={item}>{item}</option>)}</select></label>
              </div>
              <div>
                <h3>Thông tin bổ sung</h3>
                <label>Mã thẻ Bảo hiểm y tế<input value={form.profile.healthInsuranceNumber} onChange={(event) => cap_nhat_ho_so('healthInsuranceNumber', event.target.value)} placeholder="Mã số trên thẻ Bảo hiểm y tế" /></label>
                <label className={fieldErrors['profile.province'] ? 'has-field-error' : ''}>Tỉnh / Thành phố <span>*</span><select value={form.profile.province} onChange={(event) => cap_nhat_ho_so('province', event.target.value)}><option value="">Chọn tỉnh/thành phố của bạn</option>{addressData.map((province) => <option key={province.name}>{province.name}</option>)}</select>{fieldErrors['profile.province'] && <small className="field-error">{fieldErrors['profile.province']}</small>}</label>
                <label>Phường/Xã/Khu vực<select value={form.profile.district} onChange={(event) => cap_nhat_ho_so('district', event.target.value)}><option value="">Chọn phường/xã/khu vực</option>{(selectedProvince?.districts || []).map((district) => <option key={district.name}>{district.name}</option>)}</select></label>
                <label>Tổ/Ấp/Đơn vị chi tiết<input value={form.profile.ward} onChange={(event) => cap_nhat_ho_so('ward', event.target.value)} placeholder="Nhập tổ, ấp hoặc khu vực (không bắt buộc)" /></label>
                <label className={fieldErrors['profile.address'] ? 'has-field-error' : ''}>Địa chỉ cụ thể <span>*</span><input value={form.profile.address} onChange={(event) => cap_nhat_ho_so('address', event.target.value)} placeholder="Số nhà, tên đường" />{fieldErrors['profile.address'] && <small className="field-error">{fieldErrors['profile.address']}</small>}</label>
                <label>Mã giới thiệu<input value={form.profile.referralCode} onChange={(event) => cap_nhat_ho_so('referralCode', event.target.value)} placeholder="Mã của người giới thiệu" /></label>
                <label>Nghề nghiệp<select value={form.profile.occupation} onChange={(event) => cap_nhat_ho_so('occupation', event.target.value)}><option value="">Chọn nghề nghiệp</option>{occupations.map((item) => <option key={item}>{item}</option>)}</select></label>
              </div>
            </div>
            {message && <div className="auth-message">{message}</div>}
            <button className="finish-profile-button" type="submit" disabled={!canFinishProfile}>
              {isLoading ? 'Đang lưu...' : 'Hoàn tất'}
            </button>
          </div>
        )}
      </form>
    </section>
  );

  if (mode === 'signup-entry') {
    return (
      <section className="auth-page">
        <AuthVisual />

        <div className="auth-panel">
          <div className="auth-card auth-card-page">
            <div className="auth-switch">
              <button type="button" onClick={() => setMode('signin')}><MidHealthIcon name="user" />Đăng nhập</button>
              <button className="active" type="button"><MidHealthIcon name="users" />Đăng ký</button>
            </div>

            <form
              className="auth-form"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                bat_dau_dang_ky();
              }}
            >
              <label>
                Email
                <span className="auth-field-control">
                  <MidHealthIcon name="mail" />
                  <input className={fieldErrors.email ? 'has-error' : ''} type="text" inputMode="email" value={form.email} onChange={(event) => cap_nhat_form('email', event.target.value)} placeholder="Nhập email để nhận OTP" />
                </span>
                {fieldErrors.email && <small className="field-error">{fieldErrors.email}</small>}
              </label>
              {message && <div className="auth-message">{message}</div>}
              <button type="submit" disabled={!canSubmitSignupEmail}>{isLoading ? 'Đang gửi OTP...' : 'Đăng ký'}</button>
            </form>

            <div className="auth-divider"><span>hoặc</span></div>
            <button className="google-login-button" type="button" onClick={dang_nhap_google} disabled={isLoading}>
              <span>G</span>
              Đăng ký với Google
            </button>

            <div className="auth-bottom">
              <p>Đã có tài khoản? <button type="button" onClick={() => setMode('signin')}>Đăng nhập</button></p>
              <button className="back-home" type="button" onClick={onBack}>Quay về trang chủ</button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (mode === 'signup') {
    return renderSignupStep();
  }

  return (
    <section className="auth-page">
      <AuthVisual />

      <div className="auth-panel">
        <div className="auth-card auth-card-page">
          <div className="auth-switch">
            <button className="active" type="button"><MidHealthIcon name="user" />Đăng nhập</button>
            <button type="button" onClick={mo_form_dang_ky} disabled={isLoading}><MidHealthIcon name="users" />Đăng ký</button>
          </div>

          <form onSubmit={handleSubmit} className="auth-form" aria-label="Đăng nhập" noValidate>
            <div className="auth-field">
              <label htmlFor={emailId}>Email</label>
              <div className="auth-field-control">
                <MidHealthIcon name="mail" />
                <input
                  id={emailId}
                  autoComplete="username"
                  name="midhealth_login_email"
                  type="text"
                  inputMode="email"
                  value={form.email}
                  onChange={(event) => cap_nhat_form('email', event.target.value)}
                  placeholder="Nhập email của bạn"
                  className={fieldErrors.email ? 'has-error' : ''}
                  aria-invalid={fieldErrors.email ? true : undefined}
                  aria-describedby={fieldErrors.email ? `${emailId}-error` : undefined}
                />
              </div>
              {fieldErrors.email && <small className="field-error" id={`${emailId}-error`}>{fieldErrors.email}</small>}
            </div>
            <div className="auth-field">
              <label htmlFor={passwordId}>Mật khẩu</label>
              <div className="auth-field-control auth-password-control">
                <MidHealthIcon name="lock" />
                <input
                  id={passwordId}
                  autoComplete="current-password"
                  name="midhealth_login_password"
                  type={passwordVisible ? 'text' : 'password'}
                  value={form.password}
                  onChange={(event) => cap_nhat_form('password', event.target.value)}
                  placeholder="Nhập mật khẩu"
                  className={fieldErrors.password ? 'has-error' : ''}
                  aria-invalid={fieldErrors.password ? true : undefined}
                  aria-describedby={fieldErrors.password ? `${passwordId}-error` : undefined}
                />
                <button
                  className="auth-password-toggle"
                  type="button"
                  aria-label={passwordVisible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  aria-controls={passwordId}
                  onClick={() => setPasswordVisible((visible) => !visible)}
                >
                  <MidHealthIcon name={passwordVisible ? 'eyeOff' : 'eye'} />
                </button>
              </div>
              {fieldErrors.password && <small className="field-error" id={`${passwordId}-error`}>{fieldErrors.password}</small>}
            </div>
            <div className="auth-row">
              <label className="checkbox-line">
                <input type="checkbox" checked={form.remember} onChange={(event) => cap_nhat_form('remember', event.target.checked)} disabled={isLoading} />
                Ghi nhớ đăng nhập
              </label>
              <button className="link-button" type="button" onClick={handleResetPassword}>Quên mật khẩu?</button>
            </div>
            {message && <div className="auth-message" role="status">{message}</div>}
            <button type="submit" disabled={isLoading}>{isLoading ? 'Đang xử lý...' : 'Đăng nhập'}</button>
          </form>

          <div className="auth-divider"><span>hoặc</span></div>
          <button className="google-login-button" type="button" onClick={dang_nhap_google} disabled={isLoading}>
            <span>G</span>
            Đăng nhập với Google
          </button>

          <div className="auth-bottom">
            <p>Chưa có tài khoản? <button type="button" onClick={mo_form_dang_ky} disabled={isLoading}>Đăng ký ngay</button></p>
            <button className="back-home" type="button" onClick={onBack}>Quay về trang chủ</button>
          </div>
        </div>
      </div>
    </section>
  );
}

export default DangNhapDangKy;
