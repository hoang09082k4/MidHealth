import { validDate } from './booking_policy.js';

const entry = (action, title) => ({ action, title });
const catalog = {
  user_updated: entry('update', 'Cập nhật tài khoản'),
  user_password_reset: entry('update', 'Cấp lại mật khẩu'),
  doctor_account_created: entry('create', 'Tạo tài khoản bác sĩ'),
  staff_account_created: entry('create', 'Tạo tài khoản nhân viên'),
  patient_account_created: entry('create', 'Tạo tài khoản bệnh nhân'),
  clinic_profile_updated: entry('update', 'Cập nhật thông tin phòng khám'),
  appointment_created: entry('create', 'Tạo lịch hẹn'),
  appointment_received: entry('create', 'Đặt lịch khám'),
  appointment_status_updated: entry('update', 'Cập nhật trạng thái lịch hẹn'),
  appointment_checked_in: entry('process', 'Tiếp nhận người bệnh'),
  appointment_counter_payment_settled: entry('process', 'Thu phí tại quầy'),
  appointment_emergency_handoff: entry('process', 'Tiếp nhận ca khẩn cấp'),
  appointment_rescheduled: entry('update', 'Chuyển lịch khám'),
  appointment_rescheduled_by_patient: entry('update', 'Người bệnh đổi lịch khám'),
  appointment_cancelled_by_patient: entry('cancel', 'Người bệnh hủy lịch'),
  appointment_cancelled_by_payment: entry('cancel', 'Hủy lịch do thanh toán'),
  appointment_reschedule_proposal_accepted: entry('process', 'Chấp nhận lịch thay thế'),
  appointment_reschedule_proposal_declined: entry('process', 'Từ chối lịch thay thế'),
  clinician_marked_absent: entry('update', 'Ghi nhận bác sĩ vắng mặt'),
  clinician_delay_updated: entry('update', 'Cập nhật giờ trễ'),
  staff_appointment_confirm: entry('process', 'Xác nhận lịch hẹn'),
  staff_appointment_cancel: entry('cancel', 'Hủy lịch hẹn tại quầy'),
  staff_appointment_reschedule: entry('update', 'Chuyển lịch tại quầy'),
  staff_appointment_no_show: entry('update', 'Ghi nhận người bệnh không đến'),
  'schedule.slot_created': entry('create', 'Mở khung giờ làm việc'),
  'schedule.slot_updated': entry('update', 'Cập nhật khung giờ làm việc'),
  'schedule.slot_closed': entry('cancel', 'Đóng khung giờ làm việc'),
  'schedule.unavailability_set': entry('update', 'Ghi nhận giờ không làm việc'),
  'schedule.unavailability_cleared': entry('update', 'Gỡ giờ không làm việc'),
  'schedule.proposal_submitted': entry('create', 'Gửi đề xuất lịch làm việc'),
  'schedule.proposal_approved': entry('process', 'Duyệt đề xuất lịch làm việc'),
  'schedule.proposal_rejected': entry('process', 'Từ chối đề xuất lịch làm việc'),
  'clinical.catalog_item_added': entry('create', 'Thêm mục thư viện lâm sàng'),
  'clinical.catalog_item_updated': entry('update', 'Cập nhật thư viện lâm sàng'),
  'clinical.catalog_item_archived': entry('update', 'Ẩn mục thư viện lâm sàng'),
  'clinical.visit_finalized': entry('process', 'Hoàn tất hồ sơ lượt khám'),
  'clinical.encounter_accepted': entry('process', 'Tiếp nhận người bệnh vào khám'),
  'clinical.referral_checked_in': entry('process', 'Tiếp nhận lượt chuyển khám'),
  'clinical.prescription_saved': entry('update', 'Lưu đơn thuốc'),
  'clinical.no_prescription_recorded': entry('update', 'Ghi nhận không kê thuốc'),
  'clinical.note_addendum_added': entry('update', 'Bổ sung ghi chú hồ sơ khám'),
  'clinical.specialty_exam_recorded': entry('update', 'Ghi kết quả khám chuyên khoa'),
  'clinical.specialty_result_updated': entry('update', 'Chỉnh sửa kết quả khám chuyên khoa'),
  'clinical.specialty_result_details_recorded': entry('update', 'Bổ sung chi tiết kết quả khám'),
  'clinical.patient_health_profile_updated': entry('update', 'Cập nhật hồ sơ sức khỏe'),
  'doctor.leave_requested': entry('create', 'Gửi yêu cầu nghỉ phép'),
  'doctor.leave_resubmitted': entry('update', 'Gửi lại yêu cầu nghỉ phép'),
  'doctor.leave_approved': entry('process', 'Duyệt yêu cầu nghỉ phép'),
  'doctor.leave_rejected': entry('process', 'Từ chối yêu cầu nghỉ phép'),
  'doctor.leave_withdrawn': entry('cancel', 'Rút yêu cầu nghỉ phép'),
  'doctor.leave_reschedule_proposed': entry('create', 'Đề xuất lịch thay thế'),
  'doctor.leave_referral_reschedule_proposed': entry('create', 'Đề xuất lịch chuyển khám thay thế'),
  'department_task.created': entry('create', 'Tạo công việc điều phối'),
  'department_task.status_changed': entry('update', 'Cập nhật công việc điều phối'),
  'consultation.requested': entry('create', 'Gửi yêu cầu hội chẩn'),
  'consultation.assigned': entry('process', 'Phân công hội chẩn'),
  'consultation.approved': entry('process', 'Duyệt yêu cầu hội chẩn'),
  'consultation.rejected': entry('process', 'Từ chối hội chẩn'),
  'consultation.accepted': entry('process', 'Tiếp nhận hội chẩn'),
  'consultation.completed': entry('process', 'Hoàn tất hội chẩn'),
  'medical_record_review.opened': entry('create', 'Mở yêu cầu rà soát hồ sơ'),
  slot_created: entry('create', 'Tạo khung giờ làm việc'),
  slot_updated: entry('update', 'Cập nhật khung giờ làm việc'),
  slot_toggled: entry('update', 'Đổi trạng thái khung giờ'),
  slot_deleted: entry('cancel', 'Xóa khung giờ làm việc'),
  workspace_submitted: entry('create', 'Gửi hồ sơ đơn vị'),
  workspace_resubmitted: entry('update', 'Gửi lại hồ sơ đơn vị'),
  workspace_updated: entry('update', 'Cập nhật hồ sơ đơn vị'),
  workspace_reviewed: entry('process', 'Xét duyệt hồ sơ đơn vị'),
  patient_profile_ownership_repair: entry('update', 'Sửa liên kết hồ sơ bệnh nhân'),
  catalog_accounts_synced: entry('process', 'Đồng bộ tài khoản danh mục'),
  health_article_created: entry('create', 'Tạo bài viết sức khỏe'),
};

