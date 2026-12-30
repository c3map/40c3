/**
 * Turns the map in map/ and the talks into one compact file for the browser. With --without-edits, our own additions and
 * corrections are left out, so that everything is like in c3nav's images. With --strict, it fails if one of them does not
 * fit c3nav's data.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { encodePath, LIGHT, type Category, type Location, type Paths, type Point, type Shape, type Status, type Tier, type Venue } from '../src/venue/format.ts';
import { inside } from '../src/venue/geometry.ts';
import { readBuildings, type Building } from './buildings.ts';
import type { Group, Level } from './c3nav.ts';
import { looksOf } from './edits.ts';
import { readMap, type Item, type Place } from './map.ts';
import { networkOf } from './network.ts';
import { middleOf, polygonsOfShape, roomAt, roomBelow } from './openings.ts';
import { fitProjection } from './projection.ts';
import { placeFinder } from './rooms.ts';
import type { Session } from './schedule.ts';
import { grow, paint, polygonsOf, type Mask } from './vectorize.ts';

const map = readMap({ withEdits: !process.argv.includes('--without-edits') });
const { info, levels, problems } = map;
const groups = new Map(map.groups.map((g) => [g.id, g]));
const categories = new Map(map.categories.map((c) => [c.id, c]));
const ownCategories = new Map(map.ownCategories.map((c) => [c.id, c]));
const ownCategoryOf = (place?: Place) => ownCategories.get(place?.category ?? '');
const looksOfPlace = (place?: Place) => (ownCategoryOf(place) ? looksOf(ownCategoryOf(place)!) : undefined);
const roomsById = new Map(map.rooms.map((r) => [r.id, r]));
/** The floor that a level between two floors belongs to. */
const floorOf = (level: number) => levels.find((l) => l.id === level)?.on_top_of ?? level;

const GROUP_CATEGORIES: Record<string, Category> = {
	'Helpdesk': 'help',
	'Welcome Center': 'help',
	'CERT / First Aid': 'medical',
	'Lecture Hall': 'stage',
	'Self-organized Sessions': 'sessions',
	'Bar': 'social',
	'Lounge': 'social',
	'Catering / Food': 'food',
	'Vending': 'service',
	'Cash Desk': 'service',
	'Cloakroom': 'service',
	'c3post': 'service',
	'WC': 'toilet',
	'Project': 'project',
	'Assembly': 'assembly',
	'Assembly Habitat': 'assembly',
	'Team Room': 'team',
	'Backstage': 'team',
	'Angels only room': 'team',
	'Hallenmeister': 'team',
	'Elevator': 'transit',
	'Freight Elevator': 'transit',
	'Escalator': 'transit',
	'Quiet Room': 'quiet',
};
const groupCategory = (group?: Group) => GROUP_CATEGORIES[(group?.name ?? '').trim()];

const priorityOf = (group: Group) => [categories.get(group.category)?.priority ?? 0, group.hierarchy, group.priority];
/** Its groups, the most important one first. */
const groupsOf = (item: { groups?: number[] }) =>
	(item.groups ?? []).flatMap((id) => groups.get(id) ?? [])
		.sort((a, b) => priorityOf(b).map((v, i) => v - priorityOf(a)[i]).find((v) => v) ?? 0);

/** The category of the most important group that has one. */
const categoryOf = (item: { groups?: number[] }) => groupCategory(groupsOf(item).find(groupCategory));

