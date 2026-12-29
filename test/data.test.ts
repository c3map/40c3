import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import type { Venue } from '../src/venue/format.ts';

const HOUR = 3_600_000;

test('an open page asks for the small status file every hour, and only loads the map if it has changed', async () => {
	mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.parse('2026-12-28T10:00:00Z') });
	const stored = new Map<string, string>();
	const connection = { onLine: true };
	const asked: string[] = [];
	const server = { version: 'a', checkedAt: '2026-12-28T09:20:00Z', map: 'a', hasStatus: true, wait: Promise.resolve() };
	const load = async (url: string) => {
		const name = url.split('/').pop()!;
		asked.push(name);
		if (name === 'status.json') await server.wait;
		if (name === 'status.json') return server.hasStatus ? Response.json({ version: server.version, checkedAt: server.checkedAt }) : new Response('', { status: 404 });
		return Response.json({ version: server.map, format: 3, fetchedAt: '2026-12-27T19:42:00Z', paths: {}, talks: {} });
	};
	const globals = {
		document: { baseURI: 'https://example.org/map/', visibilityState: 'visible', addEventListener() {} },
		window: { addEventListener() {} },
		navigator: connection,
		localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) },
		fetch: load,
	};
	for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true });
	const { keepUpdated, lastUpdate, loadVenue } = await import('../src/venue/data.ts');

	let answer = () => {};
	server.wait = new Promise((resolve) => (answer = resolve));
	const first = await loadVenue();
	let shown = first.venue;
	const updated = () => lastUpdate(shown).toISOString().slice(11, 16);
	const changes: (string | undefined)[] = [];
	let checks = 0;
	keepUpdated(first, (venue: Venue) => changes.push((shown = venue).version), () => checks++);
	const wait = async (time: number) => {
		asked.length = 0;
		mock.timers.tick(time);
		for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
		return asked.join(' ');
	};
	assert.deepEqual(asked.sort(), ['status.json', 'venue.json']);
	assert.equal(updated(), '19:42', 'the map does not wait for the status');
	answer();
	assert.equal(await wait(0), '', 'nothing is loaded twice');
	assert.deepEqual([updated(), checks], ['09:20', 1]);

	assert.equal(await wait(HOUR - 60_000), '', 'nothing for an hour');
	server.checkedAt = '2026-12-28T10:20:00Z';
	assert.equal(await wait(60_000), 'status.json');
	assert.deepEqual([updated(), checks, changes.length], ['10:20', 2, 0]);

	Object.assign(server, { version: 'b', map: 'b', checkedAt: '2026-12-28T11:20:00Z' });
	assert.equal(await wait(HOUR), 'status.json venue.json');
	assert.deepEqual([updated(), checks, changes], ['11:20', 3, ['b']]);

	connection.onLine = false;
	assert.equal(await wait(HOUR), '');
	assert.equal(updated(), '11:20', 'the time stays while there is no connection');
	connection.onLine = true;

	Object.assign(server, { version: 'c', checkedAt: '2026-12-28T13:20:00Z' });
	assert.equal(await wait(60_000), 'status.json venue.json');
	assert.deepEqual([updated(), changes], ['11:20', ['b']], 'the server still sends the old map');

	Object.assign(server, { map: 'c', hasStatus: false });
	assert.equal(await wait(HOUR), 'status.json');
	server.hasStatus = true;
	assert.equal(await wait(60_000), 'status.json venue.json', 'the next try is a minute later');
	assert.deepEqual([updated(), changes], ['13:20', ['b', 'c']]);
	mock.timers.reset();
});
