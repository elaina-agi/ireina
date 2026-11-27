import { expect, test, type Page, type Request, type Route } from '@playwright/test';

// Blog URL: /posts/slug/. GoatCounter key: /posts/slug (cleanPath removes the trailing slash).
const prod = 'https://blog.eriiagi.com', host = 'https://elaina-agi.goatcounter.com';
const endpoint = host + '/count', sdk = 'https://gc.zgo.at/count.js';
const a = '/posts/miancoach', b = '/posts/ocr-translate';
const url = (key: string) => `${key}/`;
const countURL = (key: string) => `${host}/counter/${encodeURIComponent(key)}.json`;
const badge = (page: Page) => page.locator('[data-article-views]');
const template = '#article-views-template';
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' });

function gate() {
  let open!: () => void;
  const promise = new Promise<void>(r => { open = r; });
  return { promise, open };
}
type Visit = { path: string; title: string; referrer: string; no_session: boolean; time: number };
type Boot = { endpoint: string; attr: boolean; preset: boolean; allowLocal: boolean };
const log = () => ({ reads: [] as string[], visits: [] as Visit[], boots: [] as Boot[], requests: [] as string[] });
type Options = {
  events?: ReturnType<typeof log>; preserveOrigin?: boolean; blockSDK?: boolean; waitSDK?: Promise<void>;
  onDocument?: () => Promise<void>; read?: (r: Route, key: string, origin: string) => Promise<void>;
};
const fakeSDK = `(() => {
  const s = document.currentScript, g = window.goatcounter || {};
  const cfg = JSON.parse(s.dataset.goatcounterSettings || '{}');
  void window.__gcBoot({endpoint: s.dataset.goatcounter || g.endpoint || '', attr: cfg.no_onload === true,
    preset: g.no_onload === true, allowLocal: Boolean(cfg.allow_local || g.allow_local)});
  window.goatcounter = {...g, count: (v = {}) => window.__gcVisit({path: v.path, title: v.title,
    referrer: v.referrer, no_session: v.no_session, time: Date.now()})};
  if (!(cfg.no_onload || g.no_onload)) void window.goatcounter.count({path:'[automatic]'});
})();`;
const json = (r: Route, origin: string, data: unknown, status = 200) => r.fulfill({
  status, contentType: 'application/json', headers: { 'access-control-allow-origin': origin, 'cache-control': 'no-store' }, body: JSON.stringify(data),
});
async function mock(page: Page, base: string | undefined, opt: Options = {}) {
  if (!base || !['localhost','127.0.0.1','[::1]'].includes(new URL(base).hostname)) throw Error('Loopback TEST_BASE_URL required');
  const origin = new URL(base).origin, e = opt.events ?? log();
  await page.exposeFunction('__gcBoot', (boot: Boot) => { e.boots.push(boot); });
  await page.exposeFunction('__gcVisit', (v: Visit) => { e.visits.push(v); });
  await page.route('**/*', async r => {
    const req = r.request(), u = new URL(req.url());
    if (u.origin !== origin) {
      if (u.hostname === 'gc.zgo.at' || u.hostname.endsWith('.goatcounter.com')) e.requests.push(u.href);
      if (u.href === sdk && req.method() === 'GET') {
        if (opt.blockSDK) return r.abort('blockedbyclient');
        await opt.waitSDK;
        return r.fulfill({ contentType: 'application/javascript', headers: { 'access-control-allow-origin': origin }, body: fakeSDK });
      }
      const key = [a,b].find(key => u.href === countURL(key));
      if (key && req.method() === 'GET') {
        e.reads.push(key);
        return opt.read ? opt.read(r,key,origin) : json(r,origin,{ count: key === a ? '1,234' : '98' });
      }
      return r.abort(); // Fail closed: no pixels, beacons, or other external resources are sent.
    }
    if (u.pathname.startsWith('/api/') || !['GET','HEAD'].includes(req.method())) return r.abort();
    if (['/',url(a),url(b)].includes(u.pathname) && ['document','fetch','xhr'].includes(req.resourceType())) {
      if (req.isNavigationRequest() && u.pathname !== '/') await opt.onDocument?.();
      if (!opt.preserveOrigin) {
        // Rewrite only this template attribute on loopback, including HTML fetched by Swup.
        const response = await r.fetch({ maxRedirects: 0 });
        expect(response.status()).toBe(200);
        const html = await response.text();
        const body = html.replace(/<template\b[^>]*\bid=["']article-views-template["'][^>]*>/i,
          t => t.replace(/\bdata-site-origin=(["'])https:\/\/blog\.eriiagi\.com\1/, `data-site-origin="${origin}"`));
        expect(body, `production template for ${u.pathname}`).not.toBe(html);
        return r.fulfill({ response, body });
      }
    }
    return r.continue();
  });
  return e;
}
const hits = (e: ReturnType<typeof log>) => e.visits.map(v => v.path);
async function jump(p: Page, path: string, click?: () => Promise<void>) {
  await p.waitForFunction(() => Boolean(window.swup));
  const swapped = p.evaluate(dest => new Promise<void>(resolve => {
    function done() { if (location.pathname === dest) { document.removeEventListener('swup:page:view', done); resolve(); } }
    document.addEventListener('swup:page:view', done);
  }), path);
  await Promise.all([swapped, click ? click() : p.evaluate(dest => { window.swup!.navigate(dest); }, path)]);
}
const painted = (p: Page) => p.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
async function shows(p: Page, n: number) {
  await expect(badge(p)).toHaveCount(1); await expect(badge(p)).toBeVisible();
  await expect.poll(async () => (await badge(p).innerText()).replace(/[,，\s]/g,'').match(/\d+/g)).toEqual([String(n)]);
}

test('unmodified production origin never fetches the SDK or counts on a preview', async ({page, baseURL}) => {
  const e = await mock(page,baseURL,{preserveOrigin:true}); await page.goto(url(a));
  await expect(page.locator(template)).toHaveAttribute('data-site-origin',prod);
  await expect(page.locator(template)).toHaveAttribute('data-endpoint',endpoint);
  await jump(page,url(b)); await painted(page);
  await expect(badge(page)).toBeHidden(); expect(e.requests).toEqual([]); expect(e.visits).toEqual([]);
});

test('direct entry reads a formatted public count and reports one manual no-session view', async ({page, baseURL}) => {
  const e = await mock(page,baseURL); await page.goto(url(a)+'?from=example#intro'); await shows(page,1234);
  await expect.poll(() => hits(e)).toEqual([a]); expect(e.reads).toEqual([a]);
  expect(e.requests.slice().sort()).toEqual([countURL(a),sdk].sort());
  expect(e.boots).toEqual([{endpoint,attr:true,preset:true,allowLocal:false}]);
  expect(e.visits[0]).toMatchObject({path:a,title:expect.stringMatching(/MianCoach/i),no_session:true});
});

test('home, anchors and duplicate Swup notifications do not count; returning rereads the total', async ({page, baseURL}) => {
  let total='21'; const e=await mock(page,baseURL,{read:(r,_,o)=>json(r,o,{count:total})});
  await page.goto('/'); await expect(badge(page)).toHaveCount(0); expect(e.requests).toEqual([]);
  const card=page.locator(`.m3-blog-postcard__title[href="${url(a)}"]`);
  await jump(page,url(a),()=>card.click()); await shows(page,21); await expect.poll(()=>hits(e)).toEqual([a]);
  await page.evaluate(async()=>{
    const changed=new Promise<void>(r=>window.addEventListener('hashchange',()=>r(),{once:true}));
    location.hash='gc-anchor'; await changed;
    document.dispatchEvent(new Event('swup:page:view')); document.dispatchEvent(new Event('swup:page:view'));
  });
  await painted(page); expect(e.reads).toEqual([a]); expect(hits(e)).toEqual([a]);
  await jump(page,'/'); total='22'; await jump(page,url(a),()=>card.click()); await shows(page,22); await painted(page);
  expect(e.reads).toEqual([a,a]); expect(hits(e)).toEqual([a]);
});

test('fixed window survives refresh and expires at exactly 30 minutes for each article', async ({page,baseURL})=>{
  const e=await mock(page,baseURL), start=Date.UTC(2026,10,27,12), span=30*60_000;
  await page.clock.setFixedTime(start); await page.goto(url(a)); await shows(page,1234); await expect.poll(()=>hits(e)).toEqual([a]);
  await page.clock.setFixedTime(start+span-1); await page.reload(); await shows(page,1234);
  await jump(page,url(b)); await shows(page,98); await expect.poll(()=>hits(e)).toEqual([a,b]);
  await page.clock.setFixedTime(start+span); await jump(page,url(a)); await shows(page,1234); await expect.poll(()=>hits(e)).toEqual([a,b,a]);
  await jump(page,url(b)); await shows(page,98); await painted(page);
  expect(e.visits.map(v=>v.time)).toEqual([start,start+span-1,start+span]); expect(e.reads).toEqual([a,a,b,a,b]);
  expect(e.visits.every(v=>v.no_session===true)).toBe(true);
});

test('concurrent tabs visiting and refreshing one article: four reads, one count',async({page,context,baseURL})=>{
  const second=await context.newPage(),events=log(),barrier=gate(); let arrived=0;
  const opt={events,onDocument:async()=>{if(++arrived===2)barrier.open();await barrier.promise;}};
  try {
    await Promise.all([mock(page,baseURL,opt),mock(second,baseURL,opt)]);
    await Promise.all([page.goto(url(a)),second.goto(url(a)+'?tab=2#intro')]);
    await Promise.all([shows(page,1234),shows(second,1234)]); await expect.poll(()=>hits(events)).toEqual([a]);
    await Promise.all([page.reload(),second.reload()]); await Promise.all([shows(page,1234),shows(second,1234)]);
    await Promise.all([painted(page),painted(second)]); expect(hits(events)).toEqual([a]); expect(events.reads).toEqual([a,a,a,a]);
  } finally {barrier.open();await second.close();}
});

for (const failure of ['404','invalid JSON','unknown count'] as const) {
  test(`${failure} never substitutes zero or prevents collection`,async({page,baseURL})=>{
    const e=await mock(page,baseURL,{read:(r,_,o)=>failure==='404'?json(r,o,{count:'0'},404):failure==='invalid JSON'
      ?r.fulfill({headers:{'access-control-allow-origin':o},contentType:'application/json',body:'{bad'}):json(r,o,{count:'unknown'})});
    const response=page.waitForResponse(r=>r.url()===countURL(a)); await page.goto(url(a));
    // Non-OK responses are intentionally not consumed; wait for headers, not body drain.
    expect((await response).status()).toBe(failure==='404'?404:200);
    await expect.poll(()=>hits(e)).toEqual([a]); await painted(page); await expect(badge(page)).toBeHidden(); expect(e.reads).toEqual([a]);
  });
}

test('blocked SDK consumes no claim: real zero displays and next refresh can count',async({page,baseURL})=>{
  const opt:Options={blockSDK:true,read:(r,_,o)=>json(r,o,{count:'0'})};
  const e=await mock(page,baseURL,opt), failed=page.waitForEvent('requestfailed',r=>r.url()===sdk);
  await page.goto(url(a)); await failed; await shows(page,0); expect(hits(e)).toEqual([]);
  opt.blockSDK=false; await page.reload(); await shows(page,0); await expect.poll(()=>hits(e)).toEqual([a]); expect(e.reads).toEqual([a,a]);
});

for(const setting of ['DNT','GPC','denied storage'] as const){
  test(`${setting} permits reads but never counts a visit`,async({page,baseURL})=>{
    await page.addInitScript(s=>{
      if(s==='denied storage')Object.defineProperty(window,'indexedDB',{configurable:true,get(){throw new DOMException('blocked','SecurityError');}});
      else Object.defineProperty(navigator,s==='DNT'?'doNotTrack':'globalPrivacyControl',{configurable:true,value:s==='DNT'?'1':true});
    },setting);
    const e=await mock(page,baseURL); await page.goto(url(a)); await shows(page,1234); await jump(page,url(b)); await shows(page,98); await painted(page);
    expect(hits(e)).toEqual([]); expect(e.reads).toEqual([a,b]); if(setting!=='denied storage')expect(e.requests).not.toContain(sdk);
  });
}

test('slow SDK does not delay reads or Swup; delayed counts retain the original target and title',async({page,baseURL})=>{
  const script=gate(), e=await mock(page,baseURL,{waitSDK:script.promise});
  try{
    await page.goto(url(a),{waitUntil:'domcontentloaded'}); await shows(page,1234); await expect.poll(()=>e.requests.filter(u=>u===sdk).length).toBe(1);
    await jump(page,url(b)); await shows(page,98); expect(hits(e)).toEqual([]);
    script.open(); await expect.poll(()=>[...hits(e)].sort()).toEqual([a,b].sort());
    expect(e.visits.find(v=>v.path===a)?.title).toMatch(/MianCoach/i);
    const from = e.visits.find(v=>v.path===b)!;
    expect(from).toMatchObject({title:expect.stringMatching(/OCR/i),no_session:true});
    const referrer = new URL(from.referrer, baseURL);
    expect(referrer.pathname).toBe(url(a)); expect(referrer.search + referrer.hash).toBe('');
  }finally{script.open();}
});

test('late counter response for a previous article never overwrites the visible one',async({page,baseURL})=>{
  const first=gate();let finished=false;
  const record=(r:Request)=>{if(r.url()===countURL(a))finished=true;}; page.on('requestfinished',record);page.on('requestfailed',record);
  const e=await mock(page,baseURL,{read:async(r,k,o)=>{if(k===a)await first.promise;await json(r,o,{count:k===a?'91':'27'});}});
  try{
    await page.goto(url(a),{waitUntil:'domcontentloaded'});await expect.poll(()=>hits(e)).toEqual([a]);await expect.poll(()=>e.reads).toContain(a);
    await jump(page,url(b));await shows(page,27);first.open();await expect.poll(()=>finished).toBe(true);await painted(page);await shows(page,27);
    await expect.poll(()=>hits(e)).toEqual([a,b]);
  }finally{first.open();}
});