/** The colour that c3nav gives it: from the most important of its groups that has one. It leaves out a group that is almost transparent. */
const colorOf = (item: { groups?: number[] }) => groupsOf(item).find((g) => /^#[0-9a-f]{6}$/i.test(g.color ?? ''))?.color!.toLowerCase();

/** Combines our categories with the label settings that c3nav's editors chose. */
function tierOf(style?: number, category?: Category): Tier {
	if (category === 'stage') return 'stage';
	if (category === 'toilet') return 'toilet';
	if (category === 'medical' || category === 'food' || category === 'social') return 'major';
	switch (map.labelStyles.find((s) => s.id === style)?.name) {
		case 'Just rough overiew': // sic
			return category ? 'major' : 'hall';
		case 'Assembly Habitats':
			return 'habitat';
		case 'Important Teams, OCs, etc':
			return 'major';
		case 'Assemblies / Bars':
			return 'small';
		case 'Project':
			return 'project';
		default:
			return 'minor';
	}
}

const toCm = (x: number, y: number): Point => [Math.round(x * 100), Math.round(y * 100)];

function location(item: Place | Level, type: Location['type']): Location {
	const { id, name, name_de, slug, icon, keywords, searchable } = item;
	const place = 'groups' in item ? item : undefined;
	const ours = looksOfPlace(place);
	const category = ours?.category ?? (place && categoryOf(place));
	const itsGroups = groupsOf(place ?? {});
	const [x, y] = place?.geometry.type === 'Point' ? place.geometry.coordinates
		: place?.label_at ?? (place?.isDrawn ? middleOf(polygonsOfShape(place.geometry)) : []);

	// Undefined properties disappear in JSON.stringify.
	return {
		id,
		type,
		level: place?.level ?? id,
		en: name,
		de: name_de,
		subtitle: item.subtitle ?? (place && describe(place)),
		slug,
		icon: icon ?? ours?.icon ?? itsGroups.find((g) => g.icon)?.icon,
		category,
		color: place && colorOf(place),
		label: place?.label,
		tier: ours?.tier ?? tierOf(place?.label_style ?? itsGroups.find((g) => g.label_style)?.label_style, category),
		point: x === undefined ? undefined : toCm(x, y),
		room: place?.room,
		search: keywords,
		kind: ours?.kind,
		description: place?.description,
		hidden: searchable === false ? true : undefined,
		outside: place?.outside,
	};
}

/** For our own places, in the same way as c3nav does it: what it is, unless that is already its name, and where. */
const describe = (place: Place) =>
	[[ownCategoryOf(place) ?? groupsOf(place)[0]].find((is) => is && is.name !== place.name)?.name, roomsById.get(place.room!)?.name, levels.find((l) => l.id === place.level)?.name].filter(Boolean).join(', ');

function shapes<T extends Pick<Item, 'level' | 'geometry'>>(items: T[], locationId: (item: T) => number = () => 0): Shape[] {
	const result: Shape[] = [];
	for (const item of items) {
		const { level, geometry } = item;
		const id = locationId(item);
		const c: any = geometry.coordinates;
		if (geometry.type === 'Polygon') result.push([level, c.map((r: any) => encodePath(r, true)), id]);
		else if (geometry.type === 'MultiPolygon')
			for (const p of c) result.push([level, p.map((r: any) => encodePath(r, true)), id]);
		else if (geometry.type === 'LineString') result.push([level, [encodePath(c, false)], id]);
		else throw new Error(`Unexpected geometry ${geometry.type}`);
	}
	return result;
}

/** Shoelace formula; good enough for the drawing order. */
function size({ geometry }: Pick<Item, 'geometry'>): number {
	const ring = polygonsOfShape(geometry)[0]?.[0] ?? [];
	let sum = 0;
	for (let i = 1; i < ring.length; i++) sum += ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1];
	return Math.abs(sum / 2);
}

/** The halls on the floors where the event uses a room in them, and everything else that stands there. */
function buildings(): Required<Pick<Venue, 'halls' | 'closed' | 'neighbours'>> {
	const all = readBuildings(map);
	const ofKind = (kind: Building['kind'], traced: Traced[]) => [
		// The outline from OpenStreetMap is only needed where c3nav's images show no building.
		...all.filter((b) => b.kind === kind && (kind === 'hall' || !isTraced(b))).map(({ level, ring }): Shape => [level, [encodePath(ring, true)], 0]),
		...shapes(traced),
	];
	return { halls: ofKind('hall', []), closed: ofKind('closed', traced.closed), neighbours: ofKind('neighbour', traced.neighbour) };
}

