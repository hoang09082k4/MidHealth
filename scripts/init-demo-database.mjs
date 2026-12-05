import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const supabaseCli = path.join(root, 'scripts', 'supabase-cli.mjs');

function runSync(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: options.timeout || 30_000,
    env: { ...process.env, SUPABASE_TELEMETRY_DISABLED: '1' },
  });
  if (result.error || result.status !== 0) throw new Error(options.errorMessage || `${command} failed.`);
  return result.stdout || '';
}

function localStatus() {
  const raw = runSync(process.execPath, [supabaseCli, 'status', '--output', 'json'], { errorMessage: 'Could not read local Supabase status.' });
  const status = JSON.parse(raw);
  const api = new URL(status.API_URL || '');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(api.hostname) || api.port !== '54321' || !status.SERVICE_ROLE_KEY) {
    throw new Error('Database initialization only accepts the unlinked local Supabase API at port 54321.');
  }
  return { status, api };
}

async function ensureSupabase() {
  try { localStatus(); return; } catch { /* Start the explicit local project below. */ }
  console.log('Starting the unlinked local Supabase project.');
  runSync(process.execPath, [supabaseCli, 'start', '--exclude', 'studio,postgres-meta,logflare,vector,edge-runtime,supavisor,imgproxy', '--yes'], {
    timeout: 180_000,
    errorMessage: 'Could not start local Supabase. Start Docker Desktop and retry npm run demo:init.',
  });
  localStatus();
}

function databaseContainer() {
  const names = runSync('docker', ['ps', '--format', '{{.Names}}'], { errorMessage: 'Could not inspect local Docker containers.' })
    .split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  const matches = names.filter(name => /^supabase_db_midhealth$/i.test(name));
  if (matches.length !== 1) throw new Error('Could not identify exactly one local MidHealth Supabase database container.');
  return matches[0];
}

function applySql(container, sql) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', [
      'exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
    ], { cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', data => { output += data; });
    child.stderr.setEncoding('utf8').on('data', data => { output += data; });
    child.once('error', error => reject(new Error(`Could not connect to the local database container: ${error.message}`)));
    child.once('exit', code => code === 0
      ? resolve(output)
      : reject(new Error(`Local schema application failed. ${output.trim().split(/\r?\n/).slice(-12).join('\n')}`)));
    child.stdin.end(sql);
  });
}

async function main() {
  await ensureSupabase();
  const { status, api } = localStatus();
  const container = databaseContainer();
  const schema = await fs.readFile(path.join(root, 'supabase', 'schema.sql'), 'utf8');
  const seed = await fs.readFile(path.join(root, 'supabase', 'seed.sql'), 'utf8');
  await applySql(container, `${schema}\n${seed}`);

  let schemaReady = false;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const check = await fetch(new URL('/rest/v1/demo_data_batches?select=id&limit=0', api), {
        headers: { apikey: status.SERVICE_ROLE_KEY, Authorization: `Bearer ${status.SERVICE_ROLE_KEY}` },
      });
      if (check.ok) { schemaReady = true; break; }
    } catch { /* Wait for the PostgREST schema cache to reload. */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  if (!schemaReady) throw new Error('The local database did not expose the synthetic-batch table after schema application.');
  console.log('Applied supabase/schema.sql and supabase/seed.sql directly to the local database without resetting existing data.');
  console.log('The local app is still isolated from hosted Supabase and Firebase projects.');
}

main().catch(error => {
  console.error(`Local demo database initialization failed: ${error.message}`);
  process.exitCode = 1;
});
