import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { getSpecialtyWorkflow } from '../frontend/src/lib/specialty_workflows.js';
import { getExistingMidAdminSession } from './demo-admin-auth.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.MIDHEALTH_DEMO_LOCAL ||= '1';
const artifactDirectory = path.join(root, 'artifacts', 'demo-data');
const credentialsPath = path.join(artifactDirectory, 'credentials.json');
const apiUrl = process.env.MIDHEALTH_DEMO_API_URL || 'http://127.0.0.1:4180';
const authUrl = process.env.MIDHEALTH_DEMO_FIREBASE_URL || 'http://127.0.0.1:9099';
const apiKey = 'midhealth-local-demo-api-key';
const demoDoctorSlug = 'midhealth-local-demo-noi-tong-quat';
const patientAccountCount = 100;
const expectedAppointmentCount = 150;
const completedVisitCount = 50;
const cancellationCount = 15;
const ordinaryBookingCount = 50;

const caseTypes = [
  {
    key: 'heartburn', complaint: 'Ợ nóng tái diễn sau bữa tối',
    symptoms: 'Người bệnh mô tả cảm giác nóng sau xương ức sau một số bữa ăn, xuất hiện không liên tục; không ghi nhận khó nuốt, nôn ra máu hoặc đi tiêu phân đen theo khai thác.',
    diagnosis: 'Ợ nóng tái diễn, hiện ổn định; cần theo dõi đáp ứng và dấu hiệu cảnh báo.',
    exam: 'Toàn trạng ổn định, bụng mềm, không ghi nhận dấu hiệu bất thường cấp qua thăm khám mô phỏng.',
    plan: 'Trao đổi yếu tố khởi phát, cách theo dõi triệu chứng và thời điểm đánh giá lại; rà soát tương tác và tiền sử thuốc trước khi dùng thuốc.',
    instructions: 'Ghi nhật ký bữa ăn và triệu chứng; liên hệ cơ sở khám nếu triệu chứng tăng, kéo dài hoặc xuất hiện dấu hiệu cảnh báo.',
    followUpPurpose: 'Đánh giá lại tần suất ợ nóng và đáp ứng sau đợt theo dõi.',
    followUpInstructions: 'Mang theo nhật ký triệu chứng và danh sách thuốc đang sử dụng.',
  },
  {
    key: 'rhinitis', complaint: 'Hắt hơi và ngứa mũi theo mùa',
    symptoms: 'Hắt hơi từng đợt, chảy mũi trong và ngứa mũi khi tiếp xúc bụi/phấn hoa; không ghi nhận khó thở hoặc sốt theo khai thác.',
    diagnosis: 'Triệu chứng viêm mũi dị ứng theo mùa, chưa ghi nhận dấu hiệu nặng trong lần khám mô phỏng.',
    exam: 'Toàn trạng ổn định; niêm mạc mũi hơi sung huyết, không ghi nhận dịch tiết bất thường qua thăm khám mô phỏng.',
    plan: 'Rà soát yếu tố tiếp xúc và tiền sử dị ứng; thống nhất cách theo dõi triệu chứng và đánh giá lại nếu kéo dài.',
    instructions: 'Ghi nhận yếu tố làm triệu chứng nặng hơn; quay lại khám nếu xuất hiện khó thở, sốt hoặc triệu chứng tiến triển.',
    followUpPurpose: 'Đánh giá mức độ triệu chứng mũi và yếu tố dị nguyên liên quan.',
    followUpInstructions: 'Ghi lại thời điểm, môi trường tiếp xúc và thuốc đã dùng trước lần tái khám.',
  },
  {
    key: 'headache', complaint: 'Đau đầu âm ỉ sau thời gian làm việc kéo dài',
    symptoms: 'Đau đầu âm ỉ hai bên sau một ngày làm việc dài, giảm khi nghỉ ngơi; không ghi nhận khởi phát đột ngột, yếu liệt hoặc rối loạn ý thức theo khai thác.',
    diagnosis: 'Đau đầu từng đợt, hiện ổn định; cần theo dõi diễn tiến và dấu hiệu thần kinh cảnh báo.',
    exam: 'Người bệnh tỉnh táo, giao tiếp phù hợp; khám thần kinh sàng lọc không ghi nhận bất thường khu trú trong lần khám mô phỏng.',
    plan: 'Rà soát giấc ngủ, thời gian dùng thiết bị và tiền sử đau đầu; thống nhất theo dõi tần suất và yếu tố khởi phát.',
    instructions: 'Theo dõi cường độ, thời gian đau và yếu tố liên quan; đến cơ sở y tế sớm nếu đau đột ngột dữ dội hoặc có triệu chứng thần kinh mới.',
    followUpPurpose: 'Đánh giá tần suất đau đầu và hiệu quả biện pháp theo dõi.',
    followUpInstructions: 'Mang theo bảng ghi thời gian đau và các triệu chứng đi kèm.',
  },
  {
    key: 'respiratory', complaint: 'Nghẹt mũi và đau họng nhẹ',
    symptoms: 'Nghẹt mũi, rát họng nhẹ trong vài ngày, ăn uống được; không ghi nhận khó thở hoặc dấu hiệu mất nước theo khai thác.',
    diagnosis: 'Triệu chứng đường hô hấp trên cấp, hiện ổn định; chưa có dữ liệu gợi ý biến chứng trong lần khám mô phỏng.',
    exam: 'Người bệnh tỉnh, sinh hiệu ổn định; họng hơi đỏ, không ghi nhận dấu hiệu suy hô hấp qua thăm khám mô phỏng.',
    plan: 'Trao đổi chăm sóc hỗ trợ, theo dõi diễn tiến và dấu hiệu cần khám lại; không ghi chỉ định xét nghiệm khi chưa có câu hỏi lâm sàng phù hợp.',
    instructions: 'Theo dõi nhiệt độ, hô hấp và khả năng uống nước; quay lại khám nếu triệu chứng nặng lên hoặc kéo dài.',
    followUpPurpose: 'Đánh giá diễn tiến triệu chứng đường hô hấp trên.',
    followUpInstructions: 'Ghi lại nhiệt độ và thay đổi triệu chứng trong những ngày tới.',
  },
  {
    key: 'blood-pressure', complaint: 'Kiểm tra lại chỉ số huyết áp tăng nhẹ',
    symptoms: 'Đến kiểm tra lại chỉ số huyết áp đo tại nhà; không ghi nhận đau ngực, khó thở, yếu liệt hoặc nhìn mờ theo khai thác.',
    diagnosis: 'Một lần ghi nhận huyết áp tăng nhẹ; chưa kết luận tăng huyết áp chỉ từ lần đo này.',
    exam: 'Đo lại sau nghỉ ngơi, người bệnh không có triệu chứng cấp; kết quả được lưu trong hồ sơ mô phỏng để theo dõi xu hướng.',
    plan: 'Hướng dẫn ghi nhật ký đo huyết áp bằng thiết bị phù hợp và hẹn xem lại chuỗi số đo trước khi đưa ra kết luận.',
    instructions: 'Đo và ghi chỉ số theo lịch đã thống nhất; liên hệ cơ sở khám nếu có triệu chứng cấp hoặc chỉ số bất thường kéo dài.',
    followUpPurpose: 'Đối chiếu nhật ký huyết áp và đánh giá nguy cơ tổng thể.',
    followUpInstructions: 'Mang theo sổ đo, thông tin thiết bị và danh sách thuốc đang dùng.',
  },
  {
    key: 'back-pain', complaint: 'Đau lưng dưới sau khi ngồi lâu',
    symptoms: 'Đau vùng lưng dưới sau thời gian ngồi lâu, tăng khi thay đổi tư thế; không ghi nhận tê yếu hai chân hoặc rối loạn đại tiểu tiện theo khai thác.',
    diagnosis: 'Đau lưng cơ học không đặc hiệu, hiện chưa ghi nhận dấu hiệu cảnh báo qua khai thác mô phỏng.',
    exam: 'Vận động thận trọng nhưng tự đi lại được; không ghi nhận thiếu hụt vận động khu trú trong lần khám mô phỏng.',
    plan: 'Trao đổi điều chỉnh tư thế, vận động phù hợp và theo dõi đáp ứng; đánh giá lại nếu kéo dài hoặc xuất hiện dấu hiệu cảnh báo.',
    instructions: 'Tránh tự ý tăng liều thuốc; quay lại khám nếu đau tăng, tê yếu hoặc có thay đổi đại tiểu tiện.',
    followUpPurpose: 'Đánh giá diễn tiến đau lưng và khả năng vận động.',
    followUpInstructions: 'Ghi nhận hoạt động làm đau tăng hoặc giảm và thuốc đã sử dụng.',
  },
  {
    key: 'sleep', complaint: 'Khó ngủ thoáng qua trong tuần gần đây',
    symptoms: 'Khó vào giấc trong vài đêm gần đây, liên quan lịch sinh hoạt không ổn định; không ghi nhận triệu chứng cấp khác theo khai thác.',
    diagnosis: 'Khó ngủ thoáng qua, cần theo dõi diễn tiến và yếu tố ảnh hưởng.',
    exam: 'Toàn trạng ổn định, giao tiếp phù hợp; không ghi nhận dấu hiệu cấp trong lần khám mô phỏng.',
    plan: 'Trao đổi thời gian ngủ, lịch làm việc, chất kích thích và các yếu tố căng thẳng; hẹn đánh giá lại trước khi cân nhắc can thiệp thêm.',
    instructions: 'Ghi thời lượng ngủ và lịch sinh hoạt; liên hệ cơ sở khám nếu tình trạng kéo dài hoặc ảnh hưởng đáng kể đến hoạt động hàng ngày.',
    followUpPurpose: 'Đánh giá lịch ngủ và yếu tố ảnh hưởng sau giai đoạn theo dõi.',
    followUpInstructions: 'Mang theo nhật ký giấc ngủ ngắn và danh sách sản phẩm/thuốc đã sử dụng.',
  },
  {
    key: 'lipids', complaint: 'Trao đổi kết quả theo dõi mỡ máu',
    symptoms: 'Đến trao đổi kế hoạch theo dõi nguy cơ tim mạch; không ghi nhận triệu chứng cấp theo khai thác.',
    diagnosis: 'Theo dõi rối loạn lipid máu theo thông tin hồ sơ; cần đối chiếu kết quả xét nghiệm trước khi điều chỉnh kế hoạch.',
    exam: 'Người bệnh ổn định; chưa có kết quả xét nghiệm mới được xác minh trong lần khám mô phỏng.',
    plan: 'Đối chiếu xét nghiệm và tiền sử gia đình; thống nhất chỉ xem xét xét nghiệm khi kết quả có thể thay đổi quyết định xử trí.',
    instructions: 'Mang theo kết quả xét nghiệm đã thực hiện ở cơ sở y tế và danh sách thuốc đang sử dụng.',
    followUpPurpose: 'Đối chiếu kết quả xét nghiệm lipid và cập nhật kế hoạch theo dõi.',
    followUpInstructions: 'Chỉ thực hiện xét nghiệm theo lịch đã thống nhất với cơ sở khám.',
  },
  {
    key: 'fatigue', complaint: 'Mệt mỏi nhẹ sau giai đoạn làm việc căng thẳng',
    symptoms: 'Cảm giác mệt nhẹ sau giai đoạn làm việc kéo dài; vẫn sinh hoạt được, không ghi nhận khó thở hoặc đau ngực theo khai thác.',
    diagnosis: 'Mệt mỏi không đặc hiệu, hiện ổn định; cần theo dõi diễn tiến và bối cảnh sinh hoạt.',
    exam: 'Toàn trạng ổn định, người bệnh tỉnh táo; chưa ghi nhận dấu hiệu cấp trong lần khám mô phỏng.',
    plan: 'Rà soát thời lượng nghỉ ngơi, chế độ sinh hoạt và bệnh sử; chỉ xem xét xét nghiệm nếu có chỉ định cụ thể.',
    instructions: 'Theo dõi năng lượng, giấc ngủ và triệu chứng đi kèm; quay lại khám nếu tình trạng kéo dài hoặc xấu đi.',
    followUpPurpose: 'Đánh giá mức độ mệt mỏi sau giai đoạn theo dõi.',
    followUpInstructions: 'Ghi lại thay đổi giấc ngủ, hoạt động và triệu chứng mới nếu có.',
  },
  {
    key: 'wellness', complaint: 'Khám tổng quát và rà soát tiền sử sức khỏe',
    symptoms: 'Đến rà soát sức khỏe định kỳ, hiện không có triệu chứng cấp đáng kể theo khai thác.',
    diagnosis: 'Khám sức khỏe định kỳ; chưa ghi nhận vấn đề cấp trong lần khám mô phỏng.',
    exam: 'Người bệnh tỉnh, sinh hiệu ổn định; không ghi nhận bất thường cấp qua thăm khám mô phỏng.',
    plan: 'Rà soát bệnh sử, dị ứng, thuốc đang dùng và các yếu tố nguy cơ; cá thể hóa lịch theo dõi theo tuổi và tiền sử.',
    instructions: 'Cập nhật hồ sơ khi có thay đổi sức khỏe hoặc thuốc đang dùng; đặt lịch rà soát tiếp theo theo hướng dẫn của cơ sở.',
    followUpPurpose: 'Rà soát hồ sơ sức khỏe và các kết quả mới nếu phát sinh.',
    followUpInstructions: 'Mang theo kết quả khám hoặc xét nghiệm đã có, nếu có.',
  },
];

