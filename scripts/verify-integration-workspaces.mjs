import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const root = fileURLToPath(new URL('../', import.meta.url));
const { positionals: [batch = 'integration-2026-11-to-2027-01'], values: options } = parseArgs({
  allowPositionals: true,
  options: { 'open-patient': { type: 'string' } },
});
const api = 'http://127.0.0.1:4180';
const web = 'http://127.0.0.1:5178';
const emulator = 'http://127.0.0.1:9099';
const emulatorKey = 'midhealth-local-demo-api-key';
const out = path.join(root, 'artifacts', 'integration-fixtures');

async function databaseResult(query) {
  const { data, error } = await query;
  assert.ifError(error);
  return data;
}

async function localFixtures() {
  const cli = path.join(root, 'node_modules', 'supabase', 'dist', 'supabase.js');
  const result = JSON.parse(execFileSync(process.execPath, [cli, 'status', '--output', 'json'], {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, SUPABASE_TELEMETRY_DISABLED: '1' },
  }));
  assert.equal(new URL(result.API_URL.replace('localhost', '127.0.0.1')).origin, 'http://127.0.0.1:54321');
  assert(result.SERVICE_ROLE_KEY);
  const db = createClient('http://127.0.0.1:54321', result.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const deadline = Date.now() + 30_000;
  let resultFromDatabase;
  do {
    resultFromDatabase = await db.from('demo_data_batches').select('id,manifest')
      .eq('batch_key', batch).eq('environment', 'local').eq('status', 'active').single();
    if (resultFromDatabase.error?.code !== 'PGRST002' || Date.now() >= deadline) break;
    await setTimeout(500);
  } while (true);
  assert.ifError(resultFromDatabase.error);
  const fixture = resultFromDatabase.data;
  assert.equal(fixture.manifest.generator, 'midhealth-integration-v1');
  return { db, fixture };
}

async function session(auth, account) {
  const identity = await auth.getUser(account.firebase_uid).catch(error => {
    if (error.code === 'auth/user-not-found') return null;
    throw error;
  });
  if (!identity || identity.disabled || identity.email?.toLowerCase() !== account.email.toLowerCase()) return null;
  const customToken = await auth.createCustomToken(identity.uid);
  const result = await fetch(`${emulator}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${emulatorKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: customToken, returnSecureToken: true }),
    signal: AbortSignal.timeout(10000),
  });
  if (!result.ok) return null;
  const body = await result.json();
  assert(typeof body.idToken === 'string');
  const lookup = await fetch(`${emulator}/identitytoolkit.googleapis.com/v1/accounts:lookup?key=${emulatorKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: body.idToken }),
    signal: AbortSignal.timeout(10000),
  });
  assert(lookup.ok, 'Firebase emulator token lookup failed');
  const user = (await lookup.json()).users?.[0];
  assert(user?.localId === account.firebase_uid && user.email?.toLowerCase() === account.email.toLowerCase(),
    'Firebase emulator returned a different identity');
  return { token: body.idToken, customToken };
}

async function apiCall(endpoint, token, expected = 200) {
  const response = await fetch(new URL(endpoint, api), {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(30000),
  });
  assert.equal(response.status, expected, endpoint);
  return (await response.json()).data;
}

const workspaces = {
  admin: ['/admin', '.admin-primary-nav'],
  staff: ['/nhan-vien', '.staff-sidebar-nav'],
  head: ['/danh-cho-bac-si', '.doctor-primary-nav'],
  doctor: ['/danh-cho-bac-si', '.doctor-primary-nav'],
  patient: ['/phieu-kham-dien-tu', '.account-sidebar'],
};

