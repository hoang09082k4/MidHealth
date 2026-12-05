const READ_PREFIX = 'midhealth_notification_reads';

function userKey(user) {
  return String(user?.uid || user?.email || user?.phoneNumber || 'guest').trim().toLowerCase();
}

function readStorageKey(user) {
  return `${READ_PREFIX}:${userKey(user)}`;
}

function readReadIds(user) {
  try {
    const data = JSON.parse(localStorage.getItem(readStorageKey(user)) || '[]');
    return new Set(Array.isArray(data) ? data : []);
  } catch {
    return new Set();
  }
}

function saveReadIds(user, ids) {
  try { localStorage.setItem(readStorageKey(user), JSON.stringify([...ids])); } catch { /* Reading notifications still works without browser storage. */ }
}

function parseAppointmentDate(appointment) {
  const dateValue = appointment?.dateValue || appointment?.appointmentDate || appointment?.appointment_date || '';
  const timeValue = String(appointment?.startTime || appointment?.appointmentStartTime || appointment?.appointment_start_time || appointment?.time || '00:00').match(/\d{2}:\d{2}/)?.[0] || '00:00';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) return null;
  const value = new Date(`${dateValue}T${timeValue}:00+07:00`);
  return Number.isNaN(value.getTime()) ? null : value;
}

function appointmentKey(appointment) {
  return appointment?.id || appointment?.appointmentCode || appointment?.ticket || '';
}

function displayPlace(appointment) {
  return appointment?.doctorShortName || appointment?.doctorName || appointment?.hospitalName || appointment?.facilityName || 'Cơ sở y tế';
}

function displayTime(appointment) {
  return [appointment?.dateDisplay, appointment?.time].filter(Boolean).join(' - ');
}

function valueOrEmpty(value) {
  return value === undefined || value === null ? '' : String(value).trim();
}

function firstValue(values) {
  return values.map(valueOrEmpty).find(Boolean) || '';
}

function buildSections(appointment) {
  const patientProfile = appointment?.patientProfile || {};
  const bookingRows = [
    ['Mã phiếu khám', appointment?.appointmentCode || appointment?.ticket],
    ['STT', appointment?.number],
    ['Dịch vụ', appointment?.serviceName],
    ['Chuyên khoa', appointment?.department],
    ['Cơ sở khám', appointment?.hospitalName || appointment?.facilityName || appointment?.doctorName],
    ['Địa chỉ', appointment?.address],
    ['Ngày khám', appointment?.dateDisplay],
    ['Giờ khám', appointment?.time],
    ['Trạng thái', appointment?.status || 'Đã đặt lịch'],
  ].filter(([, value]) => valueOrEmpty(value));

  const patientRows = [
    ['Mã bệnh nhân', appointment?.patientCode],
    ['Họ và tên', firstValue([appointment?.patientName, patientProfile.fullName, patientProfile.name])],
    ['Ngày sinh', firstValue([appointment?.birthDate, patientProfile.birthDate])],
    ['Số điện thoại', firstValue([appointment?.phone, patientProfile.phone])],
    ['Giới tính', firstValue([appointment?.gender, patientProfile.gender])],
    ['Email', firstValue([patientProfile.email, appointment?.patientEmail, appointment?.email])],
    ['Địa chỉ bệnh nhân', firstValue([appointment?.patientAddress, patientProfile.address])],
  ].filter(([, value]) => valueOrEmpty(value));

  return [
    { title: 'Thông tin lịch khám', rows: bookingRows },
    { title: 'Thông tin bệnh nhân', rows: patientRows },
  ].filter((section) => section.rows.length);
}

function appointmentSummary(appointment, place, schedule) {
  const parts = [
    appointment?.appointmentCode ? `Mã phiếu ${appointment.appointmentCode}` : '',
    appointment?.number ? `STT ${appointment.number}` : '',
    place,
    schedule,
  ].filter(Boolean);
  return parts.join(' • ');
}

function notificationPayload(base, appointment, place, schedule, detailMessage, noteItems = []) {
  return {
    ...base,
    summary: appointmentSummary(appointment, place, schedule),
    detailMessage,
    sections: buildSections(appointment),
    notes: noteItems,
    appointmentId: appointmentKey(appointment),
    appointmentCode: appointment?.appointmentCode || appointment?.ticket || '',
    patientName: appointment?.patientName || appointment?.patientProfile?.fullName || appointment?.patientProfile?.name || '',
    place,
    schedule,
  };
}

