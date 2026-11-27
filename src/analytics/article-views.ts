import { claimArticleView } from './article-view-window';

type TrackPayload = Record<string, unknown>;
type Tracker = { track: (override: (payload: TrackPayload) => TrackPayload) => unknown };
type AnalyticsWindow = Window & { umami?: Tracker };

/** One persistent tracker; never enable its automatic history/page tracking too. */
function loadTracker(config: DOMStringMap) {
	let pending: Promise<Tracker> | undefined;
	return () => {
		if (!pending) {
			pending = new Promise<Tracker>((resolve, reject) => {
				const script = document.createElement('script');
				script.async = true;
				script.src = config.scriptUrl!;
				script.dataset.websiteId = config.websiteId!;
				script.dataset.autoTrack = 'false';
				script.dataset.doNotTrack = 'true';
				script.dataset.swupIgnoreScript = '';
				const fail = () => { script.remove(); reject(new Error('Tracker unavailable')); };
				script.onerror = fail;
				script.onload = () => {
					const tracker = (window as AnalyticsWindow).umami;
					if (typeof tracker?.track === 'function') resolve(tracker);
					else fail();
				};
				// Loading even an async script before window.load can hold that event
				// open and delay Swup's own startup. Never make navigation wait for analytics.
				const append = () => document.body.append(script);
				if (document.readyState === 'complete') append();
				else window.addEventListener('load', append, { once: true });
			}).catch((error) => { pending = undefined; throw error; });
		}
		return pending;
	};
}

/** Install on the persistent shell, including when the first page isn't a post. */
export function initArticleViews() {
	const template = document.querySelector<HTMLTemplateElement>('#article-views-template');
	if (!template || template.dataset.bound) return;
	template.dataset.bound = 'true';
	const tracker = loadTracker(template.dataset);
	let activePath: string | null = null;
	let lastPath = '';
	let request: AbortController | undefined;

	function update() {
		const main = document.querySelector<HTMLElement>('#swup-container');
		const rawPath = location.pathname;
		// Match the blog's public post routes. Prefetch, failed navigations,
		// query changes and in-page anchors never start another visit.
		const path = main?.dataset.currentPage === 'post' && /^\/posts\/.+/.test(rawPath)
			? `${rawPath.replace(/\/+$/, '')}/` : null;
		const entered = activePath !== path;
		const referrer = lastPath;
		lastPath = rawPath;
		activePath = path;
		if (entered) { request?.abort(); request = undefined; }
		if (!path) return;
		if (entered) {
			const title = main?.dataset.bannerTitle || document.title;
			// Capture the completed visit now, even if the SDK loads after the
			// next navigation. No query strings, anchors or external referrer data.
			const websiteId = template!.dataset.websiteId!;
			void tracker().then(async client => {
				// Don't start the window for a blocked SDK. Reserve it atomically
				// before sending, so even simultaneous tabs can only send once.
				if (await claimArticleView(websiteId, path)) {
					await client.track(payload => ({ ...payload, url: path, title, referrer }));
				}
			}).catch(() => { /* No persistent storage or tracker: skip, never inflate the total. */ });
		}

		// The theme uses a separate metadata row for cards. Only insert next
		// to the date in the detail card; no row for hidden/encrypted metadata.
		const row = main?.querySelector<HTMLElement>('.post-card .m3-blog-postmeta');
		if (!row || row.querySelector('[data-article-views]')) return;
		const badge = template!.content.firstElementChild!.cloneNode(true) as HTMLElement;
		row.firstElementChild?.after(badge);
		if (!badge.isConnected) return;
		request?.abort();
		const controller = new AbortController();
		request = controller;
		const query = new URLSearchParams({ path });
		void (async () => {
			try {
				const res = await fetch(`/api/article-views?${query}`, { signal: controller.signal, credentials: 'omit' });
				if (!res.ok) return;
				const count = (await res.json())?.pageviews;
				if (!Number.isSafeInteger(count) || count < 0 || controller.signal.aborted || !badge.isConnected) return;
				badge.querySelector('[data-article-views-value]')!.textContent = new Intl.NumberFormat(document.documentElement.lang || 'zh-CN').format(count);
				badge.hidden = false;
			} catch { /* Network failure or a superseded page: keep it hidden. */ }
		})();
	}

	document.addEventListener('swup:page:view', update);
	update();
}
