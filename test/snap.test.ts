import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Point } from '../src/venue/format.ts';
import { isAllowed } from '../tools/compare/server.ts';
import { snap, square } from '../tools/compare/snap.ts';

const wall: Point[] = [[0, 0], [10, 0], [10, 5]];

test('a corner snaps to other corners first, then to edges', () => {
	assert.deepEqual(snap([9.6, 0.3], [wall], 1).point, [10, 0]);
	assert.deepEqual(snap([5, 0.4], [wall], 1), { point: [5, 0], along: [1, 0] });
	assert.deepEqual(snap([5, 2], [wall], 1).point, [5, 2]);
});

test('right angles follow the line before', () => {
	assert.deepEqual(square([8, 1], [2, 0]), [8, 0]);
	assert.deepEqual(square([3, 7], [2, 0]), [2, 7]);
	const s = Math.SQRT1_2;
	const [x, y] = square([4, 5], [0, 0], [s, s]);
	assert.ok(Math.abs(x - 4.5) < 1e-9 && Math.abs(y - 4.5) < 1e-9);
	const [u, v] = square([-4, 5], [0, 0], [s, s]);
	assert.ok(Math.abs(u + 4.5) < 1e-9 && Math.abs(v - 4.5) < 1e-9);
});

test('only the comparison page itself can save shapes', () => {
	assert.ok(isAllowed('localhost:5173', 'http://localhost:5173'));
	assert.ok(!isAllowed('localhost:5173', 'https://example.org'));
	assert.ok(!isAllowed('example.org:5173', 'http://example.org:5173'));
	assert.ok(!isAllowed('localhost:5173', undefined));
});
