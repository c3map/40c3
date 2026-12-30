import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { append } from '../scripts/additions.ts';
import { checkAddition, checkCategory, checkCorrection } from '../scripts/edits.ts';
import { parseLines } from '../scripts/lines.ts';
import { additionOf, changeOf, MAX_LENGTH, previewOf, restore, type Draft } from '../src/edit/drafts.ts';
import { objectsAt, readCategories, readObjects, type Files } from '../src/edit/objects.ts';
import { additionsOf, bodyOf, issueFor, MAX_LINK, readBody } from '../src/edit/proposal.ts';
import { project, type Venue } from '../src/venue/format.ts';
import { readFiles } from '../tools/editor/server.ts';

const LEVELS = [{ id: 2, label: '0' }, { id: 214, label: '1' }, { id: 820, label: '0-0.5', parent: 2 }];
const CATEGORY = checkCategory({ id: 'test-boxes', name: 'Test box', name_de: 'Testkiste', icon: 'group', color: 'project', size: 'small' });
const venue: Venue = JSON.parse(readFileSync(new URL('../public/venue.json', import.meta.url), 'utf8'));

const feature = (properties: object, geometry: object | null, id?: number | string) => JSON.stringify({ type: 'Feature', ...(id !== undefined && { id }), properties, geometry });
const point = (lng: number, lat: number) => ({ type: 'Point', coordinates: [lng, lat] });
const square = (lng: number, lat: number, size: number) => [[lng, lat], [lng + size, lat], [lng + size, lat + size], [lng, lat + size], [lng, lat]];
const polygon = (...rings: number[][][]) => ({ type: 'Polygon', coordinates: rings });
const draft = (more: Partial<Draft> = {}): Draft => ({ category: CATEGORY.id, level: '0', position: project(venue.projection, 0, 0), texts: {}, ...more });

test('the editor knows what every line in map/ is', () => {
	const objects = readObjects(readFiles(), venue.levels);
	assert.ok(objects.length > 1000);
	for (const { file, row, kind } of objects) assert.match(kind, /^[A-Z]/, `${file}, line ${row}`);
});

test('objects have their floor, their line in the file and their correction', () => {
	const files: Files = {
		'categories.jsonl': JSON.stringify(CATEGORY),
		'corrections.geojsonl': `\n${feature({ name: 'Better' }, null, 5)}`,
		'c3nav/rooms.geojsonl': feature({ level: '1' }, polygon(square(9, 53, 1)), 7),
		'c3nav/places.geojsonl': `${feature({ level: '0-0.5' }, point(9, 53), 5)}\n{"broken\n\n${feature({ level: '9' }, point(9, 53), 6)}`,
		'c3nav/stairs.geojsonl': feature({ room: 7 }, { type: 'LineString', coordinates: [[9, 53], [9, 54]] }),
		'places/test-boxes.geojsonl': feature({ level: '1' }, point(9, 53)),
		'walls/traced.geojsonl': [feature({ kind: 'seam', level: '0' }, point(9, 53)), feature({ kind: 'door', level: '0' }, point(9, 53))].join('\n'),
	};
	const found = readObjects(files, LEVELS).map((o) => [o.file, o.row, o.kind, o.level, o.corrected?.row]);
	assert.deepEqual(found, [
		['c3nav/rooms.geojsonl', 1, 'Room', 214, undefined],
		['c3nav/places.geojsonl', 1, 'Place', 2, 2],
		['c3nav/stairs.geojsonl', 1, 'Step', 214, undefined],
		['places/test-boxes.geojsonl', 1, 'Test box', 214, undefined],
		['walls/traced.geojsonl', 2, 'Door', 2, undefined],
	]);
});

test('a tap finds points and lines nearby first, and then the smallest area', () => {
	const files: Files = {
		'c3nav/areas.geojsonl': [
			feature({ level: '0' }, polygon(square(9, 53, 0.01)), 1),
			feature({ level: '0' }, polygon(square(9.004, 53.004, 0.002)), 2),
			// With a hole at the position.
			feature({ level: '0' }, polygon(square(9.003, 53.003, 0.004), square(9.004, 53.004, 0.002)), 3),
		].join('\n'),
		'c3nav/places.geojsonl': [
			feature({ level: '0' }, point(9.00504, 53.005), 4),
			feature({ level: '0' }, point(9.00502, 53.005), 5),
			feature({ level: '0' }, point(9.006, 53.005), 6),
		].join('\n'),
		'c3nav/stairs.geojsonl': feature({ level: '0' }, { type: 'LineString', coordinates: [[9.00501, 53], [9.00501, 54]] }, 'stairs-1'),
	};
	const objects = readObjects(files, LEVELS);
	assert.deepEqual(objectsAt(objects, [9.005, 53.005], 5).map((o) => o.line.id), ['stairs-1', 5, 4, 2, 1]);
	assert.deepEqual(objectsAt(objects, [9.5, 53.5], 5), []);
});

