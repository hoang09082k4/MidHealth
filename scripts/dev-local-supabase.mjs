import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(projectRoot, 'scripts', 'supabase-cli.mjs');
const status = spawnSync(process.execPath, [cliPath, 'status', '--output', 'json'], {
  cwd: projectRoot,
  encoding: 'utf8',
  windowsHide: true,
  maxBuffer: 1024 * 1024,
});

if (status.error || status.status !== 0) {
  console.error('Could not read local Supabase settings. Start Docker Desktop and run `npm run supabase:start` first.');
  process.exit(1);
}

let local;
try {
  local = JSON.parse(status.stdout);
} catch {
  console.error('Supabase CLI returned an unreadable status response.');
  process.exit(1);
}

if (!/^https?:\/\/(127\.0\.0\.1|localhost):54321$/.test(local.API_URL || '') || !local.SERVICE_ROLE_KEY) {
  console.error('Supabase CLI did not report a local API URL and service key; backend startup was stopped.');
  process.exit(1);
}

console.log('Starting MidHealth backend with the local Supabase database. Firebase, email, and payment settings still come from backend/.env.');
const server = spawn(process.execPath, ['backend/scripts/dev.js'], {
  cwd: projectRoot,
  env: {
    ...process.env,
    NODE_ENV: 'development',
    SUPABASE_URL: local.API_URL,
    SUPABASE_SERVICE_ROLE_KEY: local.SERVICE_ROLE_KEY,
  },
  stdio: 'inherit',
  windowsHide: true,
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.kill(signal));
}
server.on('error', (error) => {
  console.error(`Could not start MidHealth backend: ${error.message}`);
  process.exitCode = 1;
});
server.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
