/** Finds and describes the places of the venue. */
import { decodePath, type Location, type Point, type Venue } from './format.ts';
import { inside, nearestOn } from './geometry.ts';

/** Levels between two floors belong to the floor below them. */
export function mainLevel(venue: Venue, id: number): number {
	return venue.levels.find((l) => l.id === id)?.parent ?? id;
}

/** Rooms without a name have a number instead. */
export const isUnnamed = ({ en }: Location) => /^Space \d+$/.test(en);

/** Metres in which a place still describes a position. */
const NEAR = 12;

/** The nearest place and the room of a position in metres, to describe it in words. */
export function surroundings(venue: Venue, level: number, p: Point): { near?: Location; room?: Location } {
	const named = new Map(venue.locations.filter((l) => !l.hidden && !isUnnamed(l) && mainLevel(venue, l.level) === level).map((l) => [l.id, l]));
	let near: Location | undefined;
	let best = NEAR;
	const offer = (location: Location, distance: number) => {
		if (distance < best) [near, best] = [location, distance];
	};
	for (const [, paths, id] of venue.areas) {
		const location = named.get(id);
		if (!location) continue;
		const ring = decodePath(paths[0], true);
		offer(location, inside(p, ring) ? 0 : nearestOn(ring, p).distance);
	}
	for (const l of named.values()) {
		if (l.type === 'poi' && l.point) offer(l, Math.hypot(l.point[0] / 100 - p[0], l.point[1] / 100 - p[1]));
	}

	// The outlines of some rooms are simplified and overlap. Then the smallest one is the best guess.
	let room: Location | undefined;
	let smallest = Infinity;
	for (const [, paths, id] of venue.rooms) {
		const ring = decodePath(paths[0], true);
		if (!named.has(id) || !inside(p, ring)) continue;
		const size = Math.abs(ring.reduce((sum, [x, y], i) => sum + x * (ring[(i + 1) % ring.length][1] - y) - y * (ring[(i + 1) % ring.length][0] - x), 0));
		if (size < smallest) [room, smallest] = [named.get(id), size];
	}
	return { near, room };
}
