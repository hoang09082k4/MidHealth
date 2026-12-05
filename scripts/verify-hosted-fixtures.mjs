import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { applicationDefault, cert, deleteApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { chromium, expect } from '@playwright/test';
import { config } from '../backend/src/config.js';

const website = 'http://midhealth.clinic';
const project = 'midhealth-1c1b9';
const batchKey = process.argv[2] || 'integration-hosted-2026-11-to-2027-01';
const databaseHost = 'rjlllkjcnjipzcvdsqpr.supabase.co';

async function data(query) {
  const result = await query;
  assert.ifError(result.error);
  return result.data;
}

async function request(route, token, expected = 200) {
  const response = await fetch(website + route, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  assert.equal(response.status, expected, route);
  return (await response.json()).data;
}

async function getPatientToken(auth, account) {
  assert.match(account.email, /@example\.com$/i);
  const user = await auth.getUser(account.firebase_uid);
  assert.equal(user.email?.toLowerCase(), account.email.toLowerCase());
  assert(!user.disabled);

  const customToken = await auth.createCustomToken(user.uid);
  const signIn = new URL('https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken');
  signIn.searchParams.set('key', config.firebaseApiKey);
  const response = await fetch(signIn, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: customToken, returnSecureToken: true }),
    signal: AbortSignal.timeout(15_000),
  });
  assert(response.ok, `Firebase sign-in failed (HTTP ${response.status})`);
  const payload = await response.json();
  assert(typeof payload.idToken === 'string', 'Firebase sign-in returned no ID token');
  return payload.idToken;
}

async function checkPatients(db, fixture) {
  const source = await data(db.from('demo_data_batches').select('id')
    .eq('batch_key', 'midhealth-main-patient-profiles-2026-12').eq('source', 'synthetic').eq('status', 'active').single());
  const accounts = await data(db.from('app_users').select('id,email,firebase_uid')
    .eq('demo_data_batch_id', source.id).eq('role', 'patient').eq('status', 'active').order('id'));
  assert.equal(accounts.length, 20);

  const credential = config.firebaseAdminCredentials ? cert({
    projectId: config.firebaseAdminCredentials.projectId || project,
    clientEmail: config.firebaseAdminCredentials.clientEmail,
    privateKey: config.firebaseAdminCredentials.privateKey,
  }) : applicationDefault();
  const app = initializeApp({ projectId: project, credential }, 'midhealth-hosted-fixture-verify');
  try {
    const samples = [];
    for (const account of accounts.slice(0, 2)) {
      const owner = await data(db.from('patient_profiles').select('id').eq('app_user_id', account.id).single());
      const owned = await data(db.from('appointments').select('id').eq('demo_data_batch_id', fixture.id).eq('owner_profile_id', owner.id));
      const other = await data(db.from('appointments').select('id').eq('demo_data_batch_id', fixture.id)
        .neq('owner_profile_id', owner.id).limit(20));
      assert(owned.length > 0);
      const token = await getPatientToken(getAuth(app), account);
      const appointments = await request('/api/appointments', token);
      const ids = new Set(appointments.map(item => item.id));
      assert(owned.every(item => ids.has(item.id)), 'The website should show all appointments of the fixture owner');
      assert(other.every(item => !ids.has(item.id)), 'The website must keep other owners’ appointments private');
      const displayed = appointments.filter(item => owned.some(row => row.id === item.id));
      assert.equal(displayed.filter(item => /\bdemo\b/i.test([item.reason, item.note, item.hospitalName].join(' '))).length, 0);
      await request('/api/patient/profiles', token);
      await request('/api/admin/appointments', token, 403);
      samples.push({ ownedAppointments: owned.length, otherOwnersHidden: true });
    }
    return samples;
  } finally {
    await deleteApp(app);
  }
}

async function checkPages() {
  const browser = await chromium.launch();
  const routes = ['/', '/dat-kham/bac-si', '/admin', '/nhan-vien', '/danh-cho-bac-si', '/phieu-kham-dien-tu'];
  try {
    const context = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' });
    await context.route('**/*', route => new URL(route.request().url()).origin === website ? route.continue() : route.abort());
    const page = await context.newPage();
    for (const route of routes) {
      const response = await page.goto(website + route);
      assert(response?.ok(), route);
      await expect(page.locator('body')).toBeVisible();
      await expect(page).toHaveTitle(/MidHealth/);
    }
    return routes;
  } finally {
    await browser.close();
  }
}

async function main() {
  assert.match(batchKey, /^integration-hosted-[a-z0-9-]+$/);
  assert.equal(new URL(config.supabaseUrl).hostname, databaseHost);
  assert.equal(config.firebaseProjectId, project);
  assert(!config.firebaseAuthEmulatorHost);
  const db = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, { auth: { persistSession: false } });
  const fixture = await data(db.from('demo_data_batches').select('id').eq('batch_key', batchKey)
    .eq('source', 'synthetic').eq('environment', 'demo').eq('status', 'active').single());
  const result = await fetch(website + '/api/health', { signal: AbortSignal.timeout(10_000) });
  assert(result.ok && (await result.json()).status === 'ok');
  const [catalog, pages, patients] = await Promise.all([request('/api/catalog'), checkPages(), checkPatients(db, fixture)]);
  assert.equal(catalog.doctors.length, 11);
  assert.equal(catalog.specialties.length, 7);
  const report = { website, batch: batchKey, doctors: catalog.doctors.length, specialties: catalog.specialties.length, pages, patients };
  await writeFile(new URL(`../artifacts/integration-fixtures/${batchKey}-website.json`, import.meta.url),
    JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
