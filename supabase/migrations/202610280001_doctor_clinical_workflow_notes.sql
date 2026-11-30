-- Persist each doctor's own workflow guidance, shown alongside specialty checklists.
-- Apply to existing Supabase projects before deploying the matching backend.
alter table public.doctors
  add column if not exists clinical_workflow_notes text not null default '';
