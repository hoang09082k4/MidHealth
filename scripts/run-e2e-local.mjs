import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runId = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
const projectId = `midhealth-e2e-${runId}`;
const runtimeRoot = path.join(root, 'artifacts', 'e2e-runtime', runId);
const e2eArtifactsRoot = path.join(root, 'artifacts', 'e2e-runs', runId);
const supabaseRoot = path.join(runtimeRoot, 'supabase');
const emulatorName = `midhealth-e2e-auth-${runId}`;
const emulatorImage = 'midhealth-firebase-auth-emulator:latest';
const testSecret = crypto.randomBytes(32).toString('base64url');
const testApiKey = `e2e-${crypto.randomBytes(12).toString('hex')}`;

let firebasePort;
let firebaseContainerStarted = false;
let supabaseStarted = false;

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd || root,
      env: options.env || process.env,
      windowsHide: true,
      stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timeout;
    const settle = (callback, value) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      callback(value);
    };
    child.stdout.setEncoding('utf8').on('data', chunk => {
      stdout += chunk;
      if (options.forwardOutput) process.stdout.write(chunk);
    });
    child.stderr.setEncoding('utf8').on('data', chunk => {
      stderr += chunk;
      if (options.forwardOutput) process.stderr.write(chunk);
    });
    child.once('error', error => settle(reject, new Error(`${path.basename(command)} could not start: ${error.message}`)));
    child.once('exit', (code, signal) => {
      if (code === 0) settle(resolve, { stdout, stderr });
      else {
        const diagnostic = `${stderr}\n${stdout}`.trim().split(/\r?\n/).slice(-40).join('\n')
          .replace(/((?:SERVICE_ROLE_KEY|ANON_KEY|JWT_SECRET|SUPABASE_[A-Z_]*KEY)\s*[:=]\s*)[^\s,]+/gi, '$1[redacted]')
          .replace(/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\b/g, '[redacted-jwt]')
          .slice(-8_000);
        settle(reject, new Error(`${path.basename(command)} exited (${code ?? signal}).${diagnostic ? `\n${diagnostic}` : ''}`));
      }
    });
    if (options.input !== undefined) {
      child.stdin.on('error', error => {
        if (error.code !== 'EPIPE') settle(reject, error);
      });
      child.stdin.end(options.input);
    }
    if (options.timeoutMs) {
      timeout = setTimeout(() => {
        child.kill();
        settle(reject, new Error(`${path.basename(command)} timed out after ${options.timeoutMs}ms.`));
      }, options.timeoutMs);
    }
  });
}

function supabase(args, options = {}) {
  return run(process.execPath, [path.join(root, 'scripts', 'supabase-cli.mjs'), '--workdir', runtimeRoot, ...args], {
    cwd: root,
    env: { ...process.env, SUPABASE_TELEMETRY_DISABLED: '1' },
    ...options,
  });
}

async function availablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function availablePortBlock(size = 12) {
  const firstCandidate = crypto.randomInt(0, 25);
  const dockerPortsResult = await run('docker', ['ps', '--all', '--format', '{{.Ports}}'], { timeoutMs: 10_000 });
  const dockerPorts = new Set([...dockerPortsResult.stdout.matchAll(/(?:\[[^\]]+\]|(?:\d{1,3}\.){3}\d{1,3}):(\d+)->/g)]
    .map(match => Number(match[1])));
  for (let attempt = 0; attempt < 25; attempt += 1) {
    // Avoid predictable collisions when independent local E2E runs start together.
    const base = 55000 + ((firstCandidate + attempt) % 25) * 20;
    const ports = Array.from({ length: size }, (_, index) => base + index);
    // Windows may let a host socket bind even when Docker Desktop has already
    // published that port. Check Docker's published-port list before probing.
    if (ports.some(port => dockerPorts.has(port))) continue;
    const held = [];
    try {
      for (const port of ports) {
        const server = net.createServer();
        await new Promise((resolve, reject) => {
          server.once('error', reject);
          server.listen(port, '0.0.0.0', resolve);
        });
        held.push(server);
      }
      return { base, ports };
    } catch {
      // Try the next private test port block.
    } finally {
      await Promise.all(held.map(server => new Promise(resolve => server.close(() => resolve()))));
    }
  }
  throw new Error('Could not reserve an unused local port range for the disposable test database.');
}

