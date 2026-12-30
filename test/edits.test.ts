import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
	applyEdits, CATEGORY_PROPERTIES, checkAddition, checkCategory, checkCorrection, checkEdit, checkWall, FOLDERS, isKnownId, outdatedEdits, SIZES, type Folder,
} from '../scripts/edits.ts';
import { formatLines, parseLines, type Line } from '../scripts/lines.ts';
import { readAdditions, readCategories, readCorrections, readMap } from '../scripts/map.ts';
import { createFloor } from '../src/routing/floor.ts';
import { CATEGORIES, OWN_IDS, type Point } from '../src/venue/format.ts';

const SQUARE = [[[9.97, 53.56], [9.971, 53.56], [9.971, 53.561], [9.97, 53.56]]];
const line = (properties: object, geometry: object | null, id?: number | string) => ({ type: 'Feature', ...(id !== undefined && { id }), properties, geometry });
const point = (lng = 9.97, lat = 53.56) => ({ type: 'Point', coordinates: [lng, lat] });
const path = (...coordinates: unknown[]) => ({ type: 'LineString', coordinates });

test('all files in map/ are valid', () => {
	assert.ok(readCategories().length);
	for (const folder of Object.keys(FOLDERS) as Folder[]) assert.doesNotThrow(() => readAdditions(folder));
	assert.doesNotThrow(() => readCorrections());
	const map = readMap();
	assert.ok(map.rooms.length && map.places.length && map.paths.length);
	for (const list of [map.rooms, map.areas, map.places, map.furniture, map.columns, map.ramps, map.stairs, map.openings]) {
		assert.equal(new Set(list.map((item) => item.id)).size, list.length);
	}
});

test('the examples in map/README.md work', () => {
	const text = readFileSync(new URL('../map/README.md', import.meta.url), 'utf8');
	const examples = [...text.matchAll(/```json\n([^`]+)```/g)].flatMap(([, json]) => parseLines<Line>(json, 'map/README.md'));
	const [categories, objects] = [examples.filter((e) => e.type !== 'Feature'), examples.filter((e) => e.type === 'Feature')];
	assert.deepEqual([categories.length, objects.length], [1, 6]);
	const category = checkCategory(categories[0]);
	for (const example of objects) {
		// Only their format, because c3nav can remove the objects at any time.
		if (isKnownId(example.id)) assert.doesNotThrow(() => checkCorrection(example, () => undefined));
		else if (example.geometry!.type === 'Point') assert.doesNotThrow(() => checkAddition('places', example, category));
		else assert.doesNotThrow(() => checkAddition('areas', example));
	}
	const names = Object.values(FOLDERS).flatMap(({ kinds, properties }) => [...Object.keys(kinds), ...Object.keys(properties)]);
	for (const name of [...names, ...CATEGORY_PROPERTIES, ...Object.keys(SIZES), ...CATEGORIES]) assert.ok(text.includes(`\`${name}\``), `${name} is explained`);
});

test('shapes keep their notes, and saving them twice changes nothing', () => {
	const wall = checkWall(line({ kind: 'wall', level: 0, note: 'seen on day 1' }, path([9.97, 53.56], [9.971234567891, 53.56])));
	assert.deepEqual(wall.properties, { kind: 'wall', level: '0', note: 'seen on day 1' });
	assert.deepEqual(wall.geometry.coordinates, [[9.97, 53.56], [9.9712346, 53.56]]);
	assert.deepEqual(parseLines(formatLines([wall, wall]), 'file', checkWall), [wall, wall]);
	assert.equal(formatLines([]), '');
});

test('files from other programs work', () => {
	const area = checkEdit('areas', line({ id: '1000001', name: 'Lounge', level: '1', subtitle: null, room: null }, { type: 'MultiPolygon', coordinates: [SQUARE] }));
	assert.deepEqual(area, { type: 'Feature', id: 1000001, properties: { name: 'Lounge', level: '1' }, geometry: { type: 'Polygon', coordinates: SQUARE } });
	const text = `\uFEFF${JSON.stringify(line({ kind: 'wall', level: '0' }, path([9, 53], [9, 54])))}\r\n\n\x1e${JSON.stringify(line({ kind: 'door', level: '0' }, path([9, 53], [9, 54])))}`;
	assert.deepEqual(parseLines(text, 'file', checkWall).map((l) => l.properties.kind), ['wall', 'door']);
});

