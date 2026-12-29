import assert from 'node:assert/strict';
import { test } from 'node:test';
import { joinRoutes, type RouteAnswer } from '../scripts/network.ts';
import { encodePath, type Location, type Point, type Venue } from '../src/venue/format.ts';
import { surroundings } from '../src/venue/places.ts';
import { createRouter, stopAtLocation, stopAtPoint, stopFromKey } from '../src/routing/route.ts';

const place = (id: number, type: Location['type'], level: number, en: string, more: Partial<Location> = {}): Location => ({ id, type, level, tier: 'minor', en, ...more });
const cm = (x: number, y: number): Point => [x * 100, y * 100];

/**
 * Two floors. Upstairs is reached by an escalator at x = 50 that only goes up, stairs at x = 100, and an elevator at
 * x = 0. The stairwells belong to a level in between.
 */
const venue = {
	levels: [
		{ id: 1, label: '0', title: 'Level 0', index: '0' },
		{ id: 2, label: '0-1', title: 'Level 0 → 1', index: '0-1', parent: 1 },
		{ id: 3, label: '1', title: 'Level 1', index: '1' },
	],
	locations: [
		place(10, 'space', 1, 'Hall'), place(11, 'space', 2, 'Stairwell'), place(12, 'space', 3, 'Gallery'), place(13, 'space', 1, 'Yard'),
		place(20, 'poi', 1, 'Table', { point: cm(2, 5), room: 10 }),
		place(21, 'poi', 3, 'Sofa', { point: cm(60, 4), room: 12, slug: 'sofa' }),
		place(22, 'poi', 1, 'Island', { point: cm(500, 500), room: 13 }),
		place(23, 'area', 1, 'Habitat', { room: 10 }),
	],
	rooms: [], areas: [[1, [encodePath([[45, 3], [55, 3], [55, 20], [45, 20], [45, 3]], true)], 23]],
	paths: {
		points: [
			[10, ...cm(0, 0), 0], [10, ...cm(50, 0), 0], [10, ...cm(100, 0), 0],
			[11, ...cm(50, 10), 0], [11, ...cm(100, 10), 0],
			[12, ...cm(0, 0), 500], [12, ...cm(50, 0), 500], [12, ...cm(100, 0), 500],
		],
		links: [[0, 1, 0], [1, 2, 0], [1, 3, 0], [3, 6, 2], [2, 4, 0], [4, 7, 1], [5, 6, 0], [6, 7, 0], [0, 5, 3]],
	},
} as unknown as Venue;
const route = createRouter(venue);
const stop = (id: number) => stopAtLocation(venue, venue.locations.find((l) => l.id === id)!);

test('a route uses the escalator upwards, but not against its direction', () => {
	const up = route(stop(20), stop(21))!;
	assert.deepEqual(up.parts.map((p) => p.level), [1, 3]);
	assert.deepEqual(up.steps.map((s) => s.text), ['Walk through Hall', 'Take the escalator up to Level 1']);
	const down = route(stop(21), stop(20))!;
	assert.deepEqual(down.steps.map((s) => s.text), ['Walk through Gallery', 'Take the stairs down to Level 0', 'Walk through Hall']);
	assert.ok(down.distance > up.distance);
});

test('elevators are only the last resort', () => {
	// The elevator would be much shorter.
	assert.ok(route(stopAtPoint(venue, 3, [0, 0]), stop(20))!.steps.every((s) => !s.text.includes('elevator')));
	const links = venue.paths.links.filter(([, , way]) => way === 0 || way === 3);
	const other = createRouter({ ...venue, paths: { ...venue.paths, links } })(stop(21), stop(20))!;
	assert.ok(other.steps.some((s) => s.text === 'Take the elevator down to Level 0'));
	assert.ok(other.distance < 200, 'the penalty must not count as distance');
});

test('the line is complete, and the ends reach the places', () => {
	const { distance, parts, joins } = route(stop(20), stop(23))!;
	assert.deepEqual(parts, [{ level: 1, points: [[0, 0], [50, 0]] }]);
	assert.deepEqual(joins, [{ level: 1, points: [[2, 5], [0, 0]] }, { level: 1, points: [[50, 0], [50, 3]] }]);
	assert.ok(Math.abs(distance - (Math.hypot(2, 5) + 50 + 3)) < 0.01);
});

