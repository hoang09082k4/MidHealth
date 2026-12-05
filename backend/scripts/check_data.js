import { supabase, hasSupabaseConfig } from '../src/supabase.js';

// Read-only: count records and verify columns without downloading patient information.
if (!hasSupabaseConfig) {
  console.error('Database configuration is missing.');
  process.exitCode = 1;
} else {
  const checks = [
    ['clinic_profile', 'id'], ['clinic_specialties', 'id,consultation_fee,clinic_owned'],
    ['doctors', 'id,clinic_owned,is_demo'], ['app_users', 'id,role,status'],
    ['patient_profiles', 'id'], ['patient_medical_profiles', 'id'],
    ['appointment_slots', 'id'], ['appointments', 'id,clinic_snapshot'],
    ['queue_tickets', 'id'], ['payments', 'id'], ['admin_events', 'id'],
    ['email_otp_challenges', 'email'], ['clinical_encounters', 'id'],
    ['prescription_items', 'id'], ['clinical_material_usage', 'id'],
    ['appointment_email_outbox', 'id'],
  ];
  const results = await Promise.all(checks.map(async ([table, columns]) => {
    // GET with limit(0) validates PostgREST's schema cache without returning patient rows.
    // HEAD can incorrectly appear successful when a table is absent.
    const { count, error } = await supabase.from(table).select(columns, { count: 'exact' }).limit(0);
    return {
      table,
      ok: !error,
      count: error ? undefined : count,
      error: error ? (error.cause?.code || error.code || String(error.details || '').match(/\b(?:ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN)\b/)?.[0] || 'CONNECTION_FAILED') : undefined,
    };
  }));
  for (const row of results) console.log(JSON.stringify(row));
  if (results.some(row => !row.ok)) process.exitCode = 1;
}
