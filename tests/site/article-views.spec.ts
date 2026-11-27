import { expect, test, type Page, type Request, type Route } from '@playwright/test';

// Configure the local site (at build time for a preview), not just the Playwright process:
// PUBLIC_UMAMI_SCRIPT_URL=https://umami.example.invalid/script.js  PUBLIC_UMAMI_WEBSITE_ID=00000000-0000-4000-8000-000000000001
const tracker = 'https://umami.example.invalid/script.js';
const api = '/api/article-views';
const mian = '/posts/miancoach/';
const ocr = '/posts/ocr-translate/';
const counter = (page: Page) => page.locator('[data-article-views]');
const count = (route: Route, pageviews: number) => route.fulfill({ json: { pageviews } });

test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

function gate() {
  let open!: () => void;
  const waiting = new Promise<void>(resolve => { open = resolve; });
  return { waiting, open };
}

// Emulate the public tracker interface rather than patching the app's navigation logic.
// Supply the *current* URL like Umami would, so a late callback must explicitly use its visit's URL.
const fakeTracker = `(() => {
  const script = document.currentScript;
  const track = async update => {
    const payload = {website: script.dataset.websiteId, url: location.pathname + location.search + location.hash};
    const result = typeof update === 'function' ? update(payload) : payload;
    await window.__recordArticleView(!payload.website?.trim() ? '[missing tracker website ID]' :
      typeof update === 'function' ? result?.url : '[not a manual pageview]', Date.now());
  };
  window.umami = { track };
  if (script.dataset.autoTrack !== 'false') void track();
})();`;

type Fakes = {
  read?: (route: Route, path: string) => Promise<void>;
  loadScript?: () => Promise<void>;
  beforeArticleDocument?: () => Promise<void>;
  blockScript?: boolean;
};

async function mock(page: Page, baseURL: string | undefined, fakes: Fakes = {}) {
  if (!baseURL || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseURL).hostname)) {
    throw new Error('Article views E2E requires a local TEST_BASE_URL');
  }
  const origin = new URL(baseURL).origin;
  const tracked: string[] = [], trackTimes: number[] = [], reads: string[] = [];
  let scriptRequests = 0;
  await page.exposeFunction('__recordArticleView', (url: string, time: number) => {
    tracked.push(url);
    trackTimes.push(time);
  });
  await page.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.href === tracker) {
      scriptRequests++;
      if (fakes.blockScript) return route.abort('blockedbyclient');
      await fakes.loadScript?.();
      return route.fulfill({ contentType: 'application/javascript', body: fakeTracker });
    }
    // Fail closed, even if the server was accidentally configured with production analytics.
    if (url.origin !== origin) return route.abort();
    if (url.pathname === api && req.method() === 'GET') {
      const path = url.searchParams.get('path') ?? '';
      reads.push(path);
      if (![mian, ocr].includes(path)) return route.fulfill({ status: 400 });
      return fakes.read ? fakes.read(route, path) : count(route, path === mian ? 124 : 267);
    }
    if (url.pathname.startsWith('/api/') || !['GET', 'HEAD'].includes(req.method())) return route.abort();
    if (req.isNavigationRequest() && req.resourceType() === 'document' && [mian, ocr].includes(url.pathname)) {
      await fakes.beforeArticleDocument?.();
    }
    return route.continue();
  });
  return { tracked, trackTimes, reads, get scriptRequests() { return scriptRequests; } };
}

// Wait for the real Swup lifecycle, not just the URL change that precedes the DOM swap.
async function navigate(page: Page, path: string, click?: () => Promise<void>) {
  await page.waitForFunction(() => Boolean(window.swup));
  const rendered = page.evaluate(dest => new Promise<void>(resolve => {
    const done = () => {
      if (location.pathname !== dest) return;
      document.removeEventListener('swup:page:view', done);
      resolve();
    };
    document.addEventListener('swup:page:view', done);
  }), path);
  await Promise.all([rendered, click ? click() : page.evaluate(dest => { window.swup!.navigate(dest); }, path)]);
}

// Allow event handlers, pending fetch continuations and paint to run before negative assertions.
const afterPaint = (page: Page) => page.evaluate(() => new Promise<void>(resolve => {
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
}));