test('mistakes are explained', () => {
	const wrong: [Folder, unknown, RegExp][] = [
		['walls', {}, /not a GeoJSON feature/],
		['walls', { type: 'FeatureCollection', features: [] }, /newline delimited/],
		['walls', line({ kind: 'window', level: '0' }, path([9, 53], [9, 54])), /"kind" has to be one of closed, wall, door/],
		['walls', line({ level: '0' }, path([9, 53], [9, 54])), /"kind" has to be/],
		['walls', line({ kind: 'wall' }, path([9, 53], [9, 54])), /"level" is missing/],
		['walls', line({ kind: 'closed', level: '0' }, path([9, 53], [9, 54])), /a closed has to be a Polygon/],
		['walls', line({ kind: 'closed', level: '0' }, { type: 'Polygon', coordinates: [[[9, 53], [9, 54], [9, 53]]] }), /too few corners/],
		['walls', line({ kind: 'closed', level: '0' }, { type: 'Polygon', coordinates: [[[9, 53], [9, 54], [8, 54], [8, 53]]] }), /last corner/],
		['walls', line({ kind: 'wall', level: '0' }, path([9, 53], ['a', 54])), /no coordinates/],
		['places', line({ nmae: 'Bar' }, null, 951), /"nmae" is unknown\. Possible are .*name/],
		['places', line({ name: 5 }, null, 951), /"name" has to be a text/],
		['areas', line({ name: 'Bar', level: '0' }, { type: 'Polygon', coordinates: SQUARE }), /needs an "id" from 1000000 on/],
		['areas', line({ level: '0' }, { type: 'Polygon', coordinates: SQUARE }, 1000001), /"name" is missing/],
		['places', line({ name: '' }, null, 951), /"name" is empty/],
		['places', line({ name: 'Bar' }, point(), 1000001), /"level" is missing/],
		['places', line({ name: 'Bar', level: '0' }, null, 1000001), /no geometry/],
	];
	for (const [folder, data, message] of wrong) assert.throws(() => checkEdit(folder, data), message);
	assert.throws(() => parseLines(`${JSON.stringify(line({}, null, 1))}\n{"type":`, 'map/corrections.geojsonl'), /^Error: map\/corrections\.geojsonl, line 2: this is not a complete JSON object/);
	assert.throws(() => parseLines('\n{}', 'map/places/x.geojsonl', (data) => checkEdit('places', data)), /x\.geojsonl, line 2: this is not a GeoJSON feature/);
});

const BOXES = checkCategory({ id: 'sticker-boxes', name: 'Sticker box', name_de: 'Stickerbox', icon: 'new_label', color: 'project', size: 'small' });
const box = (properties: object, geometry = point(), id?: number) => checkAddition('places', line({ level: '0', ...properties }, geometry, id), BOXES);

test('a new place only needs a floor and a position', () => {
	const { id, properties } = box({});
	assert.deepEqual(properties, { name: 'Sticker box', name_de: 'Stickerbox', level: '0', category: 'sticker-boxes' });
	assert.equal(id, box({ note: 'seen on day 1', description: 'Next to the door' }).id, 'links stay the same');
	assert.ok(Number(id) >= OWN_IDS && Number(id) < 2 ** 31);

	const others = [box({}, point(9.9700001)), box({ level: '1' }), checkAddition('places', line({ level: '0' }, point()), { ...BOXES, id: 'art' })];
	assert.equal(new Set([id, ...others.map((o) => o.id)]).size, 4);
	const many = Array.from({ length: 2000 }, (_, i) => box({}, point(9.97 + (i % 50) / 1e5, 53.56 + Math.floor(i / 50) / 1e5)).id);
	assert.equal(new Set(many).size, many.length);

	const named = box({ name: 'Rainbow box' }, point(), 1000001);
	assert.deepEqual([named.id, named.properties.name, named.properties.name_de], [1000001, 'Rainbow box', undefined], 'not the German name of the category');
	assert.throws(() => box({ groups: ['Assembly'] }), /"groups" is only for the objects of c3nav/);
	assert.throws(() => box({}, point(), 951), /"id" has to be a number from 1000000 on.* map\/corrections\.geojsonl/);
});

test('mistakes in categories are explained', () => {
	const wrong: [object, RegExp][] = [
		[{ id: 'Sticker boxes' }, /"id" has to be made of small letters/],
		[{ id: undefined }, /"id" has to be/],
		[{ name: '' }, /"name" has to be a text/],
		[{ icon: undefined }, /"icon" has to be the name of a symbol/],
		[{ color: '#ff0000' }, /"color" has to be one of help, medical/],
		[{ size: 'huge' }, /"size" has to be one of large, medium, small/],
		[{ colour: 'help' }, /"colour" is unknown\. Possible are id, name/],
	];
	for (const [change, message] of wrong) assert.throws(() => checkCategory({ ...BOXES, ...change }), message);
});

