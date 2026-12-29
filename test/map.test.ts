import assert from 'node:assert/strict';
import { test } from 'node:test';
import { convertMap } from '../scripts/c3nav.ts';
import { parseLines, type Line } from '../scripts/lines.ts';
import type { PathLine } from '../scripts/map.ts';
import { linesOf, networkOf, type Network } from '../scripts/network.ts';
import { middleOf, roomAt } from '../scripts/openings.ts';
import { exactInverse } from '../scripts/projection.ts';
import type { Point } from '../src/venue/format.ts';

const box = (left: number, bottom: number, right: number, top: number): Point[] =>
	[[left, bottom], [right, bottom], [right, top], [left, top], [left, bottom]];
const [GROUND, BETWEEN, ABOVE] = [2, 419, 214];
const floorOf = (level: number) => (level === BETWEEN ? GROUND : level);
const HALL = { id: 10, level: GROUND, polygons: [[box(0, 0, 40, 20), box(18, 8, 22, 12)]] };
const BOOTH = { id: 11, level: GROUND, polygons: [[box(2, 2, 6, 6)]] };
const STAIRS = { id: 12, level: BETWEEN, polygons: [[box(30, 0, 34, 20)]] };
const GALLERY = { id: 13, level: ABOVE, polygons: [[box(0, 0, 40, 20)]] };
const rooms = [HALL, BOOTH, STAIRS, GALLERY];

test('the room of a position is found', () => {
	const at = (x: number, y: number, level = GROUND) => roomAt([x, y], level, rooms, floorOf)?.id;
	assert.deepEqual([at(10, 10), at(4, 4), at(4, 4, ABOVE), at(20, 10), at(50, 10)], [10, 11, 13, undefined, undefined]);
	assert.deepEqual([at(32, 10), at(32, 10, BETWEEN), at(10, 10, BETWEEN)], [10, 12, 10], 'levels between two floors');
});

test('labels are in the middle, but not in a hole or outside', () => {
	assert.deepEqual(middleOf([[box(0, 0, 10, 10)]]), [5, 5]);
	const [x, y] = middleOf([[[[0, 0], [30, 0], [30, 30], [20, 30], [20, 10], [0, 10], [0, 0]]]]);
	assert.ok(x > 20 && y < 10, `${x}, ${y}`);
});

const drawn = (coordinates: number[][], more: Partial<PathLine> = {}): PathLine =>
	({ id: '', kind: 'walk', level: GROUND, geometry: { type: 'LineString', coordinates }, isDrawn: true, hasMoved: true, ...more });
const join = (...lines: PathLine[]) => {
	const problems: string[] = [];
	const network = networkOf(lines, {
		roomAt: (point, level) => roomAt(point, level, rooms, floorOf)?.id, floorOf,
		altitudeOf: (level) => (level === ABOVE ? 7 : 0), problem: (text) => problems.push(text),
	});
	return { ...network, problems };
};
const NETWORK: Network<number> = { nodes: [[401, 10, 5.5, 10, 0], [402, 10, 15, 10, 0], [1050, 13, 15, 18.25, 7.17]], edges: [[401, 402, 0], [402, 1050, 2]] };
const collected = linesOf(NETWORK, (x, y) => [x, y], (room) => (room === 13 ? '1' : '0'))
	.map((l) => ({ ...l, ...l.properties, level: GROUND, ...(l.properties.to_level && { to_level: ABOVE }), isDrawn: false }) as unknown as PathLine);

test('collected paths are the same after a detour through lines', () => {
	assert.deepEqual(collected.map((l) => l.id), ['401-402', '402-1050']);
	const { nodes, edges } = join(...collected);
	assert.deepEqual({ nodes, edges }, NETWORK);
});

test('drawn paths join others where their ends meet', () => {
	const { nodes, edges, problems } = join(drawn([[30, 5], [16, 5], [15.2, 9.8]], { id: 1000001 }), ...collected);
	assert.deepEqual(nodes.slice(3), [['1000001/1', 10, 30, 5, 0], ['1000001/2', 10, 16, 5, 0]]);
	assert.deepEqual(edges.slice(2), [['1000001/1', '1000001/2', 0], ['1000001/2', 402, 0]], 'the last point is an existing one');
	assert.deepEqual(problems, []);
});

