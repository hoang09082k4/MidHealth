import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import net from 'node:net';

process.env.NODE_ENV = 'test';
for (const key of Object.keys(process.env)) {
  if (/SUPABASE|FIREBASE|GMAIL|PAYPAL|GEMINI/.test(key)) delete process.env[key];
}

const routes = [
  '/',
  '/thong-tin/gioi-thieu',
  '/thong-tin/huong-dan-dat-kham',
  '/thong-tin/cau-hoi-thuong-gap',
  '/thong-tin/lien-he',
  '/dat-kham',
  '/dat-kham/chuyen-khoa',
  '/dat-kham/bac-si',
  '/dang-nhap',
  '/dang-ky',
  '/admin',
  '/nhan-vien',
  '/nhan-vien/lich-hen',
  '/nhan-vien/tiep-nhan',
  '/nhan-vien/benh-nhan',
  '/nhan-vien/thanh-toan',
  '/danh-cho-bac-si',
  '/danh-cho-bac-si/tong-quan',
  '/danh-cho-bac-si/lich-lam-viec',
  '/danh-cho-bac-si/lich-hen',
  '/danh-cho-bac-si/kham-benh',
  '/danh-cho-bac-si/ho-so-benh-nhan',
  '/danh-cho-bac-si/bac-si-trong-khoa',
  '/danh-cho-bac-si/bao-cao',
  '/danh-cho-bac-si/thong-bao',
  '/danh-cho-bac-si/ho-so',
  '/danh-cho-bac-si/de-xuat-lich',
  '/danh-cho-bac-si/nghi-phep',
  '/danh-cho-bac-si/hoi-chan',
  '/danh-cho-bac-si/ra-soat-ho-so',
  '/danh-cho-bac-si/don-thuoc',
  '/danh-cho-bac-si/thu-vien-thuoc',
  '/danh-cho-bac-si/ban-giao-cong-viec',
  '/danh-cho-bac-si/dich-vu',
  '/danh-cho-bac-si/thuoc-vat-tu',
  '/danh-cho-bac-si/dieu-phoi',
  '/phieu-kham-dien-tu',
  '/tai-khoan/lich-kham',
  '/route-khong-ton-tai',
];
const viewports = [
  { width: 1920, height: 1080, mobile: false },
  { width: 1440, height: 900, mobile: false },
  { width: 1366, height: 768, mobile: false },
  { width: 1280, height: 720, mobile: false },
  { width: 1024, height: 768, mobile: false },
  { width: 768, height: 1024, mobile: false },
  { width: 390, height: 844, mobile: true },
];

function freePort() {
  return new Promise((resolvePort, reject) => {
    const listener = net.createServer();
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const { port } = listener.address();
      listener.close(error => error ? reject(error) : resolvePort(port));
    });
  });
}

const edgePath = process.env.EDGE_PATH || [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find(path => existsSync(path));

if (!edgePath) throw new Error('Cần cài Microsoft Edge/Google Chrome hoặc đặt EDGE_PATH.');

const appPort = await freePort();
const debugPort = await freePort();
const profileDir = await mkdtemp(join(tmpdir(), 'midhealth-browser-'));
const { server } = await import('../backend/src/server.js');
await new Promise((resolveListen, reject) => {
  server.once('error', reject);
  server.listen(appPort, '127.0.0.1', resolveListen);
});

const browser = spawn(edgePath, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--disable-crash-reporter', '--disable-breakpad',
  `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profileDir}`,
  `http://127.0.0.1:${appPort}/`,
], { windowsHide: true, stdio: 'ignore' });

const delay = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms));
let ws;
try {
  let targets;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
      break;
    } catch {
      if (browser.exitCode !== null) throw new Error(`Trình duyệt thoát sớm (${browser.exitCode}).`);
      await delay(250);
    }
  }
  const target = targets?.find(item => item.type === 'page');
  if (!target) throw new Error('Không mở được tab trình duyệt CDP.');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolveOpen, rejectOpen) => {
    ws.addEventListener('open', resolveOpen, { once: true });
    ws.addEventListener('error', rejectOpen, { once: true });
  });

  let sequence = 0;
  const pending = new Map();
  const runtimeErrors = [];
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      message.error ? reject(new Error(message.error.message)) : resolve(message.result);
    }
    if (message.method === 'Runtime.exceptionThrown') {
      runtimeErrors.push(message.params.exceptionDetails.text || 'Runtime exception');
    }
  });
  const call = (method, params = {}) => new Promise((resolveCall, rejectCall) => {
    const id = ++sequence;
    pending.set(id, { resolve: resolveCall, reject: rejectCall });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await call('Page.enable');
  await call('Runtime.enable');

  const results = [];
  for (const viewport of viewports) {
    await call('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: viewport.mobile,
    });
    for (const route of routes) {
      const errorStart = runtimeErrors.length;
      const response = await call('Page.navigate', { url: `http://127.0.0.1:${appPort}${route}` });
      let page = {};
      for (let attempt = 0; attempt < 25; attempt += 1) {
        const snapshot = await call('Runtime.evaluate', {
          expression: `({url:location.pathname,title:document.title,readyState:document.readyState,body:(document.body?.innerText||'').slice(0,500),root:!!document.querySelector('#root'),width:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth})`,
          returnByValue: true,
        });
        page = snapshot.result?.value || {};
        if (page.url === route && page.readyState === 'complete' && page.root && String(page.body || '').trim()) break;
        await delay(100);
      }
      await delay(150);
      const finalSnapshot = await call('Runtime.evaluate', {
        expression: `({url:location.pathname,title:document.title,readyState:document.readyState,body:(document.body?.innerText||'').slice(0,500),root:!!document.querySelector('#root'),width:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth})`,
        returnByValue: true,
      });
      page = finalSnapshot.result?.value || page;
      const errors = runtimeErrors.slice(errorStart);
      const checks = {
        routeLoaded: page.url === route && page.root && !/This page isn.t working|HTTP ERROR/i.test(page.body),
        noHorizontalOverflow: page.scrollWidth <= page.width + 2,
        noRuntimeException: errors.length === 0,
        httpNavigation: !response.errorText,
      };
      const passed = Object.values(checks).every(Boolean);
      results.push({
        route,
        viewport: viewport.width,
        checks,
        passed,
        errors,
        ...(!passed ? { diagnostics: { title: page.title, url: page.url, width: page.width, scrollWidth: page.scrollWidth, body: page.body } } : {}),
      });
    }
  }

  const passedRoutes = results.filter(result => result.passed).length;
  console.log(JSON.stringify({
    scope: `${routes.length} SPA routes x ${viewports.length} viewport sizes; local browser smoke checks, external integrations disabled`,
    passed: passedRoutes,
    total: results.length,
    viewportSizes: viewports.map(({ width, height }) => `${width}x${height}`),
    failures: results.filter(result => !result.passed),
  }, null, 2));
  if (passedRoutes !== results.length) process.exitCode = 1;
  await call('Browser.close').catch(() => {});
} finally {
  ws?.close();
  if (browser.exitCode === null) browser.kill();
  if (browser.exitCode === null) {
    await Promise.race([
      new Promise(resolveExit => browser.once('exit', resolveExit)),
      delay(3000),
    ]);
  }
  server.closeAllConnections();
  await new Promise(resolveClose => server.close(resolveClose));
  try {
    await rm(resolve(profileDir), { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  } catch (error) {
    console.warn(`Browser temp profile cleanup deferred: ${error.code || error.message}`);
  }
}
