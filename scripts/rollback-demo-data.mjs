import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.MIDHEALTH_DEMO_LOCAL ||= '1';
const credentialsPath = path.join(root, 'artifacts', 'demo-data', 'credentials.json');
const args = process.argv.slice(2);
const batchKey = args.find(arg => !arg.startsWith('--'));
const execute = args.includes('--execute');
const confirmBatch = args.includes('--confirm-batch') ? args[args.indexOf('--confirm-batch') + 1] : '';
const firebaseUrl = process.env.MIDHEALTH_DEMO_FIREBASE_URL || 'http://127.0.0.1:9099';
const apiKey = 'midhealth-local-demo-api-key';

function assertLocal(value, label, expectedPort) {
  const url = new URL(value);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.port !== expectedPort) {
    throw new Error(`${label} must use the isolated loopback service on port ${expectedPort}.`);
  }
  return url;
}

async function getDatabase() {
  if (process.env.MIDHEALTH_DEMO_LOCAL !== '1') throw new Error('Run rollback with MIDHEALTH_DEMO_LOCAL=1; this guard prevents cloud writes.');
  const { spawnSync } = await import('node:child_process');
  const status = spawnSync(process.execPath, [path.join(root, 'scripts', 'supabase-cli.mjs'), 'status', '--output', 'json'], {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30_000,
    env: { ...process.env, SUPABASE_TELEMETRY_DISABLED: '1' },
  });
  if (status.error || status.status !== 0) throw new Error('Local Supabase is not available.');
  const local = JSON.parse(status.stdout);
  const url = assertLocal(local.API_URL || '', 'Supabase API', '54321');
  assertLocal(firebaseUrl, 'Firebase Auth Emulator', '9099');
  if (!local.SERVICE_ROLE_KEY) throw new Error('Local Supabase did not return a service role key.');
  return createClient(url.origin, local.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function authRequest(endpoint, body) {
  const response = await fetch(`${firebaseUrl}/identitytoolkit.googleapis.com/v1/${endpoint}?key=${apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error?.message || `Firebase emulator returned ${response.status}.`);
  return payload;
}

async function deleteByBatch(database, table, batchId) {
  const result = await database.from(table).delete().eq('demo_data_batch_id', batchId);
  if (result.error) throw new Error(`Could not remove tagged ${table} rows: ${result.error.message}`);
}

async function main() {
  if (!batchKey) throw new Error('Provide the exact demo batch key.');
  const database = await getDatabase();
  const batchResult = await database.from('demo_data_batches').select('id,batch_key,status,manifest').eq('batch_key', batchKey).maybeSingle();
  if (batchResult.error) throw new Error(batchResult.error.message);
  if (!batchResult.data) throw new Error('No synthetic batch with this key exists in the local database.');
  const batch = batchResult.data;
  if (batch.status === 'rolled_back') {
    console.log(`Batch ${batchKey} is already rolled back.`);
    return;
  }

  const taggedCounts = {};
  for (const table of [
    'app_users', 'patient_profiles', 'patient_medical_profiles', 'appointment_slots', 'appointments',
    'clinical_encounters', 'doctor_prescription_orders', 'prescription_items',
    'queue_tickets', 'payments', 'clinic_notifications', 'admin_events', 'doctor_clinical_catalog',
  ]) {
    const result = await database.from(table).select('id', { count: 'exact', head: true }).eq('demo_data_batch_id', batch.id);
    if (result.error) throw new Error(`Could not count ${table}: ${JSON.stringify(result.error)}`);
    taggedCounts[table] = result.count || 0;
  }
  const taggedAppointments = await database.from('appointments').select('id').eq('demo_data_batch_id', batch.id);
  if (taggedAppointments.error) throw new Error(`Could not inspect the batch appointments: ${JSON.stringify(taggedAppointments.error)}`);
  const appointmentIds = (taggedAppointments.data || []).map(row => row.id);
  if (appointmentIds.length) {
    const noteCount = await database.from('appointment_clinical_notes')
      .select('appointment_id', { count: 'exact', head: true }).in('appointment_id', appointmentIds);
    if (noteCount.error) throw new Error(`Could not count clinical notes attached to batch appointments: ${JSON.stringify(noteCount.error)}`);
    taggedCounts.appointment_clinical_notes = noteCount.count || 0;
  } else {
    taggedCounts.appointment_clinical_notes = 0;
  }

  console.log(`Batch ${batchKey} is tagged as synthetic; rollback scope contains ${Object.values(taggedCounts).reduce((sum, value) => sum + value, 0)} records.`);
  console.log(JSON.stringify(taggedCounts));
  if (!execute) {
    console.log('Dry run only. Pass --execute --confirm-batch <exact-batch-key> to remove this batch.');
    return;
  }
  if (confirmBatch !== batchKey) throw new Error('The confirmation value must exactly match the batch key. No records were changed.');

  const userResult = await database.from('app_users').select('email,firebase_uid').eq('demo_data_batch_id', batch.id);
  if (userResult.error) throw new Error(userResult.error.message);
  const credentials = JSON.parse(await fs.readFile(credentialsPath, 'utf8'));
  if (credentials.batchId !== batch.id || credentials.batchKey !== batchKey) throw new Error('The credentials file does not match this batch. No records were changed.');

  const firebaseAccounts = [];
  for (const user of userResult.data || []) {
    const password = credentials.accounts[user.email]?.password;
    if (!password) throw new Error(`Missing local credential for ${user.email}; no records were changed.`);
    const signedIn = await authRequest('accounts:signInWithPassword', { email: user.email, password, returnSecureToken: true });
    if (signedIn.localId !== user.firebase_uid) throw new Error(`Firebase UID mismatch for ${user.email}; no records were changed.`);
    await authRequest('accounts:update', { idToken: signedIn.idToken, disable: true, returnSecureToken: true });
    firebaseAccounts.push({ email: user.email, password, idToken: signedIn.idToken });
  }

  try {
    for (const table of ['payments', 'queue_tickets', 'prescription_items', 'doctor_prescription_orders', 'clinical_encounters', 'clinic_notifications', 'admin_events', 'doctor_clinical_catalog']) {
      await deleteByBatch(database, table, batch.id);
    }
    const appointments = await database.from('appointments').delete().eq('demo_data_batch_id', batch.id);
    if (appointments.error) throw new Error(appointments.error.message);
    const resetSlotCounts = await database.from('appointment_slots').update({ booked_count: 0 }).eq('demo_data_batch_id', batch.id);
    if (resetSlotCounts.error) throw new Error(resetSlotCounts.error.message);
    await deleteByBatch(database, 'appointment_slots', batch.id);
    for (const table of ['patient_medical_profiles', 'patient_profiles', 'app_users']) await deleteByBatch(database, table, batch.id);
  } catch (error) {
    await Promise.all(firebaseAccounts.map(account => authRequest('accounts:update', { idToken: account.idToken, disable: false, returnSecureToken: true }).catch(() => {})));
    throw new Error(`Database rollback stopped before marking the batch complete: ${error.message}`);
  }

  const removedAuth = [];
  const authErrors = [];
  for (const account of firebaseAccounts) {
    try {
      await authRequest('accounts:delete', { idToken: account.idToken });
      removedAuth.push(account.email);
    } catch (error) {
      authErrors.push(`${account.email}: ${error.message}`);
    }
  }

  const marked = await database.from('demo_data_batches').update({
    status: 'rolled_back', rolled_back_at: new Date().toISOString(),
    manifest: { ...batch.manifest, rollback: { completedAt: new Date().toISOString(), removedAuthAccounts: removedAuth.length, authErrors } },
  }).eq('id', batch.id);
  if (marked.error) throw new Error(`Data rows were removed but the batch audit row could not be marked: ${marked.error.message}`);

  await fs.rm(credentialsPath, { force: true });
  console.log(`Removed tagged database records. Firebase emulator users deleted: ${removedAuth.length}.`);
  if (authErrors.length) console.error(`Firebase cleanup needs attention: ${authErrors.join('; ')}`);
}

main().catch(error => {
  console.error(`Demo rollback stopped: ${error.message}`);
  process.exitCode = 1;
});
