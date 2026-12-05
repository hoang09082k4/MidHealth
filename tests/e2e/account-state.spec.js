const { test, expect } = require('@playwright/test');
const { createClient } = require('@supabase/supabase-js');
const { randomUUID } = require('node:crypto');
const { useTestClientIp } = require('./test_client_ip.js');

const accounts = JSON.parse(process.env.MIDHEALTH_E2E_ACCOUNTS_JSON || '{}');
const apiBase = process.env.MIDHEALTH_E2E_API_URL;

async function createPatientLoginFixture() {
  const email = `e2e-login-${randomUUID()}@midhealth.test`;
  const password = `E2e!${randomUUID()}`;
  const emulator = process.env.MIDHEALTH_E2E_FIREBASE_URL;
  const signUp = await fetch(`${emulator}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${process.env.FIREBASE_API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  expect(signUp.ok, 'patient account must be created in the local emulator').toBe(true);
  const { localId } = await signUp.json();
  const database = createClient(
    process.env.MIDHEALTH_E2E_SUPABASE_URL,
    process.env.MIDHEALTH_E2E_SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const fullName = 'Bệnh nhân E2E đăng nhập';
  const appUser = await database.from('app_users').insert({
    firebase_uid: localId, email, full_name: fullName, role: 'patient',
    status: 'active', email_verified: true, auth_provider: 'password',
  }).select('id').single();
  expect(appUser.error).toBeNull();
  const { error } = await database.from('patient_profiles').insert({
    firebase_uid: localId,
    app_user_id: appUser.data.id,
    email,
    full_name: fullName,
    phone: '0900000199',
    date_of_birth: '1990-01-01',
    gender: 'other',
  });
  expect(error).toBeNull();
  return { email, password };
}

for (const remember of [false, true]) {
  test(`đăng nhập bệnh nhân ${remember ? 'duy trì trên trình duyệt' : 'chỉ duy trì trong tab'} @p1 @ui`, async ({ page, context }) => {
    test.setTimeout(60_000);
    const account = await createPatientLoginFixture();
    await useTestClientIp(page);
    await page.goto('/dang-nhap');

    const form = page.locator('.auth-form');
    await form.getByLabel('Email', { exact: true }).fill(account.email);
    const password = form.getByLabel('Mật khẩu', { exact: true });
    const submit = form.getByRole('button', { name: 'Đăng nhập', exact: true });
    if (!remember) {
      await form.getByRole('button', { name: 'Quên mật khẩu?', exact: true }).click();
      await expect(form.getByRole('status')).toContainText('Đã gửi email đặt lại mật khẩu');
      await password.fill('Mat-khau-khong-dung');
      await submit.click();
      await expect(form.getByRole('status')).toContainText('Email hoặc mật khẩu không đúng');
    }
    await password.fill(account.password);
    await expect(password).toHaveAttribute('type', 'password');
    await form.getByRole('button', { name: 'Hiện mật khẩu', exact: true }).click();
    await expect(password).toHaveAttribute('type', 'text');
    await form.getByRole('button', { name: 'Ẩn mật khẩu', exact: true }).click();
    await expect(password).toHaveAttribute('type', 'password');
    await form.getByRole('checkbox', { name: 'Ghi nhớ đăng nhập' }).setChecked(remember);
    await submit.click();
    await page.locator('.account-avatar-button').click();
    await page.getByRole('menuitem', { name: 'Lịch khám', exact: true }).click();
    await expect(page).toHaveURL(/\/tai-khoan\/lich-kham$/);
    await expect(page.locator('.account-sidebar')).toBeVisible();

    await page.reload();
    await expect(page.locator('.account-sidebar')).toBeVisible();

    const newTab = await context.newPage();
    try {
      await newTab.goto('/tai-khoan/lich-kham');
      if (remember) await expect(newTab.locator('.account-sidebar')).toBeVisible();
      else await expect(newTab.locator('.auth-form').getByLabel('Email', { exact: true })).toBeVisible();
    } finally {
      await newTab.close();
    }
  });
}

test('tài khoản bị khóa giữa phiên mất quyền ở request kế tiếp @p0 @security @authorization', async ({ page }) => {
  test.setTimeout(90_000);
  const account = accounts.disabledDoctor;
  expect(account, 'isolated disabled-session doctor fixture must exist').toBeTruthy();
  let token = '';
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/doctor/workspace') {
      token = String(request.headers().authorization || '').replace(/^Bearer\s+/i, '');
    }
  });

  await page.goto('/danh-cho-bac-si');
  await page.getByRole('textbox', { name: 'Email' }).fill(account.email);
  await page.getByRole('textbox', { name: 'Mật khẩu' }).fill(account.password);
  await useTestClientIp(page);
  await page.locator('form').getByRole('button', { name: /Đăng nhập/ }).click();
  await expect(page.getByRole('heading', { name: /Xin chào|Tổng quan/ })).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => token).not.toBe('');

  const database = createClient(
    process.env.MIDHEALTH_E2E_SUPABASE_URL,
    process.env.MIDHEALTH_E2E_SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  try {
    const disabled = await database.from('app_users').update({ status: 'disabled' })
      .eq('firebase_uid', account.uid).select('status').single();
    expect(disabled.error).toBeNull();
    expect(disabled.data.status).toBe('disabled');

    const staleSession = await page.request.get(`${apiBase}/api/doctor/workspace`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(staleSession.status()).toBe(403);
  } finally {
    // Keep this shared doctor fixture active for later E2E workflows.
    const restored = await database.from('app_users').update({ status: 'active' }).eq('firebase_uid', account.uid);
    expect(restored.error).toBeNull();
  }
});
