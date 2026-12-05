import { supabase } from '../src/supabase.js';

// Placeholder dates for the ten existing example staff profiles. Admin can replace them.
const dates = new Map([
  ['midhealth-demo-minh-an', '1988-04-12'],
  ['midhealth-demo-thao-linh', '1991-09-23'],
  ['midhealth-demo-ngoc-ha', '1986-02-17'],
  ['midhealth-demo-quang-huy', '1984-11-05'],
  ['midhealth-demo-bao-chau', '1990-07-14'],
  ['midhealth-demo-hoai-nam', '1982-03-28'],
  ['midhealth-demo-hai-dang', '1987-06-19'],
  ['midhealth-demo-thu-trang', '1992-01-26'],
  ['midhealth-demo-gia-bao', '1989-08-08'],
  ['midhealth-demo-kim-ngan', '1993-12-03'],
]);

const { data: doctors, error } = await supabase.from('doctors').select('id,slug').in('slug', [...dates.keys()]);
if (error || doctors?.length !== dates.size) throw error || new Error('Không tìm thấy đủ 10 bác sĩ.');
const { data: current, error: profileError } = await supabase.from('clinic_profile').select('profile').eq('id', true).single();
if (profileError) throw profileError;
const profile = current.profile || {};
const doctorContacts = { ...(profile.doctorContacts || {}) };
for (const doctor of doctors) {
  const contact = { ...(doctorContacts[doctor.id] || {}) };
  if (!contact.birthDate) {
    contact.birthDate = dates.get(doctor.slug);
    contact.birthDateEstimated = true;
  }
  doctorContacts[doctor.id] = contact;
}
const saved = await supabase.from('clinic_profile').update({ profile: { ...profile, doctorContacts } }).eq('id', true);
if (saved.error) throw saved.error;
console.log('Đã điền ngày sinh tạm cho 10 hồ sơ bác sĩ.');
