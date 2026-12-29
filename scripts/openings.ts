/** Finds the floor on which a place really is, if c3nav lists it on a floor that has only an opening there. */
import type { Point } from '../src/venue/format.ts';
import { inside } from '../src/venue/geometry.ts';

/** Every polygon is an outline, followed by its holes, in metres. */
type Polygons = Point[][][];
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