async function shows(page: Page, n: number) {
  await expect(counter(page)).toHaveCount(1);
  await expect(counter(page)).toBeVisible();
  await expect(counter(page)).toContainText(new RegExp(`(?:^|\\D)${n}(?!\\d)`));
}

test('direct article visit tracks its canonical path once and displays its API total', async ({ page, baseURL }) => {
  const stats = await mock(page, baseURL);
  await page.goto(`${mian}?ref=example#section`, { waitUntil: 'domcontentloaded' });
  await shows(page, 124);
  await expect.poll(() => stats.tracked).toEqual([mian]);
  expect(stats.reads).toContain(mian);
});

test('home cards stay clean; hash, duplicate view events and immediate re-entry do not add impressions', async ({ page, baseURL }) => {
  let serverTotal = 124;
  const stats = await mock(page, baseURL, { read: route => count(route, serverTotal) });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const card = page.locator(`.m3-blog-postcard__title[href="${mian}"]`);
  await expect(card).toBeVisible();
  await expect(counter(page)).toHaveCount(0);
  expect(stats.scriptRequests).toBe(0);
  await navigate(page, mian, () => card.click());
  await shows(page, 124);
  await expect.poll(() => stats.tracked).toEqual([mian]);
  await page.evaluate(async () => {
    const changed = new Promise<void>(resolve => window.addEventListener('hashchange', () => resolve(), { once: true }));
    location.hash = 'article-views-test-anchor';
    await changed;
    for (let i = 0; i < 2; i++) document.dispatchEvent(new CustomEvent('swup:page:view', { bubbles: true }));
  });
  await afterPaint(page);
  expect(stats.tracked).toEqual([mian]);
  await navigate(page, '/');
  await expect(counter(page)).toHaveCount(0);
  serverTotal = 125;
  await navigate(page, mian, () => card.click());
  await shows(page, 125);
  await afterPaint(page);
  expect(stats.reads).toEqual([mian, mian]);
  expect(stats.tracked).toEqual([mian]);
});

const start = Date.UTC(2026, 10, 27, 12);
const windowMs = 30 * 60_000;

test('hard reloads query fresh totals but do not renew the fixed 30-minute window', async ({ page, baseURL }) => {
  let total = 40;
  const stats = await mock(page, baseURL, { read: route => count(route, ++total) });
  // Only Date is fixed; the page, network, Swup and animation timers still run normally.
  await page.clock.setFixedTime(start);
  await page.goto(`${mian}?from=homepage#intro`);
  await shows(page, 41);
  await expect.poll(() => stats.trackTimes).toEqual([start]);

  await page.clock.setFixedTime(start + windowMs - 1);
  await page.reload();
  await shows(page, 42);
  await afterPaint(page);
  expect(stats.trackTimes).toEqual([start]);
  // Load a different article while the clock is still 29:59.999. This also
  // gives the previous visit time to settle before the boundary is advanced.
  await navigate(page, ocr);
  await shows(page, 43);
  await expect.poll(() => stats.tracked).toEqual([mian, ocr]);

  await page.clock.setFixedTime(start + windowMs);
  await navigate(page, mian);
  await shows(page, 44);
  await expect.poll(() => stats.tracked).toEqual([mian, ocr, mian]);
  expect(stats.trackTimes).toEqual([start, start + windowMs - 1, start + windowMs]);
  expect(stats.reads).toEqual([mian, mian, ocr, mian]);

  // B's window started only one millisecond ago: a new impression for A must
  // not reset or consume B's independent window.
  await navigate(page, ocr);
  await shows(page, 45);
  await afterPaint(page);
  expect(stats.tracked).toEqual([mian, ocr, mian]);
  expect(stats.reads).toEqual([mian, mian, ocr, mian, ocr]);
});

