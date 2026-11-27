import { claimArticleView } from './article-view-window';
import { articleKey, counterUrl, GOAT_SCRIPT, publicCount } from './config';

type Hit = { path: string; title: string; referrer: string; no_session: true };
type Goat = { no_onload?: boolean; no_events?: boolean; count?: (hit: Hit) => void; filter?: () => string | false };
type StatsWindow = Window & { goatcounter?: Goat; doNotTrack?: string };

function prefersNotToTrack() {
	const nav = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
	return nav.globalPrivacyControl === true || [nav.doNotTrack, nav.msDoNotTrack, (window as StatsWindow).doNotTrack]
		.some(value => value === '1' || value === 'yes');
}

function createReporter(endpoint: string) {
	const host = window as StatsWindow;
	let pending: Promise<Goat> | undefined;
	function load() {
		pending ??= new Promise<Goat>((resolve, reject) => {
			const options = { no_onload: true, no_events: true };
			Object.assign(host.goatcounter ??= {}, options);
			const script = document.createElement('script');
			script.src = GOAT_SCRIPT;
			script.async = true;
			script.dataset.goatcounter = endpoint;
			script.dataset.goatcounterSettings = JSON.stringify(options);
			script.dataset.swupIgnoreScript = '';
			const fail = () => { script.remove(); reject(new Error('GoatCounter unavailable')); };
			script.onerror = fail;
			script.onload = () => typeof host.goatcounter?.count === 'function' ? resolve(host.goatcounter) : fail();
			// A slow tracker must not hold window.load (and therefore Swup) open.
			const append = () => document.body.append(script);
			if (document.readyState === 'complete') append();
			else window.addEventListener('load', append, { once: true });
		}).catch(error => { pending = undefined; throw error; });
		return pending;
	}
	return async (hit: Hit) => {
		if (prefersNotToTrack()) return;
		try {
			const gc = await load();
			if (!prefersNotToTrack() && !gc.filter?.() && await claimArticleView(hit.path)) gc.count!(hit);
		} catch { /* No tracker or shared storage: skip, never substitute a second tracker. */ }
	};
}

async function readTotal(endpoint: string, path: string): Promise<number | null> {
	try {
		const response = await fetch(counterUrl(endpoint, path), { credentials: 'omit', referrerPolicy: 'no-referrer' });
		return response.ok ? publicCount((await response.json())?.count) : null;
	} catch { return null; }
}

export function initArticleViews() {
	const template = document.querySelector<HTMLTemplateElement>('#article-views-template');
	const prototype = template?.content.firstElementChild;
	const endpoint = template?.dataset.endpoint;
	if (!template || !prototype || !endpoint || template.dataset.bound || template.dataset.siteOrigin !== location.origin) return;
	template.dataset.bound = 'true';
	const report = createReporter(endpoint);
	let active: { path: string; total: Promise<number | null> } | null = null;
	let previous = document.referrer ? (() => { try { return new URL(document.referrer).origin; } catch { return ''; } })() : '';

	function update() {
		const main = document.querySelector<HTMLElement>('#swup-container');
		const path = main?.dataset.currentPage === 'post' ? articleKey(location.pathname) : null;
		const referrer = previous;
		previous = location.origin + location.pathname;
		if (!path || !main) { active = null; return; }
		if (active?.path !== path) {
			active = { path, total: readTotal(endpoint!, path) };
			// no_session avoids a second, provider-side deduplication window.
			void report({ path, title: main.dataset.bannerTitle || document.title, referrer, no_session: true });
		}
		const row = main.querySelector<HTMLElement>('.post-card .m3-blog-postmeta');
		if (!row?.firstElementChild || row.querySelector('[data-article-views]')) return;
		const visit = active;
		const badge = prototype!.cloneNode(true) as HTMLElement;
		row.firstElementChild.after(badge);
		void visit.total.then(count => {
			if (count === null || visit !== active || !badge.isConnected) return;
			badge.querySelector('[data-article-views-value]')!.textContent = new Intl.NumberFormat(document.documentElement.lang || 'zh-CN').format(count);
			badge.hidden = false;
		});
	}
	document.addEventListener('swup:page:view', update);
	update();
}
