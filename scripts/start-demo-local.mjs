import crypto from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const authContainer = 'midhealth-demo-auth';
const authVolume = 'midhealth-demo-auth-data';
const authImage = 'midhealth-firebase-auth-emulator:latest';
const authUrl = 'http://127.0.0.1:9099';
const apiKey = 'midhealth-local-demo-api-key';
let webUrl;
let apiUrl;
let children = [];
let stopping = false;

function spawnLogged(command, args, options = {}) {
  return spawn(command, args, {
    cwd: root, windowsHide: true, stdio: 'inherit', env: options.env || process.env,
  });
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root, encoding: 'utf8', windowsHide: true, timeout: options.timeout || 30_000,
    env: options.env || process.env,
  });
  if (result.error || result.status !== 0) throw new Error(options.message || `${command} failed.`);
  return result.stdout || '';
}

async function waitFor(url, predicate, label) {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (await predicate(response)) return;
    } catch { /* Wait for the local service to start. */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`${label} did not become ready on loopback.`);
}

async function reserveCandidate(preferredPort) {
  const tryPort = port => new Promise(resolve => {
    const server = net.createServer();
    server.once('error', () => resolve(null));
    server.listen(port, '127.0.0.1', () => {
      const assigned = server.address().port;
      server.close(() => resolve(assigned));
    });
  });
  return await tryPort(preferredPort) || await tryPort(0);
}

async function localSupabase() {
  const raw = run(process.execPath, [path.join(root, 'scripts', 'supabase-cli.mjs'), 'status', '--output', 'json']);
  const status = JSON.parse(raw);
  const endpoint = new URL(status.API_URL || '');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname) || endpoint.port !== '54321' || !status.SERVICE_ROLE_KEY) {
    throw new Error('The website was stopped: Supabase must be the unlinked local project on port 54321.');
  }
  return { ...status, API_URL: endpoint.origin };
}

function ensureAuthEmulator() {
  const image = spawnSync('docker', ['image', 'inspect', authImage], { cwd: root, windowsHide: true, stdio: 'ignore' });
  if (image.status !== 0) {
    console.log('Building the local Firebase Auth Emulator image.');
    run('docker', ['build', '-t', authImage, '-f', 'scripts/local-firebase-auth/Dockerfile', '.'], {
      timeout: 300_000, message: 'Could not build the local Firebase Auth Emulator image.',
    });
  }
  const existing = spawnSync('docker', ['inspect', authContainer], { cwd: root, windowsHide: true, stdio: 'ignore' });
  if (existing.status === 0) {
    const running = spawnSync('docker', ['inspect', '-f', '{{.State.Running}}', authContainer], { cwd: root, encoding: 'utf8', windowsHide: true });
    if (running.stdout.trim() !== 'true') run('docker', ['start', authContainer], { message: 'Could not start the local Firebase Auth Emulator.' });
    return;
  }
  run('docker', ['volume', 'create', authVolume]);
  run('docker', ['run', '--detach', '--name', authContainer, '--restart', 'unless-stopped',
    '--publish', '127.0.0.1:9099:9099', '--volume', `${authVolume}:/data`, authImage], {
    message: 'Could not start the isolated Firebase Auth Emulator.',
  });
}

async function stopChildren() {
  if (stopping) return;
  stopping = true;
  await Promise.all(children.map(child => new Promise(resolve => {
    if (child.exitCode !== null || child.killed) return resolve();
    child.once('exit', resolve);
    child.kill('SIGTERM');
    setTimeout(() => { if (child.exitCode === null) child.kill('SIGKILL'); resolve(); }, 4_000).unref();
  })));
}