function setTomlValue(config, section, key, value) {
  const lines = config.split(/\r?\n/);
  const sectionIndex = lines.findIndex(line => line.trim() === `[${section}]`);
  if (sectionIndex < 0) throw new Error(`Supabase test config is missing [${section}].`);
  let sectionEnd = lines.findIndex((line, index) => index > sectionIndex && /^\s*\[/.test(line));
  if (sectionEnd < 0) sectionEnd = lines.length;
  const keyPattern = new RegExp(`^\\s*${key}\\s*=`);
  const keyIndex = lines.findIndex((line, index) => index > sectionIndex && index < sectionEnd && keyPattern.test(line));
  if (keyIndex >= 0) lines[keyIndex] = `${key} = ${value}`;
  else lines.splice(sectionEnd, 0, `${key} = ${value}`);
  return lines.join('\n');
}

function unusedSetTomlValue(config, section, key, value) {
  const sectionPattern = new RegExp(`(^\\[${section.replaceAll('.', '\\.')}\\]\\s*\\r?\\n)([\\s\\S]*?)(?=^\\[|$)`, 'm');
  const match = config.match(sectionPattern);
  if (!match) throw new Error(`Supabase test config is missing [${section}].`);
  const linePattern = new RegExp(`^\\s*${key}\\s*=.*$`, 'm');
  const body = linePattern.test(match[2])
    ? match[2].replace(linePattern, `${key} = ${value}`)
    : `${match[2].trimEnd()}\n${key} = ${value}\n`;
  return config.replace(sectionPattern, `${match[1]}${body}`);
}

const nextDaySlotSafeSpecs = new Set([
  'tests/e2e/auth-rate-limit.spec.js',
  'tests/e2e/account-state.spec.js',
  'tests/e2e/department-handoff.spec.js',
  'tests/e2e/doctor-leave-workflow.spec.js',
  'tests/e2e/doctor-leave-coordination.spec.js',
  'tests/e2e/guest-access.spec.js',
  'tests/e2e/role-workspaces.spec.js',
  'tests/e2e/schedule-proposals.spec.js',
]);

function isNextDaySlotSafeRun(args) {
  const testFiles = args
    .filter(arg => !arg.startsWith('-') && /\.(?:spec|test)\.[cm]?js$/.test(arg))
    .map(arg => arg.replaceAll('\\', '/').replace(/^\.\//, ''));
  return testFiles.length > 0 && testFiles.every(file => nextDaySlotSafeSpecs.has(file));
}

function clinicSlotDateTime({ allowNextDayFixture = false } = {}) {
  const now = new Date();
  if (allowNextDayFixture) {
    // These focused specs use future leave/schedule data or exercise auth only;
    // none checks in a patient on the seeded slot. Seed a valid daytime future
    // slot without weakening the same-day check-in rule for clinical workflows.
    const todayParts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(now).map(part => [part.type, part.value]));
    const nextDate = new Date(Date.UTC(Number(todayParts.year), Number(todayParts.month) - 1, Number(todayParts.day) + 1));
    const dateParts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(nextDate).map(part => [part.type, part.value]));
    const date = `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
    const startTime = '09:00:00';
    return { date, startTime, endTime: '09:30:00', startAt: new Date(`${date}T${startTime}+07:00`).getTime() };
  }
  // Allow local services and browser login to start while keeping the slot on
  // the same clinic day. The workflow suite waits until this time to finalize.
  const future = new Date(now.getTime() + 6 * 60 * 1000);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(future).map(part => [part.type, part.value]));
  let hour = Number(parts.hour);
  let minute = Number(parts.minute);
  const todayParts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).map(part => [part.type, part.value]));
  if (parts.year !== todayParts.year || parts.month !== todayParts.month || parts.day !== todayParts.day || hour >= 23) {
    throw new Error('Run the E2E suite before 23:00 Asia/Ho_Chi_Minh to keep same-day check-in valid.');
  }
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const startTime = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;
  const endHour = minute >= 30 ? hour + 1 : hour;
  const endMinute = minute >= 30 ? minute - 30 : minute + 30;
  return {
    date,
    startTime,
    endTime: `${String(endHour).padStart(2, '0')}:${String(endMinute).padStart(2, '0')}:00`,
    startAt: new Date(`${date}T${startTime.slice(0, 5)}+07:00`).getTime(),
  };
}

async function waitFor(url, predicate, label) {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (await predicate(response)) return;
    } catch {
      // The service is still starting.
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`${label} did not become ready on the local test endpoint.`);
}

async function makeFirebaseUser(email, password, emulatorUrl) {
  const response = await fetch(`${emulatorUrl}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${testApiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const payload = await response.json();
  if (!response.ok || !payload.localId) throw new Error('Could not provision a synthetic Firebase emulator test account.');
  return payload.localId;
}

async function seedRoleAccounts(environment) {
  const supabaseClient = createClient(environment.MIDHEALTH_E2E_SUPABASE_URL, environment.MIDHEALTH_E2E_SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const specialtyResult = await supabaseClient.from('clinic_specialties')
    .select('id,name').eq('slug', 'noi-tong-quat').single();
  if (specialtyResult.error) throw new Error('The fresh test database is missing the expected specialty seed.');
  const referralSpecialtyResult = await supabaseClient.from('clinic_specialties')
    .select('id,name').eq('slug', 'nhi-khoa').single();
  if (referralSpecialtyResult.error) throw new Error('The fresh test database is missing the referral specialty seed.');

  const doctorSlug = `e2e-doctor-${runId}`;
  const headSlug = `e2e-head-${runId}`;
  const disabledDoctorSlug = `e2e-disabled-doctor-${runId}`;
  const referralDoctorSlug = `e2e-referral-doctor-${runId}`;
  const doctorsResult = await supabaseClient.from('doctors').insert([
    { slug: doctorSlug, full_name: 'Bác sĩ E2E MidHealth', title: 'Bác sĩ', specialty_id: specialtyResult.data.id, consultation_fee: 180000, is_active: true, clinic_owned: true, is_demo: false, homepage_featured: true },
    { slug: headSlug, full_name: 'Trưởng khoa E2E MidHealth', title: 'Trưởng khoa', specialty_id: specialtyResult.data.id, consultation_fee: 180000, is_active: true, clinic_owned: true, is_demo: false, homepage_featured: false },
    { slug: disabledDoctorSlug, full_name: 'Bác sĩ E2E kiểm tra khóa phiên', title: 'Bác sĩ', specialty_id: specialtyResult.data.id, consultation_fee: 180000, is_active: true, clinic_owned: true, is_demo: false, homepage_featured: false },
    { slug: referralDoctorSlug, full_name: 'Bác sĩ nhận chuyển E2E MidHealth', title: 'Bác sĩ', specialty_id: referralSpecialtyResult.data.id, consultation_fee: 180000, is_active: true, clinic_owned: true, is_demo: false, homepage_featured: false },
  ]).select('id,slug,full_name');
  if (doctorsResult.error || doctorsResult.data?.length !== 4) throw new Error('Could not create isolated doctor fixtures.');
  const [doctor, head, disabledDoctor, referralDoctor] = doctorsResult.data;

  const roles = [
    { role: 'patient', key: 'patient', name: 'Bệnh nhân E2E MidHealth', doctorId: null },
    { role: 'staff', key: 'staff', name: 'Nhân viên E2E MidHealth', doctorId: null },
    { role: 'doctor', key: 'doctor', name: doctor.full_name, doctorId: doctor.id },
    { role: 'doctor', key: 'disabledDoctor', name: disabledDoctor.full_name, doctorId: disabledDoctor.id },
    { role: 'doctor', key: 'referralDoctor', name: referralDoctor.full_name, doctorId: referralDoctor.id },
    { role: 'head', key: 'head', name: head.full_name, doctorId: head.id },
    { role: 'admin', key: 'admin', name: 'Quản trị E2E MidHealth', doctorId: null },
  ];
  const accounts = {};
  for (const item of roles) {
    const email = `e2e-${item.key}-${runId}@midhealth.test`;
    const password = `${crypto.randomBytes(18).toString('base64url')}A9!`;
    const uid = await makeFirebaseUser(email, password, environment.MIDHEALTH_E2E_FIREBASE_URL);
    accounts[item.key] = { email, password, uid, fullName: item.name };
    const inserted = await supabaseClient.from('app_users').insert({
      firebase_uid: uid, email, full_name: item.name, role: item.role,
      status: 'active', email_verified: true, auth_provider: 'password', doctor_id: item.doctorId,
    });
    if (inserted.error) throw new Error(`Could not grant the synthetic ${item.role} test role.`);
  }

  const slot = clinicSlotDateTime({ allowNextDayFixture: isNextDaySlotSafeRun(process.argv.slice(2)) });
  const slotResult = await supabaseClient.from('appointment_slots').insert({
    doctor_id: doctor.id, specialty_id: specialtyResult.data.id,
    slot_date: slot.date, start_time: slot.startTime, end_time: slot.endTime,
    capacity: 5, is_active: true,
  }).select('id').single();
  if (slotResult.error) throw new Error('Could not create a same-day clinic slot in the isolated test database.');
  const referralSlotResult = await supabaseClient.from('appointment_slots').insert({
    doctor_id: referralDoctor.id, specialty_id: referralSpecialtyResult.data.id,
    slot_date: slot.date, start_time: slot.startTime, end_time: slot.endTime,
    capacity: 2, is_active: true,
  }).select('id').single();
  if (referralSlotResult.error) throw new Error('Could not create a same-day referral slot in the isolated test database.');

  const queue = await supabaseClient.from('queue_number_counter')
    .upsert({ id: true, last_number: 0 }, { onConflict: 'id' });
  if (queue.error) throw new Error('Could not initialize the isolated clinic queue counter.');

  return {
    accounts, doctor, head, disabledDoctor, referralDoctor,
    specialty: specialtyResult.data, referralSpecialty: referralSpecialtyResult.data,
    slot: { ...slot, id: slotResult.data.id },
    referralSlot: { ...slot, id: referralSlotResult.data.id },
  };
}

async function cleanup() {
  if (firebaseContainerStarted) {
    await run('docker', ['rm', '--force', emulatorName], { timeoutMs: 10_000 }).catch(() => {});
  }
  if (supabaseStarted) {
    await supabase(['stop', '--no-backup', '--yes'], { timeoutMs: 20_000 }).catch(() => {});
    const remaining = await run('docker', ['ps', '--all', '--quiet', '--filter', `name=${projectId}`], { timeoutMs: 10_000 }).catch(() => null);
    const containerIds = (remaining?.stdout || '').trim().split(/\s+/).filter(Boolean);
    if (containerIds.length) await run('docker', ['rm', '--force', ...containerIds], { timeoutMs: 10_000 }).catch(() => {});
    const networks = await run('docker', ['network', 'ls', '--quiet', '--filter', `name=${projectId}`], { timeoutMs: 10_000 }).catch(() => null);
    const networkIds = (networks?.stdout || '').trim().split(/\s+/).filter(Boolean);
    if (networkIds.length) await run('docker', ['network', 'rm', ...networkIds], { timeoutMs: 10_000 }).catch(() => {});
  }
  await fs.rm(runtimeRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {});
}

async function main() {
  const ports = await availablePortBlock();
  firebasePort = await availablePort();
  const apiPort = await availablePort();
  const webPort = await availablePort();
  const firebaseUrl = `http://127.0.0.1:${firebasePort}`;
  const apiUrl = `http://127.0.0.1:${apiPort}`;
  const webUrl = `http://127.0.0.1:${webPort}`;
  const inbucketUrl = `http://127.0.0.1:${ports.base + 4}`;

  await fs.mkdir(supabaseRoot, { recursive: true });
  let config = await fs.readFile(path.join(root, 'supabase', 'config.toml'), 'utf8');
  config = config.replace(/^project_id\s*=.*$/m, `project_id = "${projectId}"`);
  config = setTomlValue(config, 'api', 'port', ports.base + 1);
  config = setTomlValue(config, 'db', 'port', ports.base + 2);
  config = setTomlValue(config, 'db', 'shadow_port', ports.base);
  config = setTomlValue(config, 'db.pooler', 'port', ports.base + 9);
  config = setTomlValue(config, 'studio', 'port', ports.base + 3);
  config = setTomlValue(config, 'local_smtp', 'port', ports.base + 4);
  config = setTomlValue(config, 'local_smtp', 'smtp_port', ports.base + 5);
  config = setTomlValue(config, 'local_smtp', 'pop3_port', ports.base + 6);
  config = setTomlValue(config, 'db.seed', 'enabled', false);
  await fs.writeFile(path.join(supabaseRoot, 'config.toml'), config, 'utf8');
  const fixtureNames = ['schema.sql', 'seed.sql'];
  for (const name of fixtureNames) {
    const source = path.join(root, 'supabase', name);
    if (!(await fs.stat(source)).size) throw new Error(`Supabase test fixture is empty: ${name}`);
    await fs.copyFile(source, path.join(supabaseRoot, name));
  }

  const baseEnvironment = {
    ...process.env,
    NODE_ENV: 'test',
    SUPABASE_TELEMETRY_DISABLED: '1',
  };

  console.log(`Starting disposable Supabase test project ${projectId}.`);
  supabaseStarted = true;
  await supabase(['start', '--exclude', 'studio,postgres-meta,logflare,vector,edge-runtime,supavisor,imgproxy', '--yes'], { timeoutMs: 180_000 });
  const status = await supabase(['status', '--output', 'json']);
  const local = JSON.parse(status.stdout);
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(local.API_URL || '') || !local.SERVICE_ROLE_KEY) {
    throw new Error('Supabase did not report a local API and service key for the disposable project.');
  }
  // The project is fresh. Apply the schema before the reference rows so the
  // fixtures do not depend on the CLI's automatic seed batching.
  for (const name of fixtureNames) {
    await run('docker', ['exec', '-i', `supabase_db_${projectId}`, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'], {
      env: baseEnvironment,
      input: await fs.readFile(path.join(supabaseRoot, name)),
      timeoutMs: 120_000,
    });
  }

  const image = await run('docker', ['image', 'inspect', emulatorImage], { env: baseEnvironment }).then(() => true, () => false);
  if (!image) {
    console.log('Building the local Firebase Auth emulator image for the first run.');
    await run('docker', ['build', '-t', emulatorImage, '-f', 'scripts/local-firebase-auth/Dockerfile', '.'], { env: baseEnvironment });
  }
  await run('docker', ['run', '--detach', '--rm', '--name', emulatorName,
    '--publish', `127.0.0.1:${firebasePort}:9099`, emulatorImage], { env: baseEnvironment });
  firebaseContainerStarted = true;
  await waitFor(`${firebaseUrl}/emulator/v1/projects/demo-midhealth/config`, response => response.ok, 'Firebase Auth emulator');

  const environment = {
    ...baseEnvironment,
    MIDHEALTH_E2E_ARTIFACT_DIR: e2eArtifactsRoot,
    MIDHEALTH_E2E_VITE_CACHE_DIR: path.join(runtimeRoot, 'vite-cache'),
    MIDHEALTH_E2E_API_PORT: String(apiPort),
    MIDHEALTH_E2E_WEB_PORT: String(webPort),
    MIDHEALTH_E2E_API_URL: apiUrl,
    MIDHEALTH_E2E_SUPABASE_URL: local.API_URL,
    MIDHEALTH_E2E_SUPABASE_SERVICE_ROLE_KEY: local.SERVICE_ROLE_KEY,
    MIDHEALTH_E2E_FIREBASE_URL: firebaseUrl,
    MIDHEALTH_E2E_FIREBASE_AUTH_EMULATOR_HOST: `127.0.0.1:${firebasePort}`,
    MIDHEALTH_E2E_VITE_FIREBASE_AUTH_EMULATOR_HOST: firebaseUrl,
    MIDHEALTH_E2E_SMTP_HOST: '127.0.0.1',
    MIDHEALTH_E2E_SMTP_PORT: String(ports.base + 5),
    MIDHEALTH_E2E_INBUCKET_URL: inbucketUrl,
    MIDHEALTH_E2E_JWT_SECRET: testSecret,
    FIREBASE_API_KEY: testApiKey,
    FIREBASE_PROJECT_ID: 'demo-midhealth',
  };
  const fixtures = await seedRoleAccounts(environment);
  environment.MIDHEALTH_E2E_DOCTOR_SLUG = fixtures.doctor.slug;
  environment.MIDHEALTH_E2E_DOCTOR_ID = fixtures.doctor.id;
  environment.MIDHEALTH_E2E_DISABLED_DOCTOR_ID = fixtures.disabledDoctor.id;
  environment.MIDHEALTH_E2E_SPECIALTY_ID = fixtures.specialty.id;
  environment.MIDHEALTH_E2E_SPECIALTY_NAME = fixtures.specialty.name;
  environment.MIDHEALTH_E2E_REFERRAL_SPECIALTY_ID = fixtures.referralSpecialty.id;
  environment.MIDHEALTH_E2E_REFERRAL_SPECIALTY_NAME = fixtures.referralSpecialty.name;
  environment.MIDHEALTH_E2E_REFERRAL_DOCTOR_ID = fixtures.referralDoctor.id;
  environment.MIDHEALTH_E2E_REFERRAL_SLOT_ID = fixtures.referralSlot.id;
  environment.MIDHEALTH_E2E_SLOT_DATE = fixtures.slot.date;
  environment.MIDHEALTH_E2E_SLOT_START = fixtures.slot.startTime.slice(0, 5);
  environment.MIDHEALTH_E2E_SLOT_START_VALUE = fixtures.slot.startTime;
  environment.MIDHEALTH_E2E_SLOT_END_VALUE = fixtures.slot.endTime;
  environment.MIDHEALTH_E2E_SLOT_ID = fixtures.slot.id;
  environment.MIDHEALTH_E2E_SLOT_START_AT = String(fixtures.slot.startAt);
  environment.MIDHEALTH_E2E_PATIENT_PHONE = '0900000001';
  environment.MIDHEALTH_E2E_PATIENT_NAME = `Bệnh nhân kiểm thử ${runId}`;
  environment.MIDHEALTH_E2E_ACCOUNTS_JSON = JSON.stringify(fixtures.accounts);

  console.log('Starting the test-only Firebase Auth emulator and preparing synthetic role/slot data.');
  console.log(`The browser test application is restricted to loopback at ${webUrl}; external requests are blocked in tests.`);
  const cli = path.join(root, 'node_modules', '@playwright', 'test', 'cli.js');
  await run(process.execPath, [cli, 'test', '--config=tests/e2e/playwright.config.js', ...process.argv.slice(2)], {
    env: environment,
    cwd: root,
    forwardOutput: true,
  });
}

try {
  await main();
} catch (error) {
  console.error(`E2E local run did not complete: ${error.message}`);
  if (supabaseStarted) {
    const databaseLogs = await run('docker', ['logs', '--tail', '100', `supabase_db_${projectId}`], { timeoutMs: 5_000 }).catch(() => null);
    const databaseLines = `${databaseLogs?.stdout || ''}\n${databaseLogs?.stderr || ''}`
      .split(/\r?\n/)
      .filter(line => /\b(ERROR|FATAL|PANIC)\b|error|failed|invalid|syntax/i.test(line))
      .slice(-30);
    if (databaseLines.length) console.error(`Disposable PostgreSQL diagnostics:\n${databaseLines.join('\n')}`);
    const logs = await run('docker', ['logs', '--tail', '50', `supabase_inbucket_${projectId}`], { timeoutMs: 5_000 }).catch(() => null);
    const safeLines = `${logs?.stdout || ''}\n${logs?.stderr || ''}`
      .split(/\r?\n/)
      .filter(line => /smtp|mailbox|message size|warn|error|accept|store/i.test(line))
      .map(line => line.replace(/\b\d{6}\b/g, '[redacted-code]'));
    if (safeLines.length) console.error(`Disposable Inbucket diagnostics:\n${safeLines.join('\n')}`);
  }
  process.exitCode = 1;
} finally {
  await cleanup();
}
