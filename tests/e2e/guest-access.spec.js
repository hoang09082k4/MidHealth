const { test, expect } = require('@playwright/test');

const localOrigins = new Set(['127.0.0.1', 'localhost', '[::1]']);
const apiBase = process.env.MIDHEALTH_E2E_API_URL || 'http://127.0.0.1:4176';
const privateApiPaths = [
  '/api/appointments',
  '/api/patient/profiles',
  '/api/doctor/workspace',
  '/api/doctor/dashboard',
  '/api/doctor/worklist',
  '/api/doctor/notifications',
  '/api/staff/appointments',
  '/api/admin/dashboard',
  '/api/admin/schedule',
  '/api/admin/audit-events',
];

test.describe('Khách chưa đăng nhập', () => {
  test('trang đặt khám dùng thẻ tải chung trong khi chờ danh mục @p1 @ui', async ({ page }) => {
    let releaseCatalog;
    const catalogReady = new Promise(resolve => { releaseCatalog = resolve; });
    await page.route('**/api/catalog', async route => {
      await catalogReady;
      await route.continue();
    });

    try {
      await page.goto('/dat-kham/bac-si', { waitUntil: 'domcontentloaded' });
      const loading = page.getByRole('status').filter({ hasText: 'Đang tải dữ liệu phòng khám' });
      await expect(loading.locator('.mh-loading-brand')).toBeVisible();
      await expect(loading.locator('.mh-loading-progress')).toBeVisible();
    } finally {
      releaseCatalog();
    }
    await expect(page.getByRole('heading', { name: 'Đội ngũ bác sĩ', exact: true })).toBeVisible();
  });

  test('các API công khai trả dữ liệu, API riêng tư từ chối khách @smoke @p0 @security', async ({ request }) => {
    for (const path of ['/api/health', '/api/clinic', '/api/doctors', '/api/specialties', '/api/services', '/api/catalog', '/api/reference-data']) {
      const response = await request.get(`${apiBase}${path}`);
      expect(response.status(), path).toBe(200);
      expect(response.headers()['content-type'], path).toContain('application/json');
    }

    for (const path of privateApiPaths) {
      const response = await request.get(`${apiBase}${path}`);
      expect(response.status(), path).toBe(401);
      expect(response.headers()['cache-control'], path).toContain('no-store');
    }
  });

  test('các route chính mở được ở desktop và mobile, không gọi dịch vụ ngoài @smoke @p1 @ui', async ({ browser }) => {
    // This intentionally visits 16 routes at two viewport sizes; leave time for
    // navigation and context cleanup when the full suite runs in parallel.
    test.setTimeout(60_000);
    const routes = [
      '/', '/thong-tin/gioi-thieu', '/thong-tin/huong-dan-dat-kham',
      '/thong-tin/cau-hoi-thuong-gap', '/thong-tin/lien-he',
      '/dat-kham', '/dat-kham/chuyen-khoa', '/dat-kham/bac-si',
      '/dang-nhap', '/dang-ky', '/admin', '/nhan-vien',
      '/danh-cho-bac-si', '/phieu-kham-dien-tu', '/tai-khoan/lich-kham',
      '/route-khong-ton-tai',
    ];
    const externalRequests = [];
    const runtimeErrors = [];

    for (const viewport of [{ width: 390, height: 844 }, { width: 1366, height: 768 }]) {
      const context = await browser.newContext({ viewport, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' });
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (['http:', 'https:'].includes(url.protocol) && !localOrigins.has(url.hostname)) {
          externalRequests.push(url.origin);
          return route.abort();
        }
        return route.continue();
      });
      const page = await context.newPage();
      page.on('pageerror', error => runtimeErrors.push(`${page.url()}: ${error.message}`));

      for (const path of routes) {
        const response = await page.goto(path, { waitUntil: 'domcontentloaded' });
        expect(response && response.status(), `${viewport.width}px ${path}`).toBe(200);
        await expect(page.locator('#root')).toBeVisible();
        await expect.poll(() => page.locator('#root').innerText()).toMatch(/\S{2,}/);
        const dimensions = await page.evaluate(() => ({
          width: document.documentElement.clientWidth,
          scrollWidth: document.documentElement.scrollWidth,
        }));
        expect(dimensions.scrollWidth, `${viewport.width}px ${path} overflows`).toBeLessThanOrEqual(dimensions.width + 2);
      }

      await context.close();
    }

    expect(externalRequests).toEqual([]);
    expect(runtimeErrors).toEqual([]);
  });

  test('cổng vai trò và trang tài khoản yêu cầu đăng nhập @smoke @p0 @authorization @role', async ({ page }) => {
    for (const path of ['/nhan-vien', '/danh-cho-bac-si', '/tai-khoan/lich-kham']) {
      await page.goto(path);
      await expect(page.getByRole('textbox', { name: 'Email' })).toBeVisible({ timeout: 10_000 });
      await expect(page.getByRole('textbox', { name: 'Mật khẩu' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Đăng nhập' }).first()).toBeVisible();
    }

    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: 'Đăng nhập quản trị', exact: true })).toBeVisible();
    await expect(page.getByLabel('Tên đăng nhập hoặc email')).toBeVisible();
    await expect(page.getByLabel('Mật khẩu', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Đăng nhập', exact: true })).toBeVisible();
  });
});
