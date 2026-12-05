import { requireRoles, APP_ROLES } from './authorization_service.js';
import { supabase } from './supabase.js';
import { getAdminSchedule, saveAdminSlot, updateAdminSlot, getDepartmentDoctors, getReferralCountsBySlot } from './admin_schedule_service.js';
import { clinicDateTime, resolveConsultationFee, validDate } from './booking_policy.js';
import { logAdminEvent } from './admin_audit_service.js';
import { notifyDepartmentHeads } from './doctor_notification_service.js';

const fail = (message, status = 400) => ({ ok: false, status, data: { message } });
const ok = data => ({ ok: true, status: 200, data });
const missingClinicalSchema = error => ['PGRST200', 'PGRST204', 'PGRST205', '42P01', '42703', '42883'].includes(error?.code);
const archivedClinicalNotificationTypes = '(consultation_requested,consultation_routed,consultation_assigned,consultation_completed,medical_record_review_opened,medical_record_review_correction,medical_record_review_resubmitted,medical_record_review_resolve,medical_record_review_close)';
const ownsVisitClosure = (appointment, { account, doctor }) => Boolean(appointment
  && appointment.specialty_id === doctor.specialty_id && (account.role === APP_ROLES.HEAD || appointment.doctor_id === doctor.id));

function summarizeVisitClosure(appointment) {
  const encounters = appointment.clinical_encounters || [];
  let missingResults = 0;
  let pendingInvestigations = 0;
  for (const encounter of encounters.filter(row => row.status === 'completed')) {
    const details = latestSpecialtyResult(appointment, encounter.id);
    if (!details || (details.investigations != null && !Array.isArray(details.investigations))) {
      missingResults++;
      continue;
    }
    pendingInvestigations += (details.investigations || []).filter(row => !row || !['result_reviewed', 'cancelled'].includes(row.status)).length;
  }
  return { allEncountersCompleted: encounters.length > 0 && encounters.every(row => row.status === 'completed'), missingResults, pendingInvestigations };
}

export function isDoctorReferralDateAllowed(date, today = clinicDateTime().date, maxDays = 180) {
  if (!validDate(date) || !validDate(today) || !Number.isInteger(maxDays) || maxDays < 0) return false;
  const offset = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000;
  return offset >= 0 && offset <= maxDays;
}

async function requireFutureReferralSchema() {
  const { error } = await supabase.from('clinic_notifications').select('id').limit(0);
  if (!error) return null;
  if (['PGRST205', '42P01'].includes(error.code)) {
    return fail('Database website chưa sẵn sàng cho chuyển khoa theo ngày tương lai. Cần áp dụng toàn bộ supabase/schema.sql vào đúng dự án Supabase.', 503);
  }
  return fail('Không thể xác nhận cấu trúc database cho chuyển khoa. Hãy thử lại hoặc kiểm tra kết nối database.', 503);
}

export async function ownDoctor(user) {
  const access = await requireRoles(user, [APP_ROLES.DOCTOR, APP_ROLES.HEAD]);
  if (!access.ok) return access;
  if (!access.data.doctor_id) return fail('Tài khoản bác sĩ chưa được liên kết hồ sơ.', 403);
  const { data, error } = await supabase.from('doctors').select('id,full_name,specialty_id,is_active,is_demo,avatar_url,intro,title,workplace_text,years_experience,consultation_fee,clinical_workflow_notes,clinic_specialties(name,consultation_fee)').eq('id', access.data.doctor_id).eq('clinic_owned', true).maybeSingle();
  if (error) return fail('Không thể tải hồ sơ bác sĩ.', 503);
  if (!data?.is_active) return fail('Hồ sơ bác sĩ không còn hoạt động.', 403);
  const { data: clinicProfile, error: profileError } = await supabase.from('clinic_profile').select('profile').eq('id', true).maybeSingle();
  if (profileError) return fail('Không thể tải thông tin liên hệ bác sĩ.', 503);
  const contact = clinicProfile?.profile?.doctorContacts?.[data.id] || {};
  const { clinic_specialties: specialty, ...doctor } = data;
  return ok({ account: access.data, doctor: { ...doctor,
    specialty_name: specialty?.name || '', booking_fee: resolveConsultationFee(doctor.consultation_fee, specialty?.consultation_fee),
    birth_date: contact.birthDate || '', contact_email: contact.email || '', contact_phone: contact.phone || '',
    education: contact.education || '', expertise: contact.expertise || '', license_number: contact.licenseNumber || '',
    short_description: contact.shortDescription || '', clinical_workflow_notes: doctor.clinical_workflow_notes || '',
  } });
}

export async function getDoctorClinicalCatalog(user, searchValue = '') {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  const search = String(searchValue || '').trim().slice(0, 80).replace(/[^\p{L}\p{N}\s./+-]/gu, '');
  let query = supabase.from('doctor_clinical_catalog').select('id,item_type,scope_type,doctor_id,specialty_id,created_by,name,active_ingredient,strength,dosage_form,route,reference_code,reference_source,is_active,created_at')
    .eq('is_active', true).eq('item_type', 'medicine').order('name').limit(search ? 100 : 1000);
  query = query.or(`doctor_id.eq.${access.data.doctor.id},specialty_id.eq.${access.data.doctor.specialty_id}`);
  if (search) query = query.or(`name.ilike.%${search}%,active_ingredient.ilike.%${search}%,strength.ilike.%${search}%,reference_code.ilike.%${search}%`);
  const { data, error } = await query;
  if (error) return fail('Không thể tải danh mục thuốc dùng khi kê đơn.', 503);
  const items = (data || []).map(item => ({ ...item,
    can_archive: access.data.account.role === APP_ROLES.HEAD || item.created_by === access.data.account.id,
  }));
  return ok({ items, specialty: access.data.doctor.specialty_name, truncated: Boolean(search && items.length === 100) });
}

export async function addDoctorClinicalCatalogItem(user, payload = {}) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return fail('Thông tin danh mục không hợp lệ.');
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const itemType = payload.itemType || 'medicine';
  const name = clean(payload.name);
  const activeIngredient = clean(payload.activeIngredient);
  const strength = clean(payload.strength);
  const dosageForm = clean(payload.dosageForm);
  const route = clean(payload.route);
  const referenceCode = clean(payload.referenceCode);
  const referenceSource = clean(payload.referenceSource);
  if (itemType !== 'medicine' || name.length < 2 || name.length > 200
    || activeIngredient.length > 300 || strength.length > 120 || dosageForm.length > 120
    || route.length > 120 || referenceCode.length > 160 || referenceSource.length > 300) return fail('Kiểm tra tên, loại và thông tin tham chiếu của mục danh mục.');
  const doctor = access.data.doctor;
  const isHead = access.data.account.role === APP_ROLES.HEAD;
  // Medicine suggestions are shared within a specialty so the assigned doctors can prescribe.
  const shared = isHead || itemType === 'medicine';
  const row = {
    item_type: itemType,
    scope_type: shared ? 'specialty' : 'doctor',
    doctor_id: shared ? null : doctor.id,
    specialty_id: shared ? doctor.specialty_id : null,
    name,
    active_ingredient: itemType === 'medicine' ? activeIngredient || null : null,
    strength: itemType === 'medicine' ? strength || null : null,
    dosage_form: itemType === 'medicine' ? dosageForm || null : null,
    route: itemType === 'medicine' ? route || null : null,
    reference_code: itemType === 'medicine' ? referenceCode || null : null,
    reference_source: itemType === 'medicine' ? referenceSource || null : null,
    created_by: access.data.account.id,
  };
  const { data, error } = await supabase.from('doctor_clinical_catalog').insert(row)
    .select('id,item_type,scope_type,doctor_id,specialty_id,name,active_ingredient,strength,dosage_form,route,reference_code,reference_source,is_active,created_at').single();
  if (error?.code === '23505') return fail('Mục cùng tên và hàm lượng đã có trong danh mục.', 409);
  if (error) return fail('Không thể thêm thuốc vào thư viện.', 503);
  await logAdminEvent({ actor: user, actorRole: access.data.account.role, eventType: 'clinical.catalog_item_added', entityType: 'doctor_clinical_catalog', entityId: data.id, message: 'Bác sĩ thêm mục vào thư viện lâm sàng.', metadata: { itemType, scopeType: row.scope_type, specialtyId: doctor.specialty_id } });
  return ok(data);
}

export async function archiveDoctorClinicalCatalogItem(user, itemId) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  if (!/^[0-9a-f-]{36}$/i.test(itemId || '')) return fail('Mã mục danh mục không hợp lệ.');
  let query = supabase.from('doctor_clinical_catalog').update({ is_active: false }).eq('id', itemId).eq('item_type', 'medicine').eq('is_active', true);
  query = access.data.account.role === APP_ROLES.HEAD
    ? query.or(`doctor_id.eq.${access.data.doctor.id},specialty_id.eq.${access.data.doctor.specialty_id}`)
    : query.or(`doctor_id.eq.${access.data.doctor.id},created_by.eq.${access.data.account.id}`);
  const { data, error } = await query.select('id,item_type,name').maybeSingle();
  if (error) return fail('Không thể ẩn thuốc khỏi thư viện.', 503);
  if (!data) return fail('Không tìm thấy mục thuộc danh mục bác sĩ này.', 404);
  await logAdminEvent({ actor: user, actorRole: access.data.account.role, eventType: 'clinical.catalog_item_archived', entityType: 'doctor_clinical_catalog', entityId: data.id, message: 'Bác sĩ ẩn mục trong thư viện lâm sàng.', metadata: { itemType: data.item_type } });
  return ok(data);
}

export async function updateDoctorClinicalCatalogItem(user, itemId, payload = {}) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(itemId || '')
    || !payload || typeof payload !== 'object' || Array.isArray(payload)) return fail('Thông tin danh mục không hợp lệ.');
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const name = clean(payload.name);
  const activeIngredient = clean(payload.activeIngredient);
  const strength = clean(payload.strength);
  const dosageForm = clean(payload.dosageForm);
  const route = clean(payload.route);
  const referenceCode = clean(payload.referenceCode);
  const referenceSource = clean(payload.referenceSource);
  if (name.length < 2 || name.length > 200 || activeIngredient.length > 300 || strength.length > 120
    || dosageForm.length > 120 || route.length > 120 || referenceCode.length > 160 || referenceSource.length > 300)
    return fail('Kiểm tra tên và thông tin tham chiếu của mục danh mục.');
  let ownedQuery = supabase.from('doctor_clinical_catalog').select('id,item_type').eq('id', itemId).eq('item_type', 'medicine').eq('is_active', true);
  ownedQuery = access.data.account.role === APP_ROLES.HEAD
    ? ownedQuery.or(`doctor_id.eq.${access.data.doctor.id},specialty_id.eq.${access.data.doctor.specialty_id}`)
    : ownedQuery.or(`doctor_id.eq.${access.data.doctor.id},created_by.eq.${access.data.account.id}`);
  const existing = await ownedQuery.maybeSingle();
  if (existing.error) return fail('Không thể kiểm tra mục danh mục.', 503);
  if (!existing.data) return fail('Không tìm thấy mục thuộc danh mục bác sĩ này.', 404);
  const isMedicine = existing.data.item_type === 'medicine';
  let query = supabase.from('doctor_clinical_catalog').update({ name,
    active_ingredient: isMedicine ? activeIngredient || null : null,
    strength: isMedicine ? strength || null : null,
    dosage_form: isMedicine ? dosageForm || null : null,
    route: isMedicine ? route || null : null,
    reference_code: isMedicine ? referenceCode || null : null,
    reference_source: isMedicine ? referenceSource || null : null,
  }).eq('id', itemId).eq('item_type', 'medicine').eq('is_active', true);
  query = access.data.account.role === APP_ROLES.HEAD
    ? query.or(`doctor_id.eq.${access.data.doctor.id},specialty_id.eq.${access.data.doctor.specialty_id}`)
    : query.or(`doctor_id.eq.${access.data.doctor.id},created_by.eq.${access.data.account.id}`);
  const { data, error } = await query.select('id,item_type,name,active_ingredient,strength,dosage_form,route,reference_code,reference_source').maybeSingle();
  if (error?.code === '23505') return fail('Mục cùng tên và hàm lượng đã có trong danh mục.', 409);
  if (error) return fail('Không thể cập nhật thuốc trong thư viện.', 503);
  if (!data) return fail('Không tìm thấy mục thuộc danh mục bác sĩ này.', 404);
  await logAdminEvent({ actor: user, actorRole: access.data.account.role, eventType: 'clinical.catalog_item_updated', entityType: 'doctor_clinical_catalog', entityId: data.id, message: 'Bác sĩ cập nhật mục trong thư viện lâm sàng.', metadata: { itemType: data.item_type, specialtyId: access.data.doctor.specialty_id } });
  return ok(data);
}

export async function getDoctorPersonalProfile(user) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  const { account, doctor } = access.data;
  const email = String(user?.email || account.email || '').trim();
  const accountEmailMatches = email && email.toLowerCase() === String(account.email || '').trim().toLowerCase();
  const emailVerified = Boolean((user?.email && user.emailVerified) || (accountEmailMatches && account.email_verified));
  return ok({ accountId: account.id, role: account.role, doctor, profileAccount: { email, emailVerified } });
}

export async function updateDoctorProfile(user, payload = {}) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return fail('Thông tin hồ sơ bác sĩ không hợp lệ.');
  const has = key => Object.prototype.hasOwnProperty.call(payload, key);
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const textFields = ['title', 'intro', 'workplace', 'contactPhone', 'contactEmail', 'image', 'education', 'expertise', 'shortDescription', 'clinicalWorkflowNotes'];
  if (textFields.some(key => has(key) && typeof payload[key] !== 'string')) return fail('Thông tin hồ sơ bác sĩ không hợp lệ.');
  const title = clean(payload.title), intro = clean(payload.intro), workplace = clean(payload.workplace);
  const phone = clean(payload.contactPhone), email = clean(payload.contactEmail).toLowerCase();
  const image = clean(payload.image), education = clean(payload.education), expertise = clean(payload.expertise);
  const shortDescription = clean(payload.shortDescription);
  const clinicalWorkflowNotes = clean(payload.clinicalWorkflowNotes);
  const experience = payload.yearsExperience;
  const years = experience === '' || experience === null ? null : Number(experience);
  const validExperience = years === null || ((typeof experience === 'number' || (typeof experience === 'string' && /^\d+$/.test(experience)))
    && Number.isInteger(years) && years >= 0 && years <= 80);
  if ((has('title') && title.length > 100) || (has('intro') && intro.length > 5000) ||
      (has('workplace') && workplace.length > 160) ||
      (has('contactPhone') && phone && (!/^\+?[\d\s().-]{9,20}$/.test(phone) || !/^\d{9,15}$/.test(phone.replace(/\D/g, '')))) ||
      (has('contactEmail') && (email.length > 254 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))) ||
      (has('image') && (image.length > 2000 || (image && !/^(\/[^/\\]|https:\/\/)/.test(image)))) ||
      (has('education') && education.length > 500) || (has('expertise') && expertise.length > 500) ||
      (has('shortDescription') && shortDescription.length > 240) ||
      (has('clinicalWorkflowNotes') && clinicalWorkflowNotes.length > 3000) ||
      (has('yearsExperience') && !validExperience)) return fail('Thông tin hồ sơ bác sĩ không hợp lệ.');
  const doctorPatch = {};
  if (has('title')) doctorPatch.title = title;
  if (has('intro')) doctorPatch.intro = intro;
  if (has('workplace')) doctorPatch.workplace_text = workplace;
  if (has('image')) doctorPatch.avatar_url = image || null;
  if (has('yearsExperience')) doctorPatch.years_experience = years;
  if (has('clinicalWorkflowNotes')) doctorPatch.clinical_workflow_notes = clinicalWorkflowNotes;
  const contactPatch = {};
  if (has('contactEmail')) contactPatch.email = email;
  if (has('contactPhone')) contactPatch.phone = phone;
  if (has('education')) contactPatch.education = education;
  if (has('expertise')) contactPatch.expertise = expertise;
  if (has('shortDescription')) contactPatch.shortDescription = shortDescription;
  if (Object.keys(doctorPatch).length || Object.keys(contactPatch).length) {
    const { error } = await supabase.rpc('update_doctor_personal_profile', {
      actor_id_value: access.data.account.id, doctor_patch: doctorPatch, contact_patch: contactPatch,
    });
    if (error?.code === '42501') return fail('Tài khoản không có quyền cập nhật hồ sơ này.', 403);
    if (error?.code === 'PGRST202') return fail('Database chưa được cập nhật để lưu hồ sơ cá nhân.', 503);
    if (error) return fail('Không thể lưu hồ sơ bác sĩ. Vui lòng thử lại.', 503);
  }
  return getDoctorPersonalProfile(user);
}

