import { hasSupabaseConfig, supabase } from '../src/supabase.js';

// Fictional staffing data. Keep is_demo=true until each clinician is verified.
const profiles = [
  ['midhealth-demo-minh-an', 'BS. Nguyễn Minh An', 'MA', 'noi-tong-quat', 'e51eb8bfbe903fce6681.jpg'],
  ['midhealth-demo-thao-linh', 'BS. Trần Thảo Linh', 'TL', 'nhi-khoa', 'f7698cf68ad90b8752c8.jpg'],
  ['midhealth-demo-ngoc-ha', 'BS. Lê Ngọc Hà', 'NH', 'san-phu-khoa', '91270d870ba88af6d3b9.jpg'],
  ['midhealth-demo-quang-huy', 'BS. Phạm Quang Huy', 'QH', 'da-lieu', '6a5870c976e6f7b8aef7.jpg'],
  ['midhealth-demo-bao-chau', 'BS. Võ Bảo Châu', 'BC', 'tai-mui-hong', '3f62dcffdad05b8e02c1.jpg'],
  ['midhealth-demo-hoai-nam', 'BS. Đặng Hoài Nam', 'HN', 'dinh-duong', '790b4c984ab7cbe992a6.jpg'],
  ['midhealth-demo-hai-dang', 'BS. Lê Hải Đăng', 'HD', 'kham-tong-quat', 'bfbae228e40765593c16.jpg'],
  ['midhealth-demo-thu-trang', 'BS. Nguyễn Thu Trang', 'TT', 'noi-tong-quat', '6e11808d86a207fc5eb3.jpg'],
  ['midhealth-demo-gia-bao', 'BS. Trần Gia Bảo', 'GB', 'nhi-khoa', '448a5f1b5934d86a8125.jpg'],
  ['midhealth-demo-kim-ngan', 'BS. Phạm Kim Ngân', 'KN', 'san-phu-khoa', '4ff24c634a4ccb12925d.jpg'],
];

if (!hasSupabaseConfig) throw new Error('Thiếu cấu hình Supabase.');
const { data: specialties, error: specialtyError } = await supabase.from('clinic_specialties').select('id,slug');
if (specialtyError) throw specialtyError;
const specialtyIds = new Map(specialties.map(item => [item.slug, item.id]));
for (const [index, [slug, full_name, initials, specialty, image]] of profiles.entries()) {
  const specialty_id = specialtyIds.get(specialty);
  if (!specialty_id) throw new Error(`Thiếu chuyên khoa ${specialty}`);
  const { error } = await supabase.from('doctors').upsert({
    slug, full_name, initials, title: 'BS.', specialty_id,
    avatar_url: `/image_doctor/${image}`, workplace_text: 'MidHealth, Đà Nẵng',
    intro: 'Thông tin nhân sự minh họa, cần được phòng khám xác minh trước khi tiếp nhận bệnh nhân.',
    notice: 'Hồ sơ chưa được xác minh để đặt khám thực tế.',
    clinic_owned: true, is_demo: true, is_active: true,
    homepage_featured: true, homepage_order: index + 1,
  }, { onConflict: 'slug', ignoreDuplicates: true });
  if (error) throw new Error(`${slug}: ${error.message}`);
}
console.log(`Đã kiểm tra và cập nhật ${profiles.length} hồ sơ bác sĩ minh họa.`);
