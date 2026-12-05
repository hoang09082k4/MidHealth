import { getAdminClinicSchedule, getAdminSchedule, saveAdminSlot, updateAdminSlot, updateAdminUnavailability,
  getDoctorScheduleProposals, submitDoctorScheduleProposal, reviewDoctorScheduleProposal } from './admin_schedule_service.js';
import { getSchedulePlanCalendar, getSchedulePlanDetail, previewSchedulePlan, saveSchedulePlan } from './doctor_schedule_plan_service.js';
import { createDoctorAccount } from './doctor_account_service.js';
import { getDoctorWorkspace, getDoctorPrescriptionWorkspace, saveDoctorPrescription, recordDoctorNoPrescription, getDoctorReport, getDoctorDashboard, getDoctorNotifications, markDoctorNotificationRead, markAllDoctorNotificationsRead, getDoctorPatientHistory, getDoctorPersonalProfile, updateDoctorProfile, completeDoctorVisit, appendClinicalNoteAddendum, acceptClinicEncounter, recordSpecialtyExam, saveSpecialtyExamDetails, updatePatientHealthProfileFromEncounter, getDoctorReferralSlots, getDoctorSchedule, saveDoctorSlot, changeDoctorSlot, getDepartmentDoctors, getDoctorClinicalCatalog } from './doctor_service.js';
import { getDoctorPatientRecords } from './doctor_service.js';
import { getDepartmentAppointments, getDepartmentCalendar, getDepartmentDirectory, getDepartmentOverview, getDepartmentReport, getPersonalDoctorWorklist } from './doctor_service.js';
import { getClinic, saveClinic } from './clinic_service.js';
import { listStaffAppointments, getStaffAppointmentTimeline, manageStaffAppointment, checkInByCode, checkInReferredVisitByCode, getStaffCounterPaymentDetail, settleCounterPayment, listCounterPatients, listCounterSlots, createCounterBooking, createPatientAtCounter, updatePatientAtCounter } from './staff_service.js';
import { getStaffPatientDirectory, getStaffPatientDirectoryDetail, getStaffPatientDirectorySummary } from './staff_patient_directory_service.js';
import { createStaffAccount } from './staff_account_service.js';
import { createPatientAccount } from './patient_account_service.js';
import { getClinicActivityReport } from './clinic_report_service.js';
import { getAdminReportDetails } from './admin_report_service.js';
import { getDoctorLeaveRequests, getDoctorLeaveImpact, createDoctorLeaveRequest, resubmitDoctorLeaveRequest, reviewDoctorLeaveRequest, withdrawDoctorLeaveRequest,
  getDoctorLeaveRescheduleAlternatives, createDoctorLeaveRescheduleProposal,
  getDoctorLeaveReferralRescheduleAlternatives, createDoctorLeaveReferralRescheduleProposal } from './doctor_leave_service.js';
import { getClinicCatalogAdmin, saveClinicCatalogEntry, uploadClinicCatalogImage } from './clinic_catalog_service.js';
import http from 'node:http';
import { fileURLToPath, URL } from 'node:url';
import { upsertAppUser } from './account_service.js';
import { isFirebaseAdminConfigured } from './firebase_admin_auth.js';
import { requirePortal, requireRoles, APP_ROLES } from './authorization_service.js';
import { applyCorsHeaders } from './cors.js';
import {
  getAdminDashboard,
  getAdminAccountContacts,
  getAdminAppointments,
  getAdminAppointmentDetail,
  getAdminAuditEvents,
  updateUserAsAdmin,
  resetClinicUserPasswordAsAdmin,
  updateAppointmentAsAdmin,
  checkInAppointmentAsAdmin,
  getClinicCounterPaymentSummary,
  updateVisitDisruptionAsAdmin,
  rescheduleAppointmentAsAdmin,
} from './admin_service.js';
import { config, missingBackendConfig } from './config.js';
import {
  cancelAppointment,
  createAppointment,
  expireStalePendingPayments,
  listAppointments,
  listDoctorSlots,
  listPatientProfiles,
  processAppointmentEmailOutbox,
  saveMedicalProfile,
  reschedulePatientAppointment,
  respondAppointmentRescheduleProposal,
} from './appointment_service.js';
import { getCatalog } from './catalog_service.js';
import { getReferenceData } from './reference_service.js';
import {
  hasFirebaseConfig,
  loginWithEmail,
  registerWithEmail,
  resolvePatientEmailByPhone,
  sendPasswordResetEmail,
  verifyIdToken,
} from './firebase_auth.js';
import {
  cancelPayPalOrder,
  capturePayPalOrder,
  createPayPalOrder,
  handlePayPalWebhook,
  isPayPalConfigured,
  reconcilePendingPayPalOrders,
} from './paypal_service.js';
import {
  consumeOtpToken,
  hasOtpConfig,
  sendEmailOtp,
  verifyEmailOtp,
  verifyOtpToken,
} from './otp_service.js';
import { ensureProfileTableReady, hasCompletePatientProfile, savePatientProfile } from './profile_service.js';

import {
  getQueueTicket,
  listQueueTickets,
  updateQueueTicket,
} from './queue_service.js';
import { createRateLimiter } from './rate_limit.js';
import { applySecurityHeaders } from './security_headers.js';
import { serveStaticSite } from './static_site.js';
import { hasSupabaseConfig, supabase } from './supabase.js';

const authLimiter = createRateLimiter({ limit: 12, windowMs: 15 * 60000 });

export function getRequestIp(request) {
  const forwardedFor = config.trustProxy ? request.headers['x-forwarded-for'] : '';
  return String(Array.isArray(forwardedFor) ? forwardedFor[0] : forwardedFor || request.socket?.remoteAddress || 'unknown')
    .split(',')[0].trim();
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
  });
  response.end(JSON.stringify(payload));
}

function sendPublicResult(request, response, result, data, seconds = 30) {
  if (result.ok && result.status === 200 && data?.source !== 'unavailable'
    && !request.headers.authorization && !request.headers.cookie) {
    response.setHeader('Cache-Control', `public, max-age=0, s-maxage=${seconds}, stale-while-revalidate=60`);
  }
  sendJson(response, result.status, result.ok ? { data } : result.data);
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > 7 * 1024 * 1024) {
        reject(new Error('Request body too large.'));
        request.destroy();
      }
    });
    request.on('end', () => {
      try {
        const payload = body ? JSON.parse(body) : {};
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          throw new Error('JSON body must be an object.');
        }
        resolve(payload);
      } catch (error) {
        reject(error);
      }
    });
    request.on('error', reject);
    request.on('aborted', () => reject(new Error('Request aborted.')));
  });
}

async function getUserFromRequest(request) {
  const authHeader = request.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';

  if (!token) return null;
  return verifyIdToken(token);
}

async function getUserFromRequestOrPayload(request, payload = {}) {
  const headerUser = await getUserFromRequest(request);
  if (headerUser) return headerUser;

  const bodyToken = typeof payload.idToken === 'string' ? payload.idToken.trim() : '';
  return bodyToken ? verifyIdToken(bodyToken) : null;
}

async function ensurePatientAccess(firebaseUser) {
  let access = await requireRoles(firebaseUser, APP_ROLES.PATIENT);
  if (!access.ok && access.status === 404) {
    access = await upsertAppUser(firebaseUser, {
      authProvider: firebaseUser.providerUserInfo?.[0]?.providerId?.includes('google') ? 'google' : 'password',
      role: APP_ROLES.PATIENT,
      markLogin: true,
    });
  }
  return access;
}

