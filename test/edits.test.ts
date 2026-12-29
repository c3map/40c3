import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkEdits, formatEdits } from '../scripts/edits.ts';
import { createFloor } from '../src/routing/floor.ts';
import type { Point } from '../src/venue/format.ts';

const shape = (kind: string, type: string, coordinates: unknown, level: unknown = '0') =>
	({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { kind, level, note: 'seen on day 1' }, geometry: { type, coordinates } }] });
const wall = shape('wall', 'LineString', [[9.97, 53.56], [9.971234567891, 53.56]]);

test('our own shapes are valid', () => {
	const text = readFileSync(new URL('../scripts/edits.geojson', import.meta.url), 'utf8');
	assert.doesNotThrow(() => checkEdits(JSON.parse(text)));
});

test('shapes keep their notes, and saving them twice changes nothing', () => {
	const edits = checkEdits(wall);
	assert.equal(edits.features[0].properties.note, 'seen on day 1');
	assert.deepEqual(edits.features[0].geometry.coordinates, [[9.97, 53.56], [9.9712346, 53.56]]);
	assert.deepEqual(checkEdits(JSON.parse(formatEdits(edits))), edits);
	assert.deepEqual(checkEdits(JSON.parse(formatEdits({ type: 'FeatureCollection', features: [] }))).features, []);
	assert.equal(checkEdits(shape('door', 'LineString', [[9, 53], [9, 54]], 1)).features[0].properties.level, '1');
});

test('mistakes are explained', () => {
	const wrong: [unknown, RegExp][] = [
		[{}, /FeatureCollection/],
		[shape('window', 'LineString', [[9, 53], [9, 54]]), /Shape 1: "kind"/],
		[shape('wall', 'LineString', [[9, 53], [9, 54]], null), /"level" is missing/],
		[shape('closed', 'LineString', [[9, 53], [9, 54]]), /a closed has to be a Polygon/],
		[shape('closed', 'Polygon', [[[9, 53], [9, 54], [9, 53]]]), /too few corners/],
		[shape('wall', 'LineString', [[9, 53], ['a', 54]]), /no coordinates/],
	];
	for (const [data, message] of wrong) assert.throws(() => checkEdits(data), message);
});

test('one can walk through a door, but not through the wall', () => {
	const outline: Point[] = [[0, 0], [40, 0], [40, 20], [0, 20], [0, 0]];
	const plan = { outline, closed: [], slow: [], private: [], obstacles: [[[20, -1], [20, 21]] as Point[]], ways: [] };
	const cross = (doors: Point[][]) => {
		const floor = createFloor({ ...plan, doors });
		return floor.walk(floor.near([[2, 10]], 3)!, floor.near([[38, 10]], 60)!)?.points;
	};
	const through = cross([[[20, 3], [20, 4.5]]])!;
	assert.ok(through.at(-1)![0] > 37);
	const at = through.findIndex(([x]) => x > 20);
	const [[ax, ay], [bx, by]] = [through[at - 1], through[at]];
	const y = ay + ((20 - ax) / (bx - ax)) * (by - ay);
	assert.ok(y > 2.5 && y < 5, `through the wall at ${y}`);
	assert.ok(!cross([])?.some(([x]) => x > 20));
});
