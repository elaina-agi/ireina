// The site's published installation URL, not an API key.
export const GOAT_ENDPOINT = 'https://elaina-agi.goatcounter.com/count';
export const GOAT_SCRIPT = 'https://gc.zgo.at/count.js';

// GoatCounter's Hit.cleanPath strips trailing slashes before storing a hit.
export function articleKey(pathname: string): string | null {
	const path = pathname.split(/[?#]/, 1)[0].replace(/\/+$/, '');
	return path.startsWith('/posts/') ? path : null;
}

export function counterUrl(endpoint: string, key: string): string {
	return `${new URL(endpoint).origin}/counter/${encodeURIComponent(key)}.json`;
}

export function publicCount(value: unknown): number | null {
	// The public JSON endpoint returns a string, e.g. "1,234". Missing,
	// malformed or unexpectedly large counts must never become a fake zero.
	if (typeof value !== 'string' || !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(value)) return null;
	const number = Number(value.replaceAll(',', ''));
	return Number.isSafeInteger(number) ? number : null;
}
