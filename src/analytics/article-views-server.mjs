// Official Umami v3 statistics contract (verified against 3.5.0 and Cloud /v1).
// https://github.com/umami-software/umami/blob/v3.5.0/src/lib/schema.ts (path filter)
// https://github.com/umami-software/docs/blob/master/content/docs/cloud/api-key.mdx (Bearer)
// v2 used a different filter and response shape; never fall back to unfiltered totals.
const CLOUD_BASE = 'https://api.umami.is/v1';
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const SLUG = /^[\p{L}\p{M}\p{N}._~-]+$/u;

function articlePath(query) {
  if (query.size !== 1) return null;
  const value = query.get('path');
  if (!value?.startsWith('/posts/') || value.length > 2000) return null;
  // Decode by segment, just as Umami decodes the collected pathname. Keep its
  // trailing slash (collector REMOVE_TRAILING_SLASH must be unset). Never turn
  // encoded separators into extra segments, or commas into Umami OR filters.
  const parts = value.slice('/posts/'.length).replace(/\/$/, '').split('/');
  try {
    const decoded = parts.map(part => decodeURI(part));
    if (!decoded.every(part => SLUG.test(part) && part !== '.' && part !== '..')) return null;
    const path = `/posts/${decoded.join('/')}/`;
    return path.length <= 500 ? path : null;
  } catch {
    return null;
  }
}

function settings(env, now) {
  const id = env.PUBLIC_UMAMI_WEBSITE_ID?.trim();
  const token = env.UMAMI_API_TOKEN?.trim();
  const day = env.UMAMI_STATS_START_DATE?.trim(); // First day of collection (UTC), not a rolling window.
  if (!UUID.test(id ?? '') || !token || /\s/.test(token) || !/^\d{4}-\d{2}-\d{2}$/.test(day ?? '')) return null;
  const start = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(start) || start < 0 || start > now || new Date(start).toISOString().slice(0, 10) !== day) return null;

  try {
    const base = new URL(env.UMAMI_API_BASE_URL?.trim() || CLOUD_BASE);
    const prefix = base.pathname.replace(/\/$/, '');
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) return null;
    if (base.origin === 'https://api.umami.is' ? !/^\/v1(?:\/(?:us|eu))?$/.test(prefix) : !prefix.endsWith('/api')) return null;
    base.pathname = `${prefix}/websites/${id}/stats`;
    return { url: base, start, token };
  } catch {
    return null;
  }
}

function unavailable(status = 502) {
  return Response.json({ error: 'unavailable' }, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function handleArticleViews(request, env, { fetchImpl = fetch, now = Date.now, timeoutMs = 4000 } = {}) {
  if (request.method !== 'GET') {
    return Response.json({ error: 'method' }, { status: 405, headers: { Allow: 'GET', 'Cache-Control': 'no-store' } });
  }
  const path = articlePath(new URL(request.url).searchParams);
  if (!path) return Response.json({ error: 'path' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  const end = now();
  const config = settings(env, end);
  if (!config) return unavailable(503);

  // v3 uses `path` (NOT the v2 `url` filter). `eq.` selects exact equality;
  // startAt/endAt are UNIX milliseconds. The count covers retained data only.
  const { url, start, token } = config;
  url.search = new URLSearchParams({ path: `eq.${path}`, startAt: String(start), endAt: String(end) }).toString();
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const upstream = await fetchImpl(url, {
      method: 'GET', headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      redirect: 'error', cache: 'no-store', signal,
    });
    if (upstream.status !== 200) return unavailable();
    const count = (await upstream.json())?.pageviews;
    if (!Number.isSafeInteger(count) || count < 0) return unavailable();
    return Response.json({ pageviews: count }, { headers: {
      'Cache-Control': 'public, max-age=30',
      'Vercel-CDN-Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
    } });
  } catch {
    return unavailable(signal.aborted ? 504 : 502);
  }
}