const supportedRoles = ['admin', 'staff', 'doctor', 'head', 'patient', 'system'];
const knownResults = ['success', 'failure'];
const identifier = /^[a-z][a-z0-9_.-]{0,79}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const uid = /^[A-Za-z0-9_:-]{1,128}$/;
const fail = (status, message) => ({ ok: false, status, data: { message } });
const scalar = value => typeof value === 'string' ? value.trim() : '';
const normalizeSearch = value => value.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();
const eventTypes = Object.keys(catalog);

function maskActorEmail(value) {
  const [name, domain] = String(value || '').split('@');
  return name && domain ? name[0] + '•••@' + domain : '';
}

function cleanMetadata(value) {
  if (Array.isArray(value)) return value.map(cleanMetadata);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) =>
    !/(?:password|passcode|token|secret|session|authorization|cookie|credential|otp|firebase_?uid|archived_?(?:uid|email)|previous_?email)/i.test(key),
  ).map(([key, item]) => [key, cleanMetadata(item)]));
}

async function searchTerms(client, search) {
  const pattern = '%' + search.replaceAll('_', '\\_') + '%';
  const terms = [`message.ilike.${pattern}`, `actor_email.ilike.${pattern}`, `event_type.ilike.${pattern}`,
    `entity_type.ilike.${pattern}`, `metadata->>appointmentCode.ilike.${pattern}`];
  if (uuid.test(search)) terms.push(`id.eq.${search}`, `entity_id.eq.${search}`);
  const matches = eventTypes.filter(type => normalizeSearch(catalog[type].title).includes(normalizeSearch(search)));
  if (matches.length) terms.push(`event_type.in.(${matches.join(',')})`);
  // Match actor display names and the appointment code used at reception.
  const [actors, tickets] = await Promise.all([
    client.from('app_users').select('firebase_uid').neq('role', 'patient').ilike('full_name', pattern).limit(100),
    client.from('queue_tickets').select('appointment_id').ilike('appointment_code', pattern).not('appointment_id', 'is', null).limit(100),
  ]);
  const actorIds = [...new Set((actors.data || []).map(row => row.firebase_uid).filter(value => uid.test(value)))];
  const bookingIds = [...new Set((tickets.data || []).map(row => row.appointment_id).filter(value => uuid.test(value)))];
  if (actorIds.length) terms.push(`actor_firebase_uid.in.(${actorIds.join(',')})`);
  if (bookingIds.length) terms.push(`and(entity_type.eq.appointment,entity_id.in.(${bookingIds.join(',')}))`);
  return terms.join(',');
}

