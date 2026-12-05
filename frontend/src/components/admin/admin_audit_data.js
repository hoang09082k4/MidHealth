export const auditRoles = {
  admin: 'Quản trị viên', staff: 'Nhân viên', doctor: 'Bác sĩ', head: 'Trưởng khoa', patient: 'Người bệnh', system: 'Hệ thống',
};

export const auditActions = {
  create: ['Tạo mới', 'plus', 'success'], update: ['Cập nhật', 'edit', 'info'],
  cancel: ['Hủy', 'close', 'danger'], process: ['Xử lý', 'clipboard', 'violet'], other: ['Khác', 'history', 'neutral'],
};

export const auditEntities = {
  appointment: ['Lịch hẹn', 'calendar'], app_user: ['Tài khoản', 'users'], doctor: ['Bác sĩ', 'user'],
  patient_medical_profile: ['Hồ sơ bệnh nhân', 'file'], appointment_slot: ['Khung giờ làm việc', 'clock'],
  doctor_schedule_proposal: ['Đề xuất lịch làm việc', 'calendar'], clinic: ['Thông tin phòng khám', 'settings'],
  clinical_encounter: ['Lượt khám', 'medical'], system: ['Hệ thống', 'grid'], doctor_leave_request: ['Yêu cầu nghỉ phép', 'calendar'],
  doctor_consultation_request: ['Yêu cầu hội chẩn', 'users'], doctor_medical_record_review: ['Rà soát hồ sơ', 'file'],
  doctor_clinical_catalog: ['Thư viện lâm sàng', 'layers'], department_task: ['Công việc điều phối', 'clipboard'],
  patient_profiles: ['Hồ sơ bệnh nhân', 'file'], provider_workspace: ['Hồ sơ đơn vị', 'medical'],
  catalog: ['Danh mục', 'layers'], health_article: ['Bài viết sức khỏe', 'file'],
};

export const auditOutcomes = { success: ['Thành công', 'check', 'success'], failure: ['Thất bại', 'close', 'danger'] };

const statuses = {
  active: 'Đang hoạt động', disabled: 'Đã khóa', pending: 'Chờ xử lý', confirmed: 'Đã xác nhận',
  completed: 'Đã hoàn tất', cancelled: 'Đã hủy', no_show: 'Không đến', paid: 'Đã thanh toán',
  unpaid: 'Chưa thanh toán', refunded: 'Đã hoàn tiền',
};
const fields = {
  role: 'Vai trò', status: 'Trạng thái', slotId: 'Mã khung giờ', appointmentDate: 'Ngày khám',
  appointmentStartTime: 'Giờ khám', name: 'Tên phòng khám', intro: 'Giới thiệu',
  shortDescription: 'Mô tả ngắn', hours: 'Giờ làm việc', onlineBooking: 'Cấu hình đặt lịch',
  logo: 'Logo', cover: 'Ảnh bìa', type: 'Loại hình', scale: 'Quy mô', website: 'Website',
  address: 'Địa chỉ', phone: 'Điện thoại', email: 'Email', depositPercent: 'Tỷ lệ tiền cọc',
  socialLinks: 'Mạng xã hội', reason: 'Lý do', minutes: 'Số phút trễ', changed_at: 'Ghi nhận lúc',
  doctorId: 'Mã bác sĩ', specialtyId: 'Mã chuyên khoa', slotDate: 'Ngày làm việc',
  capacity: 'Sức chứa', amount_due: 'Số tiền còn lại', payment_review_required: 'Cần đối soát',
  channel: 'Kênh', ip: 'Địa chỉ IP', ip_address: 'Địa chỉ IP', device: 'Thiết bị', user_agent: 'Trình duyệt',
  action: 'Tác vụ', patient_confirmed: 'Người bệnh đã xác nhận', isActive: 'Đang mở',
  appointmentCode: 'Mã lịch hẹn', previous_app_user_id: 'Mã tài khoản trước',
};
const dateTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export const auditTime = value => {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return '—';
  const { day, month, year, hour, minute, second } = Object.fromEntries(dateTime.formatToParts(date).map(part => [part.type, part.value]));
  return `${day}/${month}/${year} ${hour}:${minute}:${second}`;
};

export function auditActor(event) {
  if (event.actor_role !== 'patient') return event.actor_name || event.actor_email || 'Hệ thống';
  const [name, domain] = String(event.actor_email || '').split('@');
  return name && domain ? name[0] + '•••@' + domain : 'Người bệnh';
}

export function auditDescription(event) {
  const metadata = event.metadata || {};
  const title = event.title || event.message || 'Hoạt động đã ghi nhận';
  if (event.outcome === 'failure' || metadata.outcome === 'failure') return event.message || title;
  if (event.event_type === 'appointment_status_updated') {
    const status = metadata.status_after || metadata.status;
    if (status) return title + ' · ' + (statuses[status] || status);
  }
  if (event.event_type === 'clinician_delay_updated' && Number.isFinite(metadata.minutes)) return title + ' · ' + metadata.minutes + ' phút';
  return title;
}

export function auditField(key) { return fields[key] || key; }

export function auditValue(key, value) {
  if (value == null || value === '') return '—';
  if (key === 'status' && typeof value === 'string') return statuses[value] || value;
  if (key === 'role' && typeof value === 'string') return auditRoles[value] || value;
  if (key === 'depositPercent') return value + '%';
  if (key === 'changed_at') return auditTime(value);
  if (typeof value === 'boolean') return value ? 'Có' : 'Không';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function auditDetails(metadata = {}) {
  const plain = value => value && typeof value === 'object' && !Array.isArray(value);
  const before = plain(metadata.before) ? { ...metadata.before } : {};
  const after = plain(metadata.after) ? { ...metadata.after } : {};
  const used = new Set(['before', 'after', 'outcome']);
  function readLegacy(key, left, right) {
    if (!Object.hasOwn(metadata, right)) return;
    if (Object.hasOwn(metadata, left) && !Object.hasOwn(before, key)) before[key] = metadata[left];
    if (!Object.hasOwn(after, key)) after[key] = metadata[right];
    used.add(left);
    used.add(right);
  }
  readLegacy('role', 'previousRole', 'role');
  readLegacy('status', 'previousStatus', 'status');
  readLegacy('status', 'status_before', 'status_after');
  readLegacy('status', 'previous_status', 'current_status');
  readLegacy('status', 'fromStatus', 'toStatus');
  readLegacy('isActive', 'previousActive', 'nextActive');
  readLegacy('capacity', 'previousCapacity', 'nextCapacity');
  readLegacy('slotId', 'previous_slot_id', 'current_slot_id');
  const changes = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  return { before, after, changes, supplemental: Object.entries(metadata).filter(([key, value]) => value != null && !used.has(key)) };
}
