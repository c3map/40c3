/**
 * The compact venue format shared by the packer (Node) and the viewer (browser).
 *
 * Coordinates are integer centimetres on c3nav's local metre grid. Each ring or line is one flat
 * array: the first point absolute, every later point as the difference to the previous one.
 */
export type Path = number[];
export type Point = [number, number];

export type LocationType = 'level' | 'space' | 'area' | 'poi';

/** What a place is for. Every colour scheme has a colour for each of these. */
export const CATEGORIES = [
	'help', 'medical', 'stage', 'sessions', 'social', 'food', 'service',
	'toilet', 'project', 'assembly', 'team', 'transit', 'quiet',
] as const;
export type Category = (typeof CATEGORIES)[number];

/** How early a label appears when zooming in, from first to last. src/map/style.ts sets the zoom levels. */
export const TIERS = ['hall', 'stage', 'major', 'habitat', 'toilet', 'small', 'project', 'minor'] as const;
export type Tier = (typeof TIERS)[number];

export interface Location {
	id: number;
	type: LocationType;
	/** Level id. */
	level: number;
	en: string;
	de?: string;
	subtitle?: string;
	slug?: string;
	icon?: string;
	category?: Category;
	/** c3nav's colour for it, #rrggbb. Only its own theme uses it. */
	color?: string;
	/** Short label, if it differs from the title. */
	label?: string;
	tier: Tier;
	/** Label position in centimetres. */
	point?: Point;
	/** The room that an area or a POI is in. */
	room?: number;
	/** Extra search terms. */
	search?: string;
	/** Words for what it is, from map/categories.jsonl. The search treats all places alike that have them. */
	kind?: string;
	/** What people have written about it in map/. */
	description?: string;
	/** False if c3nav does not offer it in its search. */
	hidden?: true;
	/** The room is outdoors. */
	outside?: true;
}

export interface Level {
	id: number;
	label: string;
	title: string;
	/** c3nav's name for it in links to coordinates. */
	index: string;
	/** Intermediate levels are drawn together with the level they sit on. */
	parent?: number;
}

/** How to get along a connection between two points of the path network. */
export const WAYS = ['walk', 'stairs', 'escalator', 'elevator'] as const;
export type Way = (typeof WAYS)[number];

/** The network of paths, for calculating routes. */
export interface Paths {
	/** [room id, x, y, altitude] in centimetres */
	points: [number, number, number, number][];
	/** [from, to, way] as indexes of points and WAYS. Escalators go one way, everything else both ways. */
	links: [number, number, number][];
}

export interface Talk {
	/** Location id. */
	place: number;
	/** Minutes since 1970, UTC. */
	start: number;
	minutes: number;
	title: string;
	language?: string;
	/** For the link to the schedule. */
	slug: string;
	/** Sessions outside the lecture halls are only in the Hub, not in the Fahrplan. */
	hub?: true;
}

/** Walls that we draw ourselves, see map/README.md. A closed room is an area, the others are lines. */
export const EDIT_KINDS = ['closed', 'wall', 'door'] as const;
export type EditKind = (typeof EDIT_KINDS)[number];

/** Places that we add ourselves have ids from here on. c3nav does not know them, and its own ids are far below. */
export const OWN_IDS = 1_000_000;

/** Instead of the id of a location: furniture that c3nav shows in a lighter colour. */
export const LIGHT = -1;

/** [level id, rings, id of the location or 0] */
export type Shape = [number, Path[], number];

/** public/status.json, which is so small that the browser can load it every hour. */
export interface Status {
	/** The same as in the venue data, unless that is newer or older. */
	version: string;
	/** When c3nav was asked for a new map the last time. */
	checkedAt: string;
}

export interface Venue {
	format: 3;
	/** Changes with the content. Missing in data of older versions. */
	version?: string;
	/** c3nav's map update key: changes whenever the map changes. */
	mapUpdate: string;
	fetchedAt: string;
	/** True if rooms are only c3nav's simplified rectangles. */
	simplifiedRooms: boolean;
	projection: Projection;
	/** Local bounds in metres: [[x0, y0], [x1, y1]] */
	initialBounds: [Point, Point];
	initialLevel: number;
	levels: Level[];
	locations: Location[];
	/** Outlines of the halls, from OpenStreetMap. */
	halls: Shape[];
	/** The same halls on the floors where the event does not use them. Missing in data of older versions. */
	closed?: Shape[];
	/** Buildings that the event does not use at all. */
	neighbours?: Shape[];
	/** Lines where these buildings touch each other or the walls of a hall. */
	seams?: Shape[];
	/** Our own additions, from map/walls/. Missing in data of older versions. */
	edits?: Record<EditKind, Shape[]>;
	/** Walls and closed parts, from map/walls/traced.geojsonl. They can have holes. Missing in data of older versions. */
	walls?: Shape[];
	/** The gaps between the walls, as areas. */
	doors?: Shape[];
	rooms: Shape[];
	areas: Shape[];
	ramps: Shape[];
	holes: Shape[];
	columns: Shape[];
	obstacles: Shape[];
	/** Every path is a line, not a ring. */
	stairs: Shape[];
	paths: Paths;
	/** All talks and sessions with a place on the map, sorted by time. */
	talks: { fetchedAt: string; list: Talk[] };
}

/** Second-order polynomial around `center`; accurate to about a millimetre across the venue. */
export interface Projection {
	center: Point;
	/** Map bearing that puts the local grid upright. */
	bearing: number;
	/** Coefficients for 1, x, y, x², xy, y² (in km). */
	lng: number[];
	lat: number[];
}

export function project(p: Projection, x: number, y: number): Point {
	const u = (x - p.center[0]) / 1000;
	const v = (y - p.center[1]) / 1000;
	const evaluate = (c: number[]) => c[0] + c[1] * u + c[2] * v + c[3] * u * u + c[4] * u * v + c[5] * v * v;
	return [evaluate(p.lng), evaluate(p.lat)];
}

/** The reverse of project(). The projection is almost linear, so a few corrections are enough. */
export function unproject(p: Projection, lng: number, lat: number): Point {
	const [, a, b] = p.lng;
	const [, c, d] = p.lat;
	const determinant = a * d - b * c;
	let [x, y] = p.center;
	for (let i = 0; i < 5; i++) {
		const [currentLng, currentLat] = project(p, x, y);
		const dLng = lng - currentLng;
		const dLat = lat - currentLat;
		x += ((d * dLng - b * dLat) / determinant) * 1000;
		y += ((a * dLat - c * dLng) / determinant) * 1000;
	}
	return [x, y];
}

export function encodePath(points: number[][], closed: boolean): Path {
	const out: Path = [];
	let px = 0;
	let py = 0;
	const end = closed ? points.length - 1 : points.length;
	for (let i = 0; i < end; i++) {
		const x = Math.round(points[i][0] * 100);
		const y = Math.round(points[i][1] * 100);
		if (i > 0 && x === px && y === py) continue;
		out.push(x - px, y - py);
		px = x;
		py = y;
	}
	return out;
}

/** Returns local coordinates in metres. */
export function decodePath(path: Path, closed: boolean): Point[] {
	const out: Point[] = [];
	let x = 0;
	let y = 0;
	for (let i = 0; i < path.length; i += 2) {
		x += path[i];
		y += path[i + 1];
		out.push([x / 100, y / 100]);
	}
	if (closed && out.length) out.push([out[0][0], out[0][1]]);
	return out;
}