function makeNotification(type, appointment, now) {
  const key = appointmentKey(appointment);
  const place = displayPlace(appointment);
  const schedule = displayTime(appointment);
  const status = appointment?.status || '';

  if (type === 'reminder') {
    return notificationPayload({
      id: `reminder:${key}`,
      type,
      title: 'Sắp đến lịch khám',
      message: `Bạn có lịch khám tại ${place}${schedule ? `, ${schedule}` : ''}. Vui lòng đến sớm 15 phút.`,
      createdAt: now.toISOString(),
    }, appointment, place, schedule, `Lịch khám của bạn tại ${place} sắp diễn ra${schedule ? ` vào ${schedule}` : ''}. MidHealth nhắc bạn chuẩn bị giấy tờ cần thiết và đến sớm khoảng 15 phút để làm thủ tục.`, [
      'Mang theo CCCD/CMND, thẻ BHYT nếu có và các kết quả khám trước đó.',
      'Nếu không thể đến đúng giờ, bạn nên hủy hoặc đặt lại lịch để tránh ảnh hưởng lượt khám.',
    ]);
  }

  if (type === 'doctor_delay' || type === 'doctor_absent') {
    const absent = type === 'doctor_absent';
    const message = absent ? 'Bác sĩ vắng mặt. Vui lòng liên hệ phòng khám để đổi lịch hoặc hủy và xử lý thanh toán.'
      : `Giờ khám dự kiến trễ khoảng ${appointment.delayMinutes} phút. ${appointment.delayNote || 'Vui lòng theo dõi cập nhật từ phòng khám.'}`;
    return notificationPayload({ id: `${type}:${key}:${absent ? 'absent' : appointment.delayMinutes}`, type,
      title: absent ? 'Bác sĩ vắng mặt' : 'Bác sĩ có thể đến trễ', message, createdAt: now.toISOString() },
    appointment, place, schedule, message);
  }

  if (type === 'rescheduled') {
    const message = `Lịch khám đã được chuyển sang ${place}${schedule ? `, ${schedule}` : ''}. Vui lòng kiểm tra lại phiếu và liên hệ phòng khám nếu bạn không đồng ý.`;
    return notificationPayload({ id: `rescheduled:${key}:${appointment.rescheduledAt}`, type,
      title: 'Lịch khám đã được chuyển', message, createdAt: appointment.rescheduledAt },
    appointment, place, schedule, message);
  }

  if (status === 'Không đến khám') {
    const message = 'Phòng khám đã ghi nhận bạn không đến lịch khám. Nếu bạn đã có mặt, vui lòng liên hệ quầy tiếp nhận để kiểm tra lại.';
    return notificationPayload({ id: `no_show:${key}`, type: 'no_show', title: 'Thông báo không đến khám', message, createdAt: now.toISOString() },
      appointment, place, schedule, message);
  }

  if (status === 'Đã hủy') {
    return notificationPayload({
      id: `cancelled:${key}`,
      type: 'cancelled',
      title: 'Lịch khám đã hủy',
      message: `Lịch khám tại ${place}${schedule ? `, ${schedule}` : ''} đã được hủy.`,
      createdAt: now.toISOString(),
    }, appointment, place, schedule, `Lịch khám tại ${place}${schedule ? `, khung giờ ${schedule}` : ''} đã được cập nhật sang trạng thái hủy. Bạn có thể đặt lịch mới nếu vẫn cần tiếp tục khám.`, [
      'Các thông tin phiếu khám cũ vẫn được giữ trong lịch sử để bạn tra cứu.',
    ]);
  }

  if (status === 'Đã khám') {
    return notificationPayload({
      id: `completed:${key}`,
      type: 'completed',
      title: 'Lịch khám đã hoàn tất',
      message: `Phiếu khám tại ${place} đã được cập nhật trạng thái hoàn tất.`,
      createdAt: now.toISOString(),
    }, appointment, place, schedule, `Phiếu khám tại ${place} đã được ghi nhận hoàn tất. Bạn có thể xem kết quả khám và hướng dẫn chăm sóc trong phiếu khám điện tử.`, [
      'Nếu có thắc mắc về kết quả, hãy liên hệ phòng khám.',
    ]);
  }

  return notificationPayload({
    id: `confirmed:${key}`,
    type: 'confirmed',
    title: 'Đã đặt lịch khám',
    message: `Bạn đã đặt lịch tại ${place}${schedule ? `, khung giờ ${schedule}` : ''}. Mã phiếu ${appointment?.appointmentCode || key}.`,
    createdAt: now.toISOString(),
  }, appointment, place, schedule, `MidHealth đã xác nhận lịch khám của bạn tại ${place}${schedule ? `, khung giờ ${schedule}` : ''}. Vui lòng kiểm tra kỹ thông tin bên dưới để đảm bảo đúng bệnh nhân, ngày khám, giờ khám và cơ sở khám.`, [
    'Bạn nên đến trước giờ khám 15 phút để làm thủ tục tiếp nhận.',
    'Khi đến nơi, cung cấp mã phiếu hoặc STT cho quầy tiếp nhận nếu được yêu cầu.',
  ]);
}

