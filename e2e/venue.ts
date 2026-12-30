/**
 * The map for the tests: the real one from map/, with invented places and talks. The tests only use those, because
 * c3nav can rename or remove every other place at any time.
 */
import { readFileSync } from 'node:fs';
import { decodePath, project, type Location, type Point, type Status, type Talk, type Venue } from '../src/venue/format.ts';
import { inside } from '../src/venue/geometry.ts';

const FILE = new URL('../public/venue.json', import.meta.url);

/** Large halls that every congress in this building uses, by their ids in c3nav. */
const [HALL, HALL_UPSTAIRS] = [3, 370];

/** The time in all tests: the second day of the congress at noon. */
export const NOW = Date.parse('2026-12-28T12:00:00+01:00');
const MINUTES = NOW / 60_000;

const venue: Venue = JSON.parse(readFileSync(FILE, 'utf8'));

/** The position in a room with the most space to all other places, in metres. */
function freeSpot(room: number): { level: number; at: Point; room: number } {
	const shape = venue.rooms.find((r) => r[2] === room);
	if (!shape) throw new Error(`Room ${room} is no longer on the map. The tests in e2e/ need another one.`);
	const level = shape[0];
	const outline = decodePath(shape[1][0], true);
	const others = venue.locations.filter((l) => l.level === level && l.point).map(({ point }) => [point![0] / 100, point![1] / 100] as Point);
	const [xs, ys] = [0, 1].map((k) => outline.map((p) => p[k]));
	let best = { at: outline[0], space: 0 };
	for (let x = Math.min(...xs); x < Math.max(...xs); x++) {
		for (let y = Math.min(...ys); y < Math.max(...ys); y++) {
			const at: Point = [Math.round(x), Math.round(y)];
			if (!inside(at, outline)) continue;
			const space = Math.min(...others.map((p) => Math.hypot(p[0] - at[0], p[1] - at[1])));
			if (space > best.space) best = { at, space };
		}
	}
	return { level, at: best.at, room };
}

export interface TestPlace {
	id: number;
	name: string;
	level: number;
	/** In metres. */
	at: Point;
}
function add(id: number, name: string, { level, at, room }: { level: number; at: Point; room?: number }, more: Partial<Location> = {}): TestPlace {
	venue.locations.push({ id, type: 'poi', level, en: name, subtitle: `Subtitle of ${name}`, icon: 'group', category: 'assembly', tier: 'stage', point: [at[0] * 100, at[1] * 100], room, ...more });
	return { id, name, level, at };
}

/** The first two are in the same hall. */
export const BOOTH = add(1_999_001, 'Test booth', freeSpot(HALL));
export const CAFE = add(1_999_002, 'Test Café', freeSpot(HALL), { de: 'Prüfstand', icon: 'wc', category: 'toilet' });
export const LOFT = add(1_999_003, 'Test loft', freeSpot(HALL_UPSTAIRS), { kind: 'Trial box, Probekiste, trial boxes', description: 'Behind the <b>blue</b> stairs.' });
/** Next to the buildings on the highest floor, where nothing leads. */
export const ISLAND = add(1_999_004, 'Test island', { level: venue.levels.at(-1)!.id, at: venue.initialBounds[0] });

const talk = (place: TestPlace, title: string, start: number, minutes: number, more: Partial<Talk> = {}): Talk =>
	({ place: place.id, title, start: MINUTES + start, minutes, slug: title.toLowerCase().replaceAll(' ', '-'), language: 'en', ...more });
venue.talks = {
	fetchedAt: new Date(NOW - 20 * 60_000).toISOString(),
	list: [talk(BOOTH, 'Over already', -90, 60), talk(BOOTH, 'Running now', -30, 60), talk(BOOTH, 'Coming next', 45, 60), talk(BOOTH, 'Tomorrow', 24 * 60, 60)],
};
venue.version = 'test';

/** The level of the ground floor, and all floors from the top down like the buttons on the page. */
export const FLOORS = venue.levels.filter((l) => !l.parent);
export const floorOf = (place: TestPlace) => venue.levels.find((l) => l.id === place.level)!;
export const { projection } = venue;
export const VENUE = JSON.stringify(venue);
export const STATUS: Status = { version: 'test', checkedAt: new Date(NOW - 10 * 60_000).toISOString() };

/** The lines that the editor shows. Row 2 of the places is the café, and it has been corrected. */
export const CORRECTED = 'Corrected Café';
export const OWN_CATEGORY = 'Test box';
const line = (id: number, properties: object, place?: TestPlace) => JSON.stringify({
	type: 'Feature', id, properties, geometry: place ? { type: 'Point', coordinates: project(projection, ...place.at) } : null,
});
const label = (place: TestPlace) => floorOf(place).label;
/** Stairs between both halls, and a path from there. Both have the point 2 at the loft. */
export const PATH_END: TestPlace = { ...LOFT, at: [LOFT.at[0] + 5, LOFT.at[1]] };
const path = (id: string, kind: string, from: TestPlace, to: TestPlace, rooms: number[]) => JSON.stringify({
	type: 'Feature', id, properties: { kind, level: label(from), ...(to.level !== from.level && { to_level: label(to) }), rooms },
	geometry: { type: 'LineString', coordinates: [from, to].map((p) => [...project(projection, ...p.at), p.level === BOOTH.level ? 0 : 7]) },
});
export const MAP_FILES = {
	'categories.jsonl': JSON.stringify({ id: 'test-boxes', name: OWN_CATEGORY, icon: 'group', color: 'project', size: 'large' }),
	'corrections.geojsonl': line(CAFE.id, { name: CORRECTED }),
	'places/test-boxes.geojsonl': '',
	'c3nav/levels.jsonl': venue.levels.map(({ id, label, parent }, i) => JSON.stringify({ id, label, altitude: i, on_top_of: parent })).join('\n'),
	'routes/collected.geojsonl': [path('1-2', 'stairs', BOOTH, LOFT, [HALL, HALL_UPSTAIRS]), path('2-3', 'walk', LOFT, PATH_END, [HALL_UPSTAIRS, HALL_UPSTAIRS])].join('\n'),
	'routes/drawn.geojsonl': '',
	'c3nav/groups.jsonl': JSON.stringify({ id: 7, name: 'Test group' }),
	'c3nav/places.geojsonl': [
		line(BOOTH.id, { name: BOOTH.name, level: label(BOOTH) }, BOOTH),
		line(CAFE.id, { name: CAFE.name, level: label(CAFE), groups: [7] }, CAFE),
		line(LOFT.id, { name: LOFT.name, level: label(LOFT) }, LOFT),
	].join('\n'),
};

/** What the server has after a later update: the booth has another name. */
export const RENAMED = 'Renamed booth';
export const LATER = JSON.stringify({ ...venue, version: 'later', locations: venue.locations.map((l) => (l.id === BOOTH.id ? { ...l, en: RENAMED } : l)) });
