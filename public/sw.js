/**
 * Makes the app and the base map available offline. The venue data is not handled here but in src/data.ts.
 *
 * "kept" holds what the page asked for: the app itself and the base map around the venue.
 * "seen" holds other parts of the base map that were looked at, up to a limit.
 */
// The prefix is from the first address on github.io, where all projects of a user share their storage.
const KEPT = '40c3nav-kept';
const SEEN = '40c3nav-seen';
const SEEN_LIMIT = 300;
/** The folder of the app, with a slash at the end. */
const APP = self.registration.scope;
const ASSETS = `${APP}assets/`;
const TILE_SERVER = 'https://tiles.versatiles.org';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('message', (event) => {
	if (event.data?.type === 'keep') event.waitUntil(keep(event.data.urls));
});

async function keep(urls) {
	const cache = await caches.open(KEPT);
	const wanted = urls.filter((url) => url.startsWith(APP) || url.startsWith(TILE_SERVER));
	const results = await Promise.allSettled(
		wanted.map(async (url) => {
			const isApp = url.startsWith(ASSETS);
			// File names in /assets/ contain a hash, so they never change.
			if (isApp && (await cache.match(url))) return;
			await cache.add(url);
		}),
	);
	// Remove files of older app versions, but only once the current version is complete.
	// Missing files of the base map do not matter: there are no font files for emojis, for example.
	if (results.some((result, i) => result.status === 'rejected' && wanted[i].startsWith(APP))) return;
	for (const request of await cache.keys()) {
		if (request.url.startsWith(ASSETS) && !wanted.includes(request.url)) await cache.delete(request);
	}
}

async function find(request) {
	for (const name of [KEPT, SEEN]) {
		const stored = await (await caches.open(name)).match(request, { ignoreVary: true });
		if (stored) return stored;
	}
	return undefined;
}

/** The newest page if the server answers in time, otherwise the stored one. */
async function page(request) {
	const load = fetch(request, { signal: AbortSignal.timeout(4000) });
	const response = await load.catch(() => undefined);
	if (response?.ok) return response;
	// Without a stored page, pass on whatever happened.
	return (await find(APP)) ?? load;
}

async function refresh(request) {
	const response = await fetch(request);
	if (response.ok) {
		const kept = await caches.open(KEPT);
		if (await kept.match(request, { ignoreVary: true })) {
			await kept.put(request, response.clone());
		} else {
			const seen = await caches.open(SEEN);
			await seen.put(request, response.clone());
			const keys = await seen.keys();
			for (const old of keys.slice(0, Math.max(0, keys.length - SEEN_LIMIT))) await seen.delete(old);
		}
	}
	return response;
}

self.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);

	// Not for the editor in /edit/, which needs a connection.
	if (request.mode === 'navigate' && [APP, `${APP}index.html`].includes(url.origin + url.pathname)) {
		event.respondWith(page(request));
	} else if (url.href.startsWith(ASSETS)) {
		event.respondWith(find(request).then((stored) => stored ?? fetch(request)));
	} else if (url.origin === TILE_SERVER) {
		// Show what is stored and renew it in the background.
		const fresh = refresh(request);
		event.waitUntil(fresh.catch(() => {}));
		event.respondWith(find(request).then((stored) => stored ?? fresh));
	}
});
