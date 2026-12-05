const zone = 'Asia/Ho_Chi_Minh';
const clinicDay = new Intl.DateTimeFormat('en-CA', { timeZone: zone, dateStyle: 'short' });
const dateFormat = new Intl.DateTimeFormat('vi-VN', { timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('vi-VN', { timeZone: zone, dateStyle: 'short', timeStyle: 'short' });
const numberFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });
const rateFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const statusNames = { pending: 'Chờ xác nhận', confirmed: 'Đã xác nhận', completed: 'Đã hoàn tất', cancelled: 'Đã hủy', no_show: 'Không đến' };
const roleNames = { patient: 'Bệnh nhân', doctor: 'Bác sĩ', head: 'Trưởng khoa', staff: 'Nhân viên', admin: 'Quản trị viên' };
const paymentNames = { paid: 'Đã thanh toán', pending: 'Đang xử lý', unpaid: 'Chưa thanh toán', failed: 'Thất bại', refunded: 'Đã hoàn tiền' };
const methodNames = { cash: 'Tiền mặt', counter: 'Tại quầy', paypal: 'PayPal', transfer: 'Chuyển khoản', bank_transfer: 'Chuyển khoản', card: 'Thẻ', other: 'Khác' };

export const reportTabs = [
  ['users', 'Người dùng', 'users'], ['appointments', 'Lịch hẹn', 'calendar'], ['activity', 'Hoạt động khám', 'medical'],
  ['specialty', 'Chuyên khoa', 'layers'], ['payments', 'Thanh toán', 'coins'],
];
export const reportSources = { all: 'Toàn bộ dữ liệu', regular: 'Hoạt động phòng khám', synthetic: 'Dữ liệu mô phỏng' };
export const clinicToday = () => clinicDay.format(new Date());
export const shiftDate = (value, days) => new Date(Date.parse(value + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
export const dayCount = (from, to) => (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
export const formatDate = value => value ? dateFormat.format(new Date(value + 'T00:00:00+07:00')) : '—';
export const formatStamp = value => value ? timeFormat.format(new Date(value)) : '—';
export const formatNumber = value => numberFormat.format(Number(value || 0));

export function formatValue(value, type) {
  if (value == null || (type !== 'text' && type !== 'date' && !Number.isFinite(Number(value)))) return '—';
  switch (type) {
    case 'text': return String(value);
    case 'date': return formatDate(value);
    case 'money': return formatNumber(value) + ' ₫';
    case 'rate': return rateFormat.format(value) + '%';
    case 'change': return (value > 0 ? '+' : '') + rateFormat.format(value) + '%';
    case 'minutes': return formatNumber(value) + ' phút';
    default: return formatNumber(value);
  }
}

export function compare(value, previous, type) {
  if (value == null || previous == null) return null;
  const change = type === 'rate' ? value - previous : previous ? (value - previous) / previous * 100 : null;
  if (change === null) return null;
  return Math.round(change * 10) / 10;
}

function column(key, label, type = 'count') { return { key, label, type }; }
const nameColumn = label => column('name', label, 'text');
const changeColumn = column('change', 'So với kỳ trước', 'change');
const dateColumn = column('date', 'Ngày khám', 'date');
const visitColumn = column('appointments', 'Lịch khám');
const completeColumn = column('completed', 'Hoàn tất');
const shareColumn = column('share', 'Tỷ trọng', 'rate');
const percentage = (value, total) => total ? (value / total) * 100 : null;

function daily(report) {
  const rows = new Map((report.byDate || []).map(row => [row.date, row]));
  return Array.from({ length: dayCount(report.from, report.to) }, (_, index) => {
    const date = shiftDate(report.from, index);
    return rows.get(date) || { date };
  });
}

function statistics(values, previous, definitions) {
  return definitions.map(([key, label, icon, type = 'count', hint]) => ({
    key, label, icon, type, hint, value: values[key], previous: previous?.[key],
  }));
}

function distributions(values, labels) {
  const total = Object.keys(labels).reduce((sum, key) => sum + Number(values?.[key] || 0), 0);
  return Object.entries(labels).map(([key, name]) => ({ key, name, value: Number(values?.[key] || 0), share: percentage(Number(values?.[key] || 0), total) }));
}

function changeRows(rows, previous, key, value) {
  const byKey = new Map((previous || []).map(row => [row[key], row[value]]));
  return (rows || []).map(row => ({ ...row, change: compare(row[value], byKey.get(row[key]) ?? (previous ? 0 : null)) }));
}

function series(key, label, type = 'count') { return { key, label, type }; }
function table(key, title, rows, columns, { total, note } = {}) { return { key, title, rows, columns, total, note }; }
function ranked(rows, key) {
  return [...rows].filter(row => Number(row[key]) > 0).sort((a, b) => b[key] - a[key]).slice(0, 6).map(row => ({
    key: row.key || row.specialtyId || row.name, name: row.name, value: row[key],
  }));
}

function usersView(current, previous) {
  const specialties = changeRows(current.bySpecialty, previous?.bySpecialty, 'key', 'patients').sort((a, b) => b.patients - a.patients);
  const roleRows = changeRows(current.byRole, previous?.byRole, 'key', 'accounts').map(row => ({ ...row, name: roleNames[row.key] || row.key }));
  const byRole = [...roleRows].sort((a, b) => b.accounts - a.accounts);
  return {
    metrics: statistics(current, previous, [
      ['accounts', 'Tổng tài khoản', 'users', 'count', 'Tài khoản đã tạo đến cuối kỳ'],
      ['newAccounts', 'Người dùng mới', 'plus'],
      ['patients', 'Bệnh nhân có lịch', 'calendar', 'count', 'Tài khoản bệnh nhân có lịch hẹn trong kỳ'],
      ['returnRate', 'Tỷ lệ quay lại', 'refresh', 'rate', 'Tỷ lệ bệnh nhân đã khám ở cả kỳ này và kỳ trước trên số bệnh nhân đã khám trong kỳ này'],
    ]),
    trend: { title: 'Xu hướng người dùng', rows: daily(current), series: [series('patients', 'Bệnh nhân có lịch'), series('newAccounts', 'Tài khoản mới')] },
    distribution: { title: 'Người dùng theo vai trò', label: 'Tài khoản', rows: byRole.map(row => ({ ...row, value: row.accounts })) },
    ranking: { title: 'Bệnh nhân theo chuyên khoa', rows: ranked(specialties, 'patients') },
    tables: [
      table('specialty', 'Người dùng theo chuyên khoa', specialties, [
        nameColumn('Chuyên khoa'), column('patients', 'Bệnh nhân có lịch'), column('newPatients', 'Tài khoản mới'),
        column('completedPatients', 'Bệnh nhân đã khám'), column('returnRate', 'Tỷ lệ quay lại', 'rate'), changeColumn,
      ], { total: { ...current, name: 'Tổng cộng', change: compare(current.patients, previous?.patients) },
        note: 'Tổng cộng đếm theo tài khoản duy nhất. Tỷ lệ quay lại tính trên bệnh nhân đã hoàn tất lượt khám trong kỳ và từng hoàn tất lượt khám ở kỳ liền trước.' }),
      table('role', 'Người dùng theo vai trò', byRole, [
        nameColumn('Vai trò'), column('accounts', 'Tổng tài khoản'), column('newAccounts', 'Tài khoản mới'), changeColumn,
      ], { total: { ...current, name: 'Tổng cộng', change: compare(current.accounts, previous?.accounts) } }),
    ],
  };
}

function paymentsView(current, previous) {
  const methods = changeRows(current.byMethod, previous?.byMethod, 'key', 'paidAmount')
    .map(row => ({ ...row, name: methodNames[row.key] || row.key })).sort((a, b) => b.paidAmount - a.paidAmount);
  const days = daily(current).map(row => ({ ...row, paidAmount: row.paidAmount || 0 }));
  const statuses = distributions(current, paymentNames);
  return {
    metrics: statistics(current, previous, [
      ['paidAmount', 'Tổng đã thanh toán', 'coins', 'money', 'Tổng khoản ở trạng thái đã thanh toán, theo ngày khám'],
      ['paid', 'Giao dịch đã thu', 'check'], ['pending', 'Giao dịch đang xử lý', 'clock'],
      ['refundedAmount', 'Tổng khoản hoàn tiền', 'history', 'money'],
    ]),
    trend: { title: 'Thanh toán theo ngày khám', rows: days, series: [series('paidAmount', 'Đã thanh toán', 'money')] },
    distribution: { title: 'Trạng thái thanh toán', label: 'Giao dịch', rows: statuses },
    ranking: { title: 'Đã thu theo phương thức', rows: ranked(methods, 'paidAmount'), type: 'money' },
    tables: [
      table('method', 'Thanh toán theo phương thức', methods, [
        nameColumn('Phương thức'), column('transactions', 'Giao dịch'), column('paid', 'Đã thu'),
        column('pending', 'Đang xử lý'), column('refunded', 'Hoàn tiền'), column('paidAmount', 'Đã thanh toán', 'money'), changeColumn,
      ], { total: { ...current, name: 'Tổng cộng', transactions: statuses.reduce((sum, row) => sum + row.value, 0), change: compare(current.paidAmount, previous?.paidAmount) },
        note: 'Số tiền được tổng hợp theo ngày khám của lịch hẹn gắn với giao dịch.' }),
      table('day', 'Thanh toán theo ngày khám', days, [dateColumn, column('paidAmount', 'Đã thanh toán', 'money')]),
      table('status', 'Thanh toán theo trạng thái', statuses, [nameColumn('Trạng thái'), column('value', 'Giao dịch'), shareColumn]),
    ],
  };
}

function visitMetrics(report) {
  if (!report) return null;
  return {
    ...report, cancellationRate: percentage(report.appointmentStatuses?.cancelled || 0, report.appointments),
    completionRate: percentage(report.completed, report.appointments),
    specialtyCount: report.bySpecialty?.length || 0,
  };
}

function visitsView(tab, current, previous) {
  const activity = tab === 'activity';
  const specialty = tab === 'specialty';
  const data = visitMetrics(current);
  const previousData = visitMetrics(previous);
  const days = daily(current).map(row => ({ ...row, appointments: row.appointments || 0, completed: row.completed || 0 }));
  const statuses = distributions(current.appointmentStatuses, statusNames);
  const fields = [[ 'appointments', 'Tổng lịch khám', 'calendar' ], ['patients', 'Hồ sơ bệnh nhân', 'users'],
    ['completed', 'Lịch đã hoàn tất', 'check'], ['completionRate', 'Tỷ lệ hoàn tất', 'activity', 'rate']];
  if (activity) fields.splice(2, 2, ['prescriptionItems', 'Dòng thuốc kê', 'file'], ['materialItems', 'Dòng vật tư', 'layers']);
  if (specialty) fields.splice(1, 1, ['specialtyCount', 'Chuyên khoa có lịch', 'layers']);
  const specialtyRows = changeRows(current.bySpecialty, previous?.bySpecialty, 'specialtyId', 'appointments')
    .map(row => ({ ...row, key: row.specialtyId, rate: percentage(row.completed, row.appointments) }))
    .sort((a, b) => b.appointments - a.appointments);
  const doctors = (current.byDoctor || []).map(row => ({ ...row, key: row.doctorId }));
  const dates = table('day', 'Kết quả theo ngày khám', days, [dateColumn, visitColumn, completeColumn]);
  const bySpecialty = table('specialty', 'Kết quả theo chuyên khoa', specialtyRows, [
    nameColumn('Chuyên khoa'), visitColumn, completeColumn, column('rate', 'Tỷ lệ hoàn tất', 'rate'), changeColumn,
  ], { total: { ...data, rate: data.completionRate, name: 'Tổng cộng', change: compare(current.appointments, previous?.appointments) } });
  const byDoctor = table('doctor', 'Hoạt động khám theo bác sĩ', doctors, [
    nameColumn('Bác sĩ'), column('encounters', 'Lượt xử lý'), column('completed', 'Lượt hoàn tất'), column('avgMinutes', 'Thời gian trung bình', 'minutes'),
  ], { note: 'Một lịch hẹn có thể phát sinh nhiều lượt xử lý khi chuyển khám.' });
  const materials = [
    ['medicine-khoa', 'Thuốc kê theo chuyên khoa', current.medicineBySpecialty, 'Chuyên khoa'],
    ['medicine-bs', 'Thuốc kê theo bác sĩ', current.medicineByDoctor, 'Bác sĩ'],
    ['material-khoa', 'Vật tư theo chuyên khoa', current.materialBySpecialty, 'Chuyên khoa'],
    ['material-bs', 'Vật tư theo bác sĩ', current.materialByDoctor, 'Bác sĩ'],
  ].map(([key, title, rows, entity]) => table(key, title, rows || [], [
    nameColumn(entity), column('items', 'Số dòng'), column('quantity', 'Lượng ghi nhận'),
  ], { note: 'Số lượng theo đơn vị đã nhập trên từng dòng.' }));
  return {
    metrics: statistics(data, previousData, fields),
    trend: { title: activity ? 'Lịch hoàn tất theo ngày' : 'Xu hướng lịch khám', rows: days,
      series: activity ? [series('completed', 'Hoàn tất')] : [series('appointments', 'Tổng lịch khám'), series('completed', 'Hoàn tất')] },
    distribution: { title: 'Trạng thái lịch hẹn', label: 'Lịch khám', rows: statuses },
    ranking: { title: activity ? 'Lượt xử lý theo bác sĩ' : 'Lịch khám theo chuyên khoa',
      rows: activity ? ranked(doctors, 'encounters') : ranked(specialtyRows, 'appointments') },
    tables: activity ? [byDoctor, ...materials, dates] : specialty ? [bySpecialty, byDoctor] : [
      dates, table('status', 'Lịch khám theo trạng thái', statuses, [nameColumn('Trạng thái'), column('value', 'Lịch khám'), shareColumn]), bySpecialty,
    ],
  };
}

export function reportView(tab, current, previous) {
  if (tab === 'users') return usersView(current, previous);
  if (tab === 'payments') return paymentsView(current, previous);
  return visitsView(tab, current, previous);
}
