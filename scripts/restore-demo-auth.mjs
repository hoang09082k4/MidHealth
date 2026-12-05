import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const artifact = name => new URL(`../artifacts/${name}`, import.meta.url);
const parse = async name => JSON.parse(await fs.readFile(artifact(name), 'utf8'));
async function readCredentials() {
  if (process.argv.includes('--clinicians')) {
    const [multispecialty, head] = await Promise.all([
      parse('local-multispecialty-credentials.json'),
      parse('local-department-head-credentials.json'),
    ]);
    assert.equal(head.role, 'head');
    assert(Object.values(multispecialty.accounts).every(account => ['doctor', 'head'].includes(account.role)));
    return new Map([
      ...Object.entries(multispecialty.accounts).map(([email, account]) => [email, { ...account, batchKey: multispecialty.batchKey }]),
      [head.email, head],
    ]);
  }

  const patientFiles = await Promise.all(['credentials.json', ...(await fs.readdir(artifact('demo-data')))
    .filter(name => /^[a-z0-9][a-z0-9-]{0,62}\.credentials\.json$/.test(name))]
    .map(name => parse(`demo-data/${name}`)));
  const roleFile = await parse('local-workflow-credentials.json');
  // The local workspace capture signs in this fixture with the shared demo credential.
  const roleAccounts = [...Object.values(roleFile.accounts), { email: 'admin@demo.midhealth.local', role: 'admin' }];
  return new Map([
    ...patientFiles.flatMap(file => Object.entries(file.accounts).map(([email, value]) =>
      [email, { ...value, batchKey: file.batchKey, role: 'patient' }])),
    ...roleAccounts.map(account => [account.email, { ...account, password: roleFile.password }]),
  ]);
}
const accounted = await readCredentials();

const query = spawnSync('docker', [
  'exec', '-i', 'supabase_db_MidHealth', 'psql', '-XqAt', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
], {
  input: `begin read only;
  select coalesce(jsonb_agg(to_jsonb(records)), '[]'::jsonb) from (
    select u.firebase_uid, u.email, u.full_name, u.role, u.email_verified, b.batch_key
    from app_users u left join demo_data_batches b
      on b.id = u.demo_data_batch_id and b.environment = 'local' and b.source = 'synthetic' and b.status = 'active'
    where u.status = 'active' and (b.id is not null or u.email in (
      'admin@demo.midhealth.local', 'patient@demo.midhealth.local', 'doctor@demo.midhealth.local', 'staff@demo.midhealth.local'
    ))
  ) records;
  commit;`, encoding: 'utf8', windowsHide: true, timeout: 20_000,
});
if (query.error || query.status !== 0) throw new Error('Could not read existing synthetic accounts from the local Supabase container.');
const users = JSON.parse(query.stdout);
const matching = users.filter(user => accounted.has(user.email));
assert.equal(matching.length, accounted.size, 'Local credential file and database do not describe the same demo accounts.');
for (const user of matching) {
  const credential = accounted.get(user.email);
  assert.equal(credential.role, user.role);
  assert.ok(credential.password);
  if (credential.batchKey) assert.equal(user.batch_key, credential.batchKey);
}

const authOrigin = 'http://127.0.0.1:9099';
const health = await fetch(`${authOrigin}/emulator/v1/projects/demo-midhealth/config`, { signal: AbortSignal.timeout(8000) });
assert.ok(health.ok, 'Local Firebase Auth Emulator did not respond.');
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
const app = initializeApp({ projectId: 'demo-midhealth' });
try {
  const auth = getAuth(app);
  let restored = 0;
  for (const user of matching) {
    const existing = await auth.getUserByEmail(user.email).catch(error => {
      if (error.code === 'auth/user-not-found') return null;
      throw error;
    });
    if (existing) {
      assert.equal(existing.uid, user.firebase_uid, 'An existing emulator account has a different UID. Its identity was left intact.');
      continue;
    }
    await auth.createUser({
      uid: user.firebase_uid, email: user.email, displayName: user.full_name || accounted.get(user.email).fullName || undefined,
      password: accounted.get(user.email).password, emailVerified: user.email_verified,
    });
    restored++;
  }
  console.log(JSON.stringify({ verifiedDatabaseAccounts: matching.length, restoredAuthAccounts: restored }));
} finally {
  await deleteApp(app);
}
