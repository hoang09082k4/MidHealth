begin;
set local lock_timeout = '5s';

create or replace function public.update_doctor_personal_profile(
  actor_id_value uuid, doctor_patch jsonb, contact_patch jsonb
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  doctor_id_value uuid;
  settings jsonb;
  contacts jsonb;
  contact jsonb;
begin
  select d.id into doctor_id_value
    from public.app_users a join public.doctors d on d.id = a.doctor_id
   where a.id = actor_id_value and a.status = 'active' and a.role in ('doctor','head')
     and d.is_active and d.clinic_owned for update of d for share of a;
  if not found then raise exception 'Only the assigned clinician can update this profile' using errcode = '42501'; end if;

  if jsonb_typeof(doctor_patch) is distinct from 'object' or jsonb_typeof(contact_patch) is distinct from 'object'
    or (doctor_patch - array['title','intro','workplace_text','avatar_url','years_experience','clinical_workflow_notes']) <> '{}'::jsonb
    or (contact_patch - array['email','phone','education','expertise','shortDescription']) <> '{}'::jsonb then
    raise exception 'Invalid clinician profile fields' using errcode = '22023';
  end if;

  if doctor_patch <> '{}'::jsonb then
    update public.doctors
       set title = coalesce(doctor_patch->>'title', title),
           intro = coalesce(doctor_patch->>'intro', intro),
           workplace_text = coalesce(doctor_patch->>'workplace_text', workplace_text),
           avatar_url = case when doctor_patch ? 'avatar_url' then doctor_patch->>'avatar_url' else avatar_url end,
           years_experience = case when doctor_patch ? 'years_experience' then (doctor_patch->>'years_experience')::integer else years_experience end,
           clinical_workflow_notes = coalesce(doctor_patch->>'clinical_workflow_notes', clinical_workflow_notes)
     where id = doctor_id_value;
  end if;

  if contact_patch <> '{}'::jsonb then
    select profile into settings from public.clinic_profile where id = true for update;
    if not found then raise exception 'Clinic profile is missing'; end if;
    contacts := case when jsonb_typeof(settings->'doctorContacts') = 'object' then settings->'doctorContacts' else '{}'::jsonb end;
    contact := contacts->(doctor_id_value::text);
    if jsonb_typeof(contact) is distinct from 'object' then contact := '{}'::jsonb; end if;
    update public.clinic_profile set profile = jsonb_set(settings, '{doctorContacts}',
      contacts || jsonb_build_object(doctor_id_value::text, contact || contact_patch)) where id = true;
  end if;

  return doctor_id_value;
end $$;
revoke execute on function public.update_doctor_personal_profile(uuid,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.update_doctor_personal_profile(uuid,jsonb,jsonb) to service_role;

commit;