test('a correction finds its object in all of c3nav\'s data', () => {
	const folder = (data: unknown, known?: Folder) => checkCorrection(data, () => known).folder;
	assert.equal(folder(line({ name: 'Bar' }, null, 951), 'places'), 'places');
	assert.throws(() => folder(line({ outside: true }, null, 951), 'places'), /"outside" is unknown/, 'only possible for rooms');
	// Objects that c3nav has removed.
	const gone = [line({ name: 'Bar' }, null, 951), line({}, point(), 951), line({ hidden: true }, null, 'opening-3-1'), line({ hidden: true }, null, '401-402'), line({ hidden: true }, null, 'obstacle-3')];
	assert.deepEqual(gone.map((data) => folder(data)), ['areas', 'places', 'areas', 'routes', 'furniture']);
	assert.throws(() => folder(line({ name: 'Bar', level: '0' }, point())), /"id" is missing/);
	assert.throws(() => folder(line({ name: 'Bar' }, point(), 1000001)), /1000001 is not from c3nav/);
	assert.throws(() => folder({}), /not a GeoJSON feature/);
});

const BASE = [
	line({ kind: 'place', name: 'Bar', name_de: 'Theke', level: '0', room: 7, groups: [5], icon: 'local_bar' }, point(), 1),
	line({ kind: 'place', name: 'Sofa', level: '0', room: 7 }, point(), 2),
] as Line[];
const apply = (...edits: unknown[]) => {
	const problems: string[] = [];
	return { result: applyEdits(BASE, edits.map((e) => checkEdit('places', e)), (text) => problems.push(text)), problems };
};

test('a correction changes only what it names', () => {
	const { result: [bar, sofa] } = apply(line({ name: 'Tea bar', name_de: null, note: 'new sign' }, null, 1));
	assert.deepEqual(bar.properties, { ...BASE[0].properties, name: 'Tea bar', note: 'new sign' });
	assert.deepEqual([bar.geometry, bar.isDrawn, bar.hasMoved], [BASE[0].geometry, undefined, undefined]);
	assert.equal(sofa, BASE[1]);
	assert.equal(BASE[0].properties.name, 'Bar', 'the original stays as it is');

	const [moved] = apply(line({}, point(9.971), 1)).result;
	assert.deepEqual([moved.properties, moved.geometry.coordinates, moved.isDrawn, moved.hasMoved], [BASE[0].properties, [9.971, 53.56], true, true]);
	const [inOther] = apply(line({ room: 8 }, null, 1)).result;
	assert.deepEqual([inOther.properties.room, inOther.properties.level, inOther.hasMoved], [8, undefined, undefined], 'the floor comes from the room');
	const [shorter] = apply(line({ name_de: '', groups: [] }, null, 1)).result;
	assert.deepEqual(shorter.properties, { kind: 'place', name: 'Bar', level: '0', room: 7 }, 'empty values delete');
	const [other] = apply(line({ groups: ['Lounge'] }, null, 1)).result;
	assert.deepEqual([other.properties.groups, other.properties.icon], [['Lounge'], undefined], 'the symbol comes from the new group');
});

test('objects can be added and removed', () => {
	const { result, problems } = apply(line({ hidden: true }, null, 1), line({ name: 'Swing', level: '1' }, point(), 1000001));
	assert.deepEqual(result.map((l) => l.id), [2, 1000001]);
	assert.deepEqual(problems, []);
	const twice = line({ name: 'Swing', level: '1' }, point(), 1000001);
	assert.throws(() => apply(twice, twice), /Two objects have the id 1000001/);
	assert.throws(() => apply(line({}, { type: 'LineString', coordinates: [[9, 53], [9, 54]] }, 1)), /has to be a Point/);
});

test('an update of c3nav cannot break anything', () => {
	const { result, problems } = apply(line({ name: 'Gone' }, null, 99));
	assert.deepEqual(result.map((l) => l.id), [1, 2]);
	assert.match(problems.join(), /^99 does not exist in c3nav/);

	const change = (id: number, properties: object, geometry = BASE[0].geometry) => BASE.map((l) => (l.id === id ? { ...l, properties: { ...l.properties, ...properties }, geometry } : l));
	const outdated = (edit: unknown, after: Line[]) => outdatedEdits([checkEdit('places', edit)], BASE, after).map((o) => `${o.id} ${o.changes}`);
	assert.deepEqual(outdated(line({ name: 'Tea bar' }, null, 1), change(1, { name: 'Coffee bar' })), ['1 name']);
	assert.deepEqual(outdated(line({ name: 'Tea bar' }, null, 1), change(1, { icon: 'cup' }, { type: 'Point', coordinates: [1, 2] })), [], 'something else has changed');
	assert.deepEqual(outdated(line({}, point(9.971), 1), change(1, {}, { type: 'Point', coordinates: [1, 2] })), ['1 shape or position']);
	assert.deepEqual(outdated(line({ hidden: true }, null, 1), change(1, { name: 'Coffee bar' })), ['1 name']);
	assert.deepEqual(outdated(line({ name: 'Tea bar' }, null, 1), [BASE[1]]), ['1 removed']);
	assert.deepEqual(outdated(line({ name: 'Swing', level: '1' }, point(), 1000001), []), [], 'our own places are not in c3nav');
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