export function buildNotifications(appointments, user) {
  const now = new Date();
  const readIds = readReadIds(user);
  const notifications = [];

  appointments.forEach((appointment) => {
    const key = appointmentKey(appointment);
    if (!key) return;
    notifications.push(makeNotification('confirmed', appointment, now));

    (appointment.specialtyResults || []).forEach((result, index) => {
      if (!result?.completedAt) return;
      const place = result.specialtyName || displayPlace(appointment);
      const doctor = result.doctorName || 'Bác sĩ điều trị';
      const schedule = displayTime(appointment);
      const notification = notificationPayload({
        id: `specialty_result:${key}:${result.stage ?? index}:${result.completedAt}`,
        type: 'specialty_result',
        title: 'Đã có kết quả khám chuyên khoa',
        message: `${doctor} đã lưu kết quả khám tại ${place}.`,
        createdAt: result.completedAt,
      }, appointment, place, schedule,
      `Bác sĩ ${doctor} đã lưu kết quả khám chuyên khoa ${place} vào hồ sơ điện tử của bạn.`,
      ['Mở Hồ sơ khám điện tử và xem mục “Kết quả khám chuyên khoa” của lịch này.']);
      notifications.push(notification);
    });

    if (appointment.rescheduledAt && appointment.status === 'Đã đặt lịch') notifications.push(makeNotification('rescheduled', appointment, now));

    const coordination = appointment.coordinationProposal;
    if (coordination?.status === 'pending' && coordination.target_slot) {
      const target = coordination.target_slot;
      const targetDate = target.slot_date?.split('-').reverse().join('/') || '';
      const targetTime = `${String(target.start_time || '').slice(0, 5)}–${String(target.end_time || '').slice(0, 5)}`;
      const targetAppointment = { ...appointment, doctorName: target.doctor_name || 'Bác sĩ', doctorShortName: target.doctor_name || 'Bác sĩ', dateDisplay: targetDate, time: targetTime };
      const place = target.doctor_name || 'Bác sĩ';
      const schedule = [targetDate, targetTime].filter(Boolean).join(' · ');
      const message = `Trưởng khoa đề xuất đổi lịch sang ${place}${schedule ? `, ${schedule}` : ''}. Mở phiếu khám để xem và xác nhận.`;
      notifications.push(notificationPayload({
        id: `reschedule_proposal:${coordination.id}`,
        type: 'reschedule_proposal',
        title: 'Có đề xuất đổi lịch cần xác nhận',
        message,
        createdAt: coordination.created_at || now.toISOString(),
      }, targetAppointment, place, schedule,
      `${coordination.reason || 'Trưởng khoa gửi một đề xuất đổi lịch.'} Lịch hiện tại chỉ thay đổi sau khi bạn đồng ý.`, [
        'Mở lịch khám để đồng ý đổi lịch hoặc từ chối đề xuất.',
        'Nếu khung giờ đề xuất không phù hợp, hãy liên hệ phòng khám để trao đổi phương án khác.',
      ]));
    }

    if (appointment.clinicianAbsent && ['Đã đặt lịch','Đã xác nhận'].includes(appointment.status)) notifications.push(makeNotification('doctor_absent', appointment, now));
    else if (appointment.delayMinutes > 0 && ['Đã đặt lịch','Đã xác nhận'].includes(appointment.status)) notifications.push(makeNotification('doctor_delay', appointment, now));

    const appointmentDate = parseAppointmentDate(appointment);
    const hoursUntil = appointmentDate ? (appointmentDate.getTime() - now.getTime()) / 36e5 : Infinity;
    if (appointment?.status === 'Đã đặt lịch' && !appointment.clinicianAbsent && hoursUntil >= 0 && hoursUntil <= 24) {
      notifications.push(makeNotification('reminder', appointment, now));
    }
  });

  return notifications
    .map((item) => ({ ...item, read: readIds.has(item.id) }))
    .sort((a, b) => Number(a.read) - Number(b.read) || b.createdAt.localeCompare(a.createdAt));
}

export function markNotificationsRead(user, notificationIds) {
  const readIds = readReadIds(user);
  notificationIds.forEach((id) => readIds.add(id));
  saveReadIds(user, readIds);
}
