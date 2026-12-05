alter table public.doctor_schedule_proposals
  add column if not exists request_note text check (char_length(request_note) <= 200);
