import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const email = 'demo.admin@midhealth.test';
const credentialsPath = path.join(root, 'artifacts', 'demo-data', 'credentials.json');
const localSecretsPath = path.join(root, 'supabase', '.temp', 'start-secrets', 'supabase_edge_runtime_MidHealth', 'env', 'docker.env');

function parseEnv(text) {
  return Object.fromEntries(text.split(/\r?\n/).filter(line => line && !line.trimStart().startsWith('#') && line.includes('='))
    .map(line => {
      const index = line.indexOf('=');
      return [line.slice(0, index), line.slice(index + 1).replace(/^['"]|['"]$/g, '')];
    }));
}

function assertLoopback(value, port, label) {
  const url = new URL(value);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.port !== port) {
    throw new Error(`${label} must point to the isolated local service on port ${port}.`);
  }
  return url.origin;
}

async function main() {
  const [credentialsText, secretsText] = await Promise.all([
    fs.readFile(credentialsPath, 'utf8'),
    fs.readFile(localSecretsPath, 'utf8'),
  ]);
  const credentials = JSON.parse(credentialsText);
  const secrets = parseEnv(secretsText);
  if (!credentials.batchId || !credentials.batchKey || !credentials.accounts?.[email]) {
    throw new Error('The expected synthetic admin is not present in the active local credentials file.');
  }
  const databaseUrl = assertLoopback(process.env.MIDHEALTH_DEMO_SUPABASE_URL || 'http://127.0.0.1:54321', '54321', 'Supabase API');
  const authOrigin = assertLoopback(process.env.MIDHEALTH_DEMO_FIREBASE_URL || 'http://127.0.0.1:9099', '9099', 'Firebase Auth Emulator');
  if (!secrets.SUPABASE_SERVICE_ROLE_KEY) throw new Error('The local Supabase service key is unavailable.');

  const database = createClient(databaseUrl, secrets.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const batchResult = await database.from('demo_data_batches').select('id,batch_key,status,manifest')
    .eq('id', credentials.batchId).single();
  if (batchResult.error) throw new Error(batchResult.error.message);
  if (batchResult.data.batch_key !== credentials.batchKey || batchResult.data.status !== 'active') {
    throw new Error('The active database batch does not match the local credentials file.');
  }

  const accountResult = await database.from('app_users')
    .select('id,email,role,status,firebase_uid,demo_data_batch_id')
    .eq('email', email).maybeSingle();
  if (accountResult.error) throw new Error(accountResult.error.message);
  const account = accountResult.data;
  if (!account || account.role !== 'admin' || account.demo_data_batch_id !== credentials.batchId) {
    throw new Error('The exact synthetic admin row is not tagged to the active batch; nothing was removed.');
  }

  process.env.FIREBASE_AUTH_EMULATOR_HOST = new URL(authOrigin).host;
  const app = initializeApp({ projectId: 'demo-midhealth' }, 'remove-midhealth-synthetic-admin');
  try {
    const auth = getAuth(app);
    const authUser = await auth.getUserByEmail(email);
    if (authUser.uid !== account.firebase_uid) throw new Error('The Auth Emulator identity does not match the tagged database account; nothing was removed.');

    const eventsResult = await database.from('admin_events').select('id', { count: 'exact', head: true })
      .eq('demo_data_batch_id', credentials.batchId).eq('actor_email', email);
    if (eventsResult.error) throw new Error(eventsResult.error.message);

    const removed = await database.from('app_users').delete()
      .eq('id', account.id)
      .eq('email', email)
      .eq('role', 'admin')
      .eq('demo_data_batch_id', credentials.batchId)
      .select('id');
    if (removed.error) throw new Error(`Could not remove the tagged synthetic admin database row: ${removed.error.message}`);
    if (removed.data?.length !== 1) throw new Error('The guarded database delete did not remove exactly one synthetic admin row.');

    await auth.deleteUser(authUser.uid);

    const manifest = {
      ...batchResult.data.manifest,
      supportAccounts: 0,
      adminAccountEmail: 'mid@admin.midhealth.local',
      syntheticDemoAdminRemoved: true,
      syntheticDemoAdminRemovedAt: new Date().toISOString(),
    };
    const manifestUpdate = await database.from('demo_data_batches').update({ manifest })
      .eq('id', credentials.batchId).select('id').single();
    if (manifestUpdate.error) throw new Error(`The admin account is removed, but the batch manifest update failed: ${manifestUpdate.error.message}`);

    delete credentials.accounts[email];
    await fs.writeFile(credentialsPath, `${JSON.stringify(credentials, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({
      removedLocalAdmin: email,
      preservedPatientAccounts: Object.keys(credentials.accounts).length,
      preservedAuditEvents: eventsResult.count || 0,
      targetAdmin: 'mid@admin.midhealth.local',
      passwordChanged: false,
      hostedServicesTouched: false,
    }, null, 2));
  } finally {
    await app.delete();
  }
}

main().catch(error => {
  console.error(`Local synthetic admin cleanup failed: ${error.message}`);
  process.exitCode = 1;
});
