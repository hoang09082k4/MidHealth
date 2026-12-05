import { hasSupabaseConfig, supabase } from './supabase.js';
import { getClinic, defaultClinic } from './clinic_service.js';
import { specialtyBasePrice } from './pricing.js';
import { clinicDateTime, onlineBookingTimeError, pausedOnlineBookingMessage } from './booking_policy.js';
import { doctors as demoDoctors, specialties as demoSpecialties } from '../scripts/catalog_seed_data.js';

const imageName = (value = '') => value.replace(/^\/(?:image_doctor|images_chuyen_khoa)\//, '');
export const demoMode = () => ['development', 'test'].includes(process.env.NODE_ENV);

export function emptyClinicCatalog(clinic = defaultClinic, notice = 'Không tải được danh mục thật từ hệ thống phòng khám. Danh sách chuyên khoa bên dưới chỉ để tham khảo; đặt lịch tạm khóa cho đến khi kết nối dữ liệu được khôi phục.') {
  // Keep known specialty names visible during an outage without presenting fictional
  // doctors, prices, or appointment availability as live clinic data.
  const specialties = demoSpecialties.map(item => ({ ...item, id: item.slug }));
  return { clinic, doctors: [], specialties, services: [], source: 'unavailable', bookingAvailable: false, notice };
}

export function demoClinicCatalog(clinic = defaultClinic) {
  const specialties = demoSpecialties.map(item => ({ ...item, id: item.slug }));
  return { clinic, specialties, doctors: demoDoctors.map(item => ({ ...item, id: item.slug, bookable: false })),
    services: specialties.map(item => ({ ...item, fee: specialtyBasePrice(item.name) })),
    source: 'demo', bookingAvailable: false, notice: 'Bạn đang xem dữ liệu mô phỏng MidHealth. Đặt lịch sẽ mở khi phòng khám công bố lịch tiếp nhận.' };
}

export async function getCatalog() {
  try {
    const clinic = await getClinic();
    let doctors;
    let specialties;
    if (!hasSupabaseConfig) return { ok: true, status: 200, data: emptyClinicCatalog(clinic) };
    {
      const today = clinicDateTime().date;
      const horizon = new Date(`${today}T00:00:00Z`);
      // Keep doctors bookable throughout the six-month schedule published by the clinic.
      horizon.setUTCDate(horizon.getUTCDate() + (clinic.onlineBooking.maxAdvanceDays ?? 190));
      const slotHorizon = horizon.toISOString().slice(0, 10);
      const [doctorResult, specialtyResult, profileResult] = await Promise.all([
        // Clinic-owned active doctor profiles are the live clinic roster.
        supabase.from('doctors').select('*').eq('clinic_owned', true).eq('is_active', true).order('homepage_order').order('full_name'),
        supabase.from('clinic_specialties').select('*').eq('clinic_owned', true).eq('is_active', true).order('name'),
        supabase.from('clinic_profile').select('profile').eq('id', true).maybeSingle(),
      ]);
      if (doctorResult.error) throw doctorResult.error;
      if (specialtyResult.error) throw specialtyResult.error;
      specialties = (specialtyResult.data || []).map(item => ({ id: item.id, slug: item.slug, name: item.name, consultationFee: Number(item.consultation_fee), image: imageName(item.image_url || (item.slug === 'kham-tong-quat' ? '/images_chuyen_khoa/Noitongquat.webp' : '')) }));
      if (!specialties.length) return { ok: true, status: 200, data: emptyClinicCatalog(clinic,
        'Danh mục chuyên khoa thật hiện chưa có dữ liệu trong hệ thống. Danh sách đang hiển thị chỉ để tham khảo; vui lòng khôi phục danh mục trước khi mở đặt lịch.') };
      const bookableDoctorIds = clinic.onlineBooking.enabled
        ? await fetchBookableDoctorIds(doctorResult.data || [], today, slotHorizon, clinic.onlineBooking) : new Set();
      const specialtyNames = new Map(specialties.map(item => [item.id, item.name]));
      const doctorContacts = profileResult.error ? {} : profileResult.data?.profile?.doctorContacts || {};
      const publicText = value => typeof value === 'string' ? value.trim() : '';
      doctors = (doctorResult.data || []).map(item => ({
        id: item.id, slug: item.slug, name: item.full_name, initials: item.initials,
        title: item.title, specialtyId: item.specialty_id, specialty: specialtyNames.get(item.specialty_id) || '',
        image: imageName(item.avatar_url || ''), intro: item.intro || '', yearsExperience: item.years_experience,
        consultationFee: item.consultation_fee == null ? null : Number(item.consultation_fee),
        shortDescription: publicText(doctorContacts[item.id]?.shortDescription),
        contactEmail: publicText(doctorContacts[item.id]?.email),
        contactPhone: publicText(doctorContacts[item.id]?.phone),
        education: publicText(doctorContacts[item.id]?.education),
        expertise: publicText(doctorContacts[item.id]?.expertise),
        workplace: publicText(item.workplace_text) || clinic.name,
        address: clinic.address, notice: item.unavailable_note || item.notice || '',
        homepageFeatured: item.homepage_featured !== false, homepageOrder: item.homepage_order,
        bookable: bookableDoctorIds.has(item.id),
      }));
    }
    doctors.sort((a, b) => (a.homepageOrder ?? 100) - (b.homepageOrder ?? 100));
    return { ok: true, status: 200, data: { clinic, doctors, specialties,
      services: specialties.map(item => ({ ...item, specialtyId: item.id, fee: item.consultationFee })), source: 'database',
      bookingAvailable: clinic.onlineBooking.enabled, ...(clinic.onlineBooking.enabled ? {} : { notice: pausedOnlineBookingMessage }) } };
  } catch (error) {
    const networkCode = String(`${error?.message || ''}\n${error?.details || ''}`)
      .match(/\b(?:ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN)\b/)?.[0] || '';
    console.error('Clinic catalog unavailable', {
      code: error?.code || error?.cause?.code || networkCode,
      name: error?.name || 'Error',
    });
    return { ok: true, status: 200, data: emptyClinicCatalog() };
  }
}

async function fetchBookableDoctorIds(doctors, fromDate, toDate, policy) {
  const pageSize = 1000;
  const now = new Date();
  const results = await Promise.all(doctors.map(async doctor => {
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabase.from('appointment_slots')
        .select('slot_date,start_time,capacity,booked_count')
        .eq('doctor_id', doctor.id).eq('is_active', true)
        .gte('slot_date', fromDate).lte('slot_date', toDate)
        .order('slot_date').order('start_time').range(offset, offset + pageSize - 1);
      if (error) throw error;
      if ((data || []).some(slot => slot.booked_count < slot.capacity
        && !onlineBookingTimeError(policy, slot.slot_date, String(slot.start_time).slice(0, 8), now)
        && (!doctor.unavailable_from || slot.slot_date < doctor.unavailable_from || slot.slot_date > doctor.unavailable_to))) {
        return doctor.id;
      }
      if (!data || data.length < pageSize) return null;
    }
  }));
  return new Set(results.filter(Boolean));
}