async function enrichEvents(client, rows) {
  const actorIds = [...new Set(rows.filter(row => row.actor_role !== 'patient').map(row => row.actor_firebase_uid).filter(Boolean))];
  const appointmentIds = [...new Set(rows.filter(row => row.entity_type === 'appointment').map(row => row.entity_id).filter(Boolean))];
  const [people, tickets] = await Promise.all([
    actorIds.length ? client.from('app_users').select('firebase_uid,full_name,avatar_url').in('firebase_uid', actorIds) : { data: [] },
    appointmentIds.length ? client.from('queue_tickets').select('appointment_id,appointment_code')
      .in('appointment_id', appointmentIds).not('appointment_code', 'is', null).order('created_at').order('id') : { data: [] },
  ]);
  const actors = new Map((people.data || []).map(person => [person.firebase_uid, person]));
  const codes = new Map();
  for (const ticket of tickets.data || []) if (!codes.has(ticket.appointment_id)) codes.set(ticket.appointment_id, ticket.appointment_code);
  return rows.map(row => {
    const person = row.actor_role === 'patient' ? null : actors.get(row.actor_firebase_uid);
    const { actor_firebase_uid: _uid, ...event } = row;
    return {
      ...event, metadata: cleanMetadata(row.metadata || {}),
      actor_email: row.actor_role === 'patient' ? maskActorEmail(row.actor_email) : row.actor_email,
      actor_name: person?.full_name || null, actor_avatar: person?.avatar_url || null,
      entity_code: row.entity_type === 'appointment' ? codes.get(row.entity_id) || scalar(row.metadata?.appointmentCode) || null : null,
      action: catalog[row.event_type]?.action || 'other', title: catalog[row.event_type]?.title || null,
      outcome: knownResults.includes(row.metadata?.outcome) ? row.metadata.outcome : 'success',
    };
  });
}

export async function queryAdminAuditEvents(client, filters = {}) {
  const page = Math.max(1, Math.min(100000, Number.parseInt(filters.page, 10) || 1));
  const pageSize = Math.max(5, Math.min(100, Number.parseInt(filters.pageSize, 10) || 50));
  const { eventType, actorRole, entityType, action, outcome, accountId, from, to } = Object.fromEntries(
    ['eventType', 'actorRole', 'entityType', 'action', 'outcome', 'accountId', 'from', 'to'].map(key => [key, scalar(filters[key])]),
  );
  const search = scalar(filters.search).normalize('NFC').replace(/[^\p{L}\p{N}@._\-\s]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
  const requestedSnapshot = scalar(filters.snapshot);
  if (requestedSnapshot && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(requestedSnapshot)) return fail(400, 'Mốc xuất nhật ký không hợp lệ.');
  if (requestedSnapshot && (!Number.isFinite(Date.parse(requestedSnapshot)) || new Date(requestedSnapshot).toISOString() !== requestedSnapshot)) {
    return fail(400, 'Mốc xuất nhật ký không hợp lệ.');
  }
  const now = new Date().toISOString();
  const snapshot = requestedSnapshot && requestedSnapshot < now ? requestedSnapshot : now;
  if ((from && !validDate(from)) || (to && !validDate(to)) || (from && to && from > to)) return fail(400, 'Khoảng ngày lọc nhật ký không hợp lệ.');
  if ((eventType && !identifier.test(eventType)) || (entityType && !identifier.test(entityType))
    || (actorRole && !supportedRoles.includes(actorRole)) || (accountId && !uuid.test(accountId))
    || (action && !['create', 'update', 'cancel', 'process', 'other'].includes(action))
    || (outcome && !knownResults.includes(outcome))) return fail(400, 'Bộ lọc nhật ký không hợp lệ.');

  let query = client.from('admin_events')
    .select('id,actor_firebase_uid,actor_email,actor_role,event_type,entity_type,entity_id,message,metadata,created_at', { count: 'exact' })
    .lte('created_at', snapshot).order('created_at', { ascending: filters.sort === 'asc' }).order('id', { ascending: true });
  if (accountId) query = query.eq('entity_type', 'app_user').eq('entity_id', accountId);
  if (eventType) query = query.eq('event_type', eventType);
  if (actorRole) query = query.eq('actor_role', actorRole);
  if (entityType) query = query.eq('entity_type', entityType);
  if (action === 'other') {
    query = query.not('event_type', 'in', '(' + eventTypes.join(',') + ')');
  } else if (action) {
    query = query.in('event_type', eventTypes.filter(type => catalog[type].action === action));
  }
  if (outcome === 'failure') query = query.eq('metadata->>outcome', 'failure');
  if (outcome === 'success') query = query.or('metadata->>outcome.eq.success,metadata->>outcome.is.null');
  if (search) query = query.or(await searchTerms(client, search));
  if (from) query = query.gte('created_at', from + 'T00:00:00+07:00');
  if (to) {
    const next = new Date(Date.parse(to + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
    query = query.lt('created_at', next + 'T00:00:00+07:00');
  }
  const offset = (page - 1) * pageSize;
  const { data, count, error } = await query.range(offset, offset + pageSize - 1);
  if (error) return fail(503, 'Không thể tải nhật ký. Vui lòng thử lại.');
  const total = Number(count || 0);
  const events = filters.enrich === false ? (data || []).map(({ actor_firebase_uid: _uid, ...event }) => ({
    ...event, actor_email: event.actor_role === 'patient' ? maskActorEmail(event.actor_email) : event.actor_email,
    metadata: cleanMetadata(event.metadata || {}), title: catalog[event.event_type]?.title || null,
  })) : await enrichEvents(client, data || []);
  return { ok: true, status: 200, data: { events, page, pageSize, total, snapshot, totalPages: Math.max(1, Math.ceil(total / pageSize)) } };
}
