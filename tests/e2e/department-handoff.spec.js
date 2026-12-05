const { test, expect } = require('@playwright/test');
const { useTestClientIp } = require('./test_client_ip.js');

const accounts = JSON.parse(process.env.MIDHEALTH_E2E_ACCOUNTS_JSON || '{}');
const apiBase = process.env.MIDHEALTH_E2E_API_URL;

async function loginAndGetToken(page, account) {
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
  return { Authorization: `Bearer ${token}` };
}

test('workspace bác sĩ và trưởng khoa chỉ hiện 5 mục chính, bàn giao cũ không còn là module độc lập @p1 @role @handoff @authorization', async ({ browser }) => {
  test.setTimeout(90_000);
  const cases = [
    { account: accounts.doctor, items: ['Tổng quan', 'Lịch làm việc', 'Lịch hẹn', 'Khám bệnh', 'Hồ sơ bệnh nhân'], fallback: 'Lịch hẹn' },
    { account: accounts.head, items: ['Tổng quan khoa', 'Bác sĩ trong khoa', 'Lịch làm việc', 'Lịch hẹn của khoa', 'Báo cáo chuyên khoa'], fallback: 'Lịch hẹn của khoa' },
  ];
  for (const roleCase of cases) {
    expect(roleCase.account, 'doctor and head E2E accounts must be provisioned').toBeTruthy();
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      const headers = await loginAndGetToken(page, roleCase.account);
      const nav = page.locator('.doctor-primary-nav');
      await expect(nav.getByRole('button')).toHaveCount(5);
      await expect(nav.getByRole('button')).toHaveText(roleCase.items);
      const workspaceResponse = await page.request.get(`${apiBase}/api/doctor/workspace`, { headers });
      expect(workspaceResponse.status()).toBe(200);
      const workspace = (await workspaceResponse.json()).data;
      const outOfScopeFilter = await page.request.get(
        `${apiBase}/api/doctor/workspace?doctorId=00000000-0000-0000-0000-000000000001`, { headers },
      );
      expect(outOfScopeFilter.status()).toBe(403);
      if (roleCase.items[0] === 'Tổng quan khoa') {
        const doctorsResponse = await page.request.get(`${apiBase}/api/doctor/department-doctors`, { headers });
        expect(doctorsResponse.status()).toBe(200);
        const doctors = (await doctorsResponse.json()).data.doctors;
        for (const member of doctors) {
          expect(member.activity).toEqual(expect.objectContaining({
            appointmentsToday: expect.any(Number),
            checkedInToday: expect.any(Number),
            completedToday: expect.any(Number),
          }));
          expect(member).not.toHaveProperty('patient_phone');
          expect(member).not.toHaveProperty('patient_medical_profiles');
        }
        for (const appointment of workspace.appointments) {
          const assigned = appointment.doctor_id === workspace.doctor.id
            || (appointment.clinical_encounters || []).some(encounter => encounter.doctor_id === workspace.doctor.id);
          if (assigned) continue;
          expect(appointment).toMatchObject({
            patient_phone: null,
            patient_medical_profile_id: null,
            patient_medical_profiles: null,
            appointment_clinical_notes: null,
            prescription_items: [],
            previousClinicalVisits: [],
          });
          expect(appointment.clinical_encounters).toEqual([]);
        }
      }
      const catalogWrite = await page.request.post(`${apiBase}/api/doctor/clinical-catalog`, {
        headers,
        data: { name: 'E2E write must be denied', activeIngredient: 'None' },
      });
      expect(catalogWrite.status()).toBe(403);

      for (const method of ['get', 'post', 'patch']) {
        const response = await page.request[method](`${apiBase}/api/doctor/department/tasks`, {
          headers,
          ...(method === 'get' ? {} : { data: { title: 'Legacy workflow must remain read only' } }),
        });
        expect(response.status()).toBe(410);
      }

      await page.goto('/danh-cho-bac-si/ban-giao-cong-viec');
      await expect(page.locator('.doctor-handoff-form')).toHaveCount(0);
      await expect(page.locator('.doctor-handoff-board')).toHaveCount(0);
      await expect(nav.getByRole('button', { name: roleCase.fallback })).toHaveAttribute('aria-current', 'page', { timeout: 20_000 });
    } finally {
      await context.close();
    }
  }
});
