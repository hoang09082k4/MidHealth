import { supabase } from '../src/supabase.js';

const profiles = [
  ['midhealth-demo-minh-an', 'BS. Nguyễn Minh An', 'MA'],
  ['midhealth-demo-thao-linh', 'BS. Trần Thảo Linh', 'TL'],
  ['midhealth-demo-ngoc-ha', 'BS. Lê Ngọc Hà', 'NH'],
  ['midhealth-demo-quang-huy', 'BS. Phạm Quang Huy', 'QH'],
  ['midhealth-demo-bao-chau', 'BS. Võ Bảo Châu', 'BC'],
  ['midhealth-demo-hoai-nam', 'BS. Đặng Hoài Nam', 'HN'],
  ['midhealth-demo-hai-dang', 'BS. Lê Hải Đăng', 'HD'],
  ['midhealth-demo-thu-trang', 'BS. Nguyễn Thu Trang', 'TT'],
  ['midhealth-demo-gia-bao', 'BS. Trần Gia Bảo', 'GB'],
  ['midhealth-demo-kim-ngan', 'BS. Phạm Kim Ngân', 'KN'],
];

for (const [slug, fullName, initials] of profiles) {
  const { data: doctor, error } = await supabase.from('doctors').select('id').eq('slug', slug).single();
  if (error) throw error;
  const updatedDoctor = await supabase.from('doctors').update({
    full_name: fullName,
    initials,
    intro: 'Bác sĩ tại MidHealth.',
    notice: null,
    is_demo: false,
    homepage_featured: true,
  }).eq('id', doctor.id);
  if (updatedDoctor.error) throw updatedDoctor.error;
  const updatedAccount = await supabase.from('app_users').update({ full_name: fullName }).eq('doctor_id', doctor.id);
  if (updatedAccount.error) throw updatedAccount.error;
  console.log(`${slug}: ${fullName}`);
}
