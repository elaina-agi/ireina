// No visitor ID or cookies: only the expiry of each [Umami website, post path].
const WINDOW_MS = 30 * 60 * 1000;
const STORE = 'posts';

function openDatabase(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const open = indexedDB.open('ireina-article-view-windows', 1);
		open.onupgradeneeded = () => {
			open.result.createObjectStore(STORE).createIndex('expiresAt', 'expiresAt');
		};
		open.onsuccess = () => resolve(open.result);
		open.onerror = () => reject(open.error);
	});
}

/** All tabs share this read-write transaction. Only its winner may send a pageview. */
export async function claimArticleView(websiteId: string, path: string): Promise<boolean> {
	const db = await openDatabase();
	try {
		return await new Promise<boolean>((resolve, reject) => {
			const tx = db.transaction(STORE, 'readwrite');
			const posts = tx.objectStore(STORE);
			// Umami decodes the pathname when it stores a view. Equivalent UTF-8
			// encodings must therefore share the same local window, too.
			const key = [websiteId.toLowerCase(), decodeURI(path)];
			let claimed = false;
			tx.oncomplete = () => resolve(claimed);
			tx.onabort = () => reject(tx.error ?? new Error('Article view storage unavailable'));
			const read = posts.get(key);
			read.onsuccess = () => {
				const now = Date.now();
				if (read.result?.expiresAt > now) return; // Do not extend a live window.
				posts.put({ expiresAt: now + WINDOW_MS }, key);
				claimed = true;

				// Forget old posts on the next counted visit; no background timer.
				const expired = posts.index('expiresAt').openCursor(IDBKeyRange.upperBound(now));
				expired.onsuccess = () => {
					const cursor = expired.result;
					if (!cursor) return;
					cursor.delete();
					cursor.continue();
				};
			};
		});
	} finally {
		db.close();
	}
}