async function resolveQueueReadAccess(firebaseUser) {
  if (!firebaseUser) {
    return { ok: false, status: 401, data: { message: 'Ban can dang nhap de xem so kham.' } };
  }

  const privilegedAccess = await requireRoles(firebaseUser, [
    APP_ROLES.ADMIN,
  ]);
  if (privilegedAccess.ok) return { ok: true, privileged: true };

  const patientAccess = await requireRoles(firebaseUser, APP_ROLES.PATIENT);
  if (patientAccess.ok) return { ok: true, privileged: false };

  return patientAccess.status === 404 ? privilegedAccess : patientAccess;
}

async function routeRequest(request, response) {
  const url = new URL(request.url, `http://${request.headers.host}`);
  applyCorsHeaders(request, response);
  applySecurityHeaders(response, request);
  response.setHeader('Cache-Control', 'private, no-store');

  try {
    decodeURIComponent(url.pathname);
  } catch {
    sendJson(response, 400, { message: 'Đường dẫn không hợp lệ.' });
    return;
  }

  if (request.method === 'OPTIONS') {
    sendJson(response, 200, { ok: true });
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/health') {
    const missingConfig = missingBackendConfig();
    sendJson(response, 200, {
      status: 'ok',
      service: 'midhealth-backend',
      firebaseClient: hasFirebaseConfig ? 'configured' : 'missing-config',
      firebaseAdmin: isFirebaseAdminConfigured() ? 'configured' : 'missing-config',
      emailOtp: hasOtpConfig ? 'configured' : 'missing-config',
      supabase: hasSupabaseConfig ? 'configured' : 'missing-config',
      scheduleProposalsApi: 2,
      paypal: isPayPalConfigured() ? 'configured' : 'incomplete-config',
      missingConfig,
    });
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/register') {
    try {
      const payload = await readBody(request);
      if (payload.providerRegistration || (payload.accountRole && payload.accountRole !== 'patient')) { sendJson(response, 403, { message: 'Đăng ký công khai chỉ dành cho người dùng.' }); return; }
      const otpPayload = verifyOtpToken(payload.otpToken);

      if (!otpPayload || otpPayload.email !== payload.email?.trim().toLowerCase()) {
        sendJson(response, 401, { message: 'Vui lòng xác minh OTP email trước khi đăng ký.' });
        return;
      }

      if (payload.skipProfile) {
        if (!await consumeOtpToken(payload.otpToken, payload.email)) {
          sendJson(response, 401, { message: 'OTP đã hết hạn hoặc đã sử dụng. Vui lòng xác minh lại.' });
          return;
        }
        const result = await registerWithEmail(payload);
        if (!result.ok) {
          sendJson(response, result.status, result.data);
          return;
        }

        sendJson(response, 201, { data: result.data });
        return;
      }

      const tableReady = await ensureProfileTableReady();
      if (!tableReady.ok) {
        sendJson(response, tableReady.status, tableReady.data);
        return;
      }

      if (!await consumeOtpToken(payload.otpToken, payload.email)) {
        sendJson(response, 401, { message: 'OTP đã hết hạn hoặc đã sử dụng. Vui lòng xác minh lại.' });
        return;
      }
      const result = await registerWithEmail(payload);
      if (!result.ok) {
        sendJson(response, result.status, result.data);
        return;
      }

      // The one-time email code was validated and consumed above. Preserve this
      // server-verified proof for the patient account even if Firebase's own
      // emailVerified claim has not yet been refreshed on the client token.
      const profileResult = await savePatientProfile({ ...result.data, emailVerifiedByOtp: true }, payload);
      if (!profileResult.ok) {
        sendJson(response, profileResult.status, profileResult.data);
        return;
      }

      sendJson(response, 201, {
        data: {
          ...result.data,
          patientProfile: profileResult.data,
        },
      });
    } catch {
      sendJson(response, 400, { message: 'Dữ liệu đăng ký không hợp lệ' });
    }
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/login') {
    if (authLimiter(getRequestIp(request))) {
      sendJson(response, 429, { message: 'Quá nhiều lần đăng nhập. Vui lòng thử lại sau.' });
      return;
    }
    try {
      const payload = await readBody(request);
      if (!['admin', 'patient', 'doctor', 'account'].includes(payload.portal)) {
        sendJson(response, 400, { message: 'Thiếu cổng đăng nhập hợp lệ.' });
        return;
      }
      let loginPayload = payload;
      if (payload.portal === 'patient' && payload.phone && !payload.email) {
        const resolved = await resolvePatientEmailByPhone(payload.phone);
        if (!resolved.ok) {
          sendJson(response, resolved.status, resolved.data);
          return;
        }
        loginPayload = { ...payload, email: resolved.data.email };
      }

      const result = await loginWithEmail(loginPayload);
      if (result.ok) {
        let access = await requirePortal(result.data, payload.portal);
        if (!access.ok && ['patient', 'account'].includes(payload.portal) && access.status === 404) {
          access = await upsertAppUser(result.data, {
            authProvider: 'password',
            email: loginPayload.email,
            role: APP_ROLES.PATIENT,
            markLogin: true,
          });
        }
        if (!access.ok) {
          sendJson(response, access.status, access.data);
          return;
        }
        const accountResult = await upsertAppUser(result.data, {
          authProvider: 'password',
          email: loginPayload.email,
          markLogin: true,
        });
        if (!accountResult.ok) {
          sendJson(response, accountResult.status, accountResult.data);
          return;
        }

        sendJson(response, 200, { data: { ...result.data, email: loginPayload.email, appUser: accountResult.data } });
        return;
      }

      sendJson(response, result.status, result.data);
    } catch {
      sendJson(response, 400, { message: 'Dữ liệu đăng nhập không hợp lệ' });
    }
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/google') {
    try {
      const payload = await readBody(request);
      const firebaseUser = await verifyIdToken(payload.idToken);
      if (!firebaseUser) {
        sendJson(response, 401, { message: 'Token Google không hợp lệ hoặc đã hết hạn.' });
        return;
      }

      const portal = payload.portal || 'patient';
      let accountResult = await requirePortal(firebaseUser, portal);
      if (!accountResult.ok && ['patient', 'account'].includes(portal) && accountResult.status === 404) {
        accountResult = await upsertAppUser(firebaseUser, {
          authProvider: 'google',
          role: APP_ROLES.PATIENT,
          markLogin: true,
        });
      }
      if (!accountResult.ok) {
        sendJson(response, accountResult.status, accountResult.data);
        return;
      }

      sendJson(response, 200, { data: { ...firebaseUser, appUser: accountResult.data } });
    } catch {
      sendJson(response, 400, { message: 'Token Google không hợp lệ' });
    }
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/otp/send') {
    if (authLimiter(getRequestIp(request))) {
      sendJson(response, 429, { message: 'Qua nhieu yeu cau xac thuc. Vui long thu lai sau.' });
      return;
    }
    try {
      const payload = await readBody(request);
      const result = await sendEmailOtp(payload.email);
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch {
      sendJson(response, 500, { message: 'Không thể gửi OTP. Vui lòng thử lại sau.' });
    }
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/password-reset') {
    if (authLimiter(getRequestIp(request))) {
      sendJson(response, 429, { message: 'Qua nhieu yeu cau dat lai mat khau. Vui long thu lai sau.' });
      return;
    }
    try {
      const payload = await readBody(request);
      const resolved = payload.phone && !payload.email
        ? await resolvePatientEmailByPhone(payload.phone)
        : { ok: true, status: 200, data: { email: payload.email } };
      if (!resolved.ok) {
        sendJson(response, resolved.status, resolved.data);
        return;
      }
      const { data: doctorLogin } = await supabase.from('app_users').select('id').eq('email', resolved.data.email).in('role', ['doctor', 'head']).maybeSingle();
      if (doctorLogin) {
        sendJson(response, 400, { message: 'Tài khoản bác sĩ đồ án không có hộp thư nhận email. Liên hệ admin phòng khám để xử lý mật khẩu.' });
        return;
      }
      const result = await sendPasswordResetEmail(resolved.data.email);
      sendJson(response, result.status, result.ok ? { data: { email: resolved.data.email } } : result.data);
    } catch {
      sendJson(response, 400, { message: 'Dữ liệu đặt lại mật khẩu không hợp lệ.' });
    }
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/otp/verify') {
    try {
      const payload = await readBody(request);
      const result = await verifyEmailOtp(payload.email, payload.otp);
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch {
      sendJson(response, 400, { message: 'Dữ liệu xác thực OTP không hợp lệ' });
    }
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/auth/otp/me') {
    const authHeader = request.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    const payload = verifyOtpToken(token);

    if (!payload) {
      sendJson(response, 401, { message: 'JWT OTP không hợp lệ hoặc đã hết hạn' });
      return;
    }

    sendJson(response, 200, { data: { email: payload.email } });
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/auth/me') {
    const authHeader = request.headers.authorization || '';
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    const optionalSessionCheck = url.searchParams.get('optional') === '1';

    if (!idToken) {
      if (optionalSessionCheck) {
        sendJson(response, 200, { data: { allowed: false, reason: 'MISSING_TOKEN' } });
        return;
      }
      sendJson(response, 401, { message: 'Thiếu token đăng nhập' });
      return;
    }

    const firebaseUser = await verifyIdToken(idToken);
    if (!firebaseUser) {
      if (optionalSessionCheck) {
        sendJson(response, 200, { data: { allowed: false, reason: 'INVALID_TOKEN' } });
        return;
      }
      sendJson(response, 401, { message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' });
      return;
    }

    const portal = url.searchParams.get('portal');
    if (!portal) {
      sendJson(response, 400, { message: 'Thiếu cổng truy cập cần xác minh.' });
      return;
    }
    let access = await requirePortal(firebaseUser, portal);
    if (!access.ok && portal === 'patient' && access.status === 404) {
      access = await upsertAppUser(firebaseUser, {
        authProvider: firebaseUser.providerUserInfo?.[0]?.providerId?.includes('google') ? 'google' : 'password',
        role: APP_ROLES.PATIENT,
        markLogin: true,
      });
    }
    if (!access.ok) {
      if (optionalSessionCheck) {
        sendJson(response, 200, { data: { allowed: false, reason: access.data?.code || 'PORTAL_ACCESS_DENIED' } });
        return;
      }
      sendJson(response, access.status, access.data);
      return;
    }

    const allowIncompletePatient = portal === 'patient'
      && url.searchParams.get('allowIncomplete') === '1';
    if (portal === 'patient' && !allowIncompletePatient) {
      const profileComplete = await hasCompletePatientProfile(firebaseUser);
      if (!profileComplete) {
        if (optionalSessionCheck) {
          sendJson(response, 200, { data: { allowed: false, reason: 'PATIENT_PROFILE_INCOMPLETE' } });
          return;
        }
        sendJson(response, 403, {
          message: 'Tài khoản chưa hoàn tất hồ sơ đăng ký.',
          code: 'PATIENT_PROFILE_INCOMPLETE',
        });
        return;
      }
    }

    sendJson(response, 200, {
      data: {
        uid: firebaseUser.localId,
        email: firebaseUser.email,
        displayName: firebaseUser.displayName || access.data.full_name,
        role: access.data.role,
        status: access.data.status,
      },
    });
    return;
  }

  if (request.method === 'PATCH' && /^\/api\/admin\/appointments\/[^/]+$/.test(url.pathname)) {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập quản trị viên.' }); return; }
    try {
      const result = await updateAppointmentAsAdmin(user, url.pathname.split('/').pop(), await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Dữ liệu lịch hẹn không hợp lệ.' }); }
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/admin/appointments') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bằng tài khoản admin.' }); return; }
    try {
      const result = await getAdminAppointments(user, Object.fromEntries(url.searchParams.entries()));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch {
      sendJson(response, 500, { message: 'Không thể tải danh sách lịch hẹn.' });
    }
    return;
  }

  if (request.method === 'GET' && /^\/api\/admin\/appointments\/[^/]+$/.test(url.pathname)) {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bằng tài khoản admin.' }); return; }
    try {
      const appointmentId = decodeURIComponent(url.pathname.split('/').pop());
      const result = await getAdminAppointmentDetail(user, appointmentId);
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch {
      sendJson(response, 500, { message: 'Không thể tải chi tiết lịch hẹn.' });
    }
    return;
  }

  if (request.method === 'GET' && /^\/api\/admin\/appointments\/[^/]+\/counter-payment$/.test(url.pathname)) {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập quản trị viên.' }); return; }
    const appointmentId = url.pathname.split('/').at(-2);
    const result = await getClinicCounterPaymentSummary(user, appointmentId);
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }

  if (request.method === 'POST' && /^\/api\/admin\/appointments\/[^/]+\/(check-in|disruption|reschedule)$/.test(url.pathname)) {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập quản trị viên.' }); return; }
    try {
      const parts = url.pathname.split('/');
      const action = parts.pop();
      const appointmentId = parts.pop();
      const payload = await readBody(request);
      const result = action === 'check-in'
        ? await checkInAppointmentAsAdmin(user, appointmentId, payload)
        : action === 'reschedule'
            ? await rescheduleAppointmentAsAdmin(user, appointmentId, payload)
            : await updateVisitDisruptionAsAdmin(user, appointmentId, payload);
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Dữ liệu tiếp nhận hoặc kết quả khám không hợp lệ.' }); }
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/admin/doctor-accounts') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập admin.' }); return; }
    try {
      const result = await createDoctorAccount(user, await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Dữ liệu tài khoản bác sĩ không hợp lệ.' }); }
    return;
  }
  if (request.method === 'POST' && url.pathname === '/api/admin/staff-accounts') {
    try {
      const result = await createStaffAccount(await getUserFromRequest(request), await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Dữ liệu tài khoản nhân viên không hợp lệ.' }); }
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/admin/patient-accounts') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập admin.' }); return; }
    try {
      const result = await createPatientAccount(user, await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch {
      sendJson(response, 400, { message: 'Dữ liệu tài khoản bệnh nhân không hợp lệ.' });
    }
    return;
  }

  if (url.pathname === '/api/staff/appointments' && request.method === 'GET') {
    const result = await listStaffAppointments(await getUserFromRequest(request), url.searchParams.get('code'), url.searchParams.get('query'),
      url.searchParams.get('date'), url.searchParams.get('searchBy'), url.searchParams.get('paymentMethods') === '1');
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  const staffAppointmentTimeline = url.pathname.match(/^\/api\/staff\/appointments\/([^/]+)\/timeline$/);
  if (staffAppointmentTimeline && request.method === 'GET') {
    const result = await getStaffAppointmentTimeline(await getUserFromRequest(request), staffAppointmentTimeline[1]);
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  const counterPayment = url.pathname.match(/^\/api\/staff\/appointments\/([^/]+)\/counter-payment$/);
  if (counterPayment && request.method === 'GET') {
    const result = await getStaffCounterPaymentDetail(await getUserFromRequest(request), counterPayment[1]);
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (counterPayment && request.method === 'POST') {
    try {
      const result = await settleCounterPayment(await getUserFromRequest(request), counterPayment[1], await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Dữ liệu thu phí tại quầy không hợp lệ.' }); }
    return;
  }
  if (/^\/api\/staff\/appointments\/[^/]+\/actions$/.test(url.pathname) && request.method === 'POST') {
    try {
      const [, appointmentId] = url.pathname.match(/^\/api\/staff\/appointments\/([^/]+)\/actions$/) || [];
      const result = await manageStaffAppointment(await getUserFromRequest(request), appointmentId, await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Dữ liệu cập nhật lịch không hợp lệ.' }); }
    return;
  }
  if (url.pathname === '/api/reports/clinic' && request.method === 'GET') {
    const result = await getClinicActivityReport(await getUserFromRequest(request), {
      from: url.searchParams.get('from'), to: url.searchParams.get('to'),
      specialtyId: url.searchParams.get('specialtyId'), doctorId: url.searchParams.get('doctorId'),
      dataSource: url.searchParams.get('dataSource') || 'all',
    });
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/admin/reports/details' && request.method === 'GET') {
    const result = await getAdminReportDetails(await getUserFromRequest(request), {
      view: url.searchParams.get('view'), from: url.searchParams.get('from'), to: url.searchParams.get('to'),
      specialtyId: url.searchParams.get('specialtyId'), doctorId: url.searchParams.get('doctorId'),
      dataSource: url.searchParams.get('dataSource'),
    });
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/staff/check-in' && request.method === 'POST') {
    try {
      const result = await checkInByCode(await getUserFromRequest(request), await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Dữ liệu check-in không hợp lệ.' }); }
    return;
  }
  if (url.pathname === '/api/staff/referral-check-in' && request.method === 'POST') {
    try {
      const result = await checkInReferredVisitByCode(await getUserFromRequest(request), await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Dữ liệu check-in lượt chuyển khoa không hợp lệ.' }); }
    return;
  }
  if (url.pathname === '/api/staff/patients' && request.method === 'GET') {
    const result = await listCounterPatients(await getUserFromRequest(request), url.searchParams.get('query'));
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/staff/patients' && request.method === 'POST') {
    try {
      const result = await createPatientAtCounter(await getUserFromRequest(request), await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Hồ sơ bệnh nhân không hợp lệ.' }); }
    return;
  }
  if (url.pathname.startsWith('/api/staff/patients/') && request.method === 'GET') {
    const patientId = url.pathname.match(/^\/api\/staff\/patients\/([^/]+)$/)?.[1];
    if (patientId) {
      const user = await getUserFromRequest(request);
      const result = patientId === 'directory' ? await getStaffPatientDirectory(user, url.searchParams)
        : patientId === 'summary' ? await getStaffPatientDirectorySummary(user)
          : await getStaffPatientDirectoryDetail(user, patientId, url.searchParams.get('historyPage'));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
      return;
    }
  }
  if (/^\/api\/staff\/patients\/[^/]+$/.test(url.pathname) && request.method === 'PATCH') {
    try {
      const result = await updatePatientAtCounter(await getUserFromRequest(request), url.pathname.split('/').pop(), await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Hồ sơ bệnh nhân không hợp lệ.' }); }
    return;
  }
  if (url.pathname === '/api/staff/slots' && request.method === 'GET') {
    const result = await listCounterSlots(await getUserFromRequest(request), url.searchParams.get('date'));
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/staff/bookings' && request.method === 'POST') {
    try {
      const result = await createCounterBooking(await getUserFromRequest(request), await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Dữ liệu đăng ký tại quầy không hợp lệ.' }); }
    return;
  }

  if (url.pathname === '/api/doctor/clinical-catalog' && request.method === 'GET') {
    const result = await getDoctorClinicalCatalog(await getUserFromRequest(request), url.searchParams.get('q'));
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/doctor/clinical-catalog' && request.method !== 'GET') {
    if (!await getUserFromRequest(request)) { sendJson(response, 401, { message: 'Vui lòng đăng nhập.' }); return; }
    sendJson(response, 403, { message: 'Danh mục thuốc chỉ dùng để tra cứu khi kê đơn; bác sĩ và trưởng khoa không được quản lý danh mục.' });
    return;
  }
  if (url.pathname === '/api/doctor/prescriptions' && request.method === 'GET') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    const result = await getDoctorPrescriptionWorkspace(user, url.searchParams.get('date'), url.searchParams.get('page') || 1, url.searchParams.get('search') || '');
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (/^\/api\/doctor\/prescriptions\/[0-9a-f-]+$/i.test(url.pathname) && request.method === 'PUT') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    try {
      const appointmentId = url.pathname.split('/')[4];
      const result = await saveDoctorPrescription(user, appointmentId, await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Đơn thuốc không hợp lệ.' }); }
    return;
  }
  if (/^\/api\/doctor\/prescriptions\/[0-9a-f-]+\/no-medication$/i.test(url.pathname) && request.method === 'POST') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    try {
      const appointmentId = url.pathname.split('/')[4];
      const result = await recordDoctorNoPrescription(user, appointmentId, await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Quyết định thuốc không hợp lệ.' }); }
    return;
  }
  if (/^\/api\/doctor\/clinical-catalog\/[^/]+$/.test(url.pathname)) {
    if (!await getUserFromRequest(request)) { sendJson(response, 401, { message: 'Vui lòng đăng nhập.' }); return; }
    sendJson(response, 403, { message: 'Bác sĩ và trưởng khoa chỉ được tra cứu thuốc trong lượt khám, không được quản lý danh mục.' });
    return;
  }
  if (url.pathname === '/api/doctor/workspace' && request.method === 'GET') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    const result = await getDoctorWorkspace(user, url.searchParams.get('date'), url.searchParams.get('page') || 1, url.searchParams.get('status') || '', url.searchParams.get('search') || '', url.searchParams.get('doctorId') || '', url.searchParams.get('appointmentId') || '');
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/doctor/patient-records' && request.method === 'GET') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    const result = await getDoctorPatientRecords(user, Object.fromEntries(url.searchParams));
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/doctor/worklist' && request.method === 'GET') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    const result = await getPersonalDoctorWorklist(user, url.searchParams.get('from'), url.searchParams.get('to'), url.searchParams.get('schedule') === '1');
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/doctor/dashboard' && request.method === 'GET') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    const result = await getDoctorDashboard(user, url.searchParams.get('date'));
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/doctor/department/overview' && request.method === 'GET') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập.' }); return; }
    const result = await getDepartmentOverview(user, url.searchParams.get('days'), url.searchParams.get('weekStart'));
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/doctor/department/directory' && request.method === 'GET') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập.' }); return; }
    const result = await getDepartmentDirectory(user);
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/doctor/department/report' && request.method === 'GET') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập Trưởng khoa.' }); return; }
    const result = await getDepartmentReport(user, url.searchParams.get('from'), url.searchParams.get('to'));
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/doctor/department/appointments' && request.method === 'GET') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập Trưởng khoa.' }); return; }
    const result = await getDepartmentAppointments(user, url.searchParams);
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/doctor/department/calendar' && request.method === 'GET') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập.' }); return; }
    const result = await getDepartmentCalendar(user, url.searchParams.get('from'), url.searchParams.get('to'));
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/doctor/notifications' && request.method === 'GET') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    const result = await getDoctorNotifications(user, url.searchParams.get('page') || 1);
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/doctor/notifications/read-all' && request.method === 'POST') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    const result = await markAllDoctorNotificationsRead(user);
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (/^\/api\/doctor\/notifications\/[0-9a-f-]+\/read$/i.test(url.pathname) && request.method === 'POST') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    const notificationId = url.pathname.split('/')[4];
    const result = await markDoctorNotificationRead(user, notificationId);
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/doctor/report' && request.method === 'GET') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    const result = await getDoctorReport(user, url.searchParams.get('from'), url.searchParams.get('to'));
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/doctor/profile' && request.method === 'GET') {
    const result = await getDoctorPersonalProfile(await getUserFromRequest(request));
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/doctor/profile' && request.method === 'PATCH') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    try {
      const result = await updateDoctorProfile(user, await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Hồ sơ bác sĩ không hợp lệ.' }); }
    return;
  }
  if (url.pathname === '/api/doctor/profile/image' && request.method === 'POST') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    try {
      const result = await uploadClinicCatalogImage(user, { ...(await readBody(request)), kind: 'doctor' });
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Ảnh bác sĩ không hợp lệ.' }); }
    return;
  }
  if (/^\/api\/doctor\/appointments\/[^/]+\/complete$/.test(url.pathname) && request.method === 'POST') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    try {
      const result = await completeDoctorVisit(user, url.pathname.split('/')[4], await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Kết quả khám không hợp lệ.' }); }
    return;
  }
  if (/^\/api\/doctor\/appointments\/[0-9a-f-]+\/history$/i.test(url.pathname) && request.method === 'GET') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    const appointmentId = url.pathname.split('/')[4];
    const result = await getDoctorPatientHistory(user, appointmentId, url.searchParams.get('offset') || 0);
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (/^\/api\/doctor\/appointments\/[^/]+\/addenda$/.test(url.pathname) && request.method === 'POST') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập trưởng khoa.' }); return; }
    try {
      const result = await appendClinicalNoteAddendum(user, url.pathname.split('/')[4], await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Không thể lưu nội dung bổ sung hồ sơ.' }); }
    return;
  }
  if (/^\/api\/doctor\/encounters\/[^/]+\/accept$/.test(url.pathname) && request.method === 'POST') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    try {
      const result = await acceptClinicEncounter(user, url.pathname.split('/')[4]);
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Không thể xác nhận tiếp nhận người bệnh.' }); }
    return;
  }
  if (/^\/api\/doctor\/encounters\/[^/]+\/result$/.test(url.pathname) && request.method === 'POST') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    try {
      const result = await recordSpecialtyExam(user, url.pathname.split('/')[4], await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Kết quả khám chuyên khoa không hợp lệ.' }); }
    return;
  }
  if (/^\/api\/doctor\/encounters\/[^/]+\/result-details$/.test(url.pathname) && request.method === 'POST') {
    const user = await getUserFromRequest(request);
    if (!user) return sendJson(response, 401, { message: 'Vui lòng đăng nhập lại.' });
    try {
      const result = await saveSpecialtyExamDetails(user, url.pathname.split('/')[4], await readBody(request));
      return sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch (error) { return sendJson(response, 500, { message: 'Không thể lưu chi tiết kết quả khám.' }); }
  }
  if (/^\/api\/doctor\/encounters\/[^/]+\/patient-health-profile$/.test(url.pathname) && request.method === 'POST') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    try {
      const result = await updatePatientHealthProfileFromEncounter(user, url.pathname.split('/')[4], await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Không thể cập nhật hồ sơ sức khỏe.' }); }
    return;
  }
  if (url.pathname === '/api/doctor/referral-slots' && request.method === 'GET') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    const result = await getDoctorReferralSlots(user, url.searchParams.get('specialtyId'), url.searchParams.get('date'));
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  const doctorSlotMatch = url.pathname.match(/^\/api\/doctor\/slots(?:\/([^/]+))?$/);
  if (url.pathname === '/api/doctor/department-doctors' && request.method === 'GET') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập.' }); return; }
    const result = await getDepartmentDoctors(user, url.searchParams.get('date'));
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  const scheduleProposalMatch = url.pathname.match(/^\/api\/doctor\/schedule-proposals(?:\/([^/]+))?\/?$/);
  if (scheduleProposalMatch) {
    const endpoint = scheduleProposalMatch[1];
    const allowed = endpoint === 'preview' ? ['POST'] : endpoint === 'calendar' ? ['GET']
      : endpoint ? ['GET', 'PATCH'] : ['GET', 'POST'];
    if (!allowed.includes(request.method)) {
      response.setHeader('Allow', allowed.join(', '));
      sendJson(response, 405, { code: 'SCHEDULE_METHOD_NOT_ALLOWED', message: 'Phương thức không được hỗ trợ cho thao tác lịch này.' });
      return;
    }
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bằng tài khoản bác sĩ.' }); return; }
    let payload;
    if (request.method !== 'GET') {
      try { payload = await readBody(request); }
      catch { sendJson(response, 400, { code: 'SCHEDULE_INVALID_JSON', message: 'Nội dung đề xuất phải là một đối tượng JSON hợp lệ.' }); return; }
    }
    try {
      const range = { from: url.searchParams.get('from'), to: url.searchParams.get('to') };
      let result;
      if (endpoint === 'preview') result = await previewSchedulePlan(user, payload);
      else if (endpoint === 'calendar') result = await getSchedulePlanCalendar(user, range);
      else if (request.method === 'PATCH') result = await reviewDoctorScheduleProposal(user, endpoint, payload);
      else if (request.method === 'POST') {
        result = Object.hasOwn(payload, 'plan') ? await saveSchedulePlan(user, payload) : await submitDoctorScheduleProposal(user, payload);
      } else if (endpoint) result = await getSchedulePlanDetail(user, endpoint);
      else result = await getDoctorScheduleProposals(user, { ...range, action: url.searchParams.get('action'), page: url.searchParams.get('page') });
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch (error) {
      console.error('Schedule proposal request failed', error.name);
      sendJson(response, 500, { message: 'Máy chủ chưa xử lý được đề xuất lịch. Vui lòng thử lại.' });
    }
    return;
  }
  if (url.pathname === '/api/doctor/leave-requests' && request.method === 'GET') {
    const result = await getDoctorLeaveRequests(await getUserFromRequest(request), {
      from: url.searchParams.get('from'), to: url.searchParams.get('to'),
      requestId: url.searchParams.get('requestId'), summary: url.searchParams.get('summary') === '1',
      includeImpact: url.searchParams.get('impact') !== '0',
    });
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  if (url.pathname === '/api/doctor/leave-requests' && request.method === 'POST') {
    try {
      const result = await createDoctorLeaveRequest(await getUserFromRequest(request), await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Không thể gửi yêu cầu nghỉ phép.' }); }
    return;
  }
  if (url.pathname === '/api/doctor/leave-impact' && request.method === 'GET') {
    const result = await getDoctorLeaveImpact(await getUserFromRequest(request), url.searchParams.get('from'), url.searchParams.get('to'));
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  const leaveAlternativeMatch = url.pathname.match(/^\/api\/doctor\/leave-requests\/([0-9a-f-]+)\/alternatives$/i);
  if (leaveAlternativeMatch && request.method === 'GET') {
    const result = await getDoctorLeaveRescheduleAlternatives(await getUserFromRequest(request), leaveAlternativeMatch[1], url.searchParams.get('appointmentId'));
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  const leaveCoordinationMatch = url.pathname.match(/^\/api\/doctor\/leave-requests\/([0-9a-f-]+)\/reschedule-proposals$/i);
  if (leaveCoordinationMatch && request.method === 'POST') {
    try {
      const result = await createDoctorLeaveRescheduleProposal(await getUserFromRequest(request), leaveCoordinationMatch[1], await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Không thể gửi đề xuất đổi lịch.' }); }
    return;
  }
  const leaveReferralAlternativesMatch = url.pathname.match(/^\/api\/doctor\/leave-requests\/([0-9a-f-]+)\/referral-alternatives$/i);
  if (leaveReferralAlternativesMatch && request.method === 'GET') {
    const result = await getDoctorLeaveReferralRescheduleAlternatives(await getUserFromRequest(request), leaveReferralAlternativesMatch[1], url.searchParams.get('encounterId'));
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }
  const leaveReferralCoordinationMatch = url.pathname.match(/^\/api\/doctor\/leave-requests\/([0-9a-f-]+)\/referral-reschedule-proposals$/i);
  if (leaveReferralCoordinationMatch && request.method === 'POST') {
    try {
      const result = await createDoctorLeaveReferralRescheduleProposal(await getUserFromRequest(request), leaveReferralCoordinationMatch[1], await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Không thể gửi đề xuất điều phối lượt chuyển khoa.' }); }
    return;
  }
  const leaveRequestMatch = url.pathname.match(/^\/api\/doctor\/leave-requests\/([0-9a-f-]+)(?:\/(resubmit))?$/i);
  if (leaveRequestMatch && !leaveRequestMatch[2] && request.method === 'PATCH') {
    try {
      const payload = await readBody(request);
      const user = await getUserFromRequest(request);
      const result = payload.action === 'withdraw'
        ? await withdrawDoctorLeaveRequest(user, leaveRequestMatch[1])
        : await reviewDoctorLeaveRequest(user, leaveRequestMatch[1], payload);
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Không thể cập nhật yêu cầu nghỉ phép.' }); }
    return;
  }
  if (leaveRequestMatch && leaveRequestMatch[2] === 'resubmit' && request.method === 'POST') {
    try {
      const result = await resubmitDoctorLeaveRequest(await getUserFromRequest(request), leaveRequestMatch[1], await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Không thể gửi lại yêu cầu nghỉ phép.' }); }
    return;
  }
  if (/^\/api\/doctor\/department\/tasks(?:\/[^/]+)?$/.test(url.pathname)) {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập.' }); return; }
    sendJson(response, 410, { message: 'Phân hệ bàn giao công việc độc lập đã dừng. Yêu cầu điều phối được xử lý từ lịch làm việc và lịch hẹn liên quan.' });
    return;
  }
  if (doctorSlotMatch && ['GET', 'POST', 'PATCH'].includes(request.method)) {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bác sĩ.' }); return; }
    try {
      const result = request.method === 'GET' && !doctorSlotMatch[1]
        ? await getDoctorSchedule(user, url.searchParams.get('from'), url.searchParams.get('to'), url.searchParams.get('doctorId'))
        : request.method === 'POST' && !doctorSlotMatch[1]
          ? await saveDoctorSlot(user, await readBody(request), url.searchParams.get('doctorId'))
          : request.method === 'PATCH' && doctorSlotMatch[1]
            ? await changeDoctorSlot(user, doctorSlotMatch[1], await readBody(request), url.searchParams.get('doctorId'))
            : { ok: false, status: 405, data: { message: 'Phương thức không được hỗ trợ.' } };
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Khung giờ không hợp lệ.' }); }
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/admin/dashboard') {
    const user = await getUserFromRequest(request);
    if (!user) {
      sendJson(response, 401, { message: 'Vui lòng đăng nhập bằng tài khoản admin.' });
      return;
    }

    const result = await getAdminDashboard(user);

    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/admin/audit-events') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bằng tài khoản admin.' }); return; }
    try {
      const result = await getAdminAuditEvents(user, {
        page: url.searchParams.get('page'), pageSize: url.searchParams.get('pageSize'),
        eventType: url.searchParams.get('eventType'), actorRole: url.searchParams.get('actorRole'),
        from: url.searchParams.get('from'), to: url.searchParams.get('to'),
        search: url.searchParams.get('search'), accountId: url.searchParams.get('accountId'),
        action: url.searchParams.get('action'), entityType: url.searchParams.get('entityType'),
        outcome: url.searchParams.get('outcome'), sort: url.searchParams.get('sort'),
        snapshot: url.searchParams.get('snapshot'), enrich: url.searchParams.get('lite') !== '1',
      });
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch {
      sendJson(response, 500, { message: 'Không thể tải nhật ký quản trị.' });
    }
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/admin/users/contacts') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bằng tài khoản admin.' }); return; }
    try {
      const result = await getAdminAccountContacts(user);
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch {
      sendJson(response, 500, { message: 'Không thể tải thông tin liên hệ tài khoản.' });
    }
    return;
  }

  if (request.method === 'PATCH' && url.pathname.match(/^\/api\/admin\/users\/[^/]+$/)) {
    const user = await getUserFromRequest(request);
    if (!user) {
      sendJson(response, 401, { message: 'Vui lòng đăng nhập bằng tài khoản admin.' });
      return;
    }

    try {
      const userId = decodeURIComponent(url.pathname.replace('/api/admin/users/', ''));
      const payload = await readBody(request);
      const result = await updateUserAsAdmin(user, userId, payload);
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch {
      sendJson(response, 400, { message: 'Dữ liệu cập nhật tài khoản không hợp lệ.' });
    }
    return;
  }

  if (request.method === 'POST' && url.pathname.match(/^\/api\/admin\/users\/[^/]+\/password-reset$/)) {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập bằng tài khoản admin.' }); return; }
    try {
      const userId = decodeURIComponent(url.pathname.split('/')[4]);
      const payload = await readBody(request);
      const result = await resetClinicUserPasswordAsAdmin(user, userId, payload);
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch (error) {
      console.error('Admin password reset route failed:', error?.code || error?.name || 'Unknown error');
      const invalidBody = error instanceof SyntaxError || error?.message === 'Request body too large.';
      sendJson(response, invalidBody ? 400 : 500, {
        message: invalidBody
          ? 'Dữ liệu đặt lại mật khẩu không hợp lệ. Hãy kiểm tra lại các trường.'
          : 'Backend gặp lỗi khi cấp lại mật khẩu. Hãy kiểm tra log backend để biết nguyên nhân.',
      });
    }
    return;
  }

  if (url.pathname === '/api/admin/schedule' && request.method === 'GET') {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập quản trị viên.' }); return; }
    const result = await getAdminClinicSchedule(user, {
      from: url.searchParams.get('from'),
      to: url.searchParams.get('to'),
      doctorId: url.searchParams.get('doctorId'),
      specialtyId: url.searchParams.get('specialtyId'),
      status: url.searchParams.get('status') || 'all',
    });
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }

  const scheduleMatch = url.pathname.match(/^\/api\/admin\/doctors\/([^/]+)\/(slots|unavailability)(?:\/([^/]+))?$/);
  if (scheduleMatch) {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập quản trị viên.' }); return; }
    const [, doctorId, resource, slotId] = scheduleMatch;
    try {
      let result;
      if (resource === 'slots' && request.method === 'GET' && !slotId) result = await getAdminSchedule(user, doctorId, url.searchParams.get('from'), url.searchParams.get('to'));
      else if (resource === 'slots' && request.method === 'POST' && !slotId) result = await saveAdminSlot(user, { ...await readBody(request), doctorId });
      else if (resource === 'slots' && request.method === 'PATCH' && slotId) result = await updateAdminSlot(user, doctorId, slotId, await readBody(request));
      else if (resource === 'unavailability' && request.method === 'PATCH' && !slotId) result = await updateAdminUnavailability(user, doctorId, await readBody(request));
      else { sendJson(response, 405, { message: 'Phương thức không được hỗ trợ.' }); return; }
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Không thể cập nhật lịch làm việc.' }); }
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/clinic') {
    try {
      const clinic = await getClinic();
      sendPublicResult(request, response, { ok: true, status: 200 }, clinic);
    }
    catch { sendJson(response, 503, { message: 'Không thể tải thông tin phòng khám.' }); }
    return;
  }
  if (['GET', 'POST'].includes(request.method) && url.pathname === '/api/admin/clinic/catalog') {
    try {
      const user = await getUserFromRequest(request);
      const result = request.method === 'GET' ? await getClinicCatalogAdmin(user) : await saveClinicCatalogEntry(user, await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Không thể xử lý danh mục phòng khám.' }); }
    return;
  }
  if (request.method === 'POST' && url.pathname === '/api/admin/clinic/catalog/image') {
    try {
      const user = await getUserFromRequest(request);
      const result = await uploadClinicCatalogImage(user, await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Không thể xử lý ảnh phòng khám.' }); }
    return;
  }
  if (request.method === 'PUT' && url.pathname === '/api/admin/clinic') {
    try {
      const user = await getUserFromRequest(request);
      const result = await saveClinic(user, await readBody(request));
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch { sendJson(response, 400, { message: 'Không thể lưu thông tin phòng khám.' }); }
    return;
  }
  if (request.method === 'GET' && ['/api/doctors', '/api/specialties', '/api/services'].includes(url.pathname)) {
    const result = await getCatalog();
    const data = result.ok ? result.data[url.pathname.slice(5)] : undefined;
    if (result.data?.source === 'unavailable') sendJson(response, result.status, { data });
    else sendPublicResult(request, response, result, data);
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/catalog') {
    const result = await getCatalog();
    sendPublicResult(request, response, result, result.data);
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/reference-data') {
    const result = await getReferenceData();
    sendPublicResult(request, response, result, result.data, 300);
    return;
  }

  if (request.method === 'GET' && url.pathname.startsWith('/api/doctors/') && url.pathname.endsWith('/slots')) {
    const doctorId = decodeURIComponent(url.pathname.replace('/api/doctors/', '').replace('/slots', '')).trim();
    const internal = url.searchParams.get('scope') === 'admin';
    const appointmentId = url.searchParams.get('appointmentId');
    const user = internal || appointmentId ? await getUserFromRequest(request) : null;
    if (internal) {
      const access = await requireRoles(user, APP_ROLES.ADMIN);
      if (!access.ok) { sendJson(response, access.status, access.data); return; }
    }
    const result = await listDoctorSlots(doctorId, {
      fromDate: url.searchParams.get('from'),
      days: url.searchParams.get('days'),
      internal, appointmentId, user,
    });
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/patient/profiles') {
    const user = await getUserFromRequest(request);
    if (!user) {
      sendJson(response, 401, { message: 'Bạn cần đăng nhập để xem hồ sơ bệnh nhân.' });
      return;
    }

    const access = await ensurePatientAccess(user);
    if (!access.ok) {
      sendJson(response, access.status, access.data);
      return;
    }
    const result = await listPatientProfiles(user);
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/patient/account-profile') {
    try {
      const user = await getUserFromRequest(request);
      if (!user) { sendJson(response, 401, { message: 'Bạn cần đăng nhập để lưu hồ sơ đăng ký.' }); return; }
      const access = await ensurePatientAccess(user);
      if (!access.ok) { sendJson(response, access.status, access.data); return; }
      const payload = await readBody(request);
      if (!user.emailVerified) {
        const otpPayload = verifyOtpToken(payload.otpToken);
        if (!otpPayload || otpPayload.email !== String(user.email || '').trim().toLowerCase()
          || !await consumeOtpToken(payload.otpToken, user.email)) {
          sendJson(response, 401, { message: 'Cần xác minh email bằng mã OTP còn hiệu lực trước khi liên kết hồ sơ.' });
          return;
        }
        user.emailVerifiedByOtp = true;
      }
      const result = await savePatientProfile(user, payload);
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch (error) {
      sendJson(response, 500, { message: error.message || 'Không thể lưu hồ sơ đăng ký.' });
    }
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/patient/profiles') {
    try {
      const user = await getUserFromRequest(request);
      if (!user) {
        sendJson(response, 401, { message: 'Bạn cần đăng nhập để lưu hồ sơ bệnh nhân.' });
        return;
      }

      const access = await ensurePatientAccess(user);
      if (!access.ok) {
        sendJson(response, access.status, access.data);
        return;
      }
      const payload = await readBody(request);
      const result = await saveMedicalProfile(user, payload);
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch {
      sendJson(response, 400, { message: 'Dữ liệu hồ sơ bệnh nhân không hợp lệ.' });
    }
    return;
  }

  if (request.method === 'PATCH' && url.pathname.startsWith('/api/patient/profiles/')) {
    try {
      const user = await getUserFromRequest(request);
      if (!user) {
        sendJson(response, 401, { message: 'Bạn cần đăng nhập để cập nhật hồ sơ bệnh nhân.' });
        return;
      }

      const access = await ensurePatientAccess(user);
      if (!access.ok) {
        sendJson(response, access.status, access.data);
        return;
      }
      const profileId = decodeURIComponent(url.pathname.replace('/api/patient/profiles/', '')).trim();
      const payload = await readBody(request);
      const result = await saveMedicalProfile(user, {
        ...payload,
        profile: {
          ...(payload.profile || payload),
          id: profileId,
        },
      });
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch {
      sendJson(response, 400, { message: 'Dữ liệu hồ sơ bệnh nhân không hợp lệ.' });
    }
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/appointments') {
    const user = await getUserFromRequest(request);
    if (!user) {
      sendJson(response, 401, { message: 'Bạn cần đăng nhập để xem lịch khám.' });
      return;
    }

    const access = await ensurePatientAccess(user);
    if (!access.ok) {
      sendJson(response, access.status, access.data);
      return;
    }
    const result = await listAppointments(user);
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/appointments') {
    try {
      const payload = await readBody(request);
      const user = await getUserFromRequestOrPayload(request, payload);
      if (!user) {
        sendJson(response, 401, { message: 'Bạn cần đăng nhập bằng tài khoản bệnh nhân để đặt lịch.' });
        return;
      }
      const access = await ensurePatientAccess(user);
      if (!access.ok) {
        sendJson(response, access.status, access.data);
        return;
      }
      const result = await createAppointment(user, payload);
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch {
      sendJson(response, 400, { message: 'Dữ liệu đặt lịch không hợp lệ.' });
    }
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/payments/paypal/create-order') {
    try {
      const payload = await readBody(request);
      const user = await getUserFromRequestOrPayload(request, payload);
      if (!user) {
        sendJson(response, 401, { message: 'Bạn cần đăng nhập bằng tài khoản bệnh nhân để thanh toán.' });
        return;
      }
      const access = await ensurePatientAccess(user);
      if (!access.ok) {
        sendJson(response, access.status, access.data);
        return;
      }
      const result = await createPayPalOrder(user, payload.appointmentId);
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch {
      sendJson(response, 400, { message: 'Dữ liệu thanh toán không hợp lệ.' });
    }
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/payments/paypal/return') {
    const orderId = url.searchParams.get('token');
    const result = orderId
      ? await capturePayPalOrder(orderId)
      : { ok: false, status: 400, data: { message: 'Thiếu mã đơn hàng PayPal.' } };
    const redirectUrl = `${config.frontendUrl}?paymentProvider=paypal&paymentStatus=${result.ok ? 'success' : result.data?.code === 'PAYMENT_REVIEW_REQUIRED' ? 'review' : result.data?.code === 'PAYMENT_PENDING' ? 'pending' : 'failed'}`;
    response.writeHead(302, { Location: redirectUrl });
    response.end();
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/payments/paypal/cancel') {
    const orderId = url.searchParams.get('token');
    const appointmentId = url.searchParams.get('appointmentId');
    const cancelToken = url.searchParams.get('cancelToken');
    const result = await cancelPayPalOrder(orderId, appointmentId, cancelToken);
    response.writeHead(302, { Location: `${config.frontendUrl}?paymentProvider=paypal&paymentStatus=${result.ok ? 'pending' : 'failed'}` });
    response.end();
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/payments/paypal/webhook') {
    try {
      const payload = await readBody(request);
      const result = await handlePayPalWebhook(payload, request.headers);
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch {
      sendJson(response, 400, { message: 'Webhook PayPal không hợp lệ.' });
    }
    return;
  }

  if (request.method === 'PATCH' && url.pathname.endsWith('/cancel') && url.pathname.startsWith('/api/appointments/')) {
    const user = await getUserFromRequest(request);
    if (!user) {
      sendJson(response, 401, { message: 'Bạn cần đăng nhập để hủy lịch khám.' });
      return;
    }

    const access = await ensurePatientAccess(user);
    if (!access.ok) {
      sendJson(response, access.status, access.data);
      return;
    }
    const appointmentId = decodeURIComponent(url.pathname.replace('/api/appointments/', '').replace('/cancel', '')).trim();
    const result = await cancelAppointment(user, appointmentId);
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }

  if (request.method === 'PATCH' && url.pathname.endsWith('/reschedule') && url.pathname.startsWith('/api/appointments/')) {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập để đổi lịch khám.' }); return; }
    const access = await ensurePatientAccess(user);
    if (!access.ok) { sendJson(response, access.status, access.data); return; }
    let payload;
    try { payload = await readBody(request); }
    catch { sendJson(response, 400, { message: 'Yêu cầu đổi lịch không hợp lệ.' }); return; }
    const appointmentId = decodeURIComponent(url.pathname.replace('/api/appointments/', '').replace('/reschedule', '')).trim();
    const result = await reschedulePatientAppointment(user, appointmentId, payload.slotId);
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }

  const patientCoordinationMatch = url.pathname.match(/^\/api\/appointments\/([0-9a-f-]+)\/coordination-proposals\/([0-9a-f-]+)$/i);
  if (request.method === 'PATCH' && patientCoordinationMatch) {
    const user = await getUserFromRequest(request);
    if (!user) { sendJson(response, 401, { message: 'Vui lòng đăng nhập để phản hồi đề xuất đổi lịch.' }); return; }
    const access = await ensurePatientAccess(user);
    if (!access.ok) { sendJson(response, access.status, access.data); return; }
    let payload;
    try { payload = await readBody(request); }
    catch { sendJson(response, 400, { message: 'Nội dung phản hồi không hợp lệ.' }); return; }
    const result = await respondAppointmentRescheduleProposal(user, patientCoordinationMatch[1], patientCoordinationMatch[2], payload);
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/queue') {
    const user = await getUserFromRequest(request);
    const access = await resolveQueueReadAccess(user);
    if (!access.ok) {
      sendJson(response, access.status, access.data);
      return;
    }
    const result = await listQueueTickets({ firebaseUser: user, privileged: access.privileged });
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }

  if (request.method === 'GET' && url.pathname.startsWith('/api/queue/')) {
    const user = await getUserFromRequest(request);
    const access = await resolveQueueReadAccess(user);
    if (!access.ok) {
      sendJson(response, access.status, access.data);
      return;
    }
    const result = await getQueueTicket(url.pathname.replace('/api/queue/', ''), {
      firebaseUser: user,
      privileged: access.privileged,
    });
    sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    return;
  }

  if (request.method === 'PATCH' && url.pathname.startsWith('/api/queue/')) {
    try {
      const user = await getUserFromRequest(request);
      if (!user) {
        sendJson(response, 401, { message: 'Bạn cần đăng nhập bằng tài khoản quản trị.' });
        return;
      }
      const access = await requireRoles(user, [APP_ROLES.ADMIN]);
      if (!access.ok) {
        sendJson(response, access.status, access.data);
        return;
      }
      const payload = await readBody(request);
      const result = await updateQueueTicket(url.pathname.replace('/api/queue/', ''), payload);
      sendJson(response, result.status, result.ok ? { data: result.data } : result.data);
    } catch {
      sendJson(response, 400, { message: 'Dữ liệu gửi lên không hợp lệ.' });
    }
    return;
  }

  sendJson(response, 404, { message: 'Endpoint không tồn tại' });
}

export async function handleRequest(request, response) {
  try {
    await routeRequest(request, response);
  } catch {
    if (response.headersSent) {
      response.end();
      return;
    }
    sendJson(response, 503, { message: 'Dịch vụ tạm thời không khả dụng. Vui lòng thử lại sau.' });
  }
}

export const server = http.createServer((request, response) => {
  if (/^\/api(?:\/|$)/.test(request.url || '')) return handleRequest(request, response);
  return serveStaticSite(request, response).catch(() => {
    if (!response.headersSent) response.writeHead(500);
    response.end();
  });
});

server.on('error', (error) => {
  if (error?.code === 'EADDRINUSE') {
    console.error(`Cổng ${config.port} đang được sử dụng. Backend MidHealth có thể đã chạy sẵn; hãy dùng instance hiện tại hoặc đặt PORT khác trong .env.`);
    process.exit(1);
  }
  throw error;
});

export function startServer({ runBackgroundWorkers = true } = {}) {
  server.listen(config.port, () => {
    console.log(`MidHealth backend listening on http://localhost:${config.port}`);
  });
  if (!runBackgroundWorkers) return;
  const runEmailWorker = () => processAppointmentEmailOutbox().catch(error => {
    console.warn('Appointment email worker failed:', error?.code || error?.message || 'unknown error');
  });
  setTimeout(runEmailWorker, 5000);
  setInterval(runEmailWorker, 60_000);
  const runPaymentExpiry = async () => {
    try {
      const jobs = [expireStalePendingPayments()];
      if (isPayPalConfigured()) jobs.push(reconcilePendingPayPalOrders());
      const results = await Promise.all(jobs);
      for (const result of results) {
        if (!result.ok) console.warn('Payment reconciliation failed:', result.data?.message || 'unknown error');
      }
    } catch (error) {
      console.warn('Payment reconciliation failed:', error?.code || error?.message || 'unknown error');
    }
  };
  setTimeout(runPaymentExpiry, 5000);
  setInterval(runPaymentExpiry, 60_000);
}

const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectRun) startServer();