test('an open hall is crossed directly, also from a place outside of it', () => {
	const hall: Point[] = [[0, 0], [60, 0], [60, 40], [0, 40], [0, 0]];
	const open = {
		levels: [{ id: 1, label: '0', title: 'Level 0', index: '0' }],
		locations: [
			place(10, 'space', 1, 'Hall'), place(11, 'space', 1, 'Yard'), place(12, 'space', 1, 'Niche'),
			place(20, 'poi', 1, 'Table', { point: cm(55, 35), room: 10 }),
			place(21, 'poi', 1, 'Sofa', { point: cm(5, 42), room: 12 }),
		],
		rooms: [[1, [encodePath(hall, true)], 10]], halls: [[1, [encodePath(hall, true)], 0]],
		areas: [], obstacles: [], columns: [], holes: [], stairs: [],
		// The only known path leads from the sofa to a door at the other end of the hall.
		paths: { points: [[10, ...cm(5, 38), 0], [10, ...cm(5, 2), 0], [11, ...cm(5, -2), 0]], links: [[0, 1, 0], [1, 2, 0]] },
	} as unknown as Venue;
	const { distance } = createRouter(open)(stopAtLocation(open, open.locations[4]), stopAtLocation(open, open.locations[3]))!;
	assert.ok(distance < 1.1 * Math.hypot(50, 7), `${distance} m`);
});

test('places far from all paths have no route', () => {
	assert.equal(route(stop(20), stop(22)), undefined);
	assert.equal(route(stop(22), stop(20)), undefined);
});

test('stops survive in links', () => {
	assert.equal(stopFromKey(venue, stop(21).key)?.name, 'Sofa');
	assert.equal(stop(21).official, 'sofa');
	const point = stopAtPoint(venue, 3, [12.34, 5]);
	assert.equal(point.official, 'c:1:12.3:5.0');
	assert.deepEqual(stopFromKey(venue, point.key)?.shapes, [[[12.3, 5]]]);
	for (const key of ['999', '1', '2:5:5', 'x:y:z', '']) assert.equal(stopFromKey(venue, key), undefined, key);
});

const item = (id: number | null, x: number, y: number, more = {}): RouteAnswer['items'][number] => ({ id, coordinates: [x, y, 0], ...more });

test('collected routes become one network', () => {
	const network = joinRoutes('key', [
		{ items: [item(null, 9, 9, { space: { id: 7 } }), item(2, 0, 0), item(1, 10, 0), item(3, 20, 0, { waytype: { id: 2 }, space: { id: 8 } })] },
		{ items: [item(1, 10, 0, { space: { id: 7 } }), item(2, 0, 0)] },
	]);
	assert.deepEqual(network.nodes, [[1, 7, 10, 0, 0], [2, 7, 0, 0, 0], [3, 8, 20, 0, 0]]);
	assert.deepEqual(network.edges, [[1, 2, 0], [1, 3, 2]]);
});

test('a position is described by the nearest place on the same floor', () => {
	const names = (level: number, x: number, y: number) => {
		const { near, room } = surroundings({ ...venue, rooms: [[1, [encodePath([[0, -5], [200, -5], [200, 30], [0, 30], [0, -5]], true)], 10]] }, level, [x, y]);
		return [near?.en, room?.en];
	};
	assert.deepEqual(names(1, 50, 10), ['Habitat', 'Hall'], 'inside');
	assert.deepEqual(names(1, 58, 10), ['Habitat', 'Hall'], 'next to it');
	assert.deepEqual(names(1, 100, 10), [undefined, 'Hall'], 'too far away');
	assert.deepEqual(names(3, 61, 4), ['Sofa', undefined], 'another floor');
	assert.equal(stopAtPoint(venue, 1, [58, 10]).name, 'Point near Habitat');
	assert.equal(stopFromKey(venue, '1:300:300')?.name, 'Point on the map');
});
