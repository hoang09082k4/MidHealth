-- Emergency leave blocks new patient bookings immediately while the request is
-- pending. Existing appointments stay intact and still require coordination.
create or replace function public.prevent_slot_during_approved_leave()
returns trigger language plpgsql set search_path=public as $$
begin
  if new.is_active and exists(select 1 from public.doctor_leave_requests r where r.doctor_id=new.doctor_id
    and (r.status='approved' or (r.status='pending' and r.leave_type='emergency'))
    and new.slot_date between r.start_date and r.end_date) then
    raise exception 'Doctor has active leave on this date';
  end if;
  return new;
end $$;
drop trigger if exists prevent_slot_during_approved_leave on public.appointment_slots;
create trigger prevent_slot_during_approved_leave before insert or update of is_active,slot_date,doctor_id
on public.appointment_slots for each row execute function public.prevent_slot_during_approved_leave();

-- Serialize booking claims with leave creation/review through the shared doctor
-- lock. A rejected/returned/withdrawn emergency request releases the temporary
-- hold; approval continues to close empty slots in the leave review RPC.
create or replace function public.claim_appointment_slot(slot_id uuid)
returns setof public.appointment_slots language plpgsql security definer set search_path=public as $$
begin
  perform 1 from public.doctors d join public.appointment_slots s on s.doctor_id=d.id
    where s.id=slot_id and d.is_active and d.clinic_owned
      and (d.unavailable_from is null or s.slot_date not between d.unavailable_from and d.unavailable_to)
      and not exists(select 1 from public.doctor_leave_requests r where r.doctor_id=d.id
        and (r.status='approved' or (r.status='pending' and r.leave_type='emergency'))
        and s.slot_date between r.start_date and r.end_date)
    for share of d;
  if not found then return; end if;
  return query update public.appointment_slots s set booked_count=s.booked_count+1
    where s.id=slot_id and s.is_active and s.booked_count<s.capacity
      and (s.slot_date+s.start_time)>(now() at time zone 'Asia/Ho_Chi_Minh')
    returning s.*;
end $$;
revoke execute on function public.claim_appointment_slot(uuid) from public,anon,authenticated;
grant execute on function public.claim_appointment_slot(uuid) to service_role;
notify pgrst,'reload schema';
