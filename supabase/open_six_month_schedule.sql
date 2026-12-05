-- Publish a six-month set of selectable appointment times for every active,
-- clinic-owned doctor. Run against the intended Supabase database after confirming
-- these default hours match the clinic: Monday-Saturday, 08:00-12:00 and
-- 13:00-17:00, in 30-minute visits, one patient per slot.
-- This is additive and idempotent: existing slots/bookings are never reset.
begin;

with days as (
  select day::date as slot_date
  from generate_series(
    (now() at time zone 'Asia/Ho_Chi_Minh')::date + 1,
    (now() at time zone 'Asia/Ho_Chi_Minh')::date + 190,
    interval '1 day'
  ) as dates(day)
  where extract(isodow from day) between 1 and 6
), times as (
  select start_time::time
  from generate_series(time '08:00', time '11:30', interval '30 minutes') as morning(start_time)
  union all
  select start_time::time
  from generate_series(time '13:00', time '16:30', interval '30 minutes') as afternoon(start_time)
), candidates as (
  select d.id as doctor_id, d.specialty_id, days.slot_date, times.start_time,
         times.start_time + interval '30 minutes' as end_time
  from public.doctors d
  cross join days
  cross join times
  where d.clinic_owned and d.is_active
    and (d.unavailable_from is null or days.slot_date not between d.unavailable_from and d.unavailable_to)
)
insert into public.appointment_slots
  (doctor_id, specialty_id, slot_date, start_time, end_time, capacity, booked_count, is_active)
select c.doctor_id, c.specialty_id, c.slot_date, c.start_time, c.end_time, 1, 0, true
from candidates c
where not exists (
  select 1 from public.appointment_slots existing
  where existing.doctor_id = c.doctor_id and existing.slot_date = c.slot_date
    and (existing.start_time = c.start_time or (existing.is_active and existing.start_time < c.end_time and existing.end_time > c.start_time))
);

commit;
