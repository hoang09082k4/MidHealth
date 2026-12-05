-- Idempotent baseline data: specialties and generic medicine references.
-- Real doctors and schedules are managed from verified clinic data; this seed
-- intentionally creates no doctor accounts.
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

-- Generic medicine reference catalog, scoped by specialty. This inserts only after
-- verified active doctor accounts exist; rerunning the seed after account setup is safe.
with reference_medicines (specialty_slug, name, strength, dosage_form, route) as (
  values
    ('nhi-khoa', 'Paracetamol', '80 mg', 'Viên đạn', 'Đặt trực tràng'),
    ('nhi-khoa', 'Paracetamol', '150 mg', 'Viên đạn', 'Đặt trực tràng'),
    ('nhi-khoa', 'Paracetamol', '250 mg', 'Bột pha dung dịch', 'Uống'),
    ('nhi-khoa', 'Amoxicilin', '125 mg', 'Bột pha hỗn dịch', 'Uống'),
    ('nhi-khoa', 'Amoxicilin', '250 mg', 'Bột pha hỗn dịch', 'Uống'),
    ('nhi-khoa', 'Azithromycin', '200 mg/5 ml', 'Bột pha hỗn dịch', 'Uống'),
    ('nhi-khoa', 'Ibuprofen', '40 mg/ml', 'Dung dịch', 'Uống'),
    ('nhi-khoa', 'Kẽm sulfat', '20 mg', 'Viên', 'Uống'),
    ('nhi-khoa', 'Mebendazol', '100 mg', 'Viên', 'Uống'),
    ('nhi-khoa', 'Acetylcystein', '100 mg', 'Viên', 'Uống'),
    ('nhi-khoa', 'Salbutamol (sulfat)', '100 mcg/lần xịt', 'Dạng hít (khí dung)', 'Đường hô hấp'),
    ('noi-tong-quat', 'Amlodipin', '2,5 mg', 'Viên', 'Uống'),
    ('noi-tong-quat', 'Amlodipin', '5 mg', 'Viên', 'Uống'),
    ('noi-tong-quat', 'Metformin', '500 mg', 'Viên', 'Uống'),
    ('noi-tong-quat', 'Metformin', '850 mg', 'Viên', 'Uống'),
    ('noi-tong-quat', 'Atorvastatin', '10 mg', 'Viên', 'Uống'),
    ('noi-tong-quat', 'Atorvastatin', '20 mg', 'Viên', 'Uống'),
    ('noi-tong-quat', 'Omeprazol', '20 mg', 'Viên', 'Uống'),
    ('noi-tong-quat', 'Loratadin', '10 mg', 'Viên', 'Uống'),
    ('noi-tong-quat', 'Paracetamol', '500 mg', 'Viên', 'Uống'),
    ('da-lieu', 'Clotrimazol', '1%', 'Kem', 'Dùng ngoài'),
    ('da-lieu', 'Aciclovir', '5%', 'Kem', 'Dùng ngoài'),
    ('da-lieu', 'Ketoconazol', '2%', 'Kem', 'Dùng ngoài'),
    ('da-lieu', 'Benzoyl peroxide', '5%', 'Kem, lotion', 'Dùng ngoài'),
    ('da-lieu', 'Benzoyl peroxide', '10%', 'Kem, lotion', 'Dùng ngoài'),
    ('da-lieu', 'Permethrin', '1%', 'Lotion', 'Dùng ngoài'),
    ('da-lieu', 'Permethrin', '5%', 'Mỡ', 'Dùng ngoài'),
    ('da-lieu', 'Hydrocortison acetat', '1%', 'Kem, mỡ', 'Dùng ngoài'),
    ('da-lieu', 'Acid benzoic + acid salicylic', '6% + 3%', 'Kem, mỡ', 'Dùng ngoài'),
    ('tai-mui-hong', 'Xylometazolin', '0,05%', 'Dung dịch', 'Nhỏ mũi'),
    ('tai-mui-hong', 'Xylometazolin', '0,1%', 'Dung dịch', 'Nhỏ mũi'),
    ('tai-mui-hong', 'Budesonid', '100 mcg/lần xịt', 'Dung dịch', 'Xịt mũi'),
    ('tai-mui-hong', 'Ofloxacin', '0,3%', 'Dung dịch', 'Nhỏ mắt, tai'),
    ('tai-mui-hong', 'Loratadin', '10 mg', 'Viên', 'Uống'),
    ('tai-mui-hong', 'Acetylcystein', '200 mg', 'Viên', 'Uống'),
    ('tai-mui-hong', 'Salbutamol (sulfat)', '100 mcg/lần xịt', 'Dạng hít (khí dung)', 'Đường hô hấp'),
    ('san-phu-khoa', 'Acid folic', '1 mg', 'Viên', 'Uống'),
    ('san-phu-khoa', 'Acid folic', '5 mg', 'Viên', 'Uống'),
    ('san-phu-khoa', 'Sắt (sulfat hoặc oxalat)', '60 mg', 'Viên', 'Uống'),
    ('san-phu-khoa', 'Sắt (sulfat) + acid folic', '60 mg + 0,25 mg', 'Viên', 'Uống'),
    ('san-phu-khoa', 'Clotrimazol', '100 mg', 'Viên đặt', 'Đặt âm đạo'),
    ('san-phu-khoa', 'Clotrimazol', '500 mg', 'Viên đặt', 'Đặt âm đạo'),
    ('san-phu-khoa', 'Calci gluconat', '500 mg', 'Viên', 'Uống'),
    ('dinh-duong', 'Acid folic', '1 mg', 'Viên', 'Uống'),
    ('dinh-duong', 'Acid folic', '5 mg', 'Viên', 'Uống'),
    ('dinh-duong', 'Sắt (sulfat hoặc oxalat)', '60 mg', 'Viên', 'Uống'),
    ('dinh-duong', 'Sắt (sulfat) + acid folic', '60 mg + 0,25 mg', 'Viên', 'Uống'),
    ('dinh-duong', 'Kẽm sulfat', '20 mg', 'Viên', 'Uống'),
    ('dinh-duong', 'Calci gluconat', '500 mg', 'Viên', 'Uống'),
    ('dinh-duong', 'Calci gluconat', '1 g', 'Viên', 'Uống'),
    ('dinh-duong', 'Vitamin A + Vitamin D', '5.000 IU + 500 IU', 'Viên', 'Uống'),
    ('dinh-duong', 'Vitamin B2', '5 mg', 'Viên', 'Uống'),
    ('dinh-duong', 'Vitamin B6', '25 mg', 'Viên', 'Uống'),
    ('dinh-duong', 'Vitamin C', '50 mg', 'Viên', 'Uống'),
    ('dinh-duong', 'Vitamin C', '100 mg', 'Viên', 'Uống'),
    ('kham-tong-quat', 'Paracetamol', '500 mg', 'Viên', 'Uống'),
    ('kham-tong-quat', 'Ibuprofen', '200 mg', 'Viên', 'Uống'),
    ('kham-tong-quat', 'Omeprazol', '20 mg', 'Viên', 'Uống'),
    ('kham-tong-quat', 'Loratadin', '10 mg', 'Viên', 'Uống'),
    ('kham-tong-quat', 'Amoxicilin', '500 mg', 'Viên', 'Uống'),
    ('kham-tong-quat', 'Acetylcystein', '200 mg', 'Viên', 'Uống')
), scoped_medicines as (
  select specialty.id as specialty_id, item.name, item.strength, item.dosage_form, item.route,
    creator.id as created_by
  from reference_medicines item
  join public.clinic_specialties specialty on specialty.slug = item.specialty_slug
    and specialty.clinic_owned and specialty.is_active
  join lateral (
    select account.id
    from public.app_users account
    join public.doctors doctor on doctor.id = account.doctor_id
      and doctor.specialty_id = specialty.id and doctor.clinic_owned and doctor.is_active
    where account.role in ('doctor', 'head') and account.status = 'active'
    order by case when account.role = 'head' then 0 else 1 end, account.created_at
    limit 1
  ) creator on true
)
insert into public.doctor_clinical_catalog (
  item_type, scope_type, doctor_id, specialty_id, name, active_ingredient, strength,
  dosage_form, route, reference_code, reference_source, is_active, created_by
)
select 'medicine', 'specialty', null, scoped.specialty_id, scoped.name, scoped.name,
  scoped.strength, scoped.dosage_form, scoped.route, 'TT 28/2024/TT-BYT',
  concat('Bộ Y tế, TT 28/2024/TT-BYT, Phụ lục; đối chiếu ', to_char(current_date, 'DD/MM/YYYY'),
    '. Danh mục tham khảo; cần kiểm tra SĐK và tồn kho thực tế.'),
  true, scoped.created_by
from scoped_medicines scoped
on conflict (specialty_id, item_type, lower(name), lower(coalesce(strength, '')))
  where specialty_id is not null do nothing;

commit;
