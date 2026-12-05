const { defineConfig } = require('@playwright/test');
const path = require('node:path');

const apiPort = Number(process.env.MIDHEALTH_E2E_API_PORT || 4176);
const webPort = Number(process.env.MIDHEALTH_E2E_WEB_PORT || 4177);
const apiUrl = `http://127.0.0.1:${apiPort}`;
const webUrl = `http://127.0.0.1:${webPort}`;
const artifactRoot = process.env.MIDHEALTH_E2E_ARTIFACT_DIR || path.resolve(__dirname, '../../artifacts/e2e-manual');

module.exports = defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.js',
  outputDir: path.join(artifactRoot, 'results'),
  fullyParallel: true,
  // Keep the default deterministic; callers may explicitly override it for other suites.
  workers: process.env.MIDHEALTH_E2E_WORKERS ? Number(process.env.MIDHEALTH_E2E_WORKERS) : 1,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 7_000 },
  reporter: [
    ['list'],
    ['html', { outputFolder: path.join(artifactRoot, 'report'), open: 'never' }],
    ['json', { outputFile: path.join(artifactRoot, 'results.json') }],
  ],
  use: {
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
    baseURL: webUrl,
    browserName: 'chromium',
    headless: true,
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
    viewport: { width: 1366, height: 768 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'off',
  },
  webServer: [
    {
      command: `node backend/scripts/e2e-server.js`,
      cwd: '../../',
      url: `${apiUrl}/api/health`,
      reuseExistingServer: false,
      timeout: 20_000,
      env: {
        NODE_ENV: 'test',
        TRUST_PROXY: 'true',
        PORT: String(apiPort),
        FRONTEND_URL: webUrl,
        ALLOWED_ORIGINS: webUrl,
        FIREBASE_API_KEY: 'midhealth-e2e-unused-key',
        FIREBASE_PROJECT_ID: 'demo-midhealth',
        FIREBASE_AUTH_EMULATOR_HOST: process.env.MIDHEALTH_E2E_FIREBASE_AUTH_EMULATOR_HOST || '',
        SUPABASE_URL: process.env.MIDHEALTH_E2E_SUPABASE_URL || '',
        SUPABASE_SERVICE_ROLE_KEY: process.env.MIDHEALTH_E2E_SUPABASE_SERVICE_ROLE_KEY || '',
        JWT_SECRET: process.env.MIDHEALTH_E2E_JWT_SECRET || '',
        GMAIL_USER: '',
        GMAIL_APP_PASSWORD: '',
        SMTP_HOST: process.env.MIDHEALTH_E2E_SMTP_HOST || '',
        SMTP_PORT: process.env.MIDHEALTH_E2E_SMTP_PORT || '1025',
        SMTP_SECURE: 'false',
        SMTP_USER: '',
        SMTP_PASSWORD: '',
        SMTP_FROM: 'no-reply@midhealth.test',
        PAYPAL_CLIENT_ID: '',
        PAYPAL_CLIENT_SECRET: '',
        PAYPAL_WEBHOOK_ID: '',
        GEMINI_API_KEY: '',
      },
    },
    {
      command: `npm run dev --prefix frontend -- --host 127.0.0.1 --port ${webPort} --strictPort --mode e2e`,
      cwd: '../../',
      url: webUrl,
      reuseExistingServer: false,
      timeout: 30_000,
      env: {
        NODE_ENV: 'test',
        VITE_API_BASE_URL: apiUrl,
        VITE_FIREBASE_API_KEY: 'midhealth-e2e-unused-key',
        VITE_FIREBASE_PROJECT_ID: 'demo-midhealth',
        VITE_FIREBASE_AUTH_DOMAIN: '127.0.0.1',
        VITE_FIREBASE_APP_ID: '1:123456789:web:midhealth-e2e',
        VITE_FIREBASE_AUTH_EMULATOR_HOST: process.env.MIDHEALTH_E2E_VITE_FIREBASE_AUTH_EMULATOR_HOST || '',
      },
    },
  ],
});