test('drawn stairs lead to another floor, and escalators in the direction of the line', () => {
	const { nodes, edges } = join(drawn([[10, 3], [10, 9]], { kind: 'escalator', to_level: ABOVE }));
	assert.deepEqual(nodes.map(([, room, , , z]) => [room, z]), [[10, 0], [13, 7]]);
	assert.deepEqual(edges.map(([, , way]) => way), [2]);
	const above = join(...collected, drawn([[15, 10.1], [25, 15]], { level: ABOVE }));
	assert.deepEqual(above.edges.at(-1), ['drawn line 1/1', 'drawn line 1/2', 0], 'not joined with a point below');
	const outside = join(drawn([[10, 3], [90, 3]]));
	assert.deepEqual([outside.edges, outside.problems], [[], ['map/routes/: point 2 of drawn line 1 is not in a room.']]);
});

test('c3nav\'s answers become short lines with exact positions', () => {
	const projection = {
		proj4: '+proj=utm +zone=33 +ellps=GRS80 +units=m +no_defs', zero_point: [166910, 5946510] as Point, rotation: -40.94,
		rotation_matrix: [0.7553961896900085, -0.6552683393860996, 0, 0, 0.6552683393860996, 0.7553961896900085, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
	};
	const item = (more: object) => ({ slug: null, titles: { en: 'Bar', de: 'Theke' }, title: 'Bar', subtitle: 'Area', effective_icon: null, can_search: true, add_search: 'Theke', groups: [], label_override: null, effective_label_settings: null, ...more });
	const outline = [[1.01, 2.02], [300.33, 2.02], [300.33, 400.47], [1.01, 2.02]];
	const files = convertMap({
		projection, settings: { initial_bounds: [[0, 0], [700, 400]], initial_level: GROUND },
		levels: [{ ...item({ titles: { en: 'Level 0' } }), id: GROUND, short_label: '0', level_index: '0', base_altitude: 0, on_top_of: null }],
		locationgroups: [], locationgroupcategories: [],
		labelsettings: [{ id: 4, titles: { en: 'Major' }, min_zoom: 1, max_zoom: 2, font_size: 3 }],
		spaces: [{ ...item({ can_search: false }), id: 12, level: GROUND, outside: false, geometry: null }, { ...item({}), id: 3, level: GROUND, outside: true, geometry: { type: 'Polygon', coordinates: [outline] } }],
		footprints: { 12: { type: 'Polygon', coordinates: [outline] } },
		locations: [{ id: 3, subtitle: 'Area, Level 0', point: [GROUND, 5.55, 6.66] }, { id: 12 }],
		areas: [], pois: [{ ...item({ groups: [8], effective_label_settings: { min_zoom: 1, max_zoom: 2, font_size: 3 } }), id: 7, space: 3, geometry: { type: 'Point', coordinates: [650.07, 399.99] } }],
		holes: [{ space: 12, geometry: { type: 'Polygon', coordinates: [outline] } }, { space: 3, geometry: { type: 'Polygon', coordinates: [outline] } }],
		columns: [], ramps: [], stairs: [], obstacles: [{ id: 3, space: 3, color: '#cccccc', geometry: { type: 'Polygon', coordinates: [outline] } }], lineobstacles: [],
	}, 'key', '2026-12-27T10:00:00Z');
	const read = (name: string) => parseLines<Line>(files[name], name);

	const [open, closed] = read('rooms.geojsonl');
	const { label_at, ...properties } = open.properties;
	assert.deepEqual(properties, { name: 'Bar', name_de: 'Theke', subtitle: 'Area, Level 0', level: '0', outside: true });
	assert.deepEqual([closed.id, closed.properties.simplified, closed.properties.searchable], [12, true, false]);
	const toLocal = exactInverse(projection);
	const exact = (position: number[]) => toLocal(position[0], position[1]).map((v) => Math.round(v * 100) / 100);
	assert.deepEqual((open.geometry!.coordinates as number[][][])[0].map(exact), outline);
	assert.deepEqual(exact(label_at), [5.55, 6.66]);

	const [place] = read('places.geojsonl');
	assert.deepEqual([place.properties, exact(place.geometry!.coordinates as number[])], [{ name: 'Bar', name_de: 'Theke', subtitle: 'Area', searchable: false, level: '0', room: 3, label_style: 4, groups: [8] }, [650.07, 399.99]]);
	assert.deepEqual(read('openings.geojsonl').map((l) => l.id), ['opening-3-1', 'opening-12-1']);
	assert.deepEqual(read('furniture.geojsonl')[0].id, 'obstacle-3', 'not the id of a room');
	assert.equal(Object.keys(files).at(-1), 'map.json', 'written last');
});
