import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const batchKey = process.argv[2];
assert.match(batchKey || '', /^[a-z0-9][a-z0-9-]{0,62}$/);
const artifacts = new URL('../artifacts/', import.meta.url);
const origin = 'http://127.0.0.1:5178';
const load = async name => JSON.parse(await fs.readFile(new URL(name, artifacts), 'utf8'));
const roles = await load('local-workflow-credentials.json');
const credentials = await load(`demo-data/${batchKey}.credentials.json`);
const patientEmail = Object.keys(credentials.accounts).sort()[0];
const proof = new URL(`demo-data/${batchKey}-browser/`, artifacts);
await fs.mkdir(proof, { recursive: true });

const workspaces = [
  { role: 'admin', email: 'admin@demo.midhealth.local', path: '/admin', menu: '.admin-primary-nav',
    labels: ['Tổng quan','Lịch hẹn','Lịch làm việc','Bác sĩ & chuyên khoa','Tài khoản','Báo cáo','Nhật ký hoạt động','Thông tin phòng khám'] },
  { role: 'staff', email: 'staff@demo.midhealth.local', path: '/nhan-vien', menu: '.staff-sidebar-nav',
    labels: ['Tổng quan','Lịch hẹn','Tiếp nhận bệnh nhân','Hồ sơ bệnh nhân','Thu phí'] },
  { role: 'doctor', email: 'doctor@demo.midhealth.local', path: '/danh-cho-bac-si', menu: '.doctor-primary-nav',
    labels: ['Tổng quan','Lịch làm việc','Lịch hẹn','Khám bệnh','Hồ sơ bệnh nhân'] },
  { role: 'patient', email: patientEmail, path: '/phieu-kham-dien-tu' },
];

const browser = await chromium.launch();
const results = [];
try {
  for (const workspace of workspaces) {
    const context = await browser.newContext({ locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh', viewport: { width: 1440, height: 920 } });
    try {
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        return ['127.0.0.1','localhost'].includes(url.hostname) ? route.continue() : route.abort();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(15_000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + workspace.path);
      const form = workspace.role === 'admin' ? page.locator('.admin-login-form') : page.locator('form').filter({ has: page.getByLabel('Mật khẩu', { exact: true }) }).first();
      if (workspace.role === 'admin') {
        await form.locator('input[type=text]').fill(workspace.email);
      } else {
        await form.getByRole('textbox', { name: 'Email' }).fill(workspace.email);
      }
      const password = workspace.role === 'patient' ? credentials.accounts[patientEmail].password : roles.password;
      await form.locator('input[type=password]').fill(password);
      await form.locator('button[type=submit]').click();
      if (workspace.menu) {
        const nav = page.locator(workspace.menu);
        await nav.waitFor();
        const mounted = [];
        for (const label of workspace.labels) {
          const button = nav.getByRole('button', { name: label, exact: false });
          await button.click();
          await page.waitForFunction(({ menu, currentLabel }) =>
            [...document.querySelectorAll(`${menu} button`)].some(item =>
              item.textContent.includes(currentLabel) && item.getAttribute('aria-current') === 'page'),
          { menu: workspace.menu, currentLabel: label });
          await page.getByRole('heading').first().waitFor();
          mounted.push(label);
        }
        assert.deepEqual(mounted, workspace.labels);
        results.push({ role: workspace.role, navigation: mounted, verifiedInBrowser: true });
      } else {
        await form.waitFor({ state: 'hidden' });
        await page.goto(origin + workspace.path);
        await page.locator('.account-sidebar').getByRole('button', { name: 'Lịch khám', exact: true }).click();
        await page.getByText('Tái khám liên kết hồ sơ', { exact: true }).first().waitFor();
        await page.locator('.appointment-list-item').filter({ hasText: 'Đã khám' }).first().click();
        await page.screenshot({ path: fileURLToPath(new URL('patient-result.png', proof)), fullPage: true, animations: 'disabled' });
        await page.getByText('Kết quả khám chuyên khoa', { exact: true }).first().waitFor();
        await page.getByText('Đơn thuốc', { exact: true }).first().waitFor();
        results.push({ role: workspace.role, navigation: ['Phiếu khám điện tử', 'Lịch khám', 'Kết quả khám chuyên khoa', 'Đơn thuốc'], verifiedInBrowser: true });
      }
      assert.deepEqual(errors, []);
      await page.screenshot({ path: fileURLToPath(new URL(`${workspace.role}.png`, proof)), animations: 'disabled' });
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
console.log(JSON.stringify(results, null, 2));
