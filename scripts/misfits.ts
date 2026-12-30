/** Finds collected paths that do not fit the map, for example because c3nav has changed it since. */
import { decodePath, WAYS, type Point, type Shape, type Venue } from '../src/venue/format.ts';
import { inside, nearestOn } from '../src/venue/geometry.ts';
import type { Network } from './network.ts';

export interface Room {
	level: number;
	name: string;
	/** In metres. */
	outline: Point[];
}
export interface Obstacle {
	kind: 'wall' | 'column' | 'furniture';
	level: number;
	/** The outline, followed by holes, in metres. */
	rings: Point[][];
}
export interface Misfit {
	/** The ids of the points at both ends, or of the only point. It stays the same until the paths are collected again. */
	path: string;
	kind: Obstacle['kind'] | 'missing room' | 'outside of its room';
	/** Metres: how much of the path is in an obstacle, or how far the point is outside of its room. */
	size: number;
	level?: number;
	at: Point;
	rooms: string[];
}

/** Metres that a point may be outside of its room, because doors are on the edge. */
const MARGIN = 0.6;
/** Metres in an obstacle that do not matter, because c3nav's paths are not that exact. */
const TOUCH = 0.15;
const STEP = 0.05;

/** Everything in the packed map that a path should not go through. */
export function obstaclesOf(venue: Venue): Obstacle[] {
	const convert = (kind: Obstacle['kind'], shapes: Shape[] = []) =>
		shapes.map(([level, rings]): Obstacle => ({ kind, level, rings: rings.map((ring) => decodePath(ring, true)) }));
	return [...convert('wall', venue.walls), ...convert('column', venue.columns), ...convert('furniture', venue.obstacles)];
}

type Named = Pick<Room, 'level' | 'name'>;
const nodesOf = <R extends Named>(network: Network, rooms: Map<number, R>) =>
	new Map(network.nodes.map(([id, room, x, y]) => [id, { id, at: [x, y] as Point, room: rooms.get(room), roomId: room }]));

export function findMisfits(network: Network, rooms: Map<number, Room>, obstacles: Obstacle[]): Misfit[] {
	const result: Misfit[] = [];
	for (const { id, at, room, roomId } of nodesOf(network, rooms).values()) {
		if (!room) result.push({ path: String(id), kind: 'missing room', size: 0, at, rooms: [`room ${roomId}`] });
		else if (!inside(at, room.outline)) {
			const size = nearestOn(room.outline, at).distance;
			if (size > MARGIN) result.push({ path: String(id), kind: 'outside of its room', size, level: room.level, at, rooms: [room.name] });
		}
	}
	return [...result, ...findObstacles(network, rooms, obstacles)];
}

/** Only the misfits of the connections, not those of the points. */
export function findObstacles(network: Network, rooms: Map<number, Named>, obstacles: Obstacle[]): Misfit[] {
	const result: Misfit[] = [];
	const nodes = nodesOf(network, rooms);
	const boxes = obstacles.map((obstacle) => {
		const [xs, ys] = [0, 1].map((k) => obstacle.rings[0].map((p) => p[k]));
		return { ...obstacle, left: Math.min(...xs), right: Math.max(...xs), bottom: Math.min(...ys), top: Math.max(...ys) };
	});
	for (const [from, to, way] of network.edges) {
		const [a, b] = [nodes.get(from), nodes.get(to)];
		// Stairs and escalators are obstacles themselves.
		if (WAYS[way] !== 'walk' || !a?.room || !b?.room || a.room.level !== b.room.level) continue;
		const { level } = a.room;
		const [[ax, ay], [bx, by]] = [a.at, b.at];
		const near = boxes.filter((o) => o.level === level && o.left < Math.max(ax, bx) && o.right > Math.min(ax, bx) && o.bottom < Math.max(ay, by) && o.top > Math.min(ay, by));
		const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / STEP));
		for (const kind of ['wall', 'column', 'furniture'] as const) {
			const shapes = near.filter((o) => o.kind === kind);
			const hits = Array.from({ length: steps + 1 }, (_, i): Point => [ax + ((bx - ax) * i) / steps, ay + ((by - ay) * i) / steps])
				.filter((p) => shapes.some(({ rings: [outline, ...holes] }) => inside(p, outline) && !holes.some((h) => inside(p, h))));
			const size = hits.length * STEP;
			if (size <= TOUCH) continue;
			result.push({ path: `${from}-${to}`, kind, size, level, at: hits[hits.length >> 1], rooms: [...new Set([a.room.name, b.room.name])] });
		}
	}
	return result;
}

/** A misfit that somebody has looked at and that does no harm, from map/routes/accepted.jsonl. */
export type Known = Pick<Misfit, 'path' | 'kind' | 'size'> & { note?: string };

/** Metres by which a known misfit can grow until it has to be looked at again. */
const GROWTH = 0.5;

export const withoutKnown = (misfits: Misfit[], known: Known[]) =>
	misfits.filter((m) => !known.some((k) => k.path === m.path && k.kind === m.kind && m.size <= k.size + GROWTH));
