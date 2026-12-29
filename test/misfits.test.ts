import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Point } from '../src/venue/format.ts';
import { findMisfits, withoutKnown, type Obstacle, type Room } from '../scripts/misfits.ts';
import type { Network } from '../scripts/network.ts';

const box = (left: number, bottom: number, right: number, top: number): Point[] =>
	[[left, bottom], [right, bottom], [right, top], [left, top], [left, bottom]];
const [FLOOR, ABOVE] = [1, 2];
const hall: Room = { level: FLOOR, name: 'Hall', outline: box(0, 0, 40, 20) };
const lobby: Room = { level: FLOOR, name: 'Lobby', outline: box(40, 0, 60, 20) };
const gallery: Room = { level: ABOVE, name: 'Gallery', outline: box(0, 0, 40, 20) };
const rooms = new Map([[10, hall], [11, lobby], [12, gallery]]);
/** Through the hall, through the door at its edge into the lobby, and up the stairs to the gallery. */
const network: Network = {
	mapUpdate: 'a',
	nodes: [[1, 10, 5, 10, 0], [2, 10, 40.4, 10, 0], [3, 11, 50, 10, 0], [4, 10, 5, 2, 0], [5, 12, 15, 2, 4]],
	edges: [[1, 2, 0], [2, 3, 0], [1, 4, 0], [4, 5, 1]],
};
const obstacle = (kind: Obstacle['kind'], ring: Point[], level = FLOOR, ...holes: Point[][]): Obstacle => ({ kind, level, rings: [ring, ...holes] });
const find = (...obstacles: Obstacle[]) => findMisfits(network, rooms, obstacles).map((m) => `${m.path} ${m.kind} ${m.size.toFixed(1)}`);

test('paths that still fit the map are fine', () => {
	assert.deepEqual(find(), [], 'a door may be on the edge of a room');
	assert.deepEqual(find(obstacle('furniture', box(10, 12, 20, 14))), [], 'next to the path');
	assert.deepEqual(find(obstacle('wall', box(10, 8, 20, 12), ABOVE)), [], 'on another floor');
	assert.deepEqual(find(obstacle('furniture', box(8, 0, 12, 4))), [], 'the stairs themselves');
	assert.deepEqual(find(obstacle('furniture', box(10, 9, 10.1, 11))), [], 'only touched');
	assert.deepEqual(find(obstacle('wall', box(-1, -1, 41, 21), FLOOR, box(-0.5, -0.5, 40.9, 20.5))), [], 'walls around the hall, which are cut out of the shape');
});

test('paths through something new, and paths whose room has changed, are found', () => {
	assert.deepEqual(find(obstacle('furniture', box(10, 9, 13, 11)), obstacle('wall', box(45, 0, 46, 20))), ['1-2 furniture 3.0', '2-3 wall 1.0']);
	const [found] = findMisfits(network, rooms, [obstacle('column', box(20, 9, 22, 11))]);
	assert.deepEqual(found.rooms, ['Hall']);
	assert.ok(Math.hypot(found.at[0] - 21, found.at[1] - 10) < 0.1, 'the position is in the middle of the obstacle');

	const smaller = new Map(rooms).set(11, { ...lobby, outline: box(40, 0, 48, 20) });
	assert.deepEqual(findMisfits(network, smaller, []).map((m) => [m.path, m.kind, m.size]), [['3', 'outside of its room', 2]]);
	const missing = new Map(rooms);
	missing.delete(11);
	assert.deepEqual(findMisfits(network, missing, [obstacle('wall', box(45, 0, 46, 20))]).map((m) => [m.path, m.kind]), [['3', 'missing room']]);
});

test('known places are only reported again if they get worse', () => {
	const at = (right: number) => findMisfits(network, rooms, [obstacle('furniture', box(10, 9, right, 11))]);
	const known = [{ path: '1-2', kind: 'furniture', size: 3 }] as const;
	assert.equal(withoutKnown(at(13), []).length, 1);
	assert.equal(withoutKnown(at(13), [...known]).length, 0);
	assert.equal(withoutKnown(at(13.4), [...known]).length, 0);
	assert.equal(withoutKnown(at(16), [...known]).length, 1);
	assert.equal(withoutKnown(findMisfits(network, rooms, [obstacle('wall', box(10, 9, 13, 11))]), [...known]).length, 1, 'a wall at the same place is new');
});