test('new places become valid lines', () => {
	const [{ file, lines: text }] = additionsOf([draft({ texts: { name: ' Rainbow box ', description: '', note: 'seen' } }), draft({ level: '1' })].map(changeOf));
	assert.equal(file, 'places/test-boxes.geojsonl');
	const [first, second] = parseLines(text, 'file', (data) => checkAddition('places', data, CATEGORY));
	assert.deepEqual([first.properties.name, first.properties.description, first.properties.note], ['Rainbow box', undefined, 'seen']);
	assert.equal(second.properties.name, 'Test box');
	assert.ok(text.endsWith('\n') && !text.includes('Test box'), 'The name of the category is not repeated');
});

test('the editor shows new places like the map will', () => {
	const place = venue.locations.find((l) => l.point && l.room && venue.levels.find((v) => v.id === l.level && !v.parent))!;
	const [x, y] = place.point!;
	const shown = previewOf(draft({ level: venue.levels.find((l) => l.id === place.level)!.label, position: project(venue.projection, x / 100, y / 100), texts: { name: 'Mine' } }), CATEGORY, venue);
	assert.deepEqual([shown.en, shown.level, shown.category, shown.tier, shown.icon], ['Mine', place.level, 'project', 'minor', 'group']);
	assert.ok(shown.point!.every((v, k) => Math.abs(v - place.point![k]) <= 2));
	assert.match(shown.subtitle!, /^Test box, .*Level /);
	assert.match(shown.kind!, /Testkiste/);
});

test('stored places come back, except if they are published or no longer work', () => {
	const kept = draft({ texts: { name: 'Mine' } });
	const onTheMap = draft({ level: '1' });
	const stored = [kept, onTheMap, draft({ category: 'gone' }), draft({ level: '99' }), draft({ position: ['x', 1] as unknown as Draft['position'] }), null, 5];
	assert.deepEqual(restore(JSON.stringify(stored), [CATEGORY], venue, new Set([additionOf(onTheMap, CATEGORY).id])), [kept]);
	for (const text of [null, '', '{}', '{"broken', 'null']) assert.deepEqual(restore(text, [CATEGORY], venue, new Set()), []);
});

test('saving adds lines at the end of a file, but never twice', () => {
	const check = (data: unknown) => checkAddition('places', data, CATEGORY);
	const file = 'places/test-boxes.geojsonl';
	const [first, second] = [draft(), draft({ level: '1' })].map((d) => additionsOf([changeOf(d)])[0].lines);
	assert.deepEqual(append('', first, file, check), { text: first, added: [additionOf(draft(), CATEGORY)] });
	assert.equal(append(first.trimEnd(), second, file, check).text, first + second);
	assert.throws(() => append(first, first, file, check), /already there/);
	assert.throws(() => append('', first + first, file, check), /line 2: it is already there/);
	assert.throws(() => append(first, '{"type":"Feature"}', file, check));
	// Several corrections can be about the same object, and paths have no id.
	const [closed, renamed] = ['{"type":"Feature","id":"1-2","properties":{"hidden":true},"geometry":null}\n', '{"type":"Feature","id":"1-2","properties":{"kind":"stairs"},"geometry":null}\n'];
	const correct = (data: unknown) => checkCorrection(data, () => undefined).line;
	assert.equal(append(closed, renamed, 'corrections.geojsonl', correct).added.length, 1);
	assert.throws(() => append(closed, closed, 'corrections.geojsonl', correct), /already there/);
});

test('the categories of the editor are those of the map', () => {
	assert.ok(readCategories(readFiles()).length);
});

test('an issue contains the lines exactly, whatever GitHub and people do around them', () => {
	const names = ['```', '`map/x`', '"\\n"\n```\n', '🏳️‍🌈 & <b>Kiste</b> @someone #1'];
	const additions = additionsOf([...names.map((name) => draft({ texts: { name } })), draft({ category: 'others' })].map(changeOf));
	assert.equal(additions.length, 2);
	const read = (body: string) => readBody(body).map(({ file, lines }) => ({ file, lines: `${lines}\n` }));
	assert.deepEqual(read(bodyOf(additions)), additions);
	assert.deepEqual(read(`Hello, I saw \`map/nothing\`.\r\n${bodyOf(additions).replaceAll('\n', '\r\n')}\r\n\r\nBye`), additions);
	assert.deepEqual(readBody('Something else\n```\ncode\n```'), []);
});

test('a link to an issue never gets too long', () => {
	const many = Array.from({ length: 60 }, (_, i) => draft({ texts: { name: `Box ${i}` } }));
	const { changes, link } = issueFor(many.map(changeOf), (some) => `Add ${some.length}`);
	assert.ok(changes.length > 10 && changes.length < 60 && link.length <= MAX_LINK);
	const { searchParams, pathname } = new URL(link);
	assert.equal(pathname, '/c3map/40c3/issues/new');
	assert.equal(searchParams.get('title'), `Add ${changes.length}`);
	assert.deepEqual(searchParams.get('body'), bodyOf(additionsOf(changes)));
	// Also with the longest texts in letters that need more space.
	const longest = draft({ texts: Object.fromEntries(Object.entries(MAX_LENGTH).map(([name, length]) => [name, 'ü'.repeat(length)])) });
	assert.ok(issueFor([longest, longest].map(changeOf), () => 'Add a place: Bottle drop point').link.length <= MAX_LINK);
	assert.equal(issueFor([changeOf(draft())], () => '').changes.length, 1);
});
