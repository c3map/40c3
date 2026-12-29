import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFloor, type FloorPlan } from '../src/routing/floor.ts';
import type { Point } from '../src/venue/format.ts';
import { inside } from '../src/venue/geometry.ts';

const box = (left: number, bottom: number, right: number, top: number): Point[] =>
	[[left, bottom], [right, bottom], [right, top], [left, top], [left, bottom]];

/** A way from the left to the right side of an empty hall, 40 × 20 m. */
function cross(plan: Partial<FloorPlan> = {}, from: Point[] = [[2, 10]], to: Point[] = [[38, 10]]) {
	const floor = createFloor({ outline: box(0, 0, 40, 20), closed: [], slow: [], private: [], obstacles: [], ways: [], ...plan });
	const [a, b] = [floor.near(from, 45), floor.near(to, 45)];
	return a && b && floor.walk(a, b);
}

/** Points every 10 cm along a line. */
const along = (line: Point[]) =>
	line.slice(1).flatMap(([x, y], i) => Array.from({ length: 101 }, (_, k): Point => [line[i][0] + ((x - line[i][0]) * k) / 100, line[i][1] + ((y - line[i][1]) * k) / 100]));

test('an empty hall is crossed in a straight line', () => {
	const walk = cross({}, [[2, 3]], [[38, 17]])!;
	assert.equal(walk.points.length, 2);
	assert.ok(walk.distance < Math.hypot(36, 14) + 1);
});

test('the way leads around tables, and not further than necessary', () => {
	const table = box(18, 4, 22, 14);
	const walk = cross({ obstacles: [table] })!;
	assert.ok(!along(walk.points).some((p) => inside(p, table)));
	// Past the upper end, which is closer.
	assert.ok(walk.distance > 36 && walk.distance < 39, `${walk.distance} m`);
});

test('a thin wall without a gap cannot be crossed, except on a known path', () => {
	const wall: Point[] = [[20, -1], [20, 21]];
	// It ends in front of the wall.
	assert.ok(cross({ obstacles: [wall], ways: [[[2, 10], [5, 10]]] })!.points.every(([x]) => x < 20));
	const walk = cross({ obstacles: [wall], ways: [[[15, 3], [25, 3]]] })!;
	assert.ok(along(walk.points).some(([x, y]) => Math.abs(x - 20) < 0.2 && Math.abs(y - 3) < 0.5));
});

test('other rooms are closed, and private areas are avoided', () => {
	const area = box(15, 5, 25, 20);
	// The grid is only accurate to half a metre.
	const core = box(15.5, 5.5, 24.5, 20);
	for (const plan of [{ closed: [area] }, { private: [area] }]) {
		assert.ok(!along(cross(plan)!.points).some((p) => inside(p, core)), Object.keys(plan)[0]);
	}
	// But one can start in a private area.
	assert.ok(cross({ private: [area] }, [[20, 10]]));
});

test('a place surrounded by tables is reached from the nearest free side', () => {
	const tables = box(10, 5, 20, 15);
	const walk = cross({ obstacles: [tables] }, box(13, 8, 18, 12))!;
	assert.ok(walk.points[0][0] > 20 && walk.points[0][0] < 21.5, `starts at ${walk.points[0]}`);
});
