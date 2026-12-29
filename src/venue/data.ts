import type { Status, Venue } from './format.ts';

const VENUE_URL = () => new URL('venue.json', document.baseURI).href;
const STATUS_URL = () => new URL('status.json', document.baseURI).href;
// The prefix is from the first address on github.io, where all projects of a user share their storage.
const CACHE = '40c3nav-venue';
const CHECKED_KEY = '40c3nav-checked';
const UPDATED_KEY = '40c3nav-updated';
const HOUR = 60 * 60 * 1000;

export interface Loaded {
	venue: Venue;
	text: string;
}

function parse(text: string): Loaded {
	const venue = JSON.parse(text) as Venue;
	// Data that an older version of this page has stored contains no paths or talks.
	if (venue.format !== 3 || !venue.paths || !venue.talks) throw new Error('The venue data has an unknown format.');
	return { venue, text };
}

/** The Cache API only exists on https and localhost, and can be blocked. The map also works without it. */
async function openCache(): Promise<Cache | undefined> {
	try {
		return await caches.open(CACHE);
	} catch {
		return undefined;
	}
}

async function fromCache(): Promise<Loaded | undefined> {
	try {
		const response = await (await openCache())?.match(VENUE_URL());
		return response && parse(await response.text());
	} catch {
		return undefined;
	}
}

let lastCheck = 0;
let updatedAt: string | undefined;
function rememberCheck({ venue }: Loaded, status: Status): void {
	lastCheck = Date.now();
	// Right after a publication, the server can still send the old map.
	if (status.version === venue.version) updatedAt = status.checkedAt;
	try {
		localStorage.setItem(CHECKED_KEY, String(lastCheck));
		if (updatedAt) localStorage.setItem(UPDATED_KEY, updatedAt);
	} catch {
		// Then the next visit simply checks again.
	}
}

/** When this map was the same as c3nav's the last time, as far as this browser knows. */
export const lastUpdate = (venue: Venue): Date => new Date(updatedAt ?? venue.fetchedAt);

/**
 * GitHub marks all files as new after every publication, so the browser would load the whole map every hour. This small
 * file says whether that is necessary.
 */
async function loadStatus(): Promise<Status> {
	const response = await fetch(STATUS_URL(), { cache: 'no-cache', signal: AbortSignal.timeout(30_000) });
	if (!response.ok) throw new Error(`The status could not be loaded (HTTP ${response.status}).`);
	return response.json();
}
/** On the first visit, it is loaded together with the map, but the map does not wait for it. */
let firstStatus: Promise<Status | undefined> | undefined;

async function fromServer(): Promise<Loaded> {
	// "no-cache" still lets the server answer "not modified".
	const response = await fetch(VENUE_URL(), { cache: 'no-cache', signal: AbortSignal.timeout(30_000) });
	if (!response.ok) throw new Error(`The venue data could not be loaded (HTTP ${response.status}).`);
	// Parse first, so that a broken answer never replaces good data.
	const loaded = parse(await response.text());
	try {
		await (await openCache())?.put(VENUE_URL(), new Response(loaded.text, { headers: { 'Content-Type': 'application/json' } }));
	} catch (error) {
		console.warn('The venue data could not be stored.', error);
	}
	return loaded;
}

/** Stored data if there is any, so that the map opens at once and without a connection. */
export async function loadVenue(): Promise<Loaded> {
	const cached = await fromCache();
	if (!cached) {
		firstStatus = loadStatus().catch(() => undefined);
		return fromServer();
	}
	try {
		lastCheck = Number(localStorage.getItem(CHECKED_KEY)) || 0;
		updatedAt = localStorage.getItem(UPDATED_KEY) ?? undefined;
	} catch {
		// Leaves 0, which means "check now".
	}
	return cached;
}

/**
 * Looks for new data once an hour while there is a connection. It compares the clock every minute instead of
 * using one long timer, because timers stand still while a computer sleeps.
 */
export function keepUpdated(current: Loaded, onChange: (venue: Venue) => void, onCheck: () => void): void {
	let busy = false;
	const check = async () => {
		if (busy || !navigator.onLine || Date.now() - lastCheck < HOUR) return;
		busy = true;
		try {
			const status = (await firstStatus) ?? (await loadStatus());
			firstStatus = undefined;
			const old = current;
			if (status.version !== old.venue.version) current = await fromServer();
			rememberCheck(current, status);
			if (current.text !== old.text) onChange(current.venue);
			onCheck();
		} catch (error) {
			console.warn('No update now, trying again in a minute.', error);
		} finally {
			busy = false;
		}
	};
	setInterval(check, 60_000);
	window.addEventListener('online', check);
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') check();
	});
	check();
}
