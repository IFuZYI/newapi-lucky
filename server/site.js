import { readJsonLimited } from './auth.js';
import { isExampleUpstream } from './config.js';

function resolveLogo(value, base) {
  if (typeof value !== 'string' || !value.trim()) return;
  try {
    const url = new URL(value.trim(), base + '/');
    if (url.username || url.password || url.hostname.includes('*')) return;
    if (url.protocol === 'https:' || (url.protocol === 'http:' && url.origin === new URL(base).origin))
      return url.href;
    if (/^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,/i.test(url.href)) return url.href;
  } catch {
    // Ignore malformed logos without discarding the site name.
  }
}

export function createSiteReader({ config: { newapiBaseUrl }, fetchImpl, clock }) {
  if (isExampleUpstream(newapiBaseUrl)) {
    return async () => ({ siteName: '本站', newapiBaseUrl: '', configured: false });
  }
  let siteName = new URL(newapiBaseUrl).host;
  let siteLogo;
  let expires = 0;
  let pending;

  async function refresh() {
    try {
      const response = await fetchImpl(newapiBaseUrl + '/api/status', {
        redirect: 'error',
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) throw Error();
      const status = await readJsonLimited(response);
      const name = status?.data?.system_name;
      if (status?.success === false || typeof name !== 'string' || !name.trim()) throw Error();
      siteName = name.trim();
      siteLogo = resolveLogo(status.data.logo, newapiBaseUrl);
      expires = clock() + 60_000;
    } catch {
      // Keep the last valid name, or the configured host on a cold start.
      expires = clock() + 10_000;
    }
  }

  return async ({ maxWaitMs } = {}) => {
    if (clock() >= expires) {
      pending ??= refresh().finally(() => { pending = undefined; });
      if (maxWaitMs === undefined) {
        await pending;
      } else {
        // HTML can use the last known logo while /api/site awaits the same refresh.
        let timer;
        try {
          await Promise.race([pending, new Promise((resolve) => {
            timer = setTimeout(resolve, maxWaitMs);
          })]);
        } finally {
          clearTimeout(timer);
        }
      }
    }
    return { siteName, newapiBaseUrl, siteLogo };
  };
}
