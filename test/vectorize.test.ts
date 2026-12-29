import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Point } from '../src/venue/format.ts';
import { areaOf, grow, paint, polygonsOf, seamsOf, type Mask } from '../scripts/vectorize.ts';

const empty = (width = 200, height = 160): Mask => ({ width, height, data: new Uint8Array(width * height) });
const near = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** The largest distance of a corner to the nearest one of the other ring. */
const worst = (ring: Point[], expected: Point[]) => Math.max(...expected.map((p) => Math.min(...ring.map((q) => near(p, q)))));

test('a rotated room gets four sharp corners again', () => {
	const room: Point[] = [[40, 20], [150, 62], [120, 140], [10, 98], [40, 20]];
	const mask = empty();
	paint(mask, room);
	const [polygon, ...others] = polygonsOf(mask);
	assert.equal(others.length, 0);
	assert.equal(polygon.length, 1);
	assert.equal(polygon[0].length, 5);
	assert.ok(worst(polygon[0], room) < 0.7, `${worst(polygon[0], room)} pixels`);
});

test('walls around a room have a hole, and a door divides them', () => {
	const mask = empty();
	paint(mask, [[20, 20], [120, 20], [120, 100], [20, 100], [20, 20]]);
	paint(mask, [[26, 26], [114, 26], [114, 94], [26, 94], [26, 26]], 0);
	assert.deepEqual(polygonsOf(mask).map((p) => p.map((r) => r.length)), [[5, 5]]);
	paint(mask, [[60, 18], [75, 18], [75, 28], [60, 28], [60, 18]], 0);
	const [walls, ...others] = polygonsOf(mask);
	assert.equal(others.length, 0);
	assert.deepEqual(walls.map((r) => r.length), [13]);
	assert.ok(Math.abs(areaOf(walls[0]) - (100 * 80 - 88 * 68 - 15 * 6)) < 20);
});

test('shapes that only touch at a corner stay apart, and specks are left out', () => {
	const mask = empty(20, 20);
	paint(mask, [[2, 2], [6, 2], [6, 6], [2, 6], [2, 2]]);
	paint(mask, [[6, 6], [10, 6], [10, 10], [6, 10], [6, 6]]);
	mask.data[15 * 20 + 15] = 1;
	assert.equal(polygonsOf(mask).length, 2);
});

test('growing and shrinking closes small gaps', () => {
	const mask = empty(60, 40);
	paint(mask, [[10, 10], [28, 10], [28, 30], [10, 30], [10, 10]]);
	paint(mask, [[31, 10], [50, 10], [50, 30], [31, 30], [31, 10]]);
	assert.equal(polygonsOf(mask).length, 2);
	const [closed, ...others] = polygonsOf(grow(grow(mask, 3), -3));
	assert.equal(others.length, 0);
	assert.ok(Math.abs(areaOf(closed[0]) - 40 * 20) < 5);
});

test('corners that were cut off come back, but round columns stay round', () => {
	const mask: Mask = { width: 120, height: 120, data: new Uint8Array(120 * 120) };
	paint(mask, [[10, 10], [84, 10], [90, 16], [90, 70], [10, 70], [10, 10]]);
	const [[room]] = polygonsOf(mask);
	assert.equal(room.length, 5, 'four corners');
	assert.ok(room.some(([x, y]) => Math.hypot(x - 90, y - 10) < 1), 'also the one that was cut off');
	mask.data.fill(0);
	paint(mask, Array.from({ length: 13 }, (_, i): Point => [60 + 9 * Math.cos((i * Math.PI) / 6), 60 + 9 * Math.sin((i * Math.PI) / 6)]));
	const [[column]] = polygonsOf(mask);
	assert.ok(Math.abs(areaOf(column) - 243) < 12, `${areaOf(column)} instead of 243`);
});

test('a seam is only where two buildings touch', () => {
	const [own, all] = [empty(), empty()];
	for (const mask of [own, all]) paint(mask, [[20, 20], [60, 20], [60, 100], [20, 100], [20, 20]]);
	assert.deepEqual(seamsOf(own, all, 4), []);
	paint(all, [[60, 20], [120, 20], [120, 70], [60, 70], [60, 20]]);
	const [seam, ...others] = seamsOf(own, all, 4);
	assert.equal(others.length, 0);
	const [top, bottom] = seam.toSorted((a, b) => a[1] - b[1]);
	assert.ok(near(top, [60, 20]) < 2 && near(bottom, [60, 70]) < 2, JSON.stringify(seam));
});
