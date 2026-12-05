const { test, expect } = require('@playwright/test');

const apiBase = process.env.MIDHEALTH_E2E_API_URL;
const clientIp = '203.0.113.250';

test('giới hạn request xác thực theo IP và trả 429 sau ngưỡng @p0 @security @authorization', async ({ request }) => {
  const headers = { 'x-forwarded-for': clientIp };
  for (let index = 0; index < 12; index += 1) {
    const response = await request.post(`${apiBase}/api/auth/login`, {
      headers,
      data: { portal: 'invalid' },
    });
    expect(response.status(), `request ${index + 1} should reach portal validation`).toBe(400);
  }
  const limited = await request.post(`${apiBase}/api/auth/login`, {
    headers,
    data: { portal: 'invalid' },
  });
  expect(limited.status()).toBe(429);
});
