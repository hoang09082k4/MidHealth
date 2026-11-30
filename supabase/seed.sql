-- Idempotent clinic specialty catalog. Real doctors and schedules are managed
-- from verified clinic data; this seed intentionally creates no doctor accounts.
begin;

insert into public.clinic_specialties
  (slug, name, image_url, consultation_fee, clinic_owned, is_active)
values
  ('noi-tong-quat', 'Nội tổng quát', '/images_chuyen_khoa/Noitongquat.webp', 180000, true, true),
  ('nhi-khoa', 'Nhi khoa', '/images_chuyen_khoa/Nhikhoa.webp', 180000, true, true),
  ('san-phu-khoa', 'Sản phụ khoa', '/images_chuyen_khoa/sanphukhoa.webp', 220000, true, true),
  ('da-lieu', 'Da liễu', '/images_chuyen_khoa/Dalieu.webp', 180000, true, true),
  ('tai-mui-hong', 'Tai - Mũi - Họng', '/images_chuyen_khoa/taimuihong.webp', 180000, true, true),
  ('dinh-duong', 'Dinh dưỡng', '/images_chuyen_khoa/Dinhduong.webp', 180000, true, true),
  ('kham-tong-quat', 'Khám tổng quát', '/images_chuyen_khoa/Noitongquat.webp', 180000, true, true)
on conflict (slug) do nothing;

commit;
