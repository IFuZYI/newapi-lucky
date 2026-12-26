import { readJsonLimited } from './auth.js';
import { isExampleUpstream } from './config.js';

export function createSiteReader({ config: { newapiBaseUrl }, fetchImpl, clock }) {
  if (isExampleUpstream(newapiBaseUrl)) {
    return async () => ({ siteName: '本站', newapiBaseUrl: '', configured: false });
  }
  let siteName = new URL(newapiBaseUrl).host;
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
      expires = clock() + 60_000;
    } catch {
      // Keep the last valid name, or the configured host on a cold start.
      expires = clock() + 10_000;
    }
  }

  return async () => {
    if (clock() >= expires) {
      pending ??= refresh().finally(() => { pending = undefined; });
      await pending;
    }
    return { siteName, newapiBaseUrl };
  };
}