/** Whether at least half of a building is also in the traced shapes. */
function isTraced({ level, ring }: Building): boolean {
	const shapes = [...traced.closed, ...traced.neighbour, ...traced.solid].filter((t) => t.level === level).map((t) => t.geometry.coordinates);
	const [xs, ys] = [0, 1].map((k) => ring.map((p) => p[k]));
	let [all, found] = [0, 0];
	for (let x = Math.min(...xs) + 1; x < Math.max(...xs); x += 2) {
		for (let y = Math.min(...ys) + 1; y < Math.max(...ys); y += 2) {
			if (!inside([x, y], ring)) continue;
			all++;
			if (shapes.some(([outline, ...holes]) => inside([x, y], outline) && !holes.some((h) => inside([x, y], h)))) found++;
		}
	}
	return found > all / 2;
}

/** The walls that were drawn by hand. */
function edits(): Venue['edits'] {
	const result: Venue['edits'] = { closed: [], wall: [], door: [] };
	for (const { kind, level, geometry } of map.walls) result[kind].push(...shapes([{ level, geometry }]));
	return result;
}

/** What scripts/walls.ts found in c3nav's images. The real outlines of rooms replace c3nav's rectangles. */
interface Traced {
	level: number;
	id: number;
	geometry: { type: 'Polygon'; coordinates: Point[][] };
}
const tracedOf = (kind: string) => map.traced.filter((t) => t.kind === kind).map(({ level, room = 0, geometry }) => ({ level, id: room, geometry }) as Traced);
const traced = {
	solid: tracedOf('solid'), door: tracedOf('door'), room: tracedOf('room'), closed: tracedOf('closed'), neighbour: tracedOf('neighbour'), seam: tracedOf('seam'),
};
/** Some rooms have several parts. The largest one comes first. */
const floors = new Map<number, { type: 'MultiPolygon'; coordinates: Point[][][] }>();
for (const { id, geometry } of traced.room.sort((a, b) => size(b) - size(a))) {
	const known = floors.get(id);
	if (known) known.coordinates.push(geometry.coordinates);
	else floors.set(id, { type: 'MultiPolygon', coordinates: [geometry.coordinates] });
}

/** Areas and openings end at the walls of their room. In c3nav's data, some reach into the rooms next to it. */
function insideRoom<T extends Item>(area: T, tolerance = 0.9, margin = 0): T {
	const room = floors.get(area.room!);
	if (!room || area.isDrawn) return area;
	const polygons = polygonsOfShape(area.geometry);
	const points = polygons.flatMap((p) => p[0]);
	const SCALE = 16; // pixels per metre
	const [left, bottom] = [0, 1].map((k) => Math.min(...points.map((p) => p[k])) - 0.25);
	const [width, height] = [left, bottom].map((from, k) => Math.ceil((Math.max(...points.map((p) => p[k])) + 0.25 - from) * SCALE));
	// Upside down, because outlines in pixels turn the other way.
	const draw = (mask: Mask, ring: Point[], value: number) => paint(mask, ring.map(([x, y]): Point => [(x - left) * SCALE, height - (y - bottom) * SCALE]), value);
	const empty = (): Mask => ({ width, height, data: new Uint8Array(width * height) });
	const [whole, allowed] = [empty(), empty()];
	for (const polygon of polygons) polygon.forEach((ring, i) => draw(whole, ring, i ? 0 : 1));
	for (const part of room.coordinates) part.forEach((ring, i) => draw(allowed, ring, i ? 0 : 1));
	// Thin remains do not matter, because the walls cover them.
	const beyond = grow({ ...whole, data: whole.data.map((v, i) => (v && !allowed.data[i] ? 1 : 0)) }, -4);
	if (beyond.data.reduce((sum, v) => sum + v, 0) < 0.25 * SCALE ** 2) return area;
	whole.data.forEach((v, i) => {
		if (v && !allowed.data[i]) whole.data[i] = 0;
	});
	const rest = polygonsOf(margin ? grow(whole, margin) : whole, tolerance, 0.5 * SCALE ** 2).map((p) => p.map((ring) => ring.map(([x, y]): Point => [x / SCALE + left, (height - y) / SCALE + bottom])));
	return rest.length ? { ...area, geometry: { type: 'MultiPolygon', coordinates: rest } } : area;
}

