/**
 * The network of paths for the directions. c3nav's answers to route requests are joined into connections, which become the
 * lines of map/routes/collected.geojsonl, and all lines in map/routes/ become a network again.
 */
import { WAYS, type Paths, type Point, type Venue } from '../src/venue/format.ts';
import { mainLevel } from '../src/venue/places.ts';
import type { Line } from './lines.ts';
import type { PathLine } from './map.ts';
import { outlinesOf, roomAt } from './openings.ts';

/** The part of c3nav's answer that is used here. */
export interface RouteAnswer {
	items: {
		/** Missing for the selected place itself, at the start or the end. */
		id: number | null;
		/** x, y and altitude, all in metres. */
		coordinates: [number, number, number];
		waytype?: { id: number } | null;
		/** Only present where the route enters another room. */
		space?: { id: number } | null;
	}[];
}

export interface Network<Id = number | string> {
	/** [id, room, x, y, altitude] */
	nodes: [id: Id, room: number, x: number, y: number, altitude: number][];
	/** [from, to, way], see WAYS in src/venue/format.ts */
	edges: [from: Id, to: Id, way: number][];
}

/** From c3nav's ids, see /api/v2/mapdata/waytypes/, to the index in WAYS. */
const WAY_TYPES: Record<number, number> = { 1: 1, 2: 2, 3: 3, 34: 3 };
const ESCALATOR = 2;

export function joinRoutes(answers: RouteAnswer[]): Network<number> {
	const nodes = new Map<number, Network<number>['nodes'][number]>();
	const edges = new Map<string, Network<number>['edges'][number]>();
	for (const { items } of answers) {
		let space = 0;
		let previous: number | undefined;
		for (const item of items) {
			space = item.space?.id ?? space;
			if (item.id === null) continue;
			nodes.set(item.id, [item.id, space, ...item.coordinates]);
			if (previous !== undefined) {
				const way = item.waytype ? WAY_TYPES[item.waytype.id] : 0;
				if (way === undefined) throw new Error(`Unknown way type ${item.waytype?.id}`);
				// Everything except escalators is stored once, for both directions.
				const [from, to] = way === ESCALATOR || previous < item.id ? [previous, item.id] : [item.id, previous];
				edges.set(`${from} ${to}`, [from, to, way]);
			}
			previous = item.id;
		}
	}
	return {
		nodes: [...nodes.values()].sort((a, b) => a[0] - b[0]),
		edges: [...edges.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]),
	};
}

/** One line for every connection. Its id consists of the ids of both ends. */
export function linesOf({ nodes, edges }: Network<number>, toLngLat: (x: number, y: number) => Point, levelOfRoom: (room: number) => string | undefined): Line[] {
	const points = new Map(nodes.map((node) => [node[0], node]));
	return edges.map(([from, to, way]): Line => {
		const ends = [points.get(from)!, points.get(to)!];
		const [level, other] = ends.map(([, room]) => levelOfRoom(room));
		return {
			type: 'Feature', id: `${from}-${to}`,
			properties: { kind: WAYS[way], level, ...(other !== level && { to_level: other }), rooms: ends.map(([, room]) => room) },
			geometry: {
				type: 'LineString',
				coordinates: ends.map(([, , x, y, z]) => [...toLngLat(x, y).map((v) => Math.round(v * 1e8) / 1e8), Math.round(z * 100) / 100]),
			},
		};
	});
}

/** Metres in which a point of a line that somebody has drawn joins another line. */
export const REACH = 0.5;
/** Points above each other are only joined if their altitudes are closer than this, in metres. In stairwells, they are not. */
export const HEIGHT = 1;

/** Whether two altitudes are about the same, or not known. */
export const isLevel = (a?: number, b?: number) => a === undefined || b === undefined || Math.abs(a - b) < HEIGHT;

export interface Surroundings {
	roomAt(point: Point, level: number): number | undefined;
	/** The floor that a level between two floors belongs to. */
	floorOf(level: number): number;
	altitudeOf(level: number): number;
	/** `id` is the one of the line. */
	problem(text: string, id: number | string): void;
}
/** The same from the packed map. */
export function surroundingsOf(venue: Venue, levels: { id: number; altitude: number }[]): Omit<Surroundings, 'problem'> {
	const outlines = outlinesOf(venue);
	const floorOf = (level: number) => mainLevel(venue, level);
	return {
		floorOf,
		roomAt: (point, level) => roomAt(point, level, outlines, floorOf)?.id,
		altitudeOf: (level) => levels.find((l) => l.id === level)?.altitude ?? 0,
	};
}

