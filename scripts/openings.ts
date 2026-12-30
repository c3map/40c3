/**
 * Finds the room in which something is, also the floor on which a place really is, if c3nav lists it on a floor that has
 * only an opening there.
 */
import { decodePath, type Point, type Venue } from '../src/venue/format.ts';
import { inside, nearestOn } from '../src/venue/geometry.ts';
import type { Geometry } from './lines.ts';

/** Every polygon is an outline, followed by its holes, in metres. */
export type Polygons = Point[][][];
export interface Opening {
	/** The id of the room that it is in. */
	room: number;
	polygons: Polygons;
}
export interface Room {
	id: number;
	level: number;
	polygons: Polygons;
}

const contains = (polygons: Polygons, p: Point) =>
	polygons.some(([outline, ...holes]) => inside(p, outline) && !holes.some((hole) => inside(p, hole)));

export const polygonsOfShape = ({ type, coordinates }: Geometry) => (type === 'MultiPolygon' ? coordinates : type === 'Polygon' ? [coordinates] : []) as Polygons;

/** The rooms of the packed map, which are sorted already. */
export const outlinesOf = (venue: Venue): Room[] =>
	venue.rooms.map(([level, rings, id]) => ({ id, level, polygons: [rings.map((ring) => decodePath(ring, true))] }));

/** The room at this point. `rooms` are sorted like on the map, where later ones cover others. */
export function roomAt(point: Point, level: number, rooms: Room[], floorOf: (level: number) => number): Room | undefined {
	return rooms.findLast((r) => r.level === level && contains(r.polygons, point))
		?? rooms.findLast((r) => floorOf(r.level) === floorOf(level) && contains(r.polygons, point));
}

/** A good position for a label: the point inside with the most space around it. */
export function middleOf(polygons: Polygons): Point {
	const STEPS = 24;
	const points = polygons.flatMap(([outline]) => outline);
	const [[left, right], [bottom, top]] = [0, 1].map((k) => [Math.min(...points.map((p) => p[k])), Math.max(...points.map((p) => p[k]))]);
	let best = { point: points[0], space: -1 };
	for (let i = 1; i < STEPS; i++) {
		for (let j = 1; j < STEPS; j++) {
			const point: Point = [left + ((right - left) * i) / STEPS, bottom + ((top - bottom) * j) / STEPS];
			if (!contains(polygons, point)) continue;
			const space = Math.min(...polygons.flat().map((ring) => nearestOn(ring, point).distance));
			// Not by tiny differences, so that the middle wins in shapes that are the same on both sides.
			if (space > best.space + 1e-6) best = { point, space };
		}
	}
	return best.point;
}

/**
 * The room on the nearest floor below that has a floor at this point. Nothing if the place is not over an opening, or if
 * nothing is known below. `rooms` are sorted like on the map, where later ones cover others, and `levels` from the lowest
 * floor to the highest.
 */
export function roomBelow(point: Point, room: Room, openings: Opening[], rooms: Room[], levels: number[]): Room | undefined {
	const isOpen = (id: number) => openings.some((o) => o.room === id && contains(o.polygons, point));
	if (!isOpen(room.id)) return undefined;
	for (const level of levels.slice(0, Math.max(0, levels.indexOf(room.level))).toReversed()) {
		const below = rooms.findLast((r) => r.level === level && contains(r.polygons, point));
		if (below && !isOpen(below.id)) return below;
	}
	return undefined;
}