function localEnvironment(database, ports) {
  apiUrl = `http://127.0.0.1:${ports.api}`;
  webUrl = `http://127.0.0.1:${ports.web}`;
  return {
    ...process.env,
    NODE_ENV: 'development',
    MIDHEALTH_DEMO_LOCAL: '1',
    PORT: String(ports.api),
    SUPABASE_URL: database.API_URL,
    SUPABASE_SERVICE_ROLE_KEY: database.SERVICE_ROLE_KEY,
    FIREBASE_API_KEY: apiKey,
    FIREBASE_PROJECT_ID: 'demo-midhealth',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    FIREBASE_SERVICE_ACCOUNT_JSON: '',
    FIREBASE_CLIENT_EMAIL: '',
    FIREBASE_PRIVATE_KEY: '',
    GOOGLE_APPLICATION_CREDENTIALS: '',
    FRONTEND_URL: webUrl,
    ALLOWED_ORIGINS: webUrl,
    JWT_SECRET: crypto.randomBytes(32).toString('base64url'),
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '54325',
    SMTP_SECURE: 'false',
    SMTP_USER: '',
    SMTP_PASSWORD: '',
    SMTP_FROM: 'no-reply@midhealth.test',
    GMAIL_USER: '',
    GMAIL_APP_PASSWORD: '',
    PAYPAL_CLIENT_ID: '',
    PAYPAL_CLIENT_SECRET: '',
    PAYPAL_WEBHOOK_ID: '',
    GEMINI_API_KEY: '',
    VITE_API_BASE_URL: apiUrl,
    VITE_FIREBASE_API_KEY: apiKey,
    VITE_FIREBASE_AUTH_DOMAIN: '127.0.0.1',
    VITE_FIREBASE_PROJECT_ID: 'demo-midhealth',
    VITE_FIREBASE_APP_ID: '1:000000000000:web:midhealth-local-demo',
    VITE_FIREBASE_AUTH_EMULATOR_HOST: authUrl,
  };
}

async function main() {
  console.log('Checking local schema and starting Supabase services.');
  run(process.execPath, [path.join(root, 'scripts', 'init-demo-database.mjs')], {
    timeout: 300_000, message: 'Could not initialize the isolated local schema.',
  });
  const database = await localSupabase();
  console.log('Local Supabase is ready.');
  ensureAuthEmulator();
  await waitFor(`${authUrl}/emulator/v1/projects/demo-midhealth/config`, response => response.ok, 'Firebase Auth Emulator');
  console.log('Local Firebase Auth Emulator is ready.');

  const ports = { api: await reserveCandidate(4180), web: await reserveCandidate(5178) };
  const appEnvironment = localEnvironment(database, ports);
  console.log(`Starting local API on ${apiUrl} and website on ${webUrl}.`);
  const backend = spawnLogged(process.execPath, ['backend/scripts/dev.js'], { env: appEnvironment });
  children.push(backend);
  const vite = spawnLogged(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), path.join(root, 'frontend'),
    '--host', '127.0.0.1', '--port', String(ports.web), '--strictPort', '--mode', 'demo'], { env: appEnvironment });
  children.push(vite);
  for (const [name, child] of [['API', backend], ['Website', vite]]) {
    child.once('error', error => console.error(`Could not start the local ${name}: ${error.message}`));
    child.once('exit', (code, signal) => {
      console.error(`Local ${name} exited (${code ?? signal}).`);
      void stopChildren();
    });
  }

  await Promise.all([
    waitFor(`${apiUrl}/api/health`, response => response.ok, 'MidHealth API'),
    waitFor(webUrl, response => response.ok, 'MidHealth website'),
  ]);
  console.log('\nMidHealth LOCAL DEMO is ready:');
  console.log(`Website: ${webUrl}`);
  console.log(`Admin: ${webUrl}/admin`);
  console.log('This runtime uses only local Supabase and the local Firebase Auth Emulator.');
  console.log('Press Ctrl+C to stop the website processes; local database and emulator data remain available.');

  process.on('SIGINT', () => { void stopChildren(); });
  process.on('SIGTERM', () => { void stopChildren(); });
  await new Promise(resolve => {
    const childExits = children.map(child => new Promise(done => child.once('exit', done)));
    Promise.race(childExits).then(resolve);
  });
}

main().catch(async error => {
  console.error(`Could not start MidHealth local demo: ${error.message}`);
  await stopChildren();
  process.exitCode = 1;
});
