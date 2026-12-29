/** Collects what is known about the floor of a room. */
import { decodePath, type Category, type Point, type Shape, type Venue } from '../venue/format.ts';
import { inside } from '../venue/geometry.ts';
import { mainLevel } from '../venue/places.ts';
import type { FloorPlan } from './floor.ts';

/** Square metres. Smaller rooms have walls that the map does not show. */
const MIN_AREA = 500;
/** Share of a room that has to be within the outer walls of a hall. */
const MIN_SHARE = 0.75;

/** Areas of these kinds are open to walk through. */
const PASSABLE: Category[] = ['assembly', 'project', 'social', 'food', 'transit', 'help'];

const areaOf = (ring: Point[]) =>
	Math.abs(ring.slice(1).reduce((sum, [x, y], i) => sum + ring[i][0] * y - x * ring[i][1], 0) / 2);

type Box = [left: number, bottom: number, right: number, top: number];
function boxOf(ring: Point[]): Box {
	const [xs, ys] = [ring.map((p) => p[0]), ring.map((p) => p[1])];
	return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
const overlap = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** Share of a ring that is within others, measured with a grid of 20 × 20 points. */
function shareWithin(ring: Point[], others: Point[][]): number {
	const [left, bottom, right, top] = boxOf(ring);
	const at = (from: number, to: number, i: number) => from + ((i + 0.5) / 20) * (to - from);
	const points = Array.from({ length: 400 }, (_, i): Point => [at(left, right, i % 20), at(bottom, top, Math.floor(i / 20))]).filter((p) => inside(p, ring));
	return points.filter((p) => others.some((o) => inside(p, o))).length / points.length;
}

/** Returns nothing if the room is not known to be an open space. */
export function planOf(venue: Venue, roomId: number, ways: Point[][]): FloorPlan | undefined {
	const room = venue.rooms.find((s) => s[2] === roomId);
	if (!room || mainLevel(venue, room[0]) !== room[0]) return undefined;
	const [outline, ...blocks] = room[1].map((path) => decodePath(path, true));
	if (areaOf(outline) < MIN_AREA) return undefined;
	const box = boxOf(outline);
	const isNear = (line: Point[]) => overlap(boxOf(line), box);
	const onFloor = (shapes: Shape[]) => shapes.filter((s) => mainLevel(venue, s[0]) === room[0]);
	const outer = (shapes: Shape[]) => onFloor(shapes).map((s) => decodePath(s[1][0], true)).filter(isNear);
	const outside = new Set(venue.locations.filter((l) => l.outside).map((l) => l.id));
	const categories = new Map(venue.locations.map((l) => [l.id, l.category]));
	const lines = (shapes: Shape[]) => onFloor(shapes).map((s) => decodePath(s[1][0], false)).filter(isNear);
	const isPassable = (s: Shape) => PASSABLE.includes(categories.get(s[2])!);

	const halls = outer(venue.halls);
	const isOutside = outside.has(roomId);
	if (!isOutside && shareWithin(outline, halls) < MIN_SHARE) return undefined;

	/** Points that are certainly in a room. */
	const known = (id: number): Point[] => [
		...venue.paths.points.filter((p) => p[0] === id).map(([, x, y]): Point => [x / 100, y / 100]),
		...venue.locations.filter((l) => l.room === id && l.point).map((l): Point => [l.point![0] / 100, l.point![1] / 100]),
	];
	const own = known(roomId);
	/**
	 * Outlines are only rectangles, so those of neighbours overlap. The common part belongs to the room that is known to
	 * have more points there.
	 */
	const isClosed = (id: number, ring: Point[]) => {
		const isSmaller = areaOf(ring) < areaOf(outline);
		if (isSmaller && shareWithin(ring, [outline]) >= MIN_SHARE) return true;
		const mine = own.filter((p) => inside(p, ring)).length;
		const theirs = known(id).filter((p) => inside(p, outline)).length;
		return mine === theirs ? isSmaller : mine < theirs;
	};
	const others = onFloor(venue.rooms.filter((s) => s[2] !== roomId && !outside.has(s[2])));
	return {
		outline,
		within: isOutside ? undefined : halls,
		closed: [
			...others.map((s) => ({ id: s[2], ring: decodePath(s[1][0], true) })).filter((r) => isNear(r.ring) && isClosed(r.id, r.ring)).map((r) => r.ring),
			...(isOutside ? halls : []),
			// Walls and other rooms in the middle of this one.
			...blocks,
		],
		slow: outer(venue.areas.filter(isPassable)),
		private: outer(venue.areas.filter((s) => categories.get(s[2]) && !isPassable(s))),
		obstacles: [
			...outer([...venue.obstacles, ...venue.columns, ...venue.holes, ...(venue.edits?.closed ?? [])]),
			...lines([...venue.stairs, ...(venue.edits?.wall ?? [])]),
		],
		doors: lines(venue.edits?.door ?? []),
		ways,
	};
}
