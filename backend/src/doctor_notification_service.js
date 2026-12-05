import { supabase } from './supabase.js';

async function saveNotifications(rows) {
  const validRows = (rows || []).filter(row => row?.recipient_user_id && row?.event_key);
  if (!validRows.length) return { ok: true };
  const { error } = await supabase.from('clinic_notifications')
    .upsert(validRows, { onConflict: 'event_key', ignoreDuplicates: true });
  return error ? { ok: false, error } : { ok: true };
}

export async function notifyDoctorProfile(doctorId, notification) {
  if (!doctorId) return { ok: true };
  const { data: user, error } = await supabase.from('app_users')
    .select('id').eq('doctor_id', doctorId).eq('status', 'active').maybeSingle();
  if (error) return { ok: false, error };
  return saveNotifications(user ? [{ ...notification, recipient_user_id: user.id }] : []);
}

export async function notifyDepartmentHeads(specialtyId, notification) {
  if (!specialtyId) return { ok: true };
  const { data: doctors, error: doctorsError } = await supabase.from('doctors')
    .select('id').eq('specialty_id', specialtyId).eq('clinic_owned', true);
  if (doctorsError) return { ok: false, error: doctorsError };
  const doctorIds = (doctors || []).map(row => row.id);
  if (!doctorIds.length) return { ok: true };
  const { data: users, error: usersError } = await supabase.from('app_users')
    .select('id').in('doctor_id', doctorIds).eq('role', 'head').eq('status', 'active');
  if (usersError) return { ok: false, error: usersError };
  return saveNotifications((users || []).map(user => ({
    ...notification, event_key: `${notification.event_key}:${user.id}`, recipient_user_id: user.id,
  })));
}