export async function getDoctorWorkspace(user, date, pageValue = 1, statusValue = '', searchValue = '', doctorFilterValue = '', appointmentId = '') {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  if (date && !validDate(date)) return fail('Ngày khám không hợp lệ.');
  const page = Number(pageValue);
  const pageSize = 50;
  const validStatuses = new Set(['pending', 'confirmed', 'completed', 'cancelled', 'no_show']);
  const status = String(statusValue || '');
  const doctorFilter = String(doctorFilterValue || '').trim();
  const search = String(searchValue || '').trim().slice(0, 80).replace(/[^\p{L}\p{N}\s+-]/gu, '');
  if (!Number.isInteger(page) || page < 1 || page > 10000 || (status && !validStatuses.has(status))
    || (appointmentId && !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(appointmentId))
    || (doctorFilter && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(doctorFilter))) return fail('Bộ lọc lịch khám không hợp lệ.');
  if (doctorFilter && access.data.account.role === APP_ROLES.DOCTOR && doctorFilter !== access.data.doctor.id) return fail('Bác sĩ chỉ được lọc lịch của chính mình.', 403);
  if (doctorFilter && access.data.account.role === APP_ROLES.HEAD) {
    const member = await supabase.from('doctors').select('id,specialty_id').eq('id', doctorFilter).eq('clinic_owned', true).maybeSingle();
    if (member.error) return fail('Không thể xác minh bác sĩ trong bộ lọc.', 503);
    if (!member.data || member.data.specialty_id !== access.data.doctor.specialty_id) return fail('Không thể xem lịch bác sĩ ngoài chuyên khoa được quản lý.', 403);
  }
  const clinicalSelect = 'id,doctor_id,specialty_id,patient_medical_profile_id,appointment_date,appointment_time_text,patient_name,patient_phone,reason,status,checked_in_at,clinician_absent,delay_minutes,doctors(full_name),queue_tickets(appointment_code,patient_code),appointment_clinical_notes(clinician_name,summary,diagnosis,care_plan,follow_up,follow_up_date,follow_up_purpose,follow_up_instructions,entered_at,entered_by,allergies_reviewed),clinical_note_addenda(id,author_name,content,created_at),clinical_encounters(id,stage,doctor_id,specialty_id,status,symptoms,provisional_diagnosis,referred_slot_id,referral_checked_in_at,urgent_handoff,urgent_handoff_reason,accepted_at,completed_at,doctors(full_name),appointment_slots(slot_date,start_time,end_time)),prescription_items(medicine_catalog_item_id,medicine_name,active_ingredient,strength,dosage_form,reference_code,dosage,frequency,duration,route,quantity)';
  const operationalSelect = 'id,doctor_id,specialty_id,appointment_date,appointment_time_text,patient_name,status,checked_in_at,clinician_absent,delay_minutes,doctors(full_name),queue_tickets(appointment_code),clinical_encounters(id,stage,doctor_id,status,urgent_handoff,urgent_handoff_reason)';
  const select = access.data.account.role === APP_ROLES.HEAD ? operationalSelect : clinicalSelect;
  let appointments = supabase.from('appointments').select(select, { count: 'exact' })
    .order('appointment_date', { ascending: true }).order('appointment_time_text', { ascending: true })
    .range((page - 1) * pageSize, page * pageSize - 1);
  appointments = access.data.account.role === APP_ROLES.HEAD
    ? appointments.eq('specialty_id', access.data.doctor.specialty_id)
    : appointments.eq('doctor_id', access.data.doctor.id);
  if (access.data.account.role === APP_ROLES.HEAD && doctorFilter) appointments = appointments.eq('doctor_id', doctorFilter);
  if (date) appointments = appointments.eq('appointment_date', date);
  if (appointmentId) appointments = appointments.eq('id', appointmentId);
  if (status) appointments = appointments.eq('status', status);
  if (search) appointments = appointments.or(`patient_name.ilike.%${search}%,patient_phone.ilike.%${search}%`);
  const { data, error, count } = await appointments;
  if (error) return fail(missingClinicalSchema(error)
    ? 'Database chưa có đầy đủ cấu trúc quy trình khám mới. Hãy chạy toàn bộ supabase/schema.sql trên đúng dự án Supabase.'
    : 'Không thể tải lịch khám của bác sĩ.', 503);
  let referrals = { data: [], error: null };
  if (page === 1) {
    let referralQuery = supabase.from('clinical_encounters')
      .select('appointment_id,appointment_slots!clinical_encounters_referred_slot_id_fkey!inner(slot_date),appointments!inner(status,checked_in_at)')
      .eq(access.data.account.role === APP_ROLES.HEAD ? 'specialty_id' : 'doctor_id', access.data.account.role === APP_ROLES.HEAD ? access.data.doctor.specialty_id : access.data.doctor.id);
    if (access.data.account.role === APP_ROLES.HEAD && doctorFilter) referralQuery = referralQuery.eq('doctor_id', doctorFilter);
    referralQuery = referralQuery.in('appointments.status', ['confirmed', 'completed']).not('appointments.checked_in_at', 'is', null);
    if (date) referralQuery = referralQuery.eq('appointment_slots.slot_date', date);
    if (appointmentId) referralQuery = referralQuery.eq('appointment_id', appointmentId);
    if (access.data.account.role !== APP_ROLES.HEAD) referralQuery = referralQuery.in('status', ['waiting', 'in_progress', 'completed']);
    referrals = await referralQuery.limit(500);
  }
  if (referrals.error) return fail('Không thể tải danh sách chuyển khoa.', 503);
  const extraIds = [...new Set((referrals.data || []).map(row => row.appointment_id))]
    .filter(id => !(data || []).some(row => row.id === id));
  let extra = [];
  if (extraIds.length) {
    let query = supabase.from('appointments').select(select).in('id', extraIds);
    query = query.in('status', ['confirmed', 'completed']).not('checked_in_at', 'is', null);
    if (status) query = query.eq('status', status);
    if (search) query = query.or(`patient_name.ilike.%${search}%,patient_phone.ilike.%${search}%`);
    const result = await query;
    if (result.error) return fail('Không thể tải danh sách chuyển khoa.', 503);
    extra = result.data || [];
  }
  let appointmentRows = [...(data || []), ...extra];
  if (access.data.account.role === APP_ROLES.HEAD) {
    // The head coordinates the department and reviews every specialist result
    // in that department, even when a different doctor owns the first stage.
    const clinicalIds = [...new Set(appointmentRows
      .filter(appointment => appointment.specialty_id === access.data.doctor.specialty_id)
      .map(appointment => appointment.id))];
    if (clinicalIds.length) {
      const clinicalRows = await supabase.from('appointments').select(clinicalSelect).in('id', clinicalIds);
      if (clinicalRows.error) return fail('Không thể tải lượt khám được phân công.', 503);
      const byId = new Map((clinicalRows.data || []).map(appointment => [appointment.id, appointment]));
      appointmentRows = appointmentRows.map(appointment => byId.has(appointment.id)
        ? { ...appointment, ...byId.get(appointment.id) }
        : appointment);
    }
  }
  const specialties = await supabase.from('clinic_specialties').select('id,name')
    .eq('clinic_owned', true).eq('is_active', true).order('name');
  if (specialties.error) return fail('Không thể tải danh sách chuyên khoa.', 503);
  const specialtyNames = new Map((specialties.data || []).map(specialty => [specialty.id, specialty.name]));
  const handoffsByAppointment = new Map();
  for (const appointment of appointmentRows) {
    const encounters = appointment.clinical_encounters || [];
    const ownStages = new Set(encounters.filter(encounter => encounter.doctor_id === access.data.doctor.id).map(encounter => encounter.stage));
    const outgoing = encounters.filter(encounter => encounter.referred_slot_id && ownStages.has(encounter.stage - 1)).map(encounter => {
      const slot = Array.isArray(encounter.appointment_slots) ? encounter.appointment_slots[0] : encounter.appointment_slots;
      const doctor = Array.isArray(encounter.doctors) ? encounter.doctors[0] : encounter.doctors;
      const result = encounter.status === 'completed' && latestSpecialtyResult(appointment, encounter.id);
      return { id: encounter.id, specialtyName: specialtyNames.get(encounter.specialty_id) || 'Chuyên khoa tiếp nhận',
        doctorName: doctor?.full_name || null, date: slot?.slot_date || null, time: slot?.start_time || null, status: encounter.status,
        result: result ? { diagnosis: result.diagnosticDetails?.diagnosisText || result.diagnosis, assessment: result.assessment, carePlan: result.carePlan } : null };
    });
    handoffsByAppointment.set(appointment.id, { outgoingReferrals: outgoing,
      visitedSpecialtyIds: [...new Set(encounters.map(encounter => encounter.specialty_id).filter(Boolean))] });
  }
  const visible = appointmentRows.map(appointment => ({
    ...appointment,
    ...(appointment.checked_in_at && appointment.status === 'confirmed' && ownsVisitClosure(appointment, access.data)
      ? { closureProgress: summarizeVisitClosure(appointment) } : {}),
    clinical_encounters: access.data.account.role === APP_ROLES.HEAD
      ? (appointment.clinical_encounters || []).filter(encounter => encounter.specialty_id === access.data.doctor.specialty_id)
      : (appointment.clinical_encounters || []).filter(encounter => encounter.doctor_id === access.data.doctor.id),
  })).map(appointment => {
    const referralEncounter = (appointment.clinical_encounters || []).find(encounter => {
      const slot = Array.isArray(encounter.appointment_slots) ? encounter.appointment_slots[0] : encounter.appointment_slots;
      return encounter.referred_slot_id && slot?.slot_date && (!date || slot.slot_date === date);
    });
    const referralSlot = Array.isArray(referralEncounter?.appointment_slots)
      ? referralEncounter.appointment_slots[0]
      : referralEncounter?.appointment_slots;
    return { ...appointment,
      doctor_schedule_date: referralSlot?.slot_date || appointment.appointment_date,
      doctor_schedule_time: referralSlot?.start_time || appointment.appointment_time_text,
    };
  });
  for (const appointment of visible) {
    appointment.clinical_encounters = (appointment.clinical_encounters || []).map(encounter => {
      const marker = specialtyResultMarker(encounter.id);
      const revisions = (appointment.clinical_note_addenda || []).filter(row => String(row.content || '').startsWith(marker)).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))).map(row => {
        try { return { authorName: row.author_name || 'Bác sĩ', createdAt: row.created_at, details: JSON.parse(row.content.slice(marker.length)) }; } catch { return null; }
      }).filter(Boolean);
      return { ...encounter, specialtyResult: revisions.at(-1) || null, specialtyResultHistory: revisions };
    });
  }
  visible.sort((left, right) => String(left.doctor_schedule_date).localeCompare(String(right.doctor_schedule_date))
    || String(left.doctor_schedule_time || '').localeCompare(String(right.doctor_schedule_time || '')));
  const hasClinicalAssignment = appointment => access.data.account.role !== APP_ROLES.HEAD
    || appointment.doctor_id === access.data.doctor.id
    || (appointment.clinical_encounters || []).some(encounter => encounter.doctor_id === access.data.doctor.id);
  const eligibleMedicalRecordIds = visible
    .filter(appointment => appointment.checked_in_at && ['confirmed', 'completed'].includes(appointment.status) && hasClinicalAssignment(appointment))
    .map(appointment => appointment.id);
  const eligibleRecords = new Set(eligibleMedicalRecordIds);
  const referredEncounters = visible.filter(appointment => eligibleRecords.has(appointment.id))
    .flatMap(appointment => appointment.clinical_encounters.filter(encounter => encounter.referred_slot_id));
  const handoffByEncounter = new Map();
  for (let start = 0; start < referredEncounters.length; start += 100) {
    const ids = referredEncounters.slice(start, start + 100).map(encounter => encounter.id);
    const handoffs = await supabase.from('clinical_encounters').select('id,referral_reason,referral_discussed_at').in('id', ids);
    if (handoffs.error) {
      if (missingClinicalSchema(handoffs.error)) break;
      return fail('Không thể tải thông tin bàn giao chuyển khoa.', 503);
    }
    for (const { id, ...handoff } of handoffs.data || []) handoffByEncounter.set(id, handoff);
  }
  for (const encounter of referredEncounters) Object.assign(encounter, handoffByEncounter.get(encounter.id));
  for (const appointment of visible) {
    if (!eligibleRecords.has(appointment.id)) {
      appointment.queue_tickets = appointment.queue_tickets?.map(({ appointment_code }) => ({ appointment_code })) || [];
      delete appointment.reason;
    } else {
      Object.assign(appointment, handoffsByAppointment.get(appointment.id));
    }
  }
  let prescriptionSchemaReady = true;
  if (eligibleMedicalRecordIds.length) {
    const { data: orders, error: orderError } = await supabase.from('doctor_prescription_orders')
      .select('id,appointment_id,created_by,prescription_status,decision_note').in('appointment_id', eligibleMedicalRecordIds);
    if (orderError && !['PGRST204', 'PGRST205', '42P01', '42703'].includes(orderError.code))
      return fail('Không thể tải trạng thái đơn thuốc của lượt khám.', 503);
    prescriptionSchemaReady = !orderError;
    const ordersByAppointment = new Map((orders || []).map(order => [order.appointment_id, order]));
    for (const appointment of visible) {
      appointment.doctor_prescription_orders = ordersByAppointment.get(appointment.id) || null;
      if (!appointment.doctor_prescription_orders && appointment.prescription_items?.length) {
        appointment.doctor_prescription_orders = { prescription_status: 'prescribed', created_by: null, decision_note: null };
      }
    }
  }
  let medicalRecordsByAppointment = new Map();
  if (eligibleMedicalRecordIds.length) {
    const medicalRecords = await supabase.from('appointments')
      .select('id,patient_medical_profiles(id,relationship,full_name,phone,date_of_birth,gender,email,health_insurance_number,province,district,ward,address,ethnicity,occupation,medical_history,blood_group,allergies,updated_at)')
      .in('id', eligibleMedicalRecordIds)
      .not('checked_in_at', 'is', null)
      .in('status', ['confirmed', 'completed']);
    if (medicalRecords.error) return fail('Không thể tải hồ sơ sức khỏe sau khi tiếp nhận.', 503);
    medicalRecordsByAppointment = new Map((medicalRecords.data || []).map(appointment => [
      appointment.id,
      Array.isArray(appointment.patient_medical_profiles)
        ? appointment.patient_medical_profiles[0] || null
        : appointment.patient_medical_profiles || null,
    ]));
  }
  for (const appointment of visible) {
    appointment.patient_medical_profiles = medicalRecordsByAppointment.get(appointment.id) || null;
  }
  const checkedInPatientIds = [...new Set(visible
    .filter(appointment => appointment.checked_in_at && ['confirmed', 'completed'].includes(appointment.status) && hasClinicalAssignment(appointment))
    .map(appointment => appointment.patient_medical_profile_id)
    .filter(Boolean))];
  const previousVisitsByPatient = new Map();
  if (checkedInPatientIds.length) {
    const previousVisits = await supabase.rpc('doctor_patient_clinical_history', {
      patient_ids_value: checkedInPatientIds,
      excluded_appointment_ids_value: visible.map(appointment => appointment.id),
      visit_offset_value: 0,
      visit_limit_value: 6,
    });
    if (previousVisits.error) return fail('Không thể tải lịch sử khám trước của người bệnh.', 503);
    for (const previous of previousVisits.data || []) {
      const list = previousVisitsByPatient.get(previous.patient_medical_profile_id) || [];
      list.push(previous);
      previousVisitsByPatient.set(previous.patient_medical_profile_id, list);
    }
  }
  for (const appointment of visible) {
    const priorVisits = previousVisitsByPatient.get(appointment.patient_medical_profile_id) || [];
    appointment.previousClinicalVisits = priorVisits.slice(0, 5);
    appointment.previousClinicalVisitsHasMore = priorVisits.length > 5;
    if (access.data.account.role === APP_ROLES.HEAD) {
      const assigned = hasClinicalAssignment(appointment);
      const directlyResponsible = appointment.doctor_id === access.data.doctor.id;
      if (!assigned) {
        appointment.patient_medical_profile_id = null;
        appointment.patient_phone = null;
        appointment.appointment_clinical_notes = null;
        appointment.clinical_note_addenda = [];
        appointment.clinical_encounters = [];
        appointment.prescription_items = [];
        appointment.doctor_prescription_orders = null;
        appointment.patient_medical_profiles = null;
        appointment.previousClinicalVisits = [];
        appointment.previousClinicalVisitsHasMore = false;
      } else if (!directlyResponsible) {
        // A head assigned to a referred encounter can see that encounter, not the chart's final note or prescription.
        appointment.appointment_clinical_notes = null;
        appointment.clinical_note_addenda = [];
        appointment.prescription_items = [];
        appointment.doctor_prescription_orders = null;
      }
    }
  }
  const extraCount = extra.length;
  return ok({ accountId: access.data.account.id, doctor: access.data.doctor, role: access.data.account.role, specialties: specialties.data || [], appointments: visible, prescriptionSchemaReady,
    pagination: { page, pageSize, total: count || 0, extraCount, hasMore: page * pageSize < (count || 0) },
  });
}