export interface JoinedNetwork extends Network {
	/** The ids of the lines that the edges come from. */
	origins: (number | string)[];
	/** For every line the node of each of its points, or nothing if it is not in a room. */
	joints: Map<number | string, (number | string | undefined)[]>;
	/** The altitudes that are known, and not only that of the floor. */
	heights: Map<number | string, number | undefined>;
}

/** Joins lines where their points meet. */
export function networkOf(lines: PathLine[], { roomAt, floorOf, altitudeOf, problem }: Surroundings): JoinedNetwork {
	const nodes = new Map<number | string, Network['nodes'][number]>();
	const floors = new Map<number | string, number>();
	const edges: Network['edges'] = [];
	const origins: (number | string)[] = [];
	const joints: JoinedNetwork['joints'] = new Map();
	const heights: JoinedNetwork['heights'] = new Map();
	const add = (node: Network['nodes'][number], level: number) => {
		nodes.set(node[0], node);
		floors.set(node[0], floorOf(level));
		return node[0];
	};
	const levelsOf = (line: PathLine) => line.geometry.coordinates.map((_, i, { length }) => (i === length - 1 ? line.to_level : undefined) ?? line.level);

	const collected = lines.filter((l) => !l.isDrawn);
	for (const line of collected) {
		const levels = levelsOf(line);
		const [from, to] = String(line.id).split('-').map((id, i) => {
			const [x, y, z] = line.geometry.coordinates[i];
			heights.set(Number(id), z);
			return add([Number(id), line.rooms![i], x, y, z], levels[i]);
		});
		joints.set(line.id, [from, to]);
		edges.push([from, to, WAYS.indexOf(line.kind as typeof WAYS[number])]);
		origins.push(line.id);
	}
	const sorted = [...nodes.values()].sort((a, b) => Number(a[0]) - Number(b[0]));

	lines.filter((l) => l.isDrawn).forEach((line, k) => {
		const name = line.id || `drawn line ${k + 1}`;
		const levels = levelsOf(line);
		const { coordinates } = line.geometry;
		const ids = coordinates.map(([x, y, z], i) => {
			const near = [...nodes.values()]
				.map(([id, , u, v]) => ({ id, distance: Math.hypot(u - x, v - y) }))
				.filter(({ id, distance }) => distance <= REACH && floors.get(id) === floorOf(levels[i]) && isLevel(heights.get(id), z) && !String(id).startsWith(`${name}/`))
				.sort((a, b) => a.distance - b.distance)[0];
			if (near) return near.id;
			const room = (i === 0 ? line.rooms?.[0] : i === coordinates.length - 1 ? line.rooms?.at(-1) : undefined) ?? roomAt([x, y], levels[i]);
			if (room === undefined) {
				problem(`map/routes/: point ${i + 1} of ${name} is not in a room.`, name);
				return undefined;
			}
			const id = `${name}/${i + 1}`;
			heights.set(id, z);
			sorted.push([id, room, x, y, z ?? altitudeOf(levels[i])]);
			return add(sorted.at(-1)!, levels[i]);
		});
		joints.set(name, ids);
		ids.slice(1).forEach((to, i) => {
			const from = ids[i];
			if (from === undefined || to === undefined || from === to) return;
			edges.push([from, to, WAYS.indexOf(line.kind as typeof WAYS[number])]);
			origins.push(name);
		});
	});
	return { nodes: sorted, edges, origins, joints, heights };
}

/** For the browser, without rooms that no longer exist. */
export function packNetwork(network: Network, hasRoom: (id: number) => boolean): Paths {
	const nodes = network.nodes.filter(([, room]) => hasRoom(room));
	const index = new Map(nodes.map(([id], i) => [id, i]));
	const inCentimetres = (v: number) => Math.round(v * 100);
	return {
		points: nodes.map(([, room, x, y, z]) => [room, inCentimetres(x), inCentimetres(y), inCentimetres(z)]),
		links: network.edges.filter(([a, b]) => index.has(a) && index.has(b)).map(([a, b, way]) => [index.get(a)!, index.get(b)!, way]),
	};
}