/** The network of paths, without rooms that no longer exist. */
function paths(): Paths {
	const network = networkOf(map.paths, {
		roomAt: (point, level) => roomAt(point, level, outlines, floorOf)?.id,
		floorOf,
		altitudeOf: (level) => levels.find((l) => l.id === level)?.altitude ?? 0,
		problem: (text) => problems.push(text),
	});
	const nodes = network.nodes.filter(([, room]) => roomsById.has(room));
	const index = new Map(nodes.map(([id], i) => [id, i]));
	const edges = network.edges.filter(([a, b]) => index.has(a) && index.has(b));

	return {
		points: nodes.map(([, room, x, y, z]) => [room, ...toCm(x, y), Math.round(z * 100)]),
		links: edges.map(([a, b, way]) => [index.get(a)!, index.get(b)!, way]),
	};
}

const parse = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const TALKS = '../data/talks.json';
const CHECKED = '../data/checked.json';
const exists = (path: string) => existsSync(new URL(path, import.meta.url));
function talks(): Venue['talks'] {
	if (!exists(TALKS)) console.warn('There are no talks, because "npm run talks" has not downloaded them yet.');
	const { fetchedAt, talks }: { fetchedAt: string; talks: Session[] } = exists(TALKS) ? parse(TALKS) : { fetchedAt: info.fetchedAt, talks: [] };
	const placeOf = placeFinder(locations);
	const unknown = new Set(talks.map((t) => t.room).filter((room) => placeOf(room) === undefined));
	if (unknown.size) console.warn(`${unknown.size} rooms of the schedule are not on the map, see scripts/rooms.ts: ${[...unknown].join(', ')}`);
	return {
		fetchedAt,
		list: talks.flatMap(({ room, ...talk }) => {
			const place = placeOf(room);
			return place === undefined ? [] : [{ place, ...talk }];
		}),
	};
}

const rooms = map.rooms
	// Without a known floor or a place on the map, only the rectangle is left. It would cover parts of other rooms, except
	// for the stairs and escalators between two floors, which are rectangles.
	.filter((r) => !r.simplified || r.isDrawn || floors.has(r.id) || r.label_at || floorOf(r.level) !== r.level)
	.map((r): Place => ({ ...r, geometry: (r.simplified && !r.isDrawn && floors.get(r.id)) || r.geometry }))
	// Large rooms first, so that they do not cover the small ones.
	.sort((a, b) => Number(b.outside ?? false) - Number(a.outside ?? false) || size(b) - size(a));
const outlines = rooms.map((r) => ({ id: r.id, level: r.level, polygons: polygonsOfShape(r.geometry) }));

/** In which room something is that we have added or moved. */
function withRoom<T extends Item>(item: T): T {
	if (!item.hasMoved) return item;
	const point = item.geometry.type === 'Point' ? item.geometry.coordinates as Point : middleOf(polygonsOfShape(item.geometry));
	return { ...item, room: roomAt(point, item.level, outlines, floorOf)?.id ?? item.room };
}
const areas = map.areas.map(withRoom);

/** Square metres. Elevators, escalators and stairs are smaller. */
const SMALL = 100;
/**
 * Elevators, escalators and stairs stand on a "column" of the room around them. c3nav draws them on top of it, so that one
 * never sees it.
 */
function isHidden(column: Item): boolean {
	if (column.isDrawn) return false;
	const ring = polygonsOfShape(column.geometry)[0][0];
	const middle = [0, 1].map((k) => ring.slice(1).reduce((sum, p) => sum + p[k], 0) / (ring.length - 1)) as Point;
	return rooms.some((r) => {
		// The size of the rectangle, because the traced floor can be cut off by walls.
		if (r.id === column.room || floorOf(r.level) !== floorOf(column.level) || size(roomsById.get(r.id)!) > SMALL) return false;
		return polygonsOfShape(r.geometry).some(([outline]) => inside(middle, outline));
	});
}

const [[x0, y0], [x1, y1]] = info.bounds;
const own = (item: { id: number | string }) => item.id as number;