export async function getDoctorPrescriptionWorkspace(user, date, pageValue = 1, searchValue = '') {
  if (!date) return fail('Cần chọn ngày khám để tra cứu đơn thuốc.');
  const result = await getDoctorWorkspace(user, date, pageValue, '', searchValue);
  if (!result.ok) return result;
  const appointments = result.data.appointments.filter(appointment =>
    appointment.checked_in_at && ['confirmed', 'completed'].includes(appointment.status));
  const appointmentIds = appointments.map(appointment => appointment.id);
  if (appointmentIds.length) {
    const { data: orders, error } = await supabase.from('doctor_prescription_orders')
      .select('id,appointment_id,created_by,updated_by,allergies_reviewed,prescription_status,decision_note,updated_at').in('appointment_id', appointmentIds);
    if (error) return fail('Database chưa có cấu trúc đơn thuốc. Hãy cập nhật bằng supabase/schema.sql.', 503);
    const ordersByAppointment = new Map((orders || []).map(order => [order.appointment_id, order]));
    for (const appointment of appointments) {
      appointment.doctor_prescription_orders = ordersByAppointment.get(appointment.id) || null;
    }
  }
  return ok({ ...result.data, appointments });
}

export async function getDoctorPatientRecords(user, filters = {}) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  if (access.data.account.role !== APP_ROLES.DOCTOR) return fail('Danh sách này dành cho bác sĩ phụ trách.', 403);
  const { search = '', gender = '', age = '', status = '', focus = '' } = filters;
  const page = Number(filters.page || 1);
  if (search.length > 80 || !['', 'male', 'female', 'other'].includes(gender)
    || !['', 'child', 'young', 'adult', 'senior'].includes(age)
    || !['', 'complete', 'updating', 'incomplete'].includes(status)
    || !Number.isInteger(page) || page < 1 || page > 10000
    || (focus && !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(focus))) return fail('Bộ lọc hồ sơ bệnh nhân không hợp lệ.');
  const { data, error } = await supabase.rpc('doctor_patient_record_directory', {
    doctor_id_value: access.data.doctor.id,
    search_value: search.trim(), gender_value: gender, age_group_value: age, record_status_value: status,
    page_value: page, focus_appointment_value: focus || null,
  });
  if (error) return fail(missingClinicalSchema(error)
    ? 'Cần cập nhật cơ sở dữ liệu để mở danh sách hồ sơ bệnh nhân.'
    : 'Không thể tải danh sách hồ sơ bệnh nhân. Hãy thử lại.', 503);
  return ok(data);
}

export async function getDoctorPatientHistory(user, appointmentId, offsetValue = 0) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  if (!/^[0-9a-f-]{36}$/i.test(String(appointmentId || ''))) return fail('Mã lịch khám không hợp lệ.');
  const offset = Number(offsetValue);
  if (!Number.isInteger(offset) || offset < 0 || offset > 10000) return fail('Vị trí lịch sử không hợp lệ.');
  const { data: appointment, error } = await supabase.from('appointments')
    .select('id,doctor_id,specialty_id,patient_medical_profile_id,status,checked_in_at')
    .eq('id', appointmentId).maybeSingle();
  if (error) return fail('Không thể kiểm tra quyền xem lịch sử khám.', 503);
  if (!appointment?.patient_medical_profile_id || !appointment.checked_in_at || !['confirmed', 'completed'].includes(appointment.status)) {
    return fail('Chỉ có thể xem lịch sử của người bệnh đã được tiếp nhận.', 403);
  }
  const isHead = access.data.account.role === APP_ROLES.HEAD;
  const directlyAssigned = isHead
    ? appointment.specialty_id === access.data.doctor.specialty_id
    : appointment.doctor_id === access.data.doctor.id;
  if (!directlyAssigned) {
    let encounterQuery = supabase.from('clinical_encounters').select('id').eq('appointment_id', appointment.id);
    encounterQuery = isHead
      ? encounterQuery.eq('specialty_id', access.data.doctor.specialty_id)
      : encounterQuery.eq('doctor_id', access.data.doctor.id);
    const { data: encounters, error: encounterError } = await encounterQuery.limit(1);
    if (encounterError) return fail('Không thể xác minh lượt khám được phân công.', 503);
    if (!encounters?.length) return fail('Lịch khám chưa được phân công cho bác sĩ này.', 403);
  }
  const { data, error: historyError } = await supabase.rpc('doctor_patient_clinical_history', {
    patient_ids_value: [appointment.patient_medical_profile_id],
    excluded_appointment_ids_value: [appointment.id],
    visit_offset_value: offset,
    visit_limit_value: 6,
  });
  if (historyError) return fail('Không thể tải thêm lịch sử khám.', 503);
  const rows = data || [];
  return ok({ visits: rows.slice(0, 5), hasMore: rows.length > 5 });
}

export async function getDoctorNotifications(user, pageValue = 1) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  const page = Number(pageValue);
  const pageSize = 100;
  if (!Number.isInteger(page) || page < 1 || page > 10000) return fail('Trang thông báo không hợp lệ.');
  const recipientId = access.data.account.id;
  const [{ data: notifications, error, count: totalCount }, { count: unreadCount, error: countError }] = await Promise.all([
    supabase.from('clinic_notifications')
      .select('id,event_type,title,message,appointment_id,task_id,metadata,created_at,read_at,appointments(patient_name,appointment_date)', { count: 'exact' })
      .eq('recipient_user_id', recipientId).not('event_type', 'in', archivedClinicalNotificationTypes).order('created_at', { ascending: false })
      .range((page - 1) * pageSize, page * pageSize - 1),
    supabase.from('clinic_notifications').select('id', { count: 'exact', head: true })
      .eq('recipient_user_id', recipientId).not('event_type', 'in', archivedClinicalNotificationTypes).is('read_at', null),
  ]);
  if (error || countError) {
    const databaseError = error || countError;
    if (['PGRST205', '42P01'].includes(databaseError.code)) {
      return fail('Database website chưa có bảng thông báo bác sĩ. Cần áp dụng supabase/schema.sql vào đúng dự án Supabase.', 503);
    }
    return fail('Không thể tải thông báo của bác sĩ. Hãy thử làm mới; nếu lỗi tiếp tục, cần kiểm tra kết nối database.', 503);
  }
  return ok({ notifications: notifications || [], unreadCount: unreadCount || 0,
    pagination: { page, pageSize, total: totalCount || 0, hasMore: page * pageSize < (totalCount || 0) },
  });
}

export async function markDoctorNotificationRead(user, notificationId) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  if (!/^[0-9a-f-]{36}$/i.test(String(notificationId || ''))) return fail('Mã thông báo không hợp lệ.');
  const { data, error } = await supabase.from('clinic_notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('id', notificationId).eq('recipient_user_id', access.data.account.id).not('event_type', 'in', archivedClinicalNotificationTypes)
    .select('id,read_at').maybeSingle();
  if (error) return fail(['PGRST205', '42P01'].includes(error.code)
    ? 'Database website chưa có bảng thông báo bác sĩ. Cần áp dụng supabase/schema.sql vào đúng dự án Supabase.'
    : 'Không thể cập nhật trạng thái thông báo.', 503);
  if (!data) return fail('Không tìm thấy thông báo.', 404);
  return ok(data);
}

export async function markAllDoctorNotificationsRead(user) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  const { error } = await supabase.from('clinic_notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('recipient_user_id', access.data.account.id).not('event_type', 'in', archivedClinicalNotificationTypes).is('read_at', null);
  if (error) return fail(['PGRST205', '42P01'].includes(error.code)
    ? 'Database website chưa có bảng thông báo bác sĩ. Cần áp dụng supabase/schema.sql vào đúng dự án Supabase.'
    : 'Không thể đánh dấu đã đọc.', 503);
  return ok({ updated: true });
}

export async function getDoctorReport(user, fromDate, toDate) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  const range = doctorReportRange(fromDate, toDate);
  if (!range) return fail('Chọn khoảng ngày hợp lệ, tối đa 366 ngày.');
  const { from, to } = range;
  const statuses = ['pending', 'confirmed', 'cancelled', 'completed', 'no_show'];
  const count = (status, checkedIn = false) => {
    let query = supabase.from('appointments').select('id', { count: 'exact', head: true })
      .eq('doctor_id', access.data.doctor.id).gte('appointment_date', from).lte('appointment_date', to);
    if (status) query = query.eq('status', status);
    if (checkedIn) query = query.not('checked_in_at', 'is', null);
    return query;
  };
  const results = await Promise.all([count(), ...statuses.map(status => count(status)), count(null, true)]);
  if (results.some(result => result.error)) return fail('Không thể tải báo cáo bác sĩ.', 503);
  return ok({ doctorId: access.data.doctor.id, from, to, total: results[0].count || 0,
    byStatus: Object.fromEntries(statuses.map((status, index) => [status, results[index + 1].count || 0])),
    checkedIn: results.at(-1).count || 0 });
}

