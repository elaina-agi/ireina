// Only the two PUBLIC_ settings below belong in the browser. No collector is
// loaded (and no totals are queried) when they are missing or invalid.
export function articleViewsConfig(id: string | undefined, src: string | undefined) {
	const websiteId = id?.trim();
	if (!websiteId || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(websiteId) || !src?.trim()) return null;
	try {
		const script = new URL(src.trim());
		if (script.protocol !== 'https:' || script.username || script.password) return null;
		return { websiteId, scriptUrl: script.href };
	} catch {
		return null;
	}
}