const openings = map.openings.map(withRoom);
const openOutlines = openings.map((o) => ({ room: o.room!, polygons: polygonsOfShape(o.geometry) }));
const mainLevels = levels.filter((l) => !l.on_top_of).sort((a, b) => a.altitude - b.altitude).map((l) => l.id);
/** A point of interest. Some are over an opening in c3nav, where nobody can stand, so they move to the floor below. */
function pointOfInterest(place: Place): Location {
	const poi = withRoom(place);
	const room = outlines.find((r) => r.id === poi.room);
	const below = room && roomBelow(poi.geometry.coordinates as Point, room, openOutlines, outlines, mainLevels);
	if (!below) return location(poi, 'poi');
	const nameOf = ({ id, level }: { id: number; level: number }) => `${roomsById.get(id)!.name}, ${levels.find((l) => l.id === level)!.name}`;
	const moved = location({ ...poi, room: below.id, level: below.level }, 'poi');
	console.log(`${moved.en} is over an opening in ${nameOf(room)}, moved to ${nameOf(below)}.`);
	return { ...moved, subtitle: moved.subtitle?.replace(nameOf(room), nameOf(below)) };
}

const locations: Location[] = [
	...levels.filter((l) => !l.on_top_of).map((l) => location(l, 'level')),
	...map.rooms.map((r) => location(r, 'space')),
	...areas.map((a) => location(a, 'area')),
	...map.places.map(pointOfInterest),
];

const venue: Venue = {
	format: 3,
	mapUpdate: info.mapUpdate,
	fetchedAt: info.fetchedAt,
	simplifiedRooms: map.rooms.some((r) => r.simplified),
	projection: fitProjection(info.projection, [Math.round((x0 + x1) / 2), Math.round((y0 + y1) / 2)]),
	initialBounds: info.bounds,
	initialLevel: info.initialLevel,
	levels: levels
		.toSorted((a, b) => a.altitude - b.altitude)
		.map((l) => ({ id: l.id, label: l.label, title: l.name, index: l.index, parent: l.on_top_of })),
	locations,
	...buildings(),
	seams: shapes(traced.seam),
	edits: edits(),
	walls: shapes(traced.solid),
	doors: shapes(traced.door),
	rooms: shapes(rooms, own),
	areas: shapes(areas.map((a) => insideRoom(a)).sort((a, b) => size(b) - size(a)), own),
	// Escalators have a colour of their own, also where they are steep.
	ramps: shapes(map.ramps.filter((r) => !colorOf(roomsById.get(r.room!) ?? {}))),
	// With a margin and few corners, because walls and other rooms cover their edges, and the page starts faster.
	holes: shapes(openings.map((o) => insideRoom(o, 8, 6)), (o) => o.room ?? 0),
	columns: shapes(map.columns.filter((c) => !isHidden(c))),
	obstacles: shapes(map.furniture, (o) => (o.color === '#cccccc' ? LIGHT : 0)),
	stairs: shapes(map.stairs),
	paths: paths(),
	talks: talks(),
};

const version = createHash('sha256').update(JSON.stringify(venue)).digest('hex').slice(0, 12);
const json = JSON.stringify({ version, ...venue });
mkdirSync(new URL('../public/', import.meta.url), { recursive: true });
writeFileSync(new URL('../public/venue.json', import.meta.url), json);
const checked = exists(CHECKED) ? parse(CHECKED) : undefined;
const status: Status = { version, checkedAt: checked?.mapUpdate === info.mapUpdate ? checked.checkedAt : info.fetchedAt };
writeFileSync(new URL('../public/status.json', import.meta.url), JSON.stringify(status));
for (const text of new Set(problems)) console.warn(text);
console.log(`${venue.paths.points.length} points and ${venue.paths.links.length} connections for routes, ${venue.talks.list.length} talks`);
const kb = (n: number) => `${(n / 1000).toFixed(0)} KB`;
console.log(
	`public/venue.json: ${kb(json.length)}, gzip ${kb(gzipSync(json).length)}, brotli ${kb(brotliCompressSync(json).length)}`,
);
if (process.argv.includes('--strict') && problems.length) process.exitCode = 1;