test('two tabs concurrently opening the same canonical article share one impression but each reads its total', async ({ page, context, baseURL }) => {
  const second = await context.newPage();
  const documents = gate();
  let waiting = 0;
  // Start the two first visits together, without assuming that a suppressed tab
  // must (or must not) download the tracker. These are real pages in one origin.
  async function beforeArticleDocument() {
    if (++waiting === 2) documents.open();
    await documents.waiting;
  }
  try {
    const [firstStats, secondStats] = await Promise.all([
      mock(page, baseURL, { beforeArticleDocument }), mock(second, baseURL, { beforeArticleDocument }),
    ]);
    await Promise.all([page.goto(mian), second.goto(`${mian}?ref=tab#intro`)]);
    await Promise.all([shows(page, 124), shows(second, 124)]);
    const combined = () => [...firstStats.tracked, ...secondStats.tracked];
    await expect.poll(combined).toEqual([mian]);
    await Promise.all([afterPaint(page), afterPaint(second)]);
    expect(combined()).toEqual([mian]);
    // Reload each tab as well: neither gets a fresh per-tab or per-document window.
    await Promise.all([page.reload(), second.reload()]);
    await Promise.all([shows(page, 124), shows(second, 124)]);
    await Promise.all([afterPaint(page), afterPaint(second)]);
    expect(combined()).toEqual([mian]);
    expect(firstStats.reads).toEqual([mian, mian]);
    expect(secondStats.reads).toEqual([mian, mian]);
  } finally {
    documents.open();
    await second.close();
  }
});

for (const failure of ['unavailable', 'missing count'] as const) {
  test(`read API ${failure}: hide the count, never substitute zero`, async ({ page, baseURL }) => {
    const stats = await mock(page, baseURL, { read: route => failure === 'unavailable'
      ? route.fulfill({ status: 503, json: { error: 'unavailable' } }) : route.fulfill({ json: {} }) });
    const response = page.waitForResponse(res => new URL(res.url()).pathname === api);
    await page.goto(ocr, { waitUntil: 'domcontentloaded' });
    await (await response).finished();
    await expect.poll(() => stats.tracked).toEqual([ocr]);
    await afterPaint(page);
    await expect(counter(page)).toBeHidden();
  });
}

test('a failed tracker load leaves the window available; a successful refresh reports and both totals display', async ({ page, baseURL }) => {
  const fakes: Fakes = { blockScript: true, read: route => count(route, 0) };
  const stats = await mock(page, baseURL, fakes);
  const failed = page.waitForEvent('requestfailed', req => req.url() === tracker);
  await page.goto(ocr);
  await failed;
  await shows(page, 0); // Genuine zero is independent of tracking.
  expect(stats.tracked).toEqual([]);

  fakes.blockScript = false;
  fakes.read = route => count(route, 19);
  await page.reload();
  await shows(page, 19);
  await expect.poll(() => stats.tracked).toEqual([ocr]);
  expect(stats.reads).toEqual([ocr, ocr]);
});

test('when browser storage is denied the total remains readable and no impressions are sent', async ({ page, baseURL }) => {
  // Simulate a browser privacy policy, not a particular DB name, object store or schema.
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', {
    configurable: true,
    get() { throw new DOMException('Storage is denied', 'SecurityError'); },
  }));
  const stats = await mock(page, baseURL);
  await page.goto(mian);
  await shows(page, 124);
  await navigate(page, ocr);
  await shows(page, 267);
  await afterPaint(page);
  expect(stats.reads).toEqual([mian, ocr]);
  expect(stats.tracked).toEqual([]);
});

test('fast client navigation preserves both visits; a late first total cannot replace the second', async ({ page, baseURL }) => {
  const script = gate(), firstRead = gate();
  const stats = await mock(page, baseURL, {
    loadScript: () => script.waiting,
    read: async (route, path) => {
      if (path === mian) await firstRead.waiting;
      await count(route, path === mian ? 981 : 267);
    },
  });
  // Abort-on-navigation and ignore-on-arrival are both valid ways to reject an obsolete response.
  let firstFinished = false;
  const onFirstDone = (req: Request) => {
    const url = new URL(req.url());
    if (url.pathname === api && url.searchParams.get('path') === mian) firstFinished = true;
  };
  page.on('requestfinished', onFirstDone);
  page.on('requestfailed', onFirstDone);
  try {
    await page.goto(mian, { waitUntil: 'domcontentloaded' });
    await expect.poll(() => stats.reads).toContain(mian);
    await expect.poll(() => stats.scriptRequests).toBeGreaterThan(0);
    await navigate(page, ocr);
    await shows(page, 267); // Reading does not wait for analytics.
    script.open();
    await expect.poll(() => [...stats.tracked].sort()).toEqual([mian, ocr].sort());
    firstRead.open();
    await expect.poll(() => firstFinished).toBe(true);
    await afterPaint(page);
    await shows(page, 267);
  } finally {
    firstRead.open();
    script.open();
  }
});
