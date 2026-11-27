import test from 'node:test';
import assert from 'node:assert/strict';
import api from '../api/article-views.js';
import { handleArticleViews } from '../src/analytics/article-views-server.mjs';

const id = '12345678-1234-4123-a123-123456789abc';
const env = { PUBLIC_UMAMI_WEBSITE_ID: id, UMAMI_API_TOKEN: 'fake-read-only', UMAMI_STATS_START_DATE: '2026-01-02' };
const end = Date.UTC(2026, 9, 23, 10);
const endpoint = 'https://blog.example.invalid/api/article-views';
const query = path => new URLSearchParams({ path });
const req = (params = query('/posts/alpha/'), init) => new Request(`${endpoint}?${params}`, init);

function invoke(request, config, fetchImpl, extra = {}) {
  return handleArticleViews(request, config, { now: () => end, fetchImpl, ...extra });
}
function noFetch() { assert.fail('Unexpected upstream request'); }
async function notCount(response, status) {
  assert.equal(response.status, status);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.equal(response.headers.has('Vercel-CDN-Cache-Control'), false);
  assert.ok(!Object.hasOwn(await response.json(), 'pageviews'));
}

test('Cloud: exact article (not all posts, a prefix, or the comparison period), UTC milliseconds, only server credentials', async () => {
  const request = req(query('/posts/alpha/'), { headers: { Authorization: 'Bearer visitor', Cookie: 'visitor=1', 'X-Forwarded-Host': 'visitor.invalid' } });
  const response = await invoke(request, env, async (url, init) => {
    assert.equal(url.origin + url.pathname, `https://api.umami.is/v1/websites/${id}/stats`);
    assert.deepEqual(Object.fromEntries(url.searchParams), { path: 'eq./posts/alpha/', startAt: String(Date.UTC(2026, 0, 2)), endAt: String(end) });
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(Object.fromEntries(new Headers(init.headers)), { accept: 'application/json', authorization: 'Bearer fake-read-only' });
    const counts = { '/posts/alpha/': 7, '/posts/alpha/next/': 4, '/posts/beta/': 13 };
    const value = counts[url.searchParams.get('path').slice(3)] ?? 24;
    return Response.json({ pageviews: value, visitors: 3, comparison: { pageviews: 987 } });
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { pageviews: 7 });
  assert.match(response.headers.get('Vercel-CDN-Cache-Control'), /s-maxage=300/);
});

test('self-host subpath / Cloud region, nested article slugs, safe Unicode decoding, slash canonicalization and genuine zero', async () => {
  for (const base of ['https://u.example.invalid/analytics/api/', 'https://api.umami.is/v1/eu']) {
    const response = await invoke(req(query('/posts/notes/%E6%B5%8B%E8%AF%95')), { ...env, UMAMI_API_BASE_URL: base }, async url => {
      assert.equal(url.origin + url.pathname, `${base.replace(/\/$/, '')}/websites/${id}/stats`);
      assert.equal(url.searchParams.get('path'), 'eq./posts/notes/测试/');
      return Response.json({ pageviews: 0 });
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { pageviews: 0 });
  }
});

test('reject non-posts, empty, ambiguous, untrusted and multi-valued filters before contacting Umami', async () => {
  for (const path of ['', '/', '/posts', '/posts/', '/posts//', '/posts/a//b/', '/projects/a/', '/posts/%2e%2e/foo/', '/posts/../about/', '/posts/a%2fb/', '/posts/a,b/', '/posts/a%2Cb/', '/posts/a%252Cb/', 'https://other.invalid/posts/x/', '//other.invalid/posts/a/', '/posts/a?b/', '/posts/a#hash/', '/posts/a\\b/', '/posts/%zz/', `/posts/${'x'.repeat(510)}/`]) {
    await notCount(await invoke(req(query(path)), env, noFetch), 400);
  }
  for (const params of ['', 'path=/posts/x/&path=/posts/y/', 'path=/posts/x/&endAt=0', 'path=/posts/x/&host=x.invalid', 'path=/posts/x/&url=/']) {
    await notCount(await invoke(req(params), env, noFetch), 400);
  }
});

test('missing/invalid credentials, date, or API base fail closed; no upstream calls', async () => {
  for (const changes of [
    { PUBLIC_UMAMI_WEBSITE_ID: '' }, { PUBLIC_UMAMI_WEBSITE_ID: 'not-a-uuid' }, { UMAMI_API_TOKEN: ' ' },
    { UMAMI_STATS_START_DATE: undefined }, { UMAMI_STATS_START_DATE: '2026-02-30' }, { UMAMI_STATS_START_DATE: '2099-01-01' },
    ...['not-a-url', 'http://u.invalid/api', 'https://user:password@u.invalid/api', 'https://u.invalid/api?path=all', 'https://u.invalid/api#frag', 'https://u.invalid', 'https://api.umami.is/api'].map(UMAMI_API_BASE_URL => ({ UMAMI_API_BASE_URL })),
  ]) await notCount(await invoke(req(), { ...env, ...changes }, noFetch), 503);
});

test('upstream failures and v2/malformed metrics never become zero or leak upstream details', async () => {
  for (const value of [null, {}, { pageviews: { value: 44, prev: 20 } }, { comparison: { pageviews: 8 } }, { pageviews: '0' }, { pageviews: false }, { pageviews: null }, { pageviews: -1 }, { pageviews: 0.2 }, { pageviews: Number.MAX_SAFE_INTEGER + 1 }]) {
    await notCount(await invoke(req(), env, async () => Response.json(value)), 502);
  }
  for (const status of [301, 401, 403, 404, 429, 500]) {
    const response = await invoke(req(), env, async () => new Response('private upstream details', { status }));
    assert.doesNotMatch(await response.clone().text(), /private|fake-read-only/);
    await notCount(response, 502);
  }
  await notCount(await invoke(req(), env, async () => new Response('not JSON')), 502);
  await notCount(await invoke(req(), env, async () => { throw Error('network failure'); }), 502);
});

test('bounded upstream timeout, including waiting for the response body', async () => {
  const response = await invoke(req(), env, async (_url, { signal }) => ({
    status: 200, json: () => new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve({ pageviews: 99 }), 500);
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
    }),
  }), { timeoutMs: 5 });
  await notCount(response, 504);
});

test('Vercel convention: GET only, no write API', async () => {
  for (const method of ['POST', 'PUT', 'HEAD', 'DELETE']) {
    const response = await api.fetch(req(query('/posts/x/'), { method }));
    assert.equal(response.headers.get('Allow'), 'GET');
    await notCount(response, 405);
  }
});
