import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Point } from '../src/venue/format.ts';
import { roomBelow, type Opening, type Room } from '../scripts/openings.ts';

const box = (left: number, bottom: number, right: number, top: number): Point[] =>
	[[left, bottom], [right, bottom], [right, top], [left, top], [left, bottom]];
const LEVELS = [10, 11, 12];
const hall: Room = { id: 1, level: 10, polygons: [[box(0, 0, 100, 60)]] };
const booth: Room = { id: 2, level: 10, polygons: [[box(40, 20, 50, 30)]] };
const gallery: Room = { id: 3, level: 11, polygons: [[box(0, 0, 100, 60)]] };
const roof: Room = { id: 4, level: 12, polygons: [[box(0, 0, 100, 60)]] };
const rooms = [hall, gallery, roof, booth];
/** The middle of the gallery is open, except for a bridge. */
const openings: Opening[] = [{ room: 3, polygons: [[box(10, 10, 90, 50), box(60, 10, 65, 50)]] }];
const below = (point: Point, room: Room, more: Opening[] = [], known = rooms) => roomBelow(point, room, [...openings, ...more], known, LEVELS)?.id;

test('a place over an opening belongs to the room below', () => {
	assert.equal(below([20, 20], gallery), 1);
	assert.equal(below([45, 25], gallery), 2, 'the room that is drawn on top');
	assert.equal(below([20, 20], roof, [{ room: 4, polygons: [[box(10, 10, 90, 50)]] }]), 1, 'through two openings');
});

test('all other places stay where they are', () => {
	assert.equal(below([5, 5], gallery), undefined, 'next to the opening');
	assert.equal(below([62, 30], gallery), undefined, 'on the bridge');
	assert.equal(below([20, 20], roof), undefined, 'the opening is in another room');
	assert.equal(below([20, 20], hall, [{ room: 1, polygons: [[box(10, 10, 90, 50)]] }]), undefined, 'the lowest floor');
	assert.equal(below([20, 20], gallery, [], [gallery]), undefined, 'nothing is known below');
});