export function doctorReportRange(fromDate, toDate, today = clinicDateTime().date) {
  const to = toDate || today;
  if (!validDate(to)) return null;
  const from = fromDate || new Date(Date.parse(`${to}T00:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10);
  if (!validDate(from) || from > to ||
      (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000 > 365) return null;
  return { from, to };
}

export async function completeDoctorVisit(user, appointmentId, payload = {}) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  if (!/^[0-9a-f-]{36}$/i.test(appointmentId)) return fail('Mã lịch khám không hợp lệ.');
  if (Array.isArray(payload.medicines) && payload.medicines.length) return fail('Đơn thuốc được lưu trong lượt khám; hãy lưu đơn trước khi kết luận lượt khám.');
  if (Array.isArray(payload.materials) && payload.materials.length) return fail('Giao diện bác sĩ không còn ghi nhận vật tư.');
  const fields = ['summary', 'diagnosis', 'carePlan'];
  if (fields.some(key => typeof payload[key] !== 'string' || !payload[key].trim() || payload[key].length > 4000)
    || String(payload.followUp || '').length > 2000) return fail('Cần nhập tóm tắt, kết luận và hướng dẫn chăm sóc.');
  const followUpDate = payload.followUpDate ? String(payload.followUpDate) : null;
  const followUpPurpose = typeof payload.followUpPurpose === 'string' ? payload.followUpPurpose.trim() : '';
  const followUpInstructions = typeof payload.followUpInstructions === 'string' ? payload.followUpInstructions.trim() : '';
  const followUpHasDetails = Boolean(followUpDate || followUpPurpose || followUpInstructions);
  if (followUpHasDetails && (!followUpDate || !validDate(followUpDate) || followUpDate < clinicDateTime().date
    || followUpPurpose.length < 3 || followUpPurpose.length > 1000
    || followUpInstructions.length < 3 || followUpInstructions.length > 2000)) {
    return fail('Để ghi nhận tái khám, hãy nhập ngày dự kiến, mục đích và hướng dẫn cho người bệnh.');
  }
  const { data: appointment, error: lookupError } = await supabase.from('appointments').select('id,doctor_id,specialty_id,status,checked_in_at').eq('id', appointmentId).maybeSingle();
  if (lookupError) return fail('Không thể kiểm tra lịch khám.', 503);
  if (!ownsVisitClosure(appointment, access.data)) return fail('Lượt khám ngoài phạm vi kết luận của tài khoản.', 403);
  if (appointment.status !== 'confirmed' || !appointment.checked_in_at) return fail('Lượt khám chưa sẵn sàng để hoàn tất.', 409);
  const { data: encounters, error: encountersError } = await supabase.from('clinical_encounters')
    .select('id,doctor_id,status').eq('appointment_id', appointmentId);
  if (encountersError) return fail('Không thể kiểm tra tiến độ các khoa.', 503);
  if (!encounters?.length || encounters.some(encounter => encounter.status !== 'completed')) return fail('Cần hoàn thành các lượt khám chuyên khoa trước khi kết luận.', 409);
  if (access.data.account.role === APP_ROLES.DOCTOR && !encounters.some(encounter => encounter.doctor_id === access.data.doctor.id)) return fail('Bạn chưa có kết quả khám được lưu cho lượt này.', 403);
  const { data: prescriptionDecision, error: prescriptionDecisionError } = await supabase.from('doctor_prescription_orders')
    .select('id,prescription_status').eq('appointment_id', appointmentId).maybeSingle();
  if (prescriptionDecisionError) {
    if (['PGRST204', 'PGRST205', '42703', '42P01'].includes(prescriptionDecisionError.code))
      return fail('Database chưa có trạng thái quyết định đơn thuốc. Hãy áp dụng supabase/schema.sql trước khi kết luận lượt khám.', 503);
    return fail('Không thể kiểm tra quyết định đơn thuốc.', 503);
  }
  if (!['prescribed', 'not_indicated'].includes(prescriptionDecision?.prescription_status))
    return fail('Ghi nhận đơn thuốc hoặc quyết định không kê thuốc trước khi hoàn tất lượt khám.', 409);
  if (prescriptionDecision.prescription_status === 'prescribed') {
    const { count, error: itemsError } = await supabase.from('prescription_items')
      .select('id', { count: 'exact', head: true }).eq('appointment_id', appointmentId);
    if (itemsError) return fail('Không thể kiểm tra các thuốc đã kê.', 503);
    if (!count) return fail('Đơn được đánh dấu đã kê nhưng chưa có thuốc. Hãy cập nhật đơn trước khi kết luận.', 409);
  }
  const { data: addenda, error: addendaError } = await supabase.from('clinical_note_addenda')
    .select('content,created_at').eq('appointment_id', appointmentId).order('created_at', { ascending: true });
  if (addendaError) return fail('Không thể kiểm tra kết quả khám chuyên khoa.', 503);
  for (const encounter of encounters) {
    const marker = specialtyResultMarker(encounter.id);
    const latest = (addenda || []).filter(row => String(row.content || '').startsWith(marker)).at(-1);
    if (!latest) return fail('Thiếu chi tiết kết quả của ít nhất một lượt khám chuyên khoa.', 409);
    try {
      const details = JSON.parse(latest.content.slice(marker.length));
      if ((details.investigations || []).some(item => !['result_reviewed', 'cancelled'].includes(item.status)))
        return fail('Còn chỉ định cận lâm sàng chưa có kết quả được bác sĩ xem.', 409);
    } catch { return fail('Kết quả chuyên khoa không đọc được; cần mở lại và lưu hồ sơ.', 409); }
  }
  const medicines = [];
  const materials = [];
  const { data, error } = await supabase.rpc('finalize_clinic_visit', {
    appointment_id_value: appointmentId,
    actor_id_value: access.data.account.id,
    summary_value: payload.summary.trim(), diagnosis_value: payload.diagnosis.trim(),
    care_plan_value: payload.carePlan.trim(), follow_up_value: String(payload.followUp || '').trim(),
    follow_up_date_value: followUpDate,
    follow_up_purpose_value: followUpPurpose,
    follow_up_instructions_value: followUpInstructions,
    allergies_reviewed_value: payload.allergiesReviewed === true,
    medicines_value: medicines,
    materials_value: materials,
  });
  if (error) return fail(error.message, 409);
  await logAdminEvent({ actor: user, actorRole: access.data.account.role, eventType: 'clinical.visit_finalized', entityType: 'appointment', entityId: appointmentId, message: 'Hoàn tất hồ sơ lượt khám.', metadata: { specialtyId: access.data.doctor.specialty_id } });
  return data?.length ? ok(data[0]) : fail('Không tìm thấy lịch khám.', 404);
}

export async function saveDoctorPrescription(user, appointmentId, payload = {}) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  const isHead = access.data.account.role === APP_ROLES.HEAD;
  if (!/^[0-9a-f-]{36}$/i.test(String(appointmentId || ''))) return fail('Mã hồ sơ khám không hợp lệ.');
  const { data: appointment, error: appointmentError } = await supabase.from('appointments')
    .select('id,specialty_id,status,checked_in_at').eq('id', appointmentId).maybeSingle();
  if (appointmentError) return fail('Không thể kiểm tra hồ sơ khám.', 503);
  if (!appointment || appointment.specialty_id !== access.data.doctor.specialty_id) return fail('Không tìm thấy hồ sơ khám trong chuyên khoa của bạn.', 404);
  if (appointment.status === 'completed') return fail('Hồ sơ đã hoàn tất. Đơn thuốc đã lưu được giữ trong hồ sơ.', 409);
  if (!appointment.checked_in_at || appointment.status !== 'confirmed')
    return fail('Người bệnh cần được tiếp nhận trước khi kê đơn.', 409);
  let encounterQuery = supabase.from('clinical_encounters').select('id,doctor_id,status').eq('appointment_id', appointmentId);
  if (!isHead) encounterQuery = encounterQuery.eq('doctor_id', access.data.doctor.id);
  const { data: encounters, error: encountersError } = await encounterQuery;
  if (encountersError) return fail('Không thể kiểm tra kết quả khám trước khi kê đơn.', 503);
  if (!isHead && !encounters?.length) return fail('Không tìm thấy lượt khám được giao cho bác sĩ này.', 404);
  if (!encounters?.length || encounters.some(encounter => encounter.status !== 'completed'))
    return fail(isHead ? 'Cần hoàn tất tất cả lượt khám trong khoa trước khi kê đơn.' : 'Cần hoàn tất kết quả khám của bạn trước khi kê đơn.', 409);
  const { data: resultNotes, error: resultNotesError } = await supabase.from('clinical_note_addenda')
    .select('content,created_at').eq('appointment_id', appointmentId).order('created_at', { ascending: true });
  if (resultNotesError) return fail('Không thể kiểm tra chi tiết kết quả khám.', 503);
  for (const encounter of encounters) {
    const marker = specialtyResultMarker(encounter.id);
    const latest = (resultNotes || []).filter(row => String(row.content || '').startsWith(marker)).at(-1);
    if (!latest) return fail('Cần lưu đầy đủ chi tiết kết quả khám trước khi kê đơn.', 409);
    try {
      const details = JSON.parse(latest.content.slice(marker.length));
      if ((details.investigations || []).some(item => !['result_reviewed', 'cancelled'].includes(item.status)))
        return fail('Cần cập nhật hoặc xác nhận đã xem các kết quả cận lâm sàng trước khi kê đơn.', 409);
    } catch { return fail('Chi tiết kết quả khám chưa đọc được; hãy mở lại và lưu hồ sơ trước khi kê đơn.', 409); }
  }
  const medicines = Array.isArray(payload.medicines) ? payload.medicines : [];
  const optionalMedicineFields = { activeIngredient: 300, strength: 120, dosageForm: 120, referenceCode: 160 };
  if (medicines.length < 1 || medicines.length > 30 || medicines.some(item => !item
    || !['name','dosage','frequency','duration','route'].every(key => typeof item[key] === 'string' && item[key].trim().length >= 2)
    || Object.entries(optionalMedicineFields).some(([key, max]) => item[key] !== undefined && (typeof item[key] !== 'string' || item[key].trim().length > max))
    || (item.catalogItemId != null && !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(item.catalogItemId))
    || !Number.isInteger(Number(item.quantity)) || Number(item.quantity) < 1 || Number(item.quantity) > 1000)) return fail('Đơn thuốc cần có từ 1 đến 30 thuốc và thông tin từng thuốc hợp lệ.');
  if (payload.allergiesReviewed !== true) return fail('Xác nhận đã rà soát dị ứng và tiền sử thuốc trước khi lưu đơn.');
  const { data, error } = await supabase.rpc('save_doctor_prescription', {
    appointment_id_value: appointmentId,
    actor_id_value: access.data.account.id,
    allergies_reviewed_value: true,
    medicines_value: medicines,
  });
  if (error) {
    if (['PGRST202', '42883'].includes(error.code)) {
      return fail('Database website chưa có chức năng lưu đơn thuốc mới. Cần áp dụng supabase/schema.sql vào đúng dự án Supabase.', 503);
    }
    return fail(error.message, 409);
  }
  const order = data?.[0];
  if (!order) return fail('Không tìm thấy hồ sơ khám phù hợp để lưu đơn thuốc.', 404);
  await logAdminEvent({ actor: user, actorRole: access.data.account.role, eventType: 'clinical.prescription_saved', entityType: 'appointment', entityId: appointmentId, message: 'Lưu đơn thuốc gắn với hồ sơ lượt khám.', metadata: { specialtyId: access.data.doctor.specialty_id, medicineLines: medicines.length, prescriptionOrderId: order.id } });
  return ok(order);
}

export async function recordDoctorNoPrescription(user, appointmentId, payload = {}) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  if (!/^[0-9a-f-]{36}$/i.test(String(appointmentId || ''))) return fail('Mã hồ sơ khám không hợp lệ.');
  const decisionNote = typeof payload.decisionNote === 'string' ? payload.decisionNote.trim() : '';
  if (decisionNote.length < 5 || decisionNote.length > 1000) return fail('Ghi rõ lý do không kê thuốc, từ 5 đến 1000 ký tự.');
  const { data: appointment, error: appointmentError } = await supabase.from('appointments')
    .select('id,doctor_id,specialty_id,status,checked_in_at').eq('id', appointmentId).maybeSingle();
  if (appointmentError) return fail('Không thể kiểm tra hồ sơ khám.', 503);
  if (!ownsVisitClosure(appointment, access.data)) return fail('Lượt khám ngoài phạm vi quyết định đơn thuốc của tài khoản.', 403);
  if (appointment.status === 'completed') return fail('Hồ sơ đã hoàn tất. Quyết định đơn thuốc đã được chốt.', 409);
  if (!appointment.checked_in_at || appointment.status !== 'confirmed')
    return fail('Người bệnh cần được tiếp nhận trước khi xác nhận quyết định đơn thuốc.', 409);
  const { data: priorOrder, error: priorOrderError } = await supabase.from('doctor_prescription_orders')
    .select('prescription_status,created_by').eq('appointment_id', appointmentId).maybeSingle();
  if (priorOrderError) {
    if (['PGRST204', 'PGRST205', '42703', '42P01'].includes(priorOrderError.code))
      return fail('Database chưa có cấu trúc quyết định đơn thuốc. Hãy áp dụng supabase/schema.sql.', 503);
    return fail('Không thể kiểm tra đơn thuốc hiện hành.', 503);
  }
  if (priorOrder && access.data.account.role === APP_ROLES.DOCTOR
    && (priorOrder.created_by !== access.data.account.id || priorOrder.prescription_status === 'prescribed')) {
    return fail('Tài khoản này không có quyền thu hồi hoặc thay đổi quyết định đơn thuốc hiện hành.', 403);
  }
  if (priorOrder?.prescription_status === 'prescribed' && payload.confirmPrescriptionWithdrawal !== true)
    return fail('Xác nhận việc thu hồi toàn bộ đơn thuốc hiện hành trước khi lưu quyết định không kê.', 400);

  const { data: encounters, error: encountersError } = await supabase.from('clinical_encounters')
    .select('id,doctor_id,status').eq('appointment_id', appointmentId);
  if (encountersError) return fail('Không thể kiểm tra kết quả khám trước khi xác nhận quyết định thuốc.', 503);
  if (!encounters?.length || encounters.some(encounter => encounter.status !== 'completed'))
    return fail('Cần hoàn tất tất cả lượt khám trong khoa trước khi xác nhận không kê thuốc.', 409);
  if (access.data.account.role === APP_ROLES.DOCTOR && !encounters.some(encounter => encounter.doctor_id === access.data.doctor.id)) return fail('Bạn chưa có kết quả khám được lưu cho lượt này.', 403);

  const { data: resultNotes, error: resultNotesError } = await supabase.from('clinical_note_addenda')
    .select('content,created_at').eq('appointment_id', appointmentId).order('created_at', { ascending: true });
  if (resultNotesError) return fail('Không thể kiểm tra chi tiết kết quả khám.', 503);
  for (const encounter of encounters) {
    const marker = specialtyResultMarker(encounter.id);
    const latest = (resultNotes || []).filter(row => String(row.content || '').startsWith(marker)).at(-1);
    if (!latest) return fail('Cần lưu đầy đủ chi tiết kết quả khám trước khi xác nhận không kê thuốc.', 409);
    try {
      const details = JSON.parse(latest.content.slice(marker.length));
      if ((details.investigations || []).some(item => !['result_reviewed', 'cancelled'].includes(item.status)))
        return fail('Cần xem hoặc xử lý các kết quả cận lâm sàng trước khi xác nhận quyết định thuốc.', 409);
    } catch { return fail('Chi tiết kết quả khám chưa đọc được; hãy mở lại và lưu hồ sơ trước.', 409); }
  }

  const { data, error } = await supabase.rpc('record_doctor_no_prescription', {
    appointment_id_value: appointmentId,
    actor_id_value: access.data.account.id,
    decision_note_value: decisionNote,
    confirm_withdrawal_value: payload.confirmPrescriptionWithdrawal === true,
  });
  if (error) {
    if (['PGRST202', '42883', 'PGRST205', '42P01'].includes(error.code)) {
      return fail('Database website chưa có chức năng ghi nhận không kê thuốc. Hãy áp dụng supabase/schema.sql vào đúng dự án Supabase.', 503);
    }
    return fail(error.message, 409);
  }
  const order = data?.[0];
  if (!order) return fail('Không tìm thấy hồ sơ khám phù hợp để lưu quyết định thuốc.', 404);
  await logAdminEvent({ actor: user, actorRole: access.data.account.role, eventType: 'clinical.no_prescription_recorded', entityType: 'appointment', entityId: appointmentId, message: 'Ghi nhận trưởng khoa xác nhận không kê hoặc thu hồi đơn thuốc cho lượt khám.', metadata: { specialtyId: access.data.doctor.specialty_id, prescriptionOrderId: order.id, decisionNoteLength: decisionNote.length, withdrewExistingPrescription: priorOrder?.prescription_status === 'prescribed' } });
  return ok(order);
}

export async function appendClinicalNoteAddendum(user, appointmentId, payload = {}) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  if (access.data.account.role !== APP_ROLES.HEAD) return fail('Chỉ trưởng khoa được bổ sung kết quả cuối.', 403);
  if (!/^[0-9a-f-]{36}$/i.test(appointmentId)) return fail('Mã lịch khám không hợp lệ.');
  const content = typeof payload.content === 'string' ? payload.content.trim() : '';
  if (content.length < 10 || content.length > 4000) return fail('Nội dung bổ sung cần từ 10 đến 4000 ký tự.');
  const { data, error } = await supabase.rpc('append_clinical_note_addendum', {
    appointment_id_value: appointmentId,
    actor_id_value: access.data.account.id,
    content_value: content,
  });
  if (error) return fail(error.message, 409);
  await logAdminEvent({ actor: user, actorRole: access.data.account.role, eventType: 'clinical.note_addendum_added', entityType: 'appointment', entityId: appointmentId, message: 'Bổ sung ghi chú hồ sơ khám.', metadata: { contentLength: content.length } });
  return data?.length ? ok(data[0]) : fail('Không tìm thấy hồ sơ khám đã hoàn tất.', 404);
}

export async function acceptClinicEncounter(user, encounterId) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  if (!/^[0-9a-f-]{36}$/i.test(String(encounterId || ''))) return fail('Mã lượt khám không hợp lệ.');
  const { data, error } = await supabase.rpc('accept_clinic_encounter', {
    encounter_id_value: encounterId, actor_id_value: access.data.account.id,
  });
  if (error) return fail(error.message, 409);
  const encounter = data?.[0];
  if (!encounter) return fail('Không tìm thấy lượt khám.', 404);
  await logAdminEvent({ actor: user, actorRole: access.data.account.role, eventType: 'clinical.encounter_accepted', entityType: 'clinical_encounter', entityId: encounter.id, message: 'Bác sĩ xác nhận tiếp nhận người bệnh vào khám.', metadata: { appointmentId: encounter.appointment_id } });
  return ok(encounter);
}

export async function recordSpecialtyExam(user, encounterId, payload = {}) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  if (!/^[0-9a-f-]{36}$/i.test(encounterId) || !payload || typeof payload !== 'object' || Array.isArray(payload)) return fail('Yêu cầu lưu kết quả khám không hợp lệ.');
  const symptoms = String(payload.symptoms || '').trim();
  const diagnosis = String(payload.diagnosis || '').trim();
  const nextSpecialtyId = payload.nextSpecialtyId || null;
  const nextSlotId = payload.nextSlotId || null;
  const referralReason = typeof payload.referralReason === 'string' ? payload.referralReason.trim() : '';
  const referralDiscussed = payload.referralDiscussed === true;
  if (Array.isArray(payload.materials) && payload.materials.length) return fail('Giao diện bác sĩ không còn ghi nhận vật tư.');
  const details = normalizeSpecialtyResult({ ...payload.details, symptoms, diagnosis });
  if (symptoms.length < 5 || symptoms.length > 4000 || diagnosis.length < 2 || diagnosis.length > 2000
    || (nextSpecialtyId && !/^[0-9a-f-]{36}$/i.test(nextSpecialtyId))
    || (nextSlotId && !/^[0-9a-f-]{36}$/i.test(nextSlotId))
    || Boolean(nextSpecialtyId) !== Boolean(nextSlotId)
    || specialtyResultDetailsError(details)) return fail('Kiểm tra kết quả khám, checklist chuyên khoa và khung giờ tiếp nhận trước khi lưu.');
  const vitalError = validateVisitVitals(details);
  if (vitalError) return vitalError;
  if (nextSlotId) {
    if (!referralReason || referralReason.length > 500) return fail('Nhập lý do chuyển khám, tối đa 500 ký tự.');
    if (!referralDiscussed) return fail('Cần xác nhận đã trao đổi lý do chuyển và giờ tiếp nhận với người bệnh.');
    const slot = await supabase.from('appointment_slots').select('slot_date').eq('id', nextSlotId).maybeSingle();
    if (slot.error) return fail('Không thể kiểm tra ngày của khung giờ chuyển khoa.', 503);
    if (!slot.data) return fail('Khung giờ chuyển khoa không còn tồn tại.', 409);
    if (slot.data.slot_date > clinicDateTime().date) {
      const schemaError = await requireFutureReferralSchema();
      if (schemaError) return schemaError;
    }
  }
  const { data, error } = await supabase.rpc('commit_specialty_exam', {
    encounter_id_value: encounterId, actor_id_value: access.data.account.id,
    details_value: JSON.stringify(details), next_specialty_id_value: nextSpecialtyId, next_slot_id_value: nextSlotId,
    referral_reason_value: referralReason || null, referral_discussed_value: referralDiscussed,
  });
  if (error && ['PGRST202', '42883'].includes(error.code))
    return fail('Cơ sở dữ liệu cần được cập nhật để lưu kết quả khám. Vui lòng báo người quản trị.', 503);
  if (error) {
    if (/referral time|referral limit|destination department/i.test(error.message)) {
      return { ok: false, status: 409, data: { message: 'Khung giờ hoặc chuyên khoa tiếp nhận không còn phù hợp. Hãy tải lại khung giờ và chọn lại lịch.', section: 'diagnosis' } };
    }
    if (/already saved or changed|existing referral differs/i.test(error.message))
      return fail('Lượt khám đã có kết quả hoặc lịch chuyển khác. Hãy tải lại hàng chờ để xem dữ liệu đang lưu.', 409);
    if (/only the assigned specialist/i.test(error.message))
      return fail('Chỉ bác sĩ được phân công mới có thể lưu kết quả lượt khám này.', 403);
    if (/accept the patient|scheduled visit day/i.test(error.message))
      return fail('Lượt khám chưa đủ điều kiện lưu kết quả. Hãy tải lại hàng chờ và kiểm tra trạng thái tiếp nhận.', 409);
    console.error('Could not commit specialty exam:', error.code);
    return fail('Không thể lưu kết quả khám. Hãy thử lại hoặc báo người quản trị nếu lỗi tiếp tục.', 503);
  }
  const saved = data?.[0];
  if (!saved?.exam) return fail('Không tìm thấy lượt khám.', 404);
  const encounter = saved.exam;
  if (!saved.replayed) {
    await logAdminEvent({ actor: user, actorRole: access.data.account.role, eventType: 'clinical.specialty_exam_recorded', entityType: 'clinical_encounter', entityId: encounter.id, message: 'Ghi kết quả lượt khám chuyên khoa.', metadata: { specialtyId: encounter.specialty_id, referred: Boolean(nextSlotId) } });
  }
  if (access.data.account.role !== APP_ROLES.HEAD) {
    await notifySavedSpecialtyResult(encounter, access.data.doctor, saved.result_at);
  }
  return ok(encounter);
}

const specialtyResultMarker = encounterId => `Kết quả khám chuyên khoa [${encounterId}]: `;

function latestSpecialtyResult(appointment, encounterId) {
  const marker = specialtyResultMarker(encounterId);
  const row = (appointment.clinical_note_addenda || []).filter(entry => String(entry.content || '').startsWith(marker))
    .sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)) || String(right.id).localeCompare(String(left.id)))[0];
  try { return row ? JSON.parse(row.content.slice(marker.length)) : null; }
  catch { return null; }
}

async function notifySavedSpecialtyResult(encounter, doctor, version, appointment) {
  if (!appointment) {
    const result = await supabase.from('appointments').select('id,status,patient_name,appointment_date')
      .eq('id', encounter.appointment_id).maybeSingle();
    if (result.error) {
      console.error('Could not load appointment for specialty result notification:', result.error.code);
      return;
    }
    appointment = result.data;
  }
  if (appointment?.status !== 'confirmed') return;
  const notificationResult = await notifyDepartmentHeads(encounter.specialty_id, {
    event_type: 'specialty_result_ready',
    event_key: `specialty_result_ready:${encounter.id}:${version || 'saved'}`,
    title: 'Có kết quả chuyên khoa cần tổng hợp',
    message: `Bác sĩ ${doctor.full_name || 'phụ trách'} đã lưu kết quả cho ${appointment.patient_name || 'người bệnh'} ngày ${appointment.appointment_date}.`,
    appointment_id: appointment.id,
    metadata: { encounterId: encounter.id, specialtyId: encounter.specialty_id },
  });
  if (!notificationResult.ok) console.error('Could not notify department head about a specialty result:', notificationResult.error?.code);
}

const shiftDoctorDashboardDate = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

async function collectDepartmentRows(query) {
  const rows = [];
  const pageSize = 500;
  for (let offset = 0; offset < 50000; offset += pageSize) {
    const { data, error, count } = await query().range(offset, offset + pageSize - 1);
    if (error) return { error };
    rows.push(...data);
    if (rows.length === count) return { data: rows };
    if (data.length < pageSize) break;
  }
  return { error: true };
}

async function requireDepartmentHead(user) {
  const access = await requireRoles(user, [APP_ROLES.HEAD]);
  if (!access.ok) return access;
  if (!access.data.doctor_id) return fail('Tài khoản Trưởng khoa chưa được liên kết hồ sơ bác sĩ.', 403);
  const { data: head, error: headError } = await supabase.from('doctors').select('id,specialty_id,is_active')
    .eq('id', access.data.doctor_id).eq('clinic_owned', true).maybeSingle();
  if (headError) return fail('Không thể xác minh chuyên khoa của Trưởng khoa.', 503);
  if (!head?.is_active || !head.specialty_id) return fail('Hồ sơ Trưởng khoa chưa hoạt động hoặc chưa có chuyên khoa.', 403);
  return ok(head);
}

const departmentWeekStart = date => shiftDoctorDashboardDate(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));

export async function getPersonalDoctorWorklist(user, from, to, includeSchedule = false) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  if (access.data.account.role !== APP_ROLES.DOCTOR) return fail('Báo cáo công việc này dành cho bác sĩ.', 403);
  if (!validDate(from) || !validDate(to) || from > to || Date.parse(to) - Date.parse(from) > 30 * 86400000) {
    return fail('Chọn khoảng ngày hợp lệ, tối đa 31 ngày.');
  }

  const { id: doctorId, specialty_name: specialtyName } = access.data.doctor;
  const fields = 'id,appointment_date,appointment_time,appointment_start_time,appointment_end_time,appointment_time_text,patient_name,status,created_at,checked_in_at,clinician_absent,follow_up_from_appointment_id,payment_status,final_amount,deposit_amount,full_payment_confirmed_at,patient_medical_profiles(date_of_birth,gender),queue_tickets(appointment_code,patient_code),appointment_clinical_notes(entered_at)';
  const localNow = clinicDateTime();
  const [bookings, referrals, upcoming] = await Promise.all([
    collectDepartmentRows(() => supabase.from('appointments')
      .select(`${fields},clinical_encounters(id,status,accepted_at,completed_at)`, { count: 'exact' })
      .eq('doctor_id', doctorId).gte('appointment_date', from).lte('appointment_date', to)
      .eq('clinical_encounters.doctor_id', doctorId).is('clinical_encounters.referred_slot_id', null).order('id')),
    collectDepartmentRows(() => supabase.from('clinical_encounters')
      .select(`id,status,created_at,accepted_at,completed_at,referral_checked_in_at,appointment_slots!clinical_encounters_referred_slot_id_fkey!inner(slot_date,start_time,end_time),appointments!inner(${fields})`, { count: 'exact' })
      .eq('doctor_id', doctorId).gte('appointment_slots.slot_date', from).lte('appointment_slots.slot_date', to)
      .in('appointments.status', ['confirmed', 'completed']).not('appointments.checked_in_at', 'is', null).order('id')),
    includeSchedule ? supabase.from('appointment_slots').select('id,slot_date,start_time,end_time')
      .eq('doctor_id', doctorId).eq('is_active', true).lte('slot_date', shiftDoctorDashboardDate(localNow.date, 30))
      .or(`slot_date.gt.${localNow.date},and(slot_date.eq.${localNow.date},end_time.gt.${localNow.time})`)
      .order('slot_date').order('start_time').order('id').limit(3) : { data: [] },
  ]);
  if (bookings.error || referrals.error || upcoming.error) return fail('Không thể tải danh sách công việc của bác sĩ.', 503);

  function visitRow(item, encounter, referralSlot) {
    const date = referralSlot?.slot_date || item.appointment_date;
    const checkIn = referralSlot && date !== item.appointment_date ? encounter.referral_checked_in_at : item.checked_in_at;
    const eligible = Boolean(checkIn) && ['confirmed', 'completed'].includes(item.status);
    let status = item.status;
    if (eligible) {
      if (encounter?.status === 'completed' || (!referralSlot && item.status === 'completed')) status = 'completed';
      else if (encounter?.status === 'in_progress') status = 'in_progress';
      else status = item.clinician_absent ? 'absent' : 'waiting';
    } else if (item.clinician_absent && ['pending', 'confirmed'].includes(status)) status = 'absent';
    else if (referralSlot) status = 'confirmed';
    const ticket = item.queue_tickets?.find(row => row.appointment_code);
    const profile = eligible ? item.patient_medical_profiles : null;
    const note = eligible ? item.appointment_clinical_notes : null;
    let payment = 'unpaid';
    if (item.payment_status === 'refunded') payment = 'refunded';
    else if (item.final_amount === 0) payment = 'free';
    else if (item.full_payment_confirmed_at) payment = 'paid';
    else if (item.payment_status === 'paid') payment = Number(item.deposit_amount) >= Number(item.final_amount) ? 'paid' : 'deposit';
    else if (item.payment_status === 'pending') payment = 'review';
    return {
      id: referralSlot ? encounter.id : item.id,
      appointmentId: item.id, date, time: appointmentClock(referralSlot?.start_time || item.appointment_start_time || item.appointment_time) || item.appointment_time_text || '',
      end: appointmentClock(referralSlot?.end_time || (!referralSlot && item.appointment_end_time)),
      patientName: item.patient_name, code: ticket?.appointment_code || '',
      service: referralSlot ? 'Khám chuyển khoa' : item.follow_up_from_appointment_id ? 'Tái khám' : specialtyName ? `Khám ${specialtyName}` : 'Khám chuyên khoa',
      status, canOpen: eligible, checkedInAt: eligible ? checkIn : null,
      patientCode: eligible ? ticket?.patient_code || '' : '',
      birth: profile?.date_of_birth || '', gender: profile?.gender || '',
      payment, createdAt: referralSlot ? encounter.created_at : item.created_at,
      startedAt: eligible ? encounter?.accepted_at || null : null,
      completedAt: eligible ? encounter?.completed_at || note?.entered_at || null : null,
      resultAt: eligible ? note?.entered_at || null : null,
    };
  }
  const rows = bookings.data.map(item => visitRow(item, item.clinical_encounters[0]));
  for (const encounter of referrals.data) rows.push(visitRow(encounter.appointments, encounter, encounter.appointment_slots));
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.id.localeCompare(b.id));
  return ok({ rows, upcomingSlots: upcoming.data, from, to });
}

const departmentReportDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
});
const departmentMidnight = date => `${date}T00:00:00+07:00`;
const visitDate = row => departmentReportDate.format(new Date(row.accepted_at || row.completed_at));
const roundReportValue = value => Math.round(value * 10) / 10;

function departmentReportComparison(from, to, today) {
  const month = from.slice(0, 7);
  const endOfMonth = new Date(`${month}-01T00:00:00Z`);
  endOfMonth.setUTCMonth(endOfMonth.getUTCMonth() + 1, 0);
  const monthEnd = endOfMonth.toISOString().slice(0, 10);
  const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
  const before = shiftDoctorDashboardDate(from, -1);
  if (from === `${month}-01` && (to === monthEnd || (to === today && today.startsWith(month)))) {
    const previousFrom = `${before.slice(0, 7)}-01`;
    return {
      from: previousFrom,
      to: to === monthEnd ? before : [before, shiftDoctorDashboardDate(previousFrom, days - 1)].sort()[0],
    };
  }
  return { from: shiftDoctorDashboardDate(from, -days), to: before };
}

function departmentReportVisitQuery(specialtyId, columns) {
  return supabase.from('clinical_encounters').select(columns, { count: 'exact' })
    .eq('specialty_id', specialtyId).in('status', ['in_progress', 'completed'])
    .in('appointments.status', ['confirmed', 'completed']).order('id');
}

function departmentDiagnosisBreakdown(visits) {
  const groups = new Map();
  let recorded = 0;
  for (const visit of visits) {
    if (visit.status !== 'completed' || !visit.provisional_diagnosis?.trim()) continue;
    const name = visit.provisional_diagnosis.trim().normalize('NFC');
    recorded += 1;
    if (name.length > 90 || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ()/.,\-–]+$/u.test(name) || /\d{6,}/.test(name)) continue;
    const key = name.toLocaleLowerCase('vi').replace(/ +/g, ' ');
    if (key === 'khác') continue;
    const group = groups.get(key) || { name, count: 0 };
    group.count += 1;
    groups.set(key, group);
  }
  const rows = [...groups.values()].filter(group => group.count >= 3)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'vi'));
  const other = recorded - rows.reduce((total, group) => total + group.count, 0);
  return { recorded, rows: other ? [...rows, { name: 'Khác', count: other, other: true }] : rows };
}

export async function getDepartmentReport(user, fromValue, toValue) {
  const access = await requireDepartmentHead(user);
  if (!access.ok) return access;
  const today = clinicDateTime().date;
  const toDate = toValue || today;
  const range = doctorReportRange(fromValue || `${toDate.slice(0, 7)}-01`, toDate, today);
  if (!range || range.to > today || range.from < '0002-01-01') return fail('Chọn khoảng báo cáo hợp lệ đến hôm nay, tối đa 366 ngày.');

  const { from, to } = range;
  const previous = departmentReportComparison(from, to, today);
  const { specialty_id: specialtyId } = access.data;
  const first = departmentMidnight(previous.from);
  const after = departmentMidnight(shiftDoctorDashboardDate(to, 1));
  const [encounters, bookings, specialty] = await Promise.all([
    collectDepartmentRows(() => departmentReportVisitQuery(specialtyId,
      'id,doctor_id,stage,status,accepted_at,completed_at,provisional_diagnosis,doctors(full_name,title,avatar_url),appointments!inner(patient_medical_profile_id,follow_up_from_appointment_id,status)')
      .or(`and(accepted_at.gte.${first},accepted_at.lt.${after}),and(accepted_at.is.null,completed_at.gte.${first},completed_at.lt.${after})`)),
    collectDepartmentRows(() => supabase.from('appointments').select('created_at,status', { count: 'exact' })
      .eq('specialty_id', specialtyId).gte('created_at', first).lt('created_at', after).order('id')),
    supabase.from('clinic_specialties').select('name').eq('id', specialtyId).eq('clinic_owned', true).maybeSingle(),
  ]);
  if (encounters.error || bookings.error || specialty.error || !specialty.data) return fail('Không thể tải báo cáo chuyên khoa.', 503);

  const datedVisits = encounters.data.map(row => ({ ...row, date: visitDate(row) }));
  const firstVisit = new Map();
  for (const row of datedVisits) {
    const patientId = row.appointments.patient_medical_profile_id;
    if (patientId && (!firstVisit.has(patientId) || row.date < firstVisit.get(patientId))) firstVisit.set(patientId, row.date);
  }
  const patientIds = [...firstVisit.keys()];
  for (let offset = 0; offset < patientIds.length; offset += 60) {
    const earlier = await collectDepartmentRows(() => departmentReportVisitQuery(specialtyId, 'appointments!inner(patient_medical_profile_id,status)')
      .in('appointments.patient_medical_profile_id', patientIds.slice(offset, offset + 60))
      .or(`accepted_at.lt.${first},and(accepted_at.is.null,completed_at.lt.${first})`));
    if (earlier.error) return fail('Không thể xác định số bệnh nhân mới trong khoa.', 503);
    for (const row of earlier.data) firstVisit.delete(row.appointments.patient_medical_profile_id);
  }

  const inRange = (date, period) => date >= period.from && date <= period.to;
  const visits = datedVisits.filter(row => inRange(row.date, range));
  const earlierVisits = datedVisits.filter(row => inRange(row.date, previous));
  const dateRows = new Map();
  for (let date = from; date <= to; date = shiftDoctorDashboardDate(date, 1)) {
    dateRows.set(date, { date, visits: 0, completed: 0, booked: 0 });
  }
  const appointmentStatuses = { pending: 0, confirmed: 0, completed: 0, cancelled: 0, no_show: 0 };
  let booked = 0;
  let previousBooked = 0;
  for (const booking of bookings.data) {
    const date = departmentReportDate.format(new Date(booking.created_at));
    if (dateRows.has(date)) {
      booked += 1;
      appointmentStatuses[booking.status] += 1;
      dateRows.get(date).booked += 1;
    } else if (inRange(date, previous)) previousBooked += 1;
  }

  const visitTypes = { standard: 0, followUp: 0, referral: 0 };
  const doctors = new Map();
  const countVisit = (stats, visit) => {
    stats.visits += 1;
    if (visit.status !== 'completed') return;
    stats.completed += 1;
    const start = Date.parse(visit.accepted_at);
    const end = Date.parse(visit.completed_at);
    if (Number.isFinite(start) && end >= start) {
      stats.timedVisits += 1;
      stats.elapsed += (end - start) / 60000;
    }
  };
  const totals = { visits: 0, completed: 0, timedVisits: 0, elapsed: 0 };
  for (const visit of visits) {
    countVisit(totals, visit);
    const day = dateRows.get(visit.date);
    day.visits += 1;
    if (visit.status === 'completed') day.completed += 1;
    const type = visit.stage > 1 ? 'referral' : visit.appointments.follow_up_from_appointment_id ? 'followUp' : 'standard';
    visitTypes[type] += 1;
    const doctor = doctors.get(visit.doctor_id) || {
      id: visit.doctor_id, name: visit.doctors?.full_name || 'Bác sĩ', title: visit.doctors?.title || '',
      avatar: visit.doctors?.avatar_url || '', visits: 0, completed: 0, timedVisits: 0, elapsed: 0,
    };
    countVisit(doctor, visit);
    doctors.set(visit.doctor_id, doctor);
  }
  const previousTotals = { visits: 0, completed: 0, timedVisits: 0, elapsed: 0 };
  for (const visit of earlierVisits) countVisit(previousTotals, visit);
  const newPatients = period => [...firstVisit.values()].filter(date => inRange(date, period)).length;
  const summarize = ({ elapsed, timedVisits, ...stats }) => ({
    ...stats, timedVisits, avgMinutes: timedVisits ? roundReportValue(elapsed / timedVisits) : null,
    completionRate: stats.visits ? roundReportValue(stats.completed * 100 / stats.visits) : null,
  });
  return ok({
    from, to, today, specialtyName: specialty.data.name,
    summary: { ...summarize(totals), booked, newPatients: newPatients(range) },
    previous: { ...previous, ...summarize(previousTotals), booked: previousBooked, newPatients: newPatients(previous) },
    byDate: [...dateRows.values()], visitTypes, appointmentStatuses,
    byDoctor: [...doctors.values()].map(summarize).sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name, 'vi')),
    diagnoses: departmentDiagnosisBreakdown(visits),
  });
}

const departmentAppointmentStatuses = ['pending', 'confirmed', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show'];
const normalizeAppointmentSearch = value => String(value || '').toLowerCase().normalize('NFD')
  .replace(/\p{M}/gu, '').replace(/đ/g, 'd').trim();
const appointmentClock = value => value ? String(value).slice(0, 5) : null;

function appointmentStatusHistory(events) {
  const history = new Map();
  for (const event of events) {
    const { event_type: type, entity_id: id, metadata = {}, created_at: at } = event;
    const meta = metadata || {};
    const next = history.get(id) || {};
    const status = meta.status_after || meta.current_status || meta.status;
    if (type === 'staff_appointment_confirm' || status === 'confirmed') next.confirmedAt ||= at;
    if (['cancelled', 'no_show'].includes(status) || type === 'staff_appointment_cancel') {
      next.closedAt ||= at;
      if (typeof meta.reason === 'string' && meta.reason.trim()) next.closedReason = meta.reason.trim();
      next.wasConfirmed = Boolean(next.wasConfirmed || (meta.status_before || meta.previous_status) === 'confirmed');
    }
    history.set(id, next);
  }
  return history;
}

function appointmentDemographics(profile, date) {
  if (!profile) return {};
  const birth = profile.date_of_birth;
  const age = birth && birth <= date
    ? Number(date.slice(0, 4)) - Number(birth.slice(0, 4)) - Number(date.slice(5) < birth.slice(5))
    : null;
  return { age, gender: profile.gender };
}

export async function getDepartmentAppointments(user, params) {
  const access = await requireDepartmentHead(user);
  if (!access.ok) return access;

  const today = clinicDateTime().date;
  const date = params.get('date') ?? today;
  const doctorId = params.get('doctorId') || '';
  const status = params.get('status') || '';
  const search = normalizeAppointmentSearch(params.get('search')?.slice(0, 120));
  const pageSize = Number(params.get('pageSize') ?? 10);
  const requestedPage = Number(params.get('page') ?? 1);
  if (!validDate(date) || ![10, 20, 50].includes(pageSize) || !Number.isSafeInteger(requestedPage) || requestedPage < 1
    || (status && !departmentAppointmentStatuses.includes(status))
    || (doctorId && !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(doctorId))) {
    return fail('Bộ lọc lịch hẹn không hợp lệ.');
  }

  const { id: headId, specialty_id: specialtyId } = access.data;
  const [bookings, referrals, roster] = await Promise.all([
    collectDepartmentRows(() => supabase.from('appointments')
      .select('id,doctor_id,doctor_name_text,appointment_time,appointment_time_text,appointment_start_time,appointment_end_time,patient_name,status,created_at,checked_in_at,clinician_absent,delay_minutes,payment_status,full_payment_confirmed_at,final_amount,deposit_amount,follow_up_from_appointment_id,queue_tickets(appointment_code,patient_code),doctors(full_name),clinic_specialties(name),appointment_clinical_notes(entered_at),clinical_encounters(doctor_id,status,accepted_at,completed_at)', { count: 'exact' })
      .eq('specialty_id', specialtyId).eq('appointment_date', date)
      .eq('clinical_encounters.specialty_id', specialtyId).is('clinical_encounters.referred_slot_id', null).order('id')),
    collectDepartmentRows(() => supabase.from('clinical_encounters')
      .select('id,appointment_id,doctor_id,status,created_at,accepted_at,completed_at,referral_checked_in_at,doctors(full_name),appointment_slots!clinical_encounters_referred_slot_id_fkey!inner(slot_date,start_time,end_time),appointments!inner(patient_name,appointment_date,checked_in_at,payment_status,full_payment_confirmed_at,final_amount,deposit_amount,queue_tickets(appointment_code,patient_code))', { count: 'exact' })
      .eq('specialty_id', specialtyId).eq('appointment_slots.slot_date', date)
      .in('appointments.status', ['confirmed', 'completed']).not('appointments.checked_in_at', 'is', null).order('id')),
    collectDepartmentRows(() => supabase.from('doctors').select('id,full_name,is_active', { count: 'exact' })
      .eq('specialty_id', specialtyId).eq('clinic_owned', true).order('full_name').order('id')),
  ]);
  if (bookings.error || referrals.error || roster.error) return fail('Không thể tải lịch hẹn của khoa.', 503);

  const paymentState = item => {
    if (item.payment_status === 'refunded') return 'refunded';
    if (item.final_amount === 0) return 'free';
    if (item.full_payment_confirmed_at) return 'paid';
    if (item.payment_status === 'paid') return Number(item.deposit_amount) >= Number(item.final_amount) ? 'paid' : 'deposit';
    if (item.payment_status === 'pending') return 'review';
    return 'unpaid';
  };
  const rows = bookings.data.map(item => {
    const active = item.clinical_encounters.find(encounter => encounter.status === 'in_progress');
    const started = active?.accepted_at || item.clinical_encounters.map(encounter => encounter.accepted_at).filter(Boolean).sort()[0];
    const assigned = item.doctor_id === headId || item.clinical_encounters.some(encounter => encounter.doctor_id === headId);
    const checkedIn = Boolean(item.checked_in_at);
    const ticket = item.queue_tickets?.find(entry => entry.appointment_code);
    const examEndedAt = item.clinical_encounters.map(encounter => encounter.completed_at).filter(Boolean).sort().at(-1);
    const visitStatus = item.status !== 'confirmed' ? item.status
      : checkedIn && active ? 'in_progress' : checkedIn ? 'checked_in' : 'confirmed';
    return {
      id: item.id,
      appointmentId: item.id,
      code: ticket?.appointment_code || '',
      patientCode: ticket?.patient_code || '',
      date,
      start: appointmentClock(item.appointment_start_time || item.appointment_time) || item.appointment_time_text || '',
      end: appointmentClock(item.appointment_end_time),
      patientName: item.patient_name,
      doctorId: item.doctor_id,
      doctorName: item.doctors?.full_name || item.doctor_name_text || '',
      service: item.follow_up_from_appointment_id ? 'Tái khám'
        : item.clinic_specialties?.name ? `Khám ${item.clinic_specialties.name}` : 'Khám chuyên khoa',
      status: visitStatus,
      createdAt: item.created_at,
      checkedInAt: item.checked_in_at,
      startedAt: started || null,
      examEndedAt: active ? null : examEndedAt || null,
      completedAt: item.status === 'completed' ? item.appointment_clinical_notes?.entered_at || null : null,
      payment: paymentState(item),
      awaitingDeposit: item.status === 'pending' && item.deposit_amount > 0 && item.payment_status === 'unpaid',
      clinicianAbsent: Boolean(item.clinician_absent),
      delayMinutes: item.delay_minutes || 0,
      canOpenClinical: assigned && checkedIn && ['confirmed', 'completed'].includes(item.status),
    };
  });
  for (const referral of referrals.data) {
    const item = referral.appointments;
    const ticket = item.queue_tickets?.find(entry => entry.appointment_code);
    const checkedInAt = referral.referral_checked_in_at || (item.appointment_date === date ? item.checked_in_at : null);
    rows.push({
      id: referral.id,
      appointmentId: referral.appointment_id,
      code: ticket?.appointment_code || '',
      patientCode: ticket?.patient_code || '',
      date,
      start: appointmentClock(referral.appointment_slots.start_time),
      end: appointmentClock(referral.appointment_slots.end_time),
      patientName: item.patient_name,
      doctorId: referral.doctor_id,
      doctorName: referral.doctors?.full_name || '',
      service: 'Khám chuyển khoa',
      status: referral.status === 'waiting' ? (checkedInAt ? 'checked_in' : 'confirmed') : referral.status,
      createdAt: referral.created_at,
      confirmedAt: referral.created_at,
      checkedInAt,
      startedAt: referral.accepted_at,
      examEndedAt: referral.completed_at,
      completedAt: referral.completed_at,
      payment: paymentState(item),
      canOpenClinical: false,
    });
  }
  rows.sort((left, right) => (left.start || '99:99').localeCompare(right.start || '99:99') || left.id.localeCompare(right.id));
  const doctors = new Map(roster.data.filter(item => item.is_active || item.id === doctorId).map(item => [item.id, item.full_name]));
  for (const row of rows) {
    if (row.doctorId && row.doctorName && !doctors.has(row.doctorId)) doctors.set(row.doctorId, row.doctorName);
  }
  const scope = rows.filter(row => !doctorId || row.doctorId === doctorId);
  const matching = scope.filter(row => !search || [row.patientName, row.code].some(value => normalizeAppointmentSearch(value).includes(search)));
  const counts = Object.fromEntries(departmentAppointmentStatuses.map(key => [key, 0]));
  for (const row of matching) counts[row.status] += 1;
  const filtered = status ? matching.filter(row => row.status === status) : matching;

  if (params.get('export') === '1') {
    return ok({ rows: filtered.map(({ code, date, start, end, patientName, doctorName, service, status, awaitingDeposit }) =>
      ({ code, date, start, end, patientName, doctorName, service, status, awaitingDeposit })) });
  }
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(requestedPage, pageCount);
  const pageRows = filtered.slice((page - 1) * pageSize, page * pageSize);
  const bookingIds = pageRows.filter(row => row.id === row.appointmentId && row.status !== 'pending').map(row => row.id);
  const assignedIds = pageRows.filter(row => row.canOpenClinical).map(row => row.id);
  const [events, profiles] = await Promise.all([
    bookingIds.length ? collectDepartmentRows(() => supabase.from('admin_events')
      .select('id,entity_id,event_type,metadata,created_at', { count: 'exact' })
      .eq('entity_type', 'appointment').in('entity_id', bookingIds)
      .in('event_type', ['appointment_received', 'appointment_status_updated', 'staff_appointment_confirm',
        'staff_appointment_cancel', 'appointment_cancelled_by_patient', 'appointment_cancelled_by_payment'])
      .order('created_at').order('id')) : { data: [] },
    assignedIds.length ? supabase.from('appointments').select('id,patient_medical_profiles(date_of_birth,gender)')
      .eq('specialty_id', specialtyId).in('id', assignedIds).not('checked_in_at', 'is', null) : { data: [] },
  ]);
  const history = appointmentStatusHistory(events.data || []);
  const demographics = new Map((profiles.data || []).map(row => [row.id, row.patient_medical_profiles]));
  return ok({
    today,
    date,
    summary: {
      total: scope.length,
      checkedIn: scope.filter(row => row.checkedInAt || ['in_progress', 'completed'].includes(row.status)).length,
      inProgress: scope.filter(row => row.status === 'in_progress').length,
      completed: scope.filter(row => row.status === 'completed').length,
    },
    counts: { ...counts, all: matching.length },
    doctors: [...doctors].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'vi')),
    rows: pageRows.map(row => ({ ...row, ...history.get(row.id), ...appointmentDemographics(demographics.get(row.id), date) })),
    pagination: { page, pageSize, pageCount, total: filtered.length },
  });
}

export async function getDepartmentCalendar(user, fromValue, toValue) {
  const access = await requireDepartmentHead(user);
  if (!access.ok) return access;
  const today = clinicDateTime().date;
  const from = fromValue ?? departmentWeekStart(today);
  if (!validDate(from)) return fail('Ngày bắt đầu xem lịch không hợp lệ.');
  const to = toValue ?? shiftDoctorDashboardDate(from, 6);
  if (!validDate(to) || to < from || (Date.parse(to) - Date.parse(from)) / 86400000 > 41) {
    return fail('Chọn khoảng xem lịch làm việc tối đa 42 ngày.');
  }
  const head = access.data;
  const specialtyId = head.specialty_id;
  const [roster, slots, leaves, proposals, leaveRequests, changes] = await Promise.all([
    collectDepartmentRows(() => supabase.from('doctors')
      .select('id,full_name,title,avatar_url,unavailable_from,unavailable_to', { count: 'exact' })
      .eq('specialty_id', specialtyId).eq('clinic_owned', true).eq('is_active', true).order('full_name').order('id')),
    collectDepartmentRows(() => supabase.from('appointment_slots')
      .select('doctor_id,slot_date,start_time,end_time,is_active,doctors!inner(id)', { count: 'exact' })
      .eq('doctors.specialty_id', specialtyId).eq('doctors.clinic_owned', true).eq('doctors.is_active', true)
      .gte('slot_date', from).lte('slot_date', to).order('slot_date').order('start_time').order('id')),
    collectDepartmentRows(() => supabase.from('doctor_leave_requests')
      .select('doctor_id,start_date,end_date,status,doctors!inner(id)', { count: 'exact' })
      .eq('doctors.specialty_id', specialtyId).eq('doctors.clinic_owned', true).eq('doctors.is_active', true)
      .or('status.eq.approved,and(status.eq.pending,leave_type.eq.emergency)')
      .lte('start_date', to).gte('end_date', from).order('id')),
    supabase.from('doctor_schedule_proposals')
      .select('id,doctor_id,action,slot_date,last_slot_date,start_time,end_time,slot_count,day_count,shift_count,mode:plan->>mode,doctors!inner(full_name,avatar_url)', { count: 'exact' })
      .eq('doctors.specialty_id', specialtyId).eq('doctors.clinic_owned', true)
      .eq('status', 'pending').eq('action', 'create').neq('doctor_id', head.id).order('slot_date').order('start_time').order('id').limit(3),
    supabase.from('doctor_leave_requests').select('id,doctors!inner(id)', { count: 'exact', head: true })
      .eq('doctors.specialty_id', specialtyId).eq('doctors.clinic_owned', true).neq('doctor_id', head.id).eq('status', 'pending'),
    supabase.from('doctor_schedule_proposals').select('id,doctors!inner(id)', { count: 'exact', head: true })
      .eq('doctors.specialty_id', specialtyId).eq('doctors.clinic_owned', true)
      .eq('status', 'pending').neq('doctor_id', head.id).eq('action', 'update'),
  ]);
  if ([roster, slots, leaves, proposals, leaveRequests, changes].some(result => result.error)) {
    return fail('Không thể tải lịch làm việc của khoa. Vui lòng thử lại.', 503);
  }

  return ok({
    from, to, today, doctors: roster.data,
    slots: slots.data.map(({ doctors: _doctor, ...slot }) => slot),
    leaves: leaves.data.map(({ doctors: _doctor, ...leave }) => leave),
    proposals: proposals.data.map(({ doctors: doctor, ...proposal }) => ({ ...proposal, doctor })),
    pendingProposals: proposals.count,
    pendingLeaves: leaveRequests.count,
    pendingChanges: changes.count,
  });
}

export async function getDepartmentDirectory(user) {
  const access = await requireDepartmentHead(user);
  if (!access.ok) return access;
  const specialtyId = access.data.specialty_id;
  const now = clinicDateTime();
  const today = now.date;
  const weekStart = departmentWeekStart(today);
  const weekEnd = shiftDoctorDashboardDate(weekStart, 6);
  const monthStart = `${today.slice(0, 7)}-01`;
  const [roster, slots, leaves, completed, upcoming, profile] = await Promise.all([
    collectDepartmentRows(() => supabase.from('doctors')
      .select('id,full_name,title,avatar_url,years_experience,is_active,unavailable_from,unavailable_to,clinic_specialties(name)', { count: 'exact' })
      .eq('specialty_id', specialtyId).eq('clinic_owned', true).order('full_name').order('id')),
    collectDepartmentRows(() => supabase.from('appointment_slots')
      .select('id,doctor_id,slot_date,start_time,end_time,doctors!inner(id)', { count: 'exact' })
      .eq('doctors.specialty_id', specialtyId).eq('doctors.clinic_owned', true).eq('doctors.is_active', true)
      .eq('is_active', true).gte('slot_date', weekStart).lte('slot_date', weekEnd).order('id')),
    collectDepartmentRows(() => supabase.from('doctor_leave_requests')
      .select('doctor_id,start_date,end_date,doctors!inner(id)', { count: 'exact' })
      .eq('doctors.specialty_id', specialtyId).eq('doctors.clinic_owned', true).eq('doctors.is_active', true)
      .eq('status', 'approved').lte('start_date', weekEnd).gte('end_date', weekStart).order('id')),
    collectDepartmentRows(() => supabase.from('appointments').select('id,doctor_id', { count: 'exact' })
      .eq('specialty_id', specialtyId).eq('status', 'completed')
      .gte('appointment_date', monthStart).lte('appointment_date', today).order('id')),
    supabase.from('appointments').select('id', { count: 'exact', head: true })
      .eq('specialty_id', specialtyId).eq('status', 'confirmed')
      .gte('appointment_date', today).lte('appointment_date', shiftDoctorDashboardDate(today, 6))
      .or(`appointment_date.gt.${today},appointment_start_time.gte.${now.time},and(appointment_start_time.is.null,appointment_time.gte.${now.time})`),
    supabase.from('clinic_profile').select('profile').eq('id', true).maybeSingle(),
  ]);
  if ([roster, slots, leaves, completed, upcoming, profile].some(result => result.error)) {
    return fail('Không thể tải danh sách và số liệu của khoa. Vui lòng thử lại.', 503);
  }

  const rosterById = new Map(roster.data.map(doctor => [doctor.id, doctor]));
  const leaveByDoctor = new Map();
  for (const leave of leaves.data) {
    const entries = leaveByDoctor.get(leave.doctor_id) || [];
    entries.push(leave);
    leaveByDoctor.set(leave.doctor_id, entries);
  }
  const onLeave = (id, date) => leaveByDoctor.get(id)?.some(leave => leave.start_date <= date && date <= leave.end_date);
  const paused = (doctor, date) => doctor.unavailable_from && doctor.unavailable_from <= date && date <= doctor.unavailable_to;
  const sessionsByDoctor = new Map();
  for (const slot of slots.data) {
    const doctor = rosterById.get(slot.doctor_id);
    if (!doctor?.is_active || onLeave(doctor.id, slot.slot_date) || paused(doctor, slot.slot_date)) continue;
    const sessions = sessionsByDoctor.get(doctor.id) || new Set();
    if (slot.start_time < '12:00:00') sessions.add(`${slot.slot_date}:morning`);
    if (slot.start_time >= '12:00:00' || slot.end_time > '12:00:00') sessions.add(`${slot.slot_date}:afternoon`);
    sessionsByDoctor.set(doctor.id, sessions);
  }
  const completedByDoctor = new Map();
  for (const appointment of completed.data) {
    completedByDoctor.set(appointment.doctor_id, (completedByDoctor.get(appointment.doctor_id) || 0) + 1);
  }
  const contacts = profile.data?.profile?.doctorContacts || {};
  const doctors = roster.data.map(doctor => {
    const contact = contacts[doctor.id];
    const specialty = doctor.clinic_specialties?.name || '';
    const expertise = typeof contact?.expertise === 'string' ? contact.expertise.trim() : '';
    const education = typeof contact?.education === 'string' ? contact.education.trim() : '';
    let status = 'active';
    if (!doctor.is_active || paused(doctor, today)) status = 'paused';
    else if (onLeave(doctor.id, today)) status = 'leave';
    return {
      id: doctor.id, name: doctor.full_name, title: doctor.title?.trim() || 'Bác sĩ',
      avatar: doctor.avatar_url || '', specialty, expertise, education,
      experience: doctor.years_experience, status, isActive: doctor.is_active,
      sessions: sessionsByDoctor.get(doctor.id)?.size || 0,
      visits: completedByDoctor.get(doctor.id) || 0,
    };
  });
  return ok({
    weekStart, weekEnd, monthStart, today, doctors,
    stats: {
      doctors: doctors.length, activeProfiles: doctors.filter(doctor => doctor.isActive).length,
      scheduled: sessionsByDoctor.size, visits: completed.data.length, upcoming: upcoming.count,
    },
  });
}

export async function getDepartmentOverview(user, daysValue, weekValue) {
  const access = await requireDepartmentHead(user);
  if (!access.ok) return access;
  const head = access.data;
  const today = clinicDateTime().date;
  const days = daysValue == null ? 7 : Number(daysValue);
  const monday = departmentWeekStart(today);
  const weekStart = weekValue ?? monday;
  if (![7, 14, 30].includes(days) || !validDate(weekStart)
    || new Date(`${weekStart}T00:00:00Z`).getUTCDay() !== 1
    || weekStart < shiftDoctorDashboardDate(monday, -364) || weekStart > shiftDoctorDashboardDate(monday, 364)) {
    return fail('Khoảng thống kê hoặc tuần làm việc không hợp lệ.');
  }

  const { specialty_id: specialtyId } = head;
  const from = shiftDoctorDashboardDate(today, 1 - days);
  const yesterday = shiftDoctorDashboardDate(today, -1);
  const weekEnd = shiftDoctorDashboardDate(weekStart, 6);
  const activeDepartmentSlots = () => supabase.from('appointment_slots')
    .select('id,doctor_id,slot_date,start_time,end_time,doctors!inner(id)', { count: 'exact' })
    .eq('doctors.specialty_id', specialtyId).eq('doctors.clinic_owned', true).eq('doctors.is_active', true).eq('is_active', true)
    .order('id');
  const pendingCount = table => supabase.from(table)
    .select('id,doctors!inner(id)', { count: 'exact', head: true })
    .eq('doctors.specialty_id', specialtyId).eq('doctors.clinic_owned', true).neq('doctor_id', head.id).eq('status', 'pending');

  const [appointments, roster, weekSlots, todaySlots, leaves, proposals, leaveRequests] = await Promise.all([
    collectDepartmentRows(() => supabase.from('appointments')
      .select('id,appointment_date,appointment_time,appointment_start_time,status,follow_up_from_appointment_id', { count: 'exact' })
      .eq('specialty_id', specialtyId).gte('appointment_date', from).lte('appointment_date', today).order('id')),
    collectDepartmentRows(() => supabase.from('doctors').select('id,full_name,title,avatar_url', { count: 'exact' })
      .eq('specialty_id', specialtyId).eq('clinic_owned', true).eq('is_active', true).order('full_name').order('id')),
    collectDepartmentRows(() => activeDepartmentSlots().gte('slot_date', weekStart).lte('slot_date', weekEnd)),
    weekStart === monday ? null : collectDepartmentRows(() => activeDepartmentSlots().eq('slot_date', today)),
    collectDepartmentRows(() => supabase.from('doctor_leave_requests')
      .select('doctor_id,start_date,end_date,doctors!inner(id)', { count: 'exact' })
      .eq('doctors.specialty_id', specialtyId).eq('doctors.clinic_owned', true).eq('doctors.is_active', true)
      .eq('status', 'approved').lte('start_date', weekEnd).gte('end_date', weekStart).order('id')),
    pendingCount('doctor_schedule_proposals'),
    pendingCount('doctor_leave_requests'),
  ]);
  if ([appointments, roster, weekSlots, todaySlots, leaves, proposals, leaveRequests].some(result => result?.error)) {
    return fail('Không thể tải đầy đủ dữ liệu tổng quan khoa. Vui lòng thử lại.', 503);
  }

  const trend = Array.from({ length: days }, (_, index) => ({
    date: shiftDoctorDashboardDate(from, index), standard: 0, followUp: 0,
  }));
  const trendByDate = new Map(trend.map(row => [row.date, row]));
  const todaysAppointments = [];
  let yesterdayCount = 0;
  for (const appointment of appointments.data) {
    if (appointment.appointment_date === today) todaysAppointments.push(appointment);
    if (appointment.appointment_date === yesterday) yesterdayCount += 1;
    if (appointment.status !== 'completed') continue;
    const row = trendByDate.get(appointment.appointment_date);
    row[appointment.follow_up_from_appointment_id ? 'followUp' : 'standard'] += 1;
  }
  const appointmentTime = row => row.appointment_start_time || row.appointment_time || '';
  const preview = todaysAppointments.sort((left, right) => (appointmentTime(left) || '99:00').localeCompare(appointmentTime(right) || '99:00')).slice(0, 5);
  const details = preview.length ? await supabase.from('appointments')
    .select('id,patient_name,doctor_name_text,checked_in_at,clinician_absent,doctors(full_name),clinical_encounters(status,specialty_id)')
    .eq('specialty_id', specialtyId).eq('appointment_date', today).in('id', preview.map(item => item.id)) : { data: [] };
  if (details.error) return fail('Không thể tải lịch hẹn hôm nay. Vui lòng thử lại.', 503);
  const detailsById = new Map(details.data.map(row => [row.id, row]));
  const appointmentPreview = preview.flatMap(row => {
    const detail = detailsById.get(row.id);
    if (!detail) return [];
    let status = row.status;
    if (status === 'confirmed') {
      if (detail.clinician_absent) status = 'needs_coordination';
      else if (detail.clinical_encounters?.some(encounter => encounter.specialty_id === specialtyId && encounter.status === 'in_progress')) status = 'in_progress';
      else if (detail.checked_in_at) status = 'checked_in';
    }
    return [{
      id: row.id, time: appointmentTime(row).slice(0, 5),
      patientName: detail.patient_name, doctorName: detail.doctors?.full_name || detail.doctor_name_text || '', status,
    }];
  });

  const slotsByDay = new Map();
  for (const slot of weekSlots.data) {
    const key = `${slot.doctor_id}:${slot.slot_date}`;
    const slots = slotsByDay.get(key) || [];
    slots.push(slot);
    slotsByDay.set(key, slots);
  }
  const week = roster.data.map(doctor => ({
    ...doctor,
    shifts: Array.from({ length: 7 }, (_, index) => {
      const date = shiftDoctorDashboardDate(weekStart, index);
      const slots = slotsByDay.get(`${doctor.id}:${date}`) || [];
      const morning = slots.some(slot => slot.start_time < '12:00:00');
      const afternoon = slots.some(slot => slot.start_time >= '12:00:00' || slot.end_time > '12:00:00');
      const onLeave = !slots.length && leaves.data.some(leave => leave.doctor_id === doctor.id && leave.start_date <= date && leave.end_date >= date);
      return { date, type: morning && afternoon ? 'full' : morning ? 'morning' : afternoon ? 'afternoon' : onLeave ? 'leave' : 'off', count: slots.length };
    }),
  }));
  return ok({
    today, from, weekStart, weekEnd, trend, week, appointmentPreview,
    stats: {
      doctors: roster.data.length,
      doctorsWorking: new Set((todaySlots?.data || weekSlots.data).filter(slot => slot.slot_date === today).map(slot => slot.doctor_id)).size,
      proposals: proposals.count,
      leaveRequests: leaveRequests.count,
      appointments: todaysAppointments.length,
      completed: todaysAppointments.filter(row => row.status === 'completed').length,
      yesterday: yesterdayCount,
    },
  });
}

export async function getDoctorDashboard(user, dateValue) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  const date = dateValue || clinicDateTime().date;
  if (!validDate(date)) return fail('Ngày xem tổng quan không hợp lệ.');
  const doctorId = access.data.doctor.id;
  const weekFrom = shiftDoctorDashboardDate(date, -6);

  const appointmentRows = [];
  let appointmentCount = 0;
  for (let offset = 0; offset < 50000; offset += 1000) {
    const result = await supabase.from('appointments')
      .select('id,appointment_date,status,checked_in_at', { count: offset === 0 ? 'exact' : undefined })
      .eq('doctor_id', doctorId).gte('appointment_date', weekFrom).lte('appointment_date', date)
      .order('appointment_date', { ascending: true }).order('id', { ascending: true })
      .range(offset, offset + 999);
    if (result.error) return fail('Không thể tải số liệu lịch khám của bác sĩ.', 503);
    if (offset === 0) appointmentCount = result.count || 0;
    appointmentRows.push(...(result.data || []));
    if ((result.data || []).length < 1000 || appointmentRows.length >= appointmentCount) break;
  }
  if (appointmentRows.length !== appointmentCount) return fail('Số liệu lịch khám vượt giới hạn tổng hợp an toàn; hãy thu hẹp khoảng thời gian.', 503);

  const todayAppointments = appointmentRows.filter(item => item.appointment_date === date);
  const todayAppointmentIds = [...new Set(todayAppointments.map(item => item.id))];
  const [todaySlots, pendingProposals, pendingLeaves, unreadNotifications, followUps, upcomingSlots] = await Promise.all([
    supabase.from('appointment_slots').select('id').eq('doctor_id', doctorId).eq('slot_date', date),
    supabase.from('doctor_schedule_proposals').select('id', { count: 'exact', head: true }).eq('doctor_id', doctorId).eq('status', 'pending'),
    supabase.from('doctor_leave_requests').select('id', { count: 'exact', head: true }).eq('doctor_id', doctorId).eq('status', 'pending'),
    supabase.from('clinic_notifications').select('id', { count: 'exact', head: true }).eq('recipient_user_id', access.data.account.id)
      .not('event_type', 'in', archivedClinicalNotificationTypes).is('read_at', null),
    supabase.from('appointment_clinical_notes').select('appointment_id,appointments!inner(doctor_id,status)', { count: 'exact', head: true })
      .not('follow_up_date', 'is', null).lte('follow_up_date', shiftDoctorDashboardDate(date, 30))
      .eq('appointments.doctor_id', doctorId).eq('appointments.status', 'completed'),
    (() => {
      const current = clinicDateTime();
      return supabase.from('appointment_slots').select('id,slot_date,start_time,end_time,capacity,booked_count', { count: 'exact' })
        .eq('doctor_id', doctorId).eq('is_active', true).lte('slot_date', shiftDoctorDashboardDate(current.date, 30))
        .or(`slot_date.gt.${current.date},and(slot_date.eq.${current.date},start_time.gt.${current.time})`)
        .order('slot_date', { ascending: true }).order('start_time', { ascending: true }).limit(1000);
    })(),
  ]);
  const queryErrors = [todaySlots, pendingProposals, pendingLeaves, unreadNotifications, followUps, upcomingSlots].filter(result => result.error);
  if (queryErrors.length) return fail('Không thể tải đầy đủ số liệu tổng quan bác sĩ.', 503);

  const todaySlotIds = (todaySlots.data || []).map(item => item.id);
  const encounterQueries = [];
  if (todayAppointmentIds.length) encounterQueries.push(supabase.from('clinical_encounters')
    .select('id,appointment_id,status').eq('doctor_id', doctorId).in('appointment_id', todayAppointmentIds).in('status', ['waiting', 'in_progress']).range(0, 9999));
  if (todaySlotIds.length) encounterQueries.push(supabase.from('clinical_encounters')
    .select('id,appointment_id,status').eq('doctor_id', doctorId).in('referred_slot_id', todaySlotIds).in('status', ['waiting', 'in_progress']).range(0, 9999));
  const encounterResults = await Promise.all(encounterQueries);
  if (encounterResults.some(result => result.error)) return fail('Không thể tải tiến độ lượt khám của bác sĩ.', 503);
  const encounters = [...new Map(encounterResults.flatMap(result => result.data || []).map(item => [item.id, item])).values()];

  let awaitingResults = 0;
  const encounterAppointmentIds = [...new Set(encounters.filter(item => item.status === 'in_progress').map(item => item.appointment_id))];
  if (encounterAppointmentIds.length) {
    const addenda = await supabase.from('clinical_note_addenda').select('appointment_id,content,created_at')
      .in('appointment_id', encounterAppointmentIds).order('created_at', { ascending: true }).range(0, 9999);
    if (addenda.error) return fail('Không thể xác định các lượt đang chờ kết quả.', 503);
    for (const encounter of encounters.filter(item => item.status === 'in_progress')) {
      const marker = specialtyResultMarker(encounter.id);
      const resultRow = (addenda.data || []).filter(row => row.appointment_id === encounter.appointment_id && String(row.content || '').startsWith(marker)).at(-1);
      if (!resultRow) continue;
      try {
        const details = JSON.parse(resultRow.content.slice(marker.length));
        if ((details.investigations || []).some(item => !['result_reviewed', 'cancelled'].includes(item.status))) awaitingResults += 1;
      } catch { /* Invalid historical detail is not counted as a valid outstanding investigation. */ }
    }
  }

  const activityByDate = Array.from({ length: 7 }, (_, index) => {
    const activityDate = shiftDoctorDashboardDate(weekFrom, index);
    const rows = appointmentRows.filter(item => item.appointment_date === activityDate);
    return { date: activityDate, appointments: rows.length, completed: rows.filter(item => item.status === 'completed').length };
  });
  const stats = {
    totalAppointments: todayAppointments.length,
    pendingAppointments: todayAppointments.filter(item => item.status === 'pending').length,
    confirmedAppointments: todayAppointments.filter(item => item.status === 'confirmed').length,
    notArrived: todayAppointments.filter(item => item.status === 'confirmed' && !item.checked_in_at).length,
    checkedIn: todayAppointments.filter(item => Boolean(item.checked_in_at) && ['confirmed', 'completed'].includes(item.status)).length,
    waiting: encounters.filter(item => item.status === 'waiting').length,
    inProgress: encounters.filter(item => item.status === 'in_progress').length,
    completed: todayAppointments.filter(item => item.status === 'completed').length,
    noShow: todayAppointments.filter(item => item.status === 'no_show').length,
    cancelled: todayAppointments.filter(item => item.status === 'cancelled').length,
    pendingScheduleProposals: pendingProposals.count || 0,
    pendingLeaveRequests: pendingLeaves.count || 0,
    awaitingResults,
    followUpsDue: followUps.count || 0,
    unreadNotifications: unreadNotifications.count || 0,
    upcomingSlots: upcomingSlots.count || 0,
  };
  return ok({ doctorId, date, stats, activityByDate,
    upcomingSlots: (upcomingSlots.data || []).slice(0, 5),
    upcomingSlotsFrom: clinicDateTime().date,
  });
}

const normalizeDiagnosticDetails = value => Object.fromEntries(
  ['icd10', 'diagnosisText', 'differential', 'severity', 'risks'].flatMap(key => {
    const text = typeof value?.[key] === 'string' ? value[key].trim() : '';
    return text ? [[key, key === 'icd10' ? text.toUpperCase() : text]] : [];
  }),
);

const normalizeSpecialtyResult = (payload, diagnosticDetails = normalizeDiagnosticDetails(payload.diagnosticDetails)) => ({
  chiefComplaint: String(payload.chiefComplaint || '').trim(),
  symptoms: String(payload.symptoms || '').trim(),
  history: String(payload.history || '').trim(),
  bloodPressure: String(payload.bloodPressure || '').trim(),
  pulse: String(payload.pulse || '').trim(),
  temperature: String(payload.temperature || '').trim(),
  respiratoryRate: String(payload.respiratoryRate || '').trim(),
  oxygenSaturation: String(payload.oxygenSaturation || '').trim(),
  heightCm: String(payload.heightCm || '').trim(),
  weightKg: String(payload.weightKg || '').trim(),
  specialtyMeasurements: String(payload.specialtyMeasurements || '').trim(),
  examination: String(payload.examination || '').trim(),
  diagnosis: String(payload.diagnosis || '').trim(),
  assessment: String(payload.assessment || '').trim(),
  carePlan: String(payload.carePlan || '').trim(),
  patientInstructions: String(payload.patientInstructions || '').trim(),
  followUp: String(payload.followUp || '').trim(),
  ...(Object.keys(diagnosticDetails).length ? { diagnosticDetails } : {}),
  workflowChecklist: payload.workflowChecklist && typeof payload.workflowChecklist === 'object' && !Array.isArray(payload.workflowChecklist)
    ? Object.fromEntries(Object.entries(payload.workflowChecklist).slice(0, 40).filter(([key, value]) => /^[a-z0-9-]{1,60}$/.test(key) && ['done', 'not_applicable'].includes(value)))
    : {},
  investigations: Array.isArray(payload.investigations) ? payload.investigations.slice(0, 30).map(item => ({
    name: String(item?.name || '').trim(), indication: String(item?.indication || '').trim(),
    status: ['pending','result_reviewed','cancelled'].includes(item?.status) ? item.status : 'pending',
    result: String(item?.result || '').trim(),
  })) : [],
});

function specialtyResultDetailsError(details) {
  const fields = ['chiefComplaint', 'symptoms', 'examination', 'diagnosis', 'assessment', 'carePlan'];
  const diagnosticLimits = { icd10: 20, diagnosisText: 500, differential: 500, severity: 24, risks: 500 };
  if (fields.some(key => typeof details[key] !== 'string')
    || details.chiefComplaint.length < 2 || details.chiefComplaint.length > 500
    || details.symptoms.length < 5 || details.symptoms.length > 4000
    || details.examination.length < 5 || details.examination.length > 4000
    || details.diagnosis.length < 2 || details.diagnosis.length > 2000
    || details.assessment.length < 5 || details.assessment.length > 4000
    || details.carePlan.length < 5 || details.carePlan.length > 4000
    || details.bloodPressure.length > 100 || details.pulse.length > 30
    || details.temperature.length > 30 || details.respiratoryRate.length > 30 || details.oxygenSaturation.length > 30
    || details.heightCm.length > 30 || details.weightKg.length > 30
    || details.specialtyMeasurements.length > 500
    || Object.entries(details.diagnosticDetails || {}).some(([key, value]) => value.length > diagnosticLimits[key])
    || Object.values(details).some(value => typeof value === 'string' && value.length > 4000)
    || Object.keys(details.workflowChecklist).length < 14 || Object.keys(details.workflowChecklist).length > 16
    || Object.values(details.workflowChecklist).some(status => !['done', 'not_applicable'].includes(status))
    || details.investigations.some(item => item.name.length < 2 || item.name.length > 200 || item.indication.length < 2 || item.indication.length > 500
      || !['pending','result_reviewed','cancelled'].includes(item.status) || item.result.length > 2000
      || (item.status === 'result_reviewed' && item.result.length < 2))
    || JSON.stringify(details).length > 3800) return true;
  return false;
}

function validateVisitVitals(details, previous = {}) {
  const fields = [
    ['temperature', 'Nhiệt độ', /^\d{1,3}(?:[.,]\d+)?(?:\s*°?C)?$/iu],
    ['pulse', 'Mạch', /^\d{1,3}(?:\s*lần\/phút)?$/iu],
    ['respiratoryRate', 'Nhịp thở', /^\d{1,3}(?:\s*lần\/phút)?$/iu],
    ['oxygenSaturation', 'SpO₂', /^\d{1,3}(?:[.,]\d+)?\s*%?$/u, value => Number(value.replace(',', '.').replace('%', '').trim()) <= 100],
    ['bloodPressure', 'Huyết áp', /^(\d{1,3})\s*\/\s*(\d{1,3})(?:\s*mmHg)?$/iu, (_, match) => Number(match[1]) >= Number(match[2])],
    ['heightCm', 'Chiều cao / chiều dài', /^\d{1,3}(?:[.,]\d+)?(?:\s*cm)?$/iu],
    ['weightKg', 'Cân nặng', /^\d{1,3}(?:[.,]\d+)?(?:\s*kg)?$/iu],
  ];
  for (const [key, label, pattern, check] of fields) {
    const value = details[key];
    if (!value || value === previous[key]) continue;
    const match = value.match(pattern);
    if (!match || (check && !check(value, match))) {
      const guide = key === 'bloodPressure' ? 'Nhập theo dạng tâm thu / tâm trương.'
        : key === 'oxygenSaturation' ? 'Nhập phần trăm từ 0 đến 100.' : 'Nhập giá trị số theo đơn vị trên biểu mẫu.';
      return { ok: false, status: 400, data: { message: `${label} chưa hợp lệ. ${guide}`, section: 'exam' } };
    }
  }
  return null;
}

export async function saveSpecialtyExamDetails(user, encounterId, payload = {}) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  if (!/^[0-9a-f-]{36}$/i.test(encounterId) || !payload || typeof payload !== 'object' || Array.isArray(payload)) return fail('Yêu cầu kết quả khám không hợp lệ.');
  const details = normalizeSpecialtyResult(payload);
  if (specialtyResultDetailsError(details)) return fail('Kiểm tra lại kết quả và xác nhận từng bước trong quy trình chuyên khoa.');
  const { data: encounter, error: encounterError } = await supabase.from('clinical_encounters')
    .select('id,appointment_id,doctor_id,specialty_id,status')
    .eq('id', encounterId).maybeSingle();
  if (encounterError) return fail('Không thể tải lượt khám để lưu kết quả.', 503);
  if (!encounter || encounter.doctor_id !== access.data.doctor.id || encounter.status !== 'completed') return fail('Chỉ bác sĩ phụ trách mới được cập nhật kết quả của lượt khám đã hoàn tất.', 403);
  const { data: appointment, error: appointmentError } = await supabase.from('appointments')
    .select('id,status,checked_in_at,patient_name,appointment_date').eq('id', encounter.appointment_id).maybeSingle();
  if (appointmentError) return fail('Không thể kiểm tra hồ sơ lượt khám.', 503);
  if (!appointment?.checked_in_at || appointment.status !== 'confirmed') return fail('Chỉ được cập nhật kết quả khi lượt khám đang được xử lý, chưa kết thúc.', 409);

  const { data: addenda, error: addendaError } = await supabase.from('clinical_note_addenda')
    .select('id,author_name,content,created_at').eq('appointment_id', appointment.id).order('created_at', { ascending: true });
  if (addendaError) return fail('Không thể tải lịch sử kết quả khám.', 503);
  const marker = specialtyResultMarker(encounterId);
  const revisions = (addenda || []).filter(row => String(row.content || '').startsWith(marker)).map(row => {
    try { return { ...row, details: JSON.parse(row.content.slice(marker.length)) }; } catch { return null; }
  }).filter(Boolean);
  const previous = revisions.at(-1);
  const vitalError = validateVisitVitals(details, previous?.details);
  if (vitalError) return vitalError;
  const sameDetails = previous && JSON.stringify(previous.details) === JSON.stringify(details);
  const expectedUpdatedAt = typeof payload.expectedUpdatedAt === 'string' ? payload.expectedUpdatedAt : null;
  const editMode = payload.editMode === true;
  if (editMode && (previous?.created_at || null) !== expectedUpdatedAt && !sameDetails) return fail('Kết quả đã được người khác cập nhật sau khi bạn mở biểu mẫu. Tải lại lịch khám rồi chỉnh sửa bản mới nhất.', 409);
  let saved = previous;
  if (!sameDetails) {
    const authorName = access.data.doctor.full_name || user.email || 'Bác sĩ';
    const { data: audit, error: auditError } = await supabase.from('clinical_note_addenda').insert({
      appointment_id: appointment.id, entered_by: access.data.account.id, author_name: authorName,
      content: `${marker}${JSON.stringify(details)}`,
    }).select('id,author_name,content,created_at').single();
    if (auditError) return fail('Không thể ghi lịch sử chỉnh sửa kết quả khám.', 503);
    saved = { ...audit, details };
    revisions.push(saved);
  }
  const { error: updateError } = await supabase.from('clinical_encounters').update({
    symptoms: details.symptoms, provisional_diagnosis: details.diagnosis,
  }).eq('id', encounterId).eq('doctor_id', access.data.doctor.id).eq('status', 'completed');
  if (updateError) return fail('Kết quả đã được ghi vào lịch sử nhưng chưa đồng bộ phần tóm tắt. Hãy lưu lại để đồng bộ.', 503);
  if (access.data.account.role !== APP_ROLES.HEAD)
    await notifySavedSpecialtyResult(encounter, access.data.doctor, saved?.created_at, appointment);
  if (!sameDetails) await logAdminEvent({ actor: user, actorRole: access.data.account.role, eventType: previous ? 'clinical.specialty_result_updated' : 'clinical.specialty_result_details_recorded', entityType: 'clinical_encounter', entityId: encounterId, message: previous ? 'Chỉnh sửa kết quả khám chuyên khoa.' : 'Bổ sung nội dung kết quả khám chuyên khoa.', metadata: { specialtyId: encounter.specialty_id, revision: revisions.length } });
  return ok({ encounterId, details, authorName: saved?.author_name || access.data.doctor.full_name || 'Bác sĩ', updatedAt: saved?.created_at || null, revision: revisions.length });
}

export async function updatePatientHealthProfileFromEncounter(user, encounterId, payload = {}) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  if (!/^[0-9a-f-]{36}$/i.test(encounterId) || !payload || typeof payload !== 'object' || Array.isArray(payload)) return fail('Yêu cầu cập nhật hồ sơ không hợp lệ.');
  const { data: encounter, error: encounterError } = await supabase.from('clinical_encounters')
    .select('id,doctor_id,appointment_id,status,appointments(id,patient_medical_profile_id,status,checked_in_at)')
    .eq('id', encounterId).maybeSingle();
  if (encounterError) return fail('Không thể kiểm tra lượt khám chuyên khoa.', 503);
  const appointment = Array.isArray(encounter?.appointments) ? encounter.appointments[0] : encounter?.appointments;
  if (!encounter || encounter.doctor_id !== access.data.doctor.id || encounter.status !== 'completed'
    || !appointment?.patient_medical_profile_id || !appointment.checked_in_at || !['confirmed','completed'].includes(appointment.status)) {
    return fail('Chỉ bác sĩ phụ trách mới có thể cập nhật hồ sơ sau khi hoàn tất lượt khám.', 403);
  }

  const history = typeof payload.medicalHistory === 'string' ? payload.medicalHistory.trim() : '';
  const allergyStatus = String(payload.allergyStatus || 'keep');
  const allergies = typeof payload.allergies === 'string' ? payload.allergies.trim() : '';
  const bloodGroup = String(payload.bloodGroup || '');
  const bloodGroupSource = String(payload.bloodGroupSource || '');
  const bloodGroupEvidence = typeof payload.bloodGroupEvidence === 'string' ? payload.bloodGroupEvidence.trim() : '';
  const validAllergyStatuses = new Set(['keep', 'known', 'none_reported', 'unknown']);
  const validBloodGroups = new Set(['A+','A-','B+','B-','AB+','AB-','O+','O-']);
  if (history.length > 2500 || !validAllergyStatuses.has(allergyStatus) || allergies.length > 1500
    || (allergyStatus === 'known' && allergies.length < 2)
    || (bloodGroup && (!validBloodGroups.has(bloodGroup) || !['laboratory','medical_record'].includes(bloodGroupSource) || bloodGroupEvidence.length < 5 || bloodGroupEvidence.length > 300))) {
    return fail('Kiểm tra tiền sử, dị ứng và nguồn xác minh nhóm máu.');
  }
  if (!history && allergyStatus === 'keep' && !bloodGroup) return fail('Chưa có thông tin nào được chọn để cập nhật.');

  const { data: profile, error: profileError } = await supabase.from('patient_medical_profiles')
    .select('id,medical_history,allergies,blood_group')
    .eq('id', appointment.patient_medical_profile_id).maybeSingle();
  if (profileError) return fail('Không thể tải hồ sơ sức khỏe của người bệnh.', 503);
  if (!profile) return fail('Không tìm thấy hồ sơ sức khỏe đã liên kết với lượt khám.', 404);

  const date = clinicDateTime().date;
  const patch = {};
  const changedFields = [];
  const descriptions = [];
  if (history) {
    const entry = `Người bệnh khai ngày ${date}: ${history}`;
    const previousHistory = String(profile.medical_history || '');
    const updatedHistory = previousHistory.includes(entry) ? previousHistory : [previousHistory, entry].filter(Boolean).join('\n\n');
    if (updatedHistory.length > 4000) return fail('Tiền sử đã lưu quá dài. Hãy bổ sung thông tin mới ngắn gọn hơn.');
    patch.medical_history = updatedHistory;
    changedFields.push('medical_history'); descriptions.push('tiền sử bệnh do người bệnh cung cấp');
  }
  if (allergyStatus !== 'keep') {
    const entry = allergyStatus === 'known'
      ? `Người bệnh khai dị ứng: ${allergies} (${date}).`
      : allergyStatus === 'none_reported'
        ? `Người bệnh xác nhận chưa ghi nhận dị ứng (${date}).`
        : `Tình trạng dị ứng chưa xác định khi rà soát ngày ${date}.`;
    if (entry.length > 2000) return fail('Thông tin dị ứng quá dài. Hãy ghi ngắn gọn, đúng nội dung người bệnh xác nhận.');
    // Keep the profile's current allergy statement unambiguous; historical entries remain in the authored addendum.
    patch.allergies = entry;
    changedFields.push('allergies');
    descriptions.push(allergyStatus === 'known' ? 'dị ứng do người bệnh khai' : allergyStatus === 'none_reported' ? 'người bệnh xác nhận chưa ghi nhận dị ứng' : 'dị ứng chưa xác định');
  }
  if (bloodGroup) {
    patch.blood_group = bloodGroup;
    changedFields.push('blood_group');
    descriptions.push(`nhóm máu ${bloodGroup} theo ${bloodGroupSource === 'laboratory' ? 'xét nghiệm' : 'hồ sơ y tế'} (${bloodGroupEvidence})`);
  }

  const { data: updated, error: updateError } = await supabase.from('patient_medical_profiles')
    .update(patch).eq('id', profile.id).select('id,updated_at').maybeSingle();
  if (updateError || !updated) return fail('Không thể lưu thông tin sức khỏe. Kết quả chuyên khoa vẫn đã lưu; hãy thử cập nhật hồ sơ lần nữa.', 503);

  const authorName = access.data.doctor.full_name || user.email || 'Bác sĩ';
  const content = `Hồ sơ sức khỏe được cập nhật sau lượt khám chuyên khoa: ${descriptions.join('; ')}. Người cập nhật: ${authorName}. Mã lượt khám: ${encounterId}.`;
  const { error: historyError } = await supabase.from('clinical_note_addenda').insert({
    appointment_id: appointment.id, entered_by: access.data.account.id, author_name: authorName, content,
  });
  if (historyError) return fail('Hồ sơ sức khỏe đã cập nhật, nhưng chưa lưu được lịch sử người cập nhật. Hãy thử lại để hoàn tất ghi nhận.', 503);
  await logAdminEvent({ actor: user, actorRole: access.data.account.role, eventType: 'clinical.patient_health_profile_updated', entityType: 'patient_medical_profile', entityId: profile.id, message: 'Cập nhật hồ sơ sức khỏe từ lượt khám.', metadata: { encounterId, appointmentId: appointment.id, fields: changedFields } });
  return ok({ profileId: profile.id, updatedAt: updated.updated_at, historyRecorded: true });
}

export async function getDoctorReferralSlots(user, specialtyId, date) {
  const access = await ownDoctor(user);
  if (!access.ok) return access;
  const now = clinicDateTime();
  if (!/^[0-9a-f-]{36}$/i.test(String(specialtyId || '')) || !isDoctorReferralDateAllowed(date, now.date)) {
    return fail('Ngày hoặc chuyên khoa chuyển khám không hợp lệ.');
  }
  if (specialtyId === access.data.doctor.specialty_id) return fail('Chọn một chuyên khoa khác để chuyển khám.');
  if (date > now.date) {
    const schemaError = await requireFutureReferralSchema();
    if (schemaError) return schemaError;
  }
  const specialty = await supabase.from('clinic_specialties').select('id,name')
    .eq('id', specialtyId).eq('clinic_owned', true).eq('is_active', true).maybeSingle();
  if (specialty.error) return fail('Không thể kiểm tra chuyên khoa tiếp nhận.', 503);
  if (!specialty.data) return fail('Không tìm thấy chuyên khoa đang hoạt động.', 404);
  const doctors = await supabase.from('doctors').select('id,full_name,specialty_id')
    .eq('specialty_id', specialtyId).eq('clinic_owned', true).eq('is_active', true)
    .or(`unavailable_from.is.null,unavailable_from.gt.${date},unavailable_to.lt.${date}`);
  if (doctors.error) return fail('Không thể tải bác sĩ tiếp nhận.', 503);
  const doctorById = new Map((doctors.data || []).map(doctor => [doctor.id, doctor]));
  if (!doctorById.size) return ok({ specialty: specialty.data, slots: [] });
  let query = supabase.from('appointment_slots')
    .select('id,doctor_id,specialty_id,slot_date,start_time,end_time,capacity,booked_count,is_active')
    .in('doctor_id', [...doctorById.keys()]).eq('specialty_id', specialtyId).eq('slot_date', date)
    .eq('is_active', true);
  if (date === now.date) query = query.gt('start_time', now.time);
  const slots = await query.order('start_time').order('id');
  if (slots.error) return fail('Không thể tải khung giờ tiếp nhận.', 503);
  const ids = (slots.data || []).map(slot => slot.id);
  const referrals = await getReferralCountsBySlot(ids);
  if (referrals.error) return fail('Không thể kiểm tra sức chứa khung giờ.', 503);
  return ok({ specialty: specialty.data, slots: (slots.data || []).map(slot => ({
    ...slot,
    doctor_name: doctorById.get(slot.doctor_id)?.full_name || 'Bác sĩ',
    available_count: Math.max(0, slot.capacity - slot.booked_count - (referrals.counts.get(slot.id) || 0)),
  })).filter(slot => slot.available_count > 0) });
}

export async function getDoctorSchedule(user, from, to, targetDoctorId) {
  const access = await ownDoctor(user);
  return access.ok ? getAdminSchedule(user, access.data.account.role === APP_ROLES.HEAD && targetDoctorId ? targetDoctorId : access.data.doctor.id, from, to) : access;
}

export async function saveDoctorSlot(user, payload, targetDoctorId) {
  const access = await ownDoctor(user);
  return access.ok ? saveAdminSlot(user, { ...payload, doctorId: access.data.account.role === APP_ROLES.HEAD && targetDoctorId ? targetDoctorId : access.data.doctor.id }) : access;
}

export async function changeDoctorSlot(user, slotId, payload, targetDoctorId) {
  const access = await ownDoctor(user);
  return access.ok ? updateAdminSlot(user, access.data.account.role === APP_ROLES.HEAD && targetDoctorId ? targetDoctorId : access.data.doctor.id, slotId, payload) : access;
}
export { getDepartmentDoctors };