async function signInBrowser(page, customToken) {
  await page.evaluate(async token => {
    // Use the SDK module from the running Vite app so both share its Auth instance.
    const entry = '/src/lib/firebase.js';
    const served = await (await fetch(entry)).text();
    const sdkPath = served.match(/["'](\/[^"']+\/firebase_auth\.js\?[^"']+)["']/)?.[1];
    if (!sdkPath || !served.includes('http://127.0.0.1:9099')) throw new Error('Expected the Vite Firebase emulator configuration');
    const [{ firebaseAuth }, { signInWithCustomToken }] = await Promise.all([import(entry), import(sdkPath)]);
    await signInWithCustomToken(firebaseAuth, token);
  }, customToken);
}

async function workspaceContext(browser) {
  const context = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', viewport: { width: 1440, height: 900 } });
  const allowed = new Set([web, api, emulator]);
  await context.route('**/*', request => allowed.has(new URL(request.request().url()).origin)
    ? request.continue() : request.abort());
  return context;
}

async function browserWorkspace(browser, role, customToken) {
  const [route, menu] = workspaces[role];
  const context = await workspaceContext(browser);
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(25000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(web + route);
    await signInBrowser(page, customToken);
    const nav = page.locator(menu);
    if (role === 'head') await expect(nav.getByRole('button', { name: 'Tổng quan khoa' })).toBeVisible();
    await expect(nav).toBeVisible();
    const labels = [];
    const buttons = nav.getByRole('button').filter({ hasNotText: /^Đăng xuất$/ });
    for (let index = 0, count = await buttons.count(); index < count; index++) {
      const button = buttons.nth(index);
      const label = (await button.innerText()).split('\n')[0].trim();
      await button.click();
      await expect(button).toHaveAttribute('aria-current', 'page');
      await expect(page.getByRole('heading').first()).toBeVisible();
      labels.push(label);
    }
    assert(labels.length >= 4, 'Expected the role navigation to contain its normal workspace entries');
    assert.deepEqual(errors, []);
    return labels;
  } finally {
    await context.close();
  }
}

async function openPatientWorkspace(auth, db, fixture, accounts, email) {
  const account = accounts.find(user => user.email === email && user.role === 'patient' && user.demo_data_batch_id);
  assert(account, 'An active synthetic patient account is required');
  const profile = await databaseResult(db.from('patient_profiles').select('id').eq('app_user_id', account.id).single());
  const { count, error } = await db.from('appointments').select('id', { count: 'exact', head: true })
    .eq('owner_profile_id', profile.id).eq('demo_data_batch_id', fixture.id);
  assert.ifError(error);
  assert(count > 0, 'The patient must have appointments in this fixture batch');
  const login = await session(auth, account);
  assert(login, 'No matching local Firebase identity');

  const browser = await chromium.launch({ headless: false });
  try {
    const context = await workspaceContext(browser);
    const page = await context.newPage();
    const closed = new Promise(resolve => page.once('close', resolve));
    await page.goto(web + workspaces.patient[0]);
    await signInBrowser(page, login.customToken);
    await expect(page.locator(workspaces.patient[1])).toBeVisible({ timeout: 25000 });
    console.log(`Đã mở hồ sơ kiểm thử local của ${account.email}. Đóng tab để kết thúc phiên.`);
    await closed;
  } catch (error) {
    throw new Error(String(error.message).replaceAll(login.customToken, '[redacted]').replaceAll(login.token, '[redacted]'));
  } finally {
    await browser.close();
  }
}

async function roleChecks(role, actor, db, fixture) {
  const { token, account } = actor;
  const { from, to } = fixture.manifest;
  const dates = new URLSearchParams({ from, to, dataSource: 'synthetic' });
  if (role === 'admin' || role === 'head') {
    const specialty = role === 'head' ? actor.doctor.specialty_id : null;
    const periods = [[from,to], [from,from], [from, new Date(Date.parse(from) + 6*86400000).toISOString().slice(0,10)],
      [from, new Date(Date.UTC(Number(from.slice(0,4)), Number(from.slice(5,7)), 0)).toISOString().slice(0,10)]];
    for (const [start,end] of periods) {
      const query = new URLSearchParams({ from: start, to: end, dataSource: 'synthetic' });
      const data = await apiCall(`/api/reports/clinic?${query}`, token);
      const expected = await databaseResult(db.rpc('clinic_activity_report', {
        from_date_value: start, to_date_value: end, specialty_id_value: specialty, doctor_id_value: null, data_source_value: 'synthetic',
      }));
      assert.equal(data.appointments, expected.appointments);
      assert.equal(data.completed, expected.completed);
      assert.deepEqual(data.appointmentStatuses, expected.appointmentStatuses);
      if (role === 'admin') assert.equal(data.revenue, expected.revenue);
      else assert(!Object.hasOwn(data, 'revenue'));
    }
    if (role === 'head') {
      const other = (await databaseResult(db.from('clinic_specialties').select('id').neq('id', specialty).limit(1).single())).id;
      await apiCall(`/api/reports/clinic?${dates}&specialtyId=${other}`, token, 403);
      const directory = await apiCall('/api/doctor/department/directory', token);
      const localDoctors = await databaseResult(db.from('doctors').select('id').eq('specialty_id', specialty).eq('clinic_owned', true));
      assert(directory.doctors?.length > 0);
      assert(directory.doctors.every(doctor => localDoctors.some(local => local.id === doctor.id)));
    }
    return ['Báo cáo ngày, tuần, tháng và toàn kỳ khớp SQL', ...(role === 'head' ? ['Roster trong khoa', 'Từ chối báo cáo khoa khác'] : [])];
  }
  if (role === 'doctor') {
    const other = await databaseResult(db.from('doctors').select('id').neq('id', account.doctor_id).eq('is_active', true).limit(1).single());
    await apiCall(`/api/doctor/workspace?date=${from}`, token);
    await apiCall(`/api/doctor/workspace?date=${from}&doctorId=${other.id}`, token, 403);
    await apiCall('/api/doctor/patient-records', token);
    return ['Lịch và hồ sơ bệnh nhân được phân công', 'Từ chối truy vấn lịch bác sĩ khác'];
  }
  if (role === 'staff') {
    await apiCall(`/api/staff/appointments?date=${from}`, token);
    await apiCall(`/api/reports/clinic?${dates}`, token, 403);
    return ['Lịch hẹn lễ tân', 'Từ chối báo cáo quản trị'];
  }
  const { id: owner } = await databaseResult(db.from('patient_profiles').select('id').eq('app_user_id', account.id).single());
  const owned = await databaseResult(db.from('appointments').select('id').eq('owner_profile_id', owner).eq('demo_data_batch_id', fixture.id));
  const others = await databaseResult(db.from('appointments').select('id').neq('owner_profile_id', owner).eq('demo_data_batch_id', fixture.id).limit(10));
  const appointments = await apiCall('/api/appointments', token);
  const ids = new Set(appointments.map(appointment => appointment.id));
  assert(owned.some(appointment => ids.has(appointment.id)), 'Patient should see appointments from the seeded batch');
  assert(others.every(appointment => !ids.has(appointment.id)), 'Patient must not see other owners’ records');
  await apiCall('/api/patient/profiles', token);
  await apiCall('/api/doctor/patient-records', token, 403);
  return ['Lịch hẹn và hồ sơ của chính tài khoản', 'Từ chối hồ sơ dành cho bác sĩ'];
}

async function checkClinicianAccounts(auth, accounts, doctors, peers, db, fixture) {
  const results = [];
  for (const account of accounts.filter(user => ['doctor', 'head'].includes(user.role))) {
    const doctor = doctors.find(clinician => clinician.id === account.doctor_id && clinician.is_active);
    const row = { email: account.email, role: account.role };
    try {
      assert(doctor, 'The clinician needs an active doctor profile');
      const login = peers[account.role]?.account.id === account.id ? peers[account.role] : await session(auth, account);
      assert(login, 'No matching local Firebase identity');
      if (account.role === 'head') {
        const scope = await apiCall('/api/doctor/department/directory', login.token);
        const permitted = new Set(doctors.filter(member => member.specialty_id === doctor.specialty_id).map(member => member.id));
        assert(scope.doctors.some(member => member.id === doctor.id));
        assert(scope.doctors.every(member => permitted.has(member.id)));
      } else {
        const workspace = await apiCall(`/api/doctor/workspace?date=${fixture.manifest.from}`, login.token);
        assert.equal(workspace.doctor.id, doctor.id);
      }
      const { count, error } = await db.from('appointments').select('id', { count: 'exact', head: true })
        .eq('demo_data_batch_id', fixture.id).eq('doctor_id', doctor.id);
      assert.ifError(error);
      assert(count > 0, 'Expected appointments assigned to the clinician in this batch');
      row.appointments = count;
    } catch (error) {
      row.error = error.message;
    }
    results.push(row);
  }
  return results;
}

async function main() {
  assert.match(batch, /^integration-[a-z0-9-]{1,48}$/);
  assert((await fetch(api + '/api/health')).ok);
  const { db, fixture } = await localFixtures();
  const accounts = await databaseResult(db.from('app_users').select('id,role,email,firebase_uid,doctor_id,demo_data_batch_id').eq('status', 'active').order('email'));
  const clinicians = await databaseResult(db.from('doctors').select('id,specialty_id,is_active').eq('clinic_owned', true));
  const peers = {};
  let clinicianAccounts;
  process.env.FIREBASE_AUTH_EMULATOR_HOST = new URL(emulator).host;
  const authApp = initializeApp({ projectId: 'demo-midhealth' }, 'integration-fixture-workspaces');
  try {
    const auth = getAuth(authApp);
    if (options['open-patient']) {
      await openPatientWorkspace(auth, db, fixture, accounts, options['open-patient']);
      return;
    }
    for (const role of Object.keys(workspaces)) {
      const eligible = accounts.filter(account => account.role === role && (role !== 'patient' || account.demo_data_batch_id));
      for (const account of eligible) {
        if (role === 'patient') {
          const profile = await databaseResult(db.from('patient_profiles').select('id').eq('app_user_id', account.id).maybeSingle());
          if (!profile || !(await databaseResult(db.from('appointments').select('id').eq('owner_profile_id', profile.id)
            .eq('demo_data_batch_id', fixture.id).limit(1))).length) continue;
        }
        const tokens = await session(auth, account);
        if (!tokens) continue;
        peers[role] = { account, ...tokens, doctor: clinicians.find(doctor => doctor.id === account.doctor_id) };
        break;
      }
    }
    clinicianAccounts = await checkClinicianAccounts(auth, accounts, clinicians, peers, db, fixture);
  } finally {
    await deleteApp(authApp);
  }
  const results = [];
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await context.route('**/*', request => new URL(request.request().url()).hostname === '127.0.0.1' ? request.continue() : request.abort());
      await page.goto(web);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await apiCall('/api/appointments', null, 401);
      results.push({ role: 'guest', navigation: ['Trang chủ'], api: ['Yêu cầu đăng nhập khi xem lịch hẹn'] });
    } finally {
      await context.close();
    }
    for (const role of Object.keys(workspaces)) {
      const actor = peers[role];
      if (!actor) {
        results.push({ role, apiError: 'No active Firebase emulator identity matches the existing local account.' });
        continue;
      }
      const row = { role, email: actor.account.email };
      const safeError = error => String(error.message).replaceAll(actor.customToken, '[redacted]').replaceAll(actor.token, '[redacted]');
      try { row.api = await roleChecks(role, actor, db, fixture); }
      catch (error) { row.apiError = safeError(error); }
      try { row.navigation = await browserWorkspace(browser, role, actor.customToken); }
      catch (error) { row.browserError = safeError(error); }
      results.push(row);
    }
  } finally {
    await browser.close();
  }
  const filename = path.join(out, `${batch}-workspaces.json`);
  await fs.writeFile(filename, JSON.stringify({ batch, results, clinicianAccounts }, null, 2) + '\n');
  console.log(JSON.stringify({ results, clinicianAccounts, report: path.relative(root, filename) }, null, 2));
  if (results.some(row => row.apiError || row.browserError) || clinicianAccounts.some(row => row.error)) process.exitCode = 1;
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
