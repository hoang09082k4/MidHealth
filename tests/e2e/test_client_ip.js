let nextClient = 0;

async function useTestClientIp(page) {
  nextClient += 1;
  const processOctet = 1 + (process.pid % 200);
  const clientOctet = 1 + ((nextClient - 1) % 250);
  const forwardedFor = `198.18.${processOctet}.${clientOctet}`;
  const apiBase = process.env.MIDHEALTH_E2E_API_URL;

  if (!apiBase) {
    await page.context().setExtraHTTPHeaders({ 'x-forwarded-for': forwardedFor });
    return;
  }

  const apiOrigin = new URL(apiBase).origin;
  await page.route('**/*', async (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.origin !== apiOrigin || !requestUrl.pathname.startsWith('/api/')) {
      await route.continue();
      return;
    }

    await route.continue({
      headers: {
        ...await route.request().allHeaders(),
        'x-forwarded-for': forwardedFor,
      },
    });
  });
}

module.exports = { useTestClientIp };
