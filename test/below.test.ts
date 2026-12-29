import assert from 'node:assert/strict';
import { test } from 'node:test';
import { belowShapes, clip, cut, triangles } from '../src/map/below.ts';
import { encodePath, type Point, type Shape, type Venue } from '../src/venue/format.ts';

const area = (ring: Point[]) => Math.abs(ring.reduce((sum, [x, y], i) => sum + x * ring[(i + 1) % ring.length][1] - y * ring[(i + 1) % ring.length][0], 0)) / 2;
const sum = (rings: Point[][]) => Math.round(rings.reduce((s, r) => s + area(r), 0) * 1000) / 1000;
const box = (x: number, y: number, w: number, h: number): Point[] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
/** Not convex, area 75. */
const corner: Point[] = [[0, 0], [10, 0], [10, 5], [5, 5], [5, 10], [0, 10], [0, 0]];

test('polygons are cut into triangles that cover the same area', () => {
	for (const ring of [corner, [...corner].reverse(), box(0, 0, 4, 3), [[0, 0], [5, 0], [10, 0], [10, 10], [0, 10], [0, 0]] as Point[]]) {
		assert.equal(sum(triangles(ring)), sum([ring]));
	}
});

test('only the part inside an opening remains', () => {
	const inOpening = (ring: Point[]) => sum(triangles(corner).map((t) => clip(ring, t)));
	assert.equal(inOpening(box(2, 2, 1, 1)), 1);
	assert.equal(inOpening(box(4, 4, 4, 4)), 7, 'the corner outside is cut off');
	assert.equal(inOpening(box(6, 6, 3, 3)), 0);
	assert.equal(inOpening(box(-5, -5, 30, 30)), 75);
});

test('a cut hole becomes a part of the outline', () => {
	const size = (polygons: Point[][][]) => sum(polygons.map((p) => p[0])) - sum(polygons.flatMap((p) => p.slice(1)));
	const wall = [box(0, 0, 20, 20), box(1, 1, 18, 18)];
	const left = box(-5, -5, 15, 30).slice(0, -1);
	assert.deepEqual(cut(wall, left).map((p) => p.length), [1], 'one shape around the hole');
	assert.equal(size(cut(wall, left)), 38);
	assert.equal(size(cut(wall.map((r) => r.toReversed()), left)), 38, 'in whatever direction the rings turn');
	assert.equal(cut(wall, box(5, -5, 5, 30).slice(0, -1)).length, 2, 'the wall above and the one below');
	assert.deepEqual(cut(wall, box(-5, -5, 30, 30).slice(0, -1)).map((p) => p.length), [2], 'the hole stays if it is not cut');
	assert.deepEqual(cut(wall, box(5, 5, 5, 5).slice(0, -1)), [], 'nothing in the middle');
	assert.deepEqual(cut(wall, box(-5, -5, 5.01, 30).slice(0, -1)), [], 'no needles');
	const pieces = triangles(corner).flatMap((t) => cut([box(-5, -5, 30, 30), box(2, 2, 5, 5)], t));
	assert.equal(size(pieces), 75 - 21);
});

test('one can look through several floors, but only through their openings', () => {
	const shape = (level: number, ring: Point[], id = 0): Shape => [level, [encodePath(ring, true)], id];
	const venue = {
		levels: [1, 2, 3].map((id) => ({ id, label: String(id), title: '', index: '' })),
		halls: [], ramps: [], areas: [], columns: [], stairs: [],
		rooms: [shape(1, box(0, 0, 20, 20), 10), shape(2, box(0, 0, 20, 20), 20), shape(3, box(0, 0, 20, 20), 30)],
		holes: [shape(2, box(2, 2, 6, 6)), shape(3, box(0, 0, 5, 5))],
		obstacles: [shape(1, box(3, 3, 1, 1)), shape(1, box(7, 7, 4, 4)), shape(1, box(12, 12, 1, 1)), shape(2, box(1, 0, 1, 1))],
	} as unknown as Venue;
	const seen = (level: number, part: string) => sum(belowShapes(venue, level).filter((b) => b.part === part && !b.isLine).map((b) => b.rings[0]));
	assert.equal(seen(1, 'obstacle'), 0);
	assert.equal(seen(2, 'obstacle'), 2, 'one table, and the corner of another one');
	assert.equal(seen(3, 'obstacle'), 2, 'one table two floors below, and one on the floor below');
	assert.equal(seen(3, 'shade'), 25, 'also the lowest floor is only darkened once');
	const lines = belowShapes(venue, 2).filter((b) => b.part === 'obstacle' && b.isLine).flatMap((b) => b.rings);
	const length = lines.flatMap((l) => l.slice(1).map((p, i) => Math.hypot(p[0] - l[i][0], p[1] - l[i][1]))).reduce((a, b) => a + b, 0);
	assert.equal(Math.round(length * 100) / 100, 6, 'the outline of one table, and two edges of the other one, but not where it is cut');
});

test('a mezzanine with a few rooms does not hide the floor below it', () => {
	const shape = (level: number, ring: Point[]): Shape => [level, [encodePath(ring, true)], 0];
	const hall = box(0, 0, 20, 20);
	const venue = {
		levels: [1, 2, 3].map((id) => ({ id, label: String(id), title: '', index: '' })),
		halls: [shape(1, hall), shape(3, hall)], closed: [shape(2, hall)], ramps: [], areas: [], columns: [], stairs: [],
		rooms: [shape(1, hall), shape(2, box(0, 0, 3, 3)), shape(3, hall)],
		holes: [shape(3, box(0, 0, 10, 10))],
		obstacles: [shape(1, box(5, 5, 1, 1))],
	} as unknown as Venue;
	const parts = belowShapes(venue, 3).filter((b) => !b.isLine).map((b) => `${b.part} ${sum([b.rings[0]])}`);
	assert.deepEqual(parts, ['ground 100', 'hall 50', 'hall 50', 'room 50', 'room 50', 'obstacle 1', 'room 9', 'shade 100']);
});

test('escalators lie on top of everything on the floor below them, and are not darkened', () => {
	const shape = (level: number, ring: Point[], id = 0): Shape => [level, [encodePath(ring, true)], id];
	const venue = {
		levels: [{ id: 1, label: '0' }, { id: 9, label: '0-1', parent: 1 }, { id: 2, label: '1' }],
		halls: [], areas: [shape(1, box(0.5, 0.5, 8, 8), 5)], columns: [shape(1, box(2, 2, 1, 1))],
		rooms: [shape(1, box(0, 0, 20, 20), 10), shape(9, box(1, 1, 5, 2), 90), shape(2, box(0, 0, 20, 20), 20)],
		stairs: [], ramps: [], obstacles: [shape(9, box(1, 1, 5, 0.5)), shape(1, box(2, 2, 2, 1))], holes: [shape(2, box(0, 0, 10, 10))],
	} as unknown as Venue;
	const all = belowShapes(venue, 2);
	const order = all.filter((b) => !b.isLine).map((b) => `${b.part} ${sum([b.rings[0]])}${b.isBright ? ' bright' : ''}`);
	assert.deepEqual(order.slice(-6), ['area 64', 'obstacle 2', 'column 1', 'shade 100', 'room 10 bright', 'obstacle 2.5 bright']);
	assert.deepEqual(all.filter((b) => b.isLine).map((b) => [b.part, b.isBright]), [['obstacle', true]], 'no outlines of what is below the escalator');
});