function assertLoopback(value, label, expectedPort) {
  const url = new URL(value);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || (expectedPort && url.port !== expectedPort)) {
    throw new Error(`${label} must use the isolated loopback service${expectedPort ? ` on port ${expectedPort}` : ''}.`);
  }
  return url.origin;
}

function localDatabase() {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'supabase-cli.mjs'), 'status', '--output', 'json'], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30_000,
    env: { ...process.env, SUPABASE_TELEMETRY_DISABLED: '1' },
  });
  if (result.error || result.status !== 0) throw new Error('Local Supabase is unavailable. Run npm run demo:start first.');
  const status = JSON.parse(result.stdout);
  const url = assertLoopback(status.API_URL || '', 'Supabase API', '54321');
  if (!status.SERVICE_ROLE_KEY) throw new Error('Local Supabase service role key is unavailable.');
  return createClient(url, status.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
}

function localToday() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function localMinuteOfDay() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map(part => [part.type, part.value]));
  return Number(parts.hour) * 60 + Number(parts.minute);
}

function plusDays(dateValue, days) {
  const [year, month, day] = dateValue.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

function ageAt(dateOfBirth, onDate = localToday()) {
  const [birthYear, birthMonth, birthDay] = dateOfBirth.split('-').map(Number);
  const [year, month, day] = onDate.split('-').map(Number);
  return year - birthYear - (month < birthMonth || (month === birthMonth && day < birthDay) ? 1 : 0);
}

function dateFromMinutes(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function minuteValue(time) {
  const [hour, minute] = time.slice(0, 5).split(':').map(Number);
  return hour * 60 + minute;
}

function nextBusinessDay(dateValue, offset) {
  let result = dateValue;
  let days = 0;
  while (days < offset) {
    result = plusDays(result, 1);
    const weekday = new Date(`${result}T00:00:00Z`).getUTCDay();
    if (weekday !== 0) days += 1;
  }
  return result;
}

async function saveCredentials(value) {
  await fs.mkdir(artifactDirectory, { recursive: true });
  const temporary = `${credentialsPath}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await fs.rename(temporary, credentialsPath);
}

async function readCredentials() {
  return JSON.parse(await fs.readFile(credentialsPath, 'utf8'));
}

async function authRequest(endpoint, body) {
  const response = await fetch(`${authUrl}/identitytoolkit.googleapis.com/v1/${endpoint}?key=${apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error?.message || `Firebase emulator returned HTTP ${response.status}.`);
  return result;
}

function randomPassword() {
  return `${crypto.randomBytes(24).toString('base64url')}Aa1!`;
}

async function provisionHeadLogin(doctor, credentials) {
  const email = 'demo.doctor@midhealth.test';
  let password = credentials.accounts[email]?.password;
  if (!password) {
    password = randomPassword();
    credentials.accounts[email] = { password, fullName: doctor.full_name };
    await saveCredentials(credentials);
  }
  let identity;
  try {
    identity = await authRequest('accounts:signUp', { email, password, displayName: doctor.full_name, returnSecureToken: true });
  } catch (error) {
    if (!String(error.message).includes('EMAIL_EXISTS')) throw error;
    identity = await authRequest('accounts:signInWithPassword', { email, password, returnSecureToken: true });
  }
  if (!identity.localId || !identity.idToken) throw new Error('Local demo doctor login could not be provisioned.');
  await authRequest('accounts:update', { idToken: identity.idToken, emailVerified: true, returnSecureToken: true });
  const signedIn = await authRequest('accounts:signInWithPassword', { email, password, returnSecureToken: true });
  if (signedIn.localId !== identity.localId) throw new Error('Local demo doctor login verification failed.');
  return { email, password, uid: signedIn.localId, idToken: signedIn.idToken };
}

async function appRequest(pathname, token, { method = 'GET', body } = {}) {
  const response = await fetch(`${apiUrl}${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${method} ${pathname} failed (${response.status}): ${payload.message || 'local API error'}`);
  return payload.data;
}

function makeHistorySlotCandidates(today, existingSlots, existingAppointments, nowMinutes, count) {
  const workTimes = [480, 510, 540, 570, 600, 630, 660, 690, 780, 810, 840, 870, 900, 930, 960, 990];
  const planned = [];
  for (const startMinutes of workTimes) {
    if (startMinutes + 30 > nowMinutes) continue;
    const start = dateFromMinutes(startMinutes);
    const end = dateFromMinutes(startMinutes + 30);
    const slot = { slot_date: today, start_time: `${start}:00`, end_time: `${end}:00` };
    const overlaps = row => (row.slot_date || row.appointment_date) === today
      && minuteValue(row.start_time || row.appointment_start_time || row.appointment_time || '00:00') < startMinutes + 30
      && minuteValue(row.end_time || row.appointment_end_time || dateFromMinutes(startMinutes + 30)) > startMinutes;
    const slotOverlap = existingSlots.some(row => row.is_active && overlaps(row));
    const appointmentOverlap = existingAppointments.some(row => row.status !== 'cancelled' && overlaps(row));
    if (!slotOverlap && !appointmentOverlap) planned.push({ ...slot, capacity: 10, is_active: true });
    if (planned.length === count) return planned;
  }
  throw new Error(`Only ${planned.length} unoccupied appointment times have already passed today; cannot check in the 50-visit workflow fixture safely.`);
}

function makeFutureSlotCandidates(today, doctorId, existingRows, reserved, count, firstBusinessDayOffset) {
  const workTimes = [480, 510, 540, 570, 600, 630, 660, 690, 780, 810, 840, 870, 900, 930, 960, 990];
  const planned = [];
  const lastDate = plusDays(today, 190);
  let businessOffset = firstBusinessDayOffset;
  while (businessOffset <= 190 && planned.length < count) {
    const slotDate = nextBusinessDay(today, businessOffset);
    if (slotDate > lastDate) break;
    for (const startMinutes of workTimes) {
      const start = dateFromMinutes(startMinutes);
      const end = dateFromMinutes(startMinutes + 30);
      const exists = [...existingRows, ...reserved, ...planned].some(slot => slot.doctor_id === doctorId
        && slot.slot_date === slotDate && slot.is_active !== false
        && minuteValue(slot.start_time) < startMinutes + 30
        && minuteValue(slot.end_time || slot.start_time) > startMinutes);
      if (!exists) planned.push({ doctor_id: doctorId, slot_date: slotDate, start_time: `${start}:00`, end_time: `${end}:00`, capacity: 1 });
      if (planned.length === count) break;
    }
    businessOffset += 1;
  }
  if (planned.length !== count) throw new Error(`Could create only ${planned.length} of ${count} future slots within the clinic's published horizon.`);
  return planned;
}

function makeFollowUpSlotCandidates(doctorId, existingRows, reserved, visits) {
  const workTimes = [480, 510, 540, 570, 600, 630, 660, 690, 780, 810, 840, 870, 900, 930, 960, 990];
  const planned = [];
  for (const visit of visits) {
    const recommendedDate = clinicalCase(visit.index, visit.patient.medicalProfile).followUpDate;
    let added = false;
    for (let offset = 0; offset <= 60 && !added; offset += 1) {
      const slotDate = plusDays(recommendedDate, offset);
      if (new Date(`${slotDate}T00:00:00Z`).getUTCDay() === 0) continue;
      for (const startMinutes of workTimes) {
        const start = dateFromMinutes(startMinutes);
        const end = dateFromMinutes(startMinutes + 30);
        const exists = [...existingRows, ...reserved, ...planned].some(slot => slot.doctor_id === doctorId
          && slot.slot_date === slotDate && slot.is_active !== false
          && minuteValue(slot.start_time) < startMinutes + 30
          && minuteValue(slot.end_time || slot.start_time) > startMinutes);
        if (!exists) {
          planned.push({ doctor_id: doctorId, slot_date: slotDate, start_time: `${start}:00`, end_time: `${end}:00`, capacity: 1 });
          added = true;
          break;
        }
      }
    }
    if (!added) throw new Error(`No available local demo follow-up slot could be found on or after ${recommendedDate}.`);
  }
  return planned;
}

async function insertSlots(database, doctor, batchId, slots) {
  const rows = slots.map(slot => ({
    doctor_id: doctor.id, specialty_id: doctor.specialty_id, slot_date: slot.slot_date,
    start_time: slot.start_time, end_time: slot.end_time, capacity: slot.capacity,
    booked_count: 0, is_active: slot.is_active ?? true, demo_data_batch_id: batchId,
  }));
  const inserted = await database.from('appointment_slots').insert(rows).select('id,slot_date,start_time,end_time,capacity,booked_count,is_active,doctor_id');
  if (inserted.error) throw new Error(`Could not create isolated demo schedule slots: ${inserted.error.message}`);
  return inserted.data || [];
}

function clinicalCase(index, person) {
  const type = caseTypes[index % caseTypes.length];
  const monthOffset = 14 + (index % 5) * 7;
  const followUpDate = plusDays(localToday(), monthOffset);
  const age = ageAt(person.date_of_birth);
  const heightCm = 150 + ((index * 7) % 36);
  const weightKg = 50 + ((index * 3) % 36);
  const hasPrescription = age >= 18 && (type.key === 'heartburn' || type.key === 'rhinitis');
  const medication = type.key === 'heartburn'
    ? { name: 'Omeprazol 20 mg', activeIngredient: 'Omeprazol', strength: '20 mg', dosageForm: 'Viên', route: 'Uống', catalogName: 'Omeprazol' }
    : type.key === 'rhinitis'
      ? { name: 'Loratadin 10 mg', activeIngredient: 'Loratadin', strength: '10 mg', dosageForm: 'Viên', route: 'Uống', catalogName: 'Loratadin' }
      : null;
  return {
    type, age, heightCm, weightKg, followUpDate, hasPrescription, medication,
    symptoms: type.symptoms,
    vitals: {
      bloodPressure: type.key === 'blood-pressure' ? `14${index % 3}/8${index % 2}` : `${112 + (index % 17)}/${70 + (index % 12)}`,
      pulse: String(66 + (index * 3) % 25),
      temperature: (36.4 + (index % 5) * 0.1).toFixed(1),
      respiratoryRate: String(14 + index % 5),
      oxygenSaturation: String(97 + index % 3),
      heightCm: String(heightCm), weightKg: String(weightKg),
    },
    details: {
      chiefComplaint: type.complaint,
      symptoms: type.symptoms,
      history: `Người bệnh ${age} tuổi; đã rà soát bệnh sử, dị ứng và thuốc đang sử dụng theo hồ sơ. Diễn tiến được ghi nhận theo lời kể tại lần khám này.`,
      bloodPressure: type.key === 'blood-pressure' ? `14${index % 3}/8${index % 2} mmHg, đo lại sau nghỉ ngơi` : `${112 + (index % 17)}/${70 + (index % 12)} mmHg`,
      pulse: `${66 + (index * 3) % 25} lần/phút`,
      temperature: `${(36.4 + (index % 5) * 0.1).toFixed(1)} °C`,
      respiratoryRate: `${14 + index % 5} lần/phút`,
      oxygenSaturation: `${97 + index % 3}%`,
      heightCm: `${heightCm} cm`, weightKg: `${weightKg} kg`,
      specialtyMeasurements: type.key === 'blood-pressure' ? 'Đo huyết áp sau nghỉ ngơi; cần đối chiếu chuỗi số đo tại nhà.' : '',
      examination: type.exam,
      diagnosis: type.diagnosis,
      assessment: `${type.diagnosis} Người bệnh ổn định tại thời điểm kết thúc lượt khám; không ghi chỉ định cận lâm sàng mặc định.`,
      carePlan: type.plan,
      patientInstructions: type.instructions,
      followUp: `Dự kiến tái khám ${new Intl.DateTimeFormat('vi-VN').format(new Date(`${followUpDate}T00:00:00+07:00`))} để ${type.followUpPurpose.toLowerCase()}`,
      workflowChecklist: Object.fromEntries(getSpecialtyWorkflow('Nội tổng quát').map(step => [
        step.id, step.id === 'tests' ? 'not_applicable' : 'done',
      ])),
      investigations: [],
    },
  };
}

async function createAppointmentViaApi(database, doctor, person, token, slot, batchId, reason, followUpFromAppointmentId = null) {
  const response = await appRequest('/api/appointments', token, {
    method: 'POST',
    body: {
      type: 'doctor', doctorId: doctor.id, doctor_id: doctor.id,
      doctorName: doctor.full_name, doctorShortName: doctor.full_name,
      appointmentSlotId: slot.id, appointment_slot_id: slot.id,
      appointmentDate: slot.slot_date, dateValue: slot.slot_date,
      appointmentTime: `${slot.start_time.slice(0, 5)}-${slot.end_time.slice(0, 5)}`,
      time: `${slot.start_time.slice(0, 5)}-${slot.end_time.slice(0, 5)}`,
      startTime: slot.start_time.slice(0, 5), endTime: slot.end_time.slice(0, 5),
      department: 'Nội tổng quát', specialty: 'Nội tổng quát',
      patient_id: person.medicalProfile.id, patientName: person.medicalProfile.full_name,
      birthDate: person.medicalProfile.date_of_birth, gender: person.medicalProfile.gender,
      phone: person.medicalProfile.phone, reason,
      note: 'Lịch thuộc lô dữ liệu mô phỏng local; không dùng cho người bệnh thật.',
      patientProfile: {
        id: person.medicalProfile.id, fullName: person.medicalProfile.full_name,
        name: person.medicalProfile.full_name, phone: person.medicalProfile.phone,
        birthDate: person.medicalProfile.date_of_birth, gender: person.medicalProfile.gender,
        email: person.medicalProfile.email, address: person.medicalProfile.address,
        province: person.medicalProfile.province,
      },
      followUpFromAppointmentId, demoDataBatchId: batchId,
    },
  });
  if (!response.id || response.doctorId !== doctor.id) throw new Error('Appointment API did not return the expected local clinic booking.');
  return response;
}

async function tagDependentRows(database, appointmentIds, batchId) {
  if (!appointmentIds.length) return;
  for (const table of ['queue_tickets', 'clinical_encounters', 'appointment_clinical_notes', 'doctor_prescription_orders', 'prescription_items', 'clinic_notifications']) {
    const result = await database.from(table).update({ demo_data_batch_id: batchId }).in('appointment_id', appointmentIds);
    if (result.error) throw new Error(`Could not tag local synthetic ${table} rows: ${result.error.message}`);
  }
  const encounters = await database.from('clinical_encounters').select('id').in('appointment_id', appointmentIds);
  if (encounters.error) throw new Error(encounters.error.message);
  const ids = [...appointmentIds, ...(encounters.data || []).map(row => row.id)];
  for (let index = 0; index < ids.length; index += 100) {
    const result = await database.from('admin_events').update({ demo_data_batch_id: batchId }).in('entity_id', ids.slice(index, index + 100));
    if (result.error) throw new Error(`Could not tag local synthetic admin events: ${result.error.message}`);
  }
}

async function main() {
  if (process.env.MIDHEALTH_DEMO_LOCAL !== '1') throw new Error('Run npm run demo:start first; workflow seeding is restricted to the local demo environment.');
  const localApi = assertLoopback(apiUrl, 'MidHealth API');
  assertLoopback(authUrl, 'Firebase Auth Emulator', '9099');
  if (new URL(localApi).port !== '4180') throw new Error('The local MidHealth API must use port 4180.');
  const database = localDatabase();
  const credentials = await readCredentials();
  const batchResult = await database.from('demo_data_batches').select('id,batch_key,status,manifest')
    .eq('id', credentials.batchId).single();
  if (batchResult.error) throw new Error(batchResult.error.message);
  const batch = batchResult.data;
  if (batch.batch_key !== credentials.batchKey || batch.status !== 'active') throw new Error('Credentials do not point to an active local synthetic batch.');
  if (batch.manifest?.requestedPatients !== patientAccountCount) throw new Error('Generate and verify the required 100 patient accounts before creating workflow data.');
  if (batch.manifest?.workflowStatus === 'complete') {
    console.log(`Workflow data for ${batch.batch_key} is already complete; no records changed.`);
    return;
  }
  if (batch.manifest?.appointmentsSeedStatus === 'complete' && batch.manifest?.clinicalWorkflowBlocker) {
    console.log(`Clinical workflow remains blocked for ${batch.batch_key}: ${batch.manifest.clinicalWorkflowBlocker}`);
    console.log('Existing appointment data and account roles were left unchanged.');
    return;
  }
  const taggedAppointments = await database.from('appointments').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id);
  const taggedSlots = await database.from('appointment_slots').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id);
  if (taggedAppointments.error || taggedSlots.error) throw new Error(taggedAppointments.error?.message || taggedSlots.error?.message);
  if ((taggedAppointments.count || 0) || (taggedSlots.count || 0)) {
    throw new Error('This workflow batch is partially populated. Run a dry-run rollback, then explicitly roll back this exact synthetic batch before retrying.');
  }

  const doctorResult = await database.from('doctors').select('id,slug,full_name,specialty_id,consultation_fee,is_active,is_demo,clinic_owned,clinic_specialties(id,name,is_active,clinic_owned)')
    .eq('slug', demoDoctorSlug).eq('is_demo', true).eq('clinic_owned', true).eq('is_active', true).single();
  if (doctorResult.error || !doctorResult.data) throw new Error('The existing local test-only doctor fixture is unavailable; no doctor profile will be created.');
  const doctor = doctorResult.data;
  const specialty = Array.isArray(doctor.clinic_specialties) ? doctor.clinic_specialties[0] : doctor.clinic_specialties;
  if (!specialty?.is_active || !specialty.clinic_owned || specialty.name !== 'Nội tổng quát') throw new Error('The test doctor has no eligible existing specialty.');
  if (Number(doctor.consultation_fee) !== 0) throw new Error('This demo fixture no longer has its zero-fee local policy; refusing to bypass a live payment configuration.');

  const linkedDoctorAccountResult = await database.from('app_users')
    .select('id,role,status,demo_data_batch_id').eq('doctor_id', doctor.id).maybeSingle();
  if (linkedDoctorAccountResult.error) throw new Error(linkedDoctorAccountResult.error.message);
  if (linkedDoctorAccountResult.data) {
    const reason = `Hồ sơ bác sĩ demo local đã có một tài khoản liên kết với vai trò ${linkedDoctorAccountResult.data.role} (${linkedDoctorAccountResult.data.status}). Ràng buộc doctor_id chỉ cho phép một tài khoản cho mỗi bác sĩ, trong khi kết thúc lượt khám cần tài khoản Trưởng khoa. Lô dữ liệu giữ nguyên vai trò/mật khẩu hiện có và không tạo thêm hồ sơ bác sĩ.`;
    const manifest = {
      ...batch.manifest, supportAccounts: 0, adminAccountEmail: 'mid@admin.midhealth.local', patientAccounts: patientAccountCount,
      patientProfiles: patientAccountCount, medicalProfiles: patientAccountCount,
      appointments: 0, completedEncounters: 0, clinicalEncounterRows: 0,
      appointmentStatuses: { completed: 0, cancelled: 0, confirmed: 0, pending: 0 },
      followUpAppointments: 0, prescriptionOrders: 0, prescriptionLines: 0,
      doctorNotifications: 0, auditEvents: 0, targetAppointments: '150-200',
      targetCompletedEncounters: '40-60', targetCancelledAppointments: '10-20',
      targetPendingAppointments: '15-25', workflowStatus: 'blocked_existing_doctor_assignment',
      clinicalWorkflowBlocker: reason,
      existingDoctorAccountPreserved: true,
      doctorInventoryCount: 1,
      verifiedAt: new Date().toISOString(),
    };
    const marked = await database.from('demo_data_batches').update({ manifest }).eq('id', batch.id);
    if (marked.error) throw new Error(marked.error.message);
    throw new Error(reason);
  }

  const adminIdentity = await getExistingMidAdminSession(database, authUrl, apiKey);
  if (!adminIdentity.available) throw new Error(`${adminIdentity.reason} Clinical workflow seeding requires the existing admin account; no substitute account was created.`);

  const doctorLogin = await provisionHeadLogin(doctor, credentials);
  const doctorRow = await database.from('app_users').select('id,email,role,doctor_id,demo_data_batch_id')
    .eq('email', doctorLogin.email).maybeSingle();
  if (doctorRow.error) throw new Error(doctorRow.error.message);
  if (doctorRow.data && (doctorRow.data.demo_data_batch_id !== batch.id || doctorRow.data.role !== 'head' || doctorRow.data.doctor_id !== doctor.id)) {
    throw new Error('The local demo doctor account is already owned by a different record; it was not changed.');
  }
  let headUser = doctorRow.data;
  if (!headUser) {
    const inserted = await database.from('app_users').insert({
      firebase_uid: doctorLogin.uid, email: doctorLogin.email, full_name: doctor.full_name,
      role: 'head', status: 'active', auth_provider: 'password', email_verified: true,
      doctor_id: doctor.id, demo_data_batch_id: batch.id,
    }).select('id,email,role,doctor_id,demo_data_batch_id').single();
    if (inserted.error) throw new Error(`Could not link the local demo head account: ${inserted.error.message}`);
    headUser = inserted.data;
  }
  credentials.accounts[doctorLogin.email] = { password: doctorLogin.password, fullName: doctor.full_name };
  await saveCredentials(credentials);

  const doctorIdentity = await authRequest('accounts:signInWithPassword', {
    email: doctorLogin.email, password: doctorLogin.password, returnSecureToken: true,
  });
  if (doctorIdentity.localId !== headUser.firebase_uid) throw new Error('The doctor identity does not match the tagged local head account.');

  const patientsResult = await database.from('app_users').select('id,email,firebase_uid')
    .eq('demo_data_batch_id', batch.id).eq('role', 'patient').order('email');
  if (patientsResult.error) throw new Error(patientsResult.error.message);
  if (patientsResult.data?.length !== patientAccountCount) throw new Error('The batch does not contain exactly 100 patient accounts.');
  const userIds = patientsResult.data.map(user => user.id);
  const [profilesResult, medicalResult] = await Promise.all([
    database.from('patient_profiles').select('id,app_user_id,email').in('app_user_id', userIds),
    database.from('patient_medical_profiles').select('*').eq('demo_data_batch_id', batch.id).eq('is_primary', true),
  ]);
  if (profilesResult.error || medicalResult.error) throw new Error(profilesResult.error?.message || medicalResult.error?.message);
  const profileByOwner = new Map((profilesResult.data || []).map(profile => [profile.app_user_id, profile]));
  const medicalByOwner = new Map((medicalResult.data || []).map(profile => [profile.owner_profile_id, profile]));
  const patients = patientsResult.data.map(user => ({
    user, profile: profileByOwner.get(user.id), medicalProfile: medicalByOwner.get(profileByOwner.get(user.id)?.id),
  }));
  if (patients.some(patient => !patient.profile || !patient.medicalProfile)) throw new Error('At least one demo patient is missing a linked profile.');

  const tokenByEmail = new Map([[adminIdentity.email.toLowerCase(), adminIdentity.idToken], [doctorLogin.email.toLowerCase(), doctorIdentity.idToken]]);
  for (const patient of patients) {
    const login = await authRequest('accounts:signInWithPassword', {
      email: patient.user.email, password: credentials.accounts[patient.user.email]?.password, returnSecureToken: true,
    });
    if (login.localId !== patient.user.firebase_uid) throw new Error('A patient Auth UID does not match its local database row.');
    tokenByEmail.set(patient.user.email.toLowerCase(), login.idToken);
  }

  const historyDate = localToday();
  const existingSlotsResult = await database.from('appointment_slots')
    .select('id,doctor_id,slot_date,start_time,end_time,is_active')
    .eq('doctor_id', doctor.id).gte('slot_date', historyDate).lte('slot_date', plusDays(historyDate, 190));
  if (existingSlotsResult.error) throw new Error(existingSlotsResult.error.message);
  const existingSlots = existingSlotsResult.data || [];
  const existingHistoryAppointmentsResult = await database.from('appointments')
    .select('appointment_date,appointment_time,appointment_start_time,appointment_end_time,status')
    .eq('doctor_id', doctor.id).eq('appointment_date', historyDate);
  if (existingHistoryAppointmentsResult.error) throw new Error(existingHistoryAppointmentsResult.error.message);
  const existingHistoryAppointments = existingHistoryAppointmentsResult.data || [];
  const historySlotDrafts = makeHistorySlotCandidates(historyDate, existingSlots, existingHistoryAppointments, localMinuteOfDay(), completedVisitCount / 10);
  const sourceSlotDraft = { ...makeFutureSlotCandidates(historyDate, doctor.id, existingSlots, [], 1, 1)[0], capacity: completedVisitCount };
  const reserved = [sourceSlotDraft];
  const ordinarySlotsDraft = makeFutureSlotCandidates(historyDate, doctor.id, existingSlots, reserved, ordinaryBookingCount, 1);
  const followUpDraftVisits = patients.slice(0, completedVisitCount).map((patient, index) => ({ patient, index }));
  const followUpSlotsDraft = makeFollowUpSlotCandidates(doctor.id, existingSlots, [...reserved, ...ordinarySlotsDraft], followUpDraftVisits);
  const futureSlotsDraft = [...ordinarySlotsDraft, ...followUpSlotsDraft];
  const allSlots = await insertSlots(database, doctor, batch.id, [
    ...historySlotDrafts, sourceSlotDraft, ...futureSlotsDraft,
  ]);
  const byKey = new Map(allSlots.map(slot => [`${slot.slot_date}|${slot.start_time}`, slot]));
  const historySlots = historySlotDrafts.map(slot => byKey.get(`${slot.slot_date}|${slot.start_time}`));
  const sourceSlot = byKey.get(`${sourceSlotDraft.slot_date}|${sourceSlotDraft.start_time}`);
  const futureSlots = futureSlotsDraft.map(slot => byKey.get(`${slot.slot_date}|${slot.start_time}`));
  if (!sourceSlot || historySlots.some(slot => !slot) || futureSlots.some(slot => !slot)) throw new Error('Local synthetic slots could not be indexed safely.');

  const historyAppointments = [];
  for (let index = 0; index < completedVisitCount; index += 1) {
    const patient = patients[index];
    const response = await createAppointmentViaApi(database, doctor, patient, tokenByEmail.get(patient.user.email.toLowerCase()), sourceSlot, batch.id, caseTypes[index % caseTypes.length].complaint);
    historyAppointments.push({ id: response.id, patient, index, code: response.appointmentCode });
  }

  const reassignments = [];
  for (let index = 0; index < historyAppointments.length; index += 1) {
    const item = historyAppointments[index];
    const slot = historySlots[Math.floor(index / 10)];
    reassignments.push({ appointmentId: item.id, slot });
  }
  for (const assignment of reassignments) {
    const updated = await database.from('appointments').update({
      appointment_slot_id: assignment.slot.id,
      appointment_date: assignment.slot.slot_date,
      appointment_time: assignment.slot.start_time,
      appointment_start_time: assignment.slot.start_time,
      appointment_end_time: assignment.slot.end_time,
      appointment_time_text: `${assignment.slot.start_time.slice(0, 5)}-${assignment.slot.end_time.slice(0, 5)}`,
      demo_data_batch_id: batch.id,
    }).eq('id', assignment.appointmentId);
    if (updated.error) throw new Error(`Could not align a generated visit with today's local demo schedule: ${updated.error.message}`);
  }
  const oldSlotReset = await database.from('appointment_slots').update({ booked_count: 0, is_active: false }).eq('id', sourceSlot.id);
  if (oldSlotReset.error) throw new Error(oldSlotReset.error.message);
  for (let index = 0; index < historySlots.length; index += 1) {
    const count = reassignments.filter(item => item.slot.id === historySlots[index].id).length;
    const result = await database.from('appointment_slots').update({ booked_count: count }).eq('id', historySlots[index].id);
    if (result.error) throw new Error(result.error.message);
  }

  for (const item of historyAppointments) {
    const checkedIn = await appRequest(`/api/admin/appointments/${item.id}/check-in`, adminIdentity.idToken, {
      method: 'POST', body: {
        patientName: item.patient.medicalProfile.full_name,
        phone: item.patient.medicalProfile.phone,
        amountReceived: 0, confirmFullPayment: true,
      },
    });
    if (!checkedIn.checked_in_at || !checkedIn.full_payment_confirmed_at) throw new Error('Local reception did not confirm full payment and check-in for a generated visit.');

    const scenario = clinicalCase(item.index, item.patient.medicalProfile);
    const encounterResult = await database.from('clinical_encounters').select('id,status,stage')
      .eq('appointment_id', item.id).eq('stage', 1).single();
    if (encounterResult.error) throw new Error(encounterResult.error.message);
    const encounterId = encounterResult.data.id;
    const accepted = await appRequest(`/api/doctor/encounters/${encounterId}/accept`, doctorIdentity.idToken, { method: 'POST', body: {} });
    if (accepted.status !== 'in_progress') throw new Error('Local doctor could not accept a synthetic clinical encounter.');
    await appRequest(`/api/doctor/encounters/${encounterId}/result`, doctorIdentity.idToken, {
      method: 'POST', body: { symptoms: scenario.symptoms, diagnosis: scenario.type.diagnosis, details: scenario.details },
    });
    await appRequest(`/api/doctor/encounters/${encounterId}/result-details`, doctorIdentity.idToken, {
      method: 'POST', body: scenario.details,
    });

    if (scenario.hasPrescription) {
      const catalog = await database.from('doctor_clinical_catalog').select('id,name,active_ingredient,strength,dosage_form,route,reference_code')
        .eq('specialty_id', doctor.specialty_id).eq('item_type', 'medicine').eq('is_active', true)
        .eq('name', scenario.medication.catalogName).eq('strength', scenario.medication.strength).maybeSingle();
      if (catalog.error) throw new Error(catalog.error.message);
      let catalogItem = catalog.data;
      if (!catalogItem) {
        const inserted = await database.from('doctor_clinical_catalog').insert({
          item_type: 'medicine', scope_type: 'specialty', specialty_id: doctor.specialty_id,
          name: scenario.medication.catalogName, active_ingredient: scenario.medication.activeIngredient,
          strength: scenario.medication.strength, dosage_form: scenario.medication.dosageForm,
          route: scenario.medication.route, reference_code: 'TT 28/2024/TT-BYT',
          reference_source: `Dữ liệu tham khảo tổng hợp local; đối chiếu nhãn thuốc công khai ngày ${historyDate}.`,
          is_active: true, created_by: headUser.id, demo_data_batch_id: batch.id,
        }).select('id,name,active_ingredient,strength,dosage_form,route,reference_code').single();
        if (inserted.error) throw new Error(`Could not add the isolated demo medicine reference: ${inserted.error.message}`);
        catalogItem = inserted.data;
      }
      const dosage = scenario.type.key === 'heartburn'
        ? '1 viên trước bữa sáng, nuốt nguyên viên'
        : '1 viên mỗi ngày';
      const frequency = 'Mỗi ngày 1 lần';
      const duration = scenario.type.key === 'heartburn' ? '14 ngày' : '7 ngày, đánh giá lại nếu còn triệu chứng';
      const quantity = scenario.type.key === 'heartburn' ? 14 : 7;
      await appRequest(`/api/doctor/prescriptions/${item.id}`, doctorIdentity.idToken, {
        method: 'PUT', body: {
          allergiesReviewed: true,
          medicines: [{
            name: `${catalogItem.name} ${catalogItem.strength}`,
            activeIngredient: catalogItem.active_ingredient,
            strength: catalogItem.strength, dosageForm: catalogItem.dosage_form,
            route: catalogItem.route, referenceCode: catalogItem.reference_code,
            catalogItemId: catalogItem.id, dosage, frequency, duration, quantity,
          }],
        },
      });
    } else {
      await appRequest(`/api/doctor/prescriptions/${item.id}/no-medication`, doctorIdentity.idToken, {
        method: 'POST', body: { decisionNote: 'Đã rà soát dị ứng và thuốc đang dùng; không chỉ định thuốc mới, ưu tiên theo dõi và chăm sóc phù hợp với kết quả khám.' },
      });
    }

    const finalized = await appRequest(`/api/doctor/appointments/${item.id}/complete`, doctorIdentity.idToken, {
      method: 'POST', body: {
        summary: `${scenario.type.complaint}. ${scenario.type.exam}`,
        diagnosis: scenario.type.diagnosis,
        carePlan: scenario.type.plan,
        followUp: scenario.type.followUpPurpose,
        followUpDate: scenario.followUpDate,
        followUpPurpose: scenario.type.followUpPurpose,
        followUpInstructions: scenario.type.followUpInstructions,
        allergiesReviewed: scenario.hasPrescription,
      },
    });
    if (finalized.status !== 'completed') throw new Error('Local department head could not finalize a synthetic clinical visit.');
  }

  const cancellationAppointments = [];
  const regularUpcoming = [];
  for (let index = 0; index < ordinaryBookingCount; index += 1) {
    const patient = index < cancellationCount ? patients[50 + index] : patients[65 + ((index - cancellationCount) % 35)];
    const slot = futureSlots[index];
    const response = await createAppointmentViaApi(database, doctor, patient, tokenByEmail.get(patient.user.email.toLowerCase()), slot, batch.id,
      index < cancellationCount ? 'Lịch khám mô phỏng được bệnh nhân yêu cầu đổi kế hoạch.' : caseTypes[(index + 3) % caseTypes.length].complaint);
    if (index < cancellationCount) cancellationAppointments.push({ id: response.id, patient });
    else regularUpcoming.push({ id: response.id, patient });
  }

  for (const item of cancellationAppointments) {
    await appRequest(`/api/admin/appointments/${item.id}`, adminIdentity.idToken, {
      method: 'PATCH', body: { status: 'cancelled' },
    });
  }

  const followUpAppointments = [];
  for (let index = 0; index < completedVisitCount; index += 1) {
    const visit = historyAppointments[index];
    const scenario = clinicalCase(index, visit.patient.medicalProfile);
    const slot = futureSlots[ordinaryBookingCount + index];
    const response = await createAppointmentViaApi(database, doctor, visit.patient,
      tokenByEmail.get(visit.patient.user.email.toLowerCase()), slot, batch.id,
      `Tái khám: ${scenario.type.followUpPurpose}`, visit.id);
    followUpAppointments.push({ id: response.id, patient: visit.patient });
  }

  const allAppointmentIds = [
    ...historyAppointments.map(item => item.id),
    ...cancellationAppointments.map(item => item.id),
    ...regularUpcoming.map(item => item.id),
    ...followUpAppointments.map(item => item.id),
  ];
  if (allAppointmentIds.length !== expectedAppointmentCount) throw new Error(`Expected ${expectedAppointmentCount} appointments, generated ${allAppointmentIds.length}.`);
  await tagDependentRows(database, allAppointmentIds, batch.id);

  const [accountCount, profileCount, medicalCount, appointmentCount, encounterCount, completedCount,
    cancelledCount, confirmedCount, orderCount, prescriptionCount, notificationCount, eventCount] = await Promise.all([
    database.from('app_users').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    database.from('patient_profiles').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    database.from('patient_medical_profiles').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    database.from('appointments').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    database.from('clinical_encounters').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    database.from('appointments').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id).eq('status', 'completed'),
    database.from('appointments').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id).eq('status', 'cancelled'),
    database.from('appointments').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id).eq('status', 'confirmed'),
    database.from('doctor_prescription_orders').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    database.from('prescription_items').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    database.from('clinic_notifications').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
    database.from('admin_events').select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id),
  ]);
  const counts = [accountCount, profileCount, medicalCount, appointmentCount, encounterCount, completedCount, cancelledCount, confirmedCount, orderCount, prescriptionCount, notificationCount, eventCount];
  const dbErrors = counts.find(result => result.error);
  if (dbErrors) throw new Error(dbErrors.error.message);
  if (accountCount.count !== patientAccountCount + 2 || profileCount.count !== patientAccountCount
    || medicalCount.count !== patientAccountCount || appointmentCount.count !== expectedAppointmentCount
    || completedCount.count !== completedVisitCount || cancelledCount.count !== cancellationCount
    || confirmedCount.count !== ordinaryBookingCount - cancellationCount + completedVisitCount
    || encounterCount.count !== completedVisitCount || orderCount.count !== completedVisitCount || prescriptionCount.count !== 10) {
    throw new Error('The generated appointment and encounter totals do not match the expected local workflow batch.');
  }

  const manifest = {
    ...batch.manifest,
    supportAccounts: 1,
    adminAccountEmail: 'mid@admin.midhealth.local',
    patientAccounts: patientAccountCount,
    patientProfiles: profileCount.count || 0,
    medicalProfiles: medicalCount.count || 0,
    appointments: appointmentCount.count || 0,
    completedEncounters: completedCount.count || 0,
    clinicalEncounterRows: encounterCount.count || 0,
    appointmentStatuses: { completed: completedCount.count || 0, cancelled: cancelledCount.count || 0, confirmed: confirmedCount.count || 0, pending: 0 },
    followUpAppointments: followUpAppointments.length,
    prescriptionOrders: orderCount.count || 0,
    prescriptionLines: prescriptionCount.count || 0,
    doctorNotifications: notificationCount.count || 0,
    auditEvents: eventCount.count || 0,
    targetAppointments: '150-200',
    targetCompletedEncounters: '40-60',
    targetCancelledAppointments: '10-20',
    targetPendingAppointments: '15-25',
    pendingAppointmentReason: 'The existing local test doctor has a zero-fee demo configuration, so the booking service confirms and marks appointments paid. No pending-payment rows were forced into an invalid state.',
    doctorInventoryCount: 1,
    doctorUsed: { id: doctor.id, slug: doctor.slug, isDemoFixture: true, specialty: specialty.name },
    generatedWorkflow: '50 visits were booked, moved into a local same-day history schedule with matching slot records, received counter check-in, a completed specialty encounter, a medicine decision, and final result through the existing API workflow.',
    workflowStatus: 'complete',
    verifiedAt: new Date().toISOString(),
  };
  const updated = await database.from('demo_data_batches').update({ manifest }).eq('id', batch.id).select('batch_key').single();
  if (updated.error) throw new Error(updated.error.message);
  await saveCredentials(credentials);

  console.log(`Local synthetic workflow batch ${updated.data.batch_key} is complete.`);
  console.log(`Patient accounts: ${manifest.patientAccounts}; appointments: ${manifest.appointments}; completed visits: ${manifest.completedEncounters}.`);
  console.log(`Cancelled: ${manifest.appointmentStatuses.cancelled}; confirmed: ${manifest.appointmentStatuses.confirmed}; follow-up appointments: ${manifest.followUpAppointments}.`);
  console.log(`Medication decisions: ${manifest.prescriptionOrders} orders / ${manifest.prescriptionLines} medicine lines; doctor notifications: ${manifest.doctorNotifications}; audit events: ${manifest.auditEvents}.`);
  console.log('Pending payment appointments: 0; the local doctor fixture is configured with a zero fee, so the existing booking logic auto-confirms each booking.');
}

main().catch(error => {
  console.error(`Local demo workflow seeding failed: ${error.message}`);
  process.exitCode = 1;
});
