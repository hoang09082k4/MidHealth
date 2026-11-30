-- Synthetic, zero-cost local workflow fixture. Never add this file to hosted seeds.
begin;

with specialty as (
  select id from public.clinic_specialties where slug = 'noi-tong-quat' and clinic_owned and is_active
)
insert into public.doctors (
  id, slug, full_name, initials, title, specialty_id, workplace_text, avatar_url,
  years_experience, consultation_fee, intro, is_active, homepage_featured,
  homepage_order, is_demo, clinic_owned, notice, clinical_workflow_notes
)
select
  'a1000000-0000-4000-8000-000000000001'::uuid,
  'midhealth-local-demo-noi-tong-quat',
  'BS. Nguyễn Minh An (THỬ NGHIỆM)', 'MA', 'BS.', specialty.id,
  'MidHealth · Môi trường local', null, 0, 0,
  'Hồ sơ bác sĩ giả lập để kiểm tra luồng đặt lịch và khám trên môi trường local.',
  true, true, 1, true, true,
  'DỮ LIỆU THỬ NGHIỆM LOCAL. Không dùng để tiếp nhận hoặc điều trị người bệnh thật.',
  'Quy trình cá nhân demo: khai thác lý do khám và triệu chứng; rà soát tiền sử, dị ứng và thuốc đang dùng; đo sinh hiệu khi phù hợp; khám tập trung theo triệu chứng; ghi nhận đánh giá và kế hoạch. Chỉ ghi xét nghiệm/chẩn đoán hình ảnh khi có chỉ định lâm sàng.'
from specialty
on conflict (id) do update set
  full_name = excluded.full_name,
  specialty_id = excluded.specialty_id,
  consultation_fee = 0,
  is_active = true,
  is_demo = true,
  clinic_owned = true,
  notice = excluded.notice,
  clinical_workflow_notes = excluded.clinical_workflow_notes;

with local_clock as (
  select timezone('Asia/Ho_Chi_Minh', now()) as local_now
), schedule as (
  select
    case when slot_minutes >= 1200 then local_now::date + 1 else local_now::date end as slot_date,
    case when slot_minutes >= 1200 then time '09:00'
      else (slot_minutes * interval '1 minute')::time end as start_time
  from (
    select local_now, least(ceil((extract(hour from local_now) * 60 + extract(minute from local_now) + 90)::numeric / 30) * 30, 1200)::integer as slot_minutes
    from local_clock
  ) clock
)
insert into public.appointment_slots (
  doctor_id, specialty_id, slot_date, start_time, end_time, capacity, booked_count, is_active
)
select doctor.id, doctor.specialty_id, schedule.slot_date, schedule.start_time,
  schedule.start_time + interval '30 minutes', 10, 0, true
from public.doctors doctor cross join schedule
where doctor.id = 'a1000000-0000-4000-8000-000000000001'::uuid
on conflict (doctor_id, slot_date, start_time) do update set
  capacity = 10, booked_count = 0, is_active = true;

commit;
