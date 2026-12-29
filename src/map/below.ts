/** What one can see of the lower floors through the openings of a floor. */
import { decodePath, LIGHT, type Path, type Point, type Shape, type Venue } from '../venue/format.ts';
import { inside } from '../venue/geometry.ts';

const PARTS = ['hall', 'room', 'ramp', 'area', 'obstacle', 'column', 'closed'] as const;
/** "ground" is where the lower floor has nothing. "shade" covers the whole opening. */
export type BelowPart = (typeof PARTS)[number] | 'ground' | 'shade' | 'stair';
export interface Below {
	part: BelowPart;
	/** The place, for its colour, or 0. */
	id: number;
	/** In metres. They have to be drawn in this order. */
	rings: Point[][];
	/** Steps and the outlines of furniture and walls, which have to be drawn last. */
	isLine?: true;
	/** Stairs and escalators that lead up to this floor. They come after the shade. */
	isBright?: true;
}

const cross = ([ax, ay]: Point, [bx, by]: Point, [cx, cy]: Point) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

const area = (ring: Point[]) => ring.reduce((sum, [x, y], i) => {
	const [nextX, nextY] = ring[(i + 1) % ring.length];
	return sum + (x * nextY - y * nextX) / 2;
}, 0);

/** Square metres. Clipping with a smaller piece is not reliable: a needle lets whole walls through. */
const MIN_PIECE = 0.01;

/** Cuts a polygon without holes into triangles that turn left. */
export function triangles(ring: Point[]): Point[][] {
	const rest = ring.filter((p, i) => i === 0 || p[0] !== ring[i - 1][0] || p[1] !== ring[i - 1][1]);
	if (rest[0][0] === rest.at(-1)![0] && rest[0][1] === rest.at(-1)![1]) rest.pop();
	if (area(rest) < 0) rest.reverse();

	const result: Point[][] = [];
	while (rest.length > 3) {
		const ear = rest.findIndex((b, i) => {
			const [a, c] = [rest.at(i - 1)!, rest[(i + 1) % rest.length]];
			if (cross(a, b, c) <= 0) return false;
			return !rest.some((p) => p !== a && p !== b && p !== c && cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0);
		});
		// Corners on a straight line are no ears, but can go.
		const i = ear >= 0 ? ear : rest.findIndex((b, k) => Math.abs(cross(rest.at(k - 1)!, b, rest[(k + 1) % rest.length])) < 1e-9);
		if (i < 0) break;
		if (ear >= 0) result.push([rest.at(i - 1)!, rest[i], rest[(i + 1) % rest.length]]);
		rest.splice(i, 1);
	}
	if (rest.length === 3 && cross(rest[0], rest[1], rest[2]) > 0) result.push(rest);
	return result;
}

/** The part of a ring inside of a convex polygon that turns left (Sutherland–Hodgman). */
export function clip(ring: Point[], convex: Point[]): Point[] {
	let result = ring.slice(0, -1);
	for (let i = 0; i < convex.length && result.length; i++) {
		const [a, b] = [convex[i], convex[(i + 1) % convex.length]];
		const input = result;
		result = [];
		input.forEach((p, k) => {
			const q = input[(k + 1) % input.length];
			const [dp, dq] = [cross(a, b, p), cross(a, b, q)];
			if (dp >= 0) result.push(p);
			if (dp >= 0 !== dq >= 0) result.push([p[0] + ((q[0] - p[0]) * dp) / (dp - dq), p[1] + ((q[1] - p[1]) * dp) / (dp - dq)]);
		});
	}
	return result.length < 3 ? [] : [...result, result[0]];
}

/** Metres. Thinner remains cannot be seen, but the browser rounds them and can then fill the area between their ends. */
const MIN_WIDTH = 0.03;

/**
 * The parts of a polygon with holes inside of a convex polygon that turns left. In contrast to `clip`, they have no edges
 * on top of each other, and a hole that is cut becomes a part of the outline. The browser fills other shapes wrongly.
 */
export function cut(rings: Point[][], convex: Point[]): Point[][][] {
	// Outlines turn left and holes turn right, so that the polygon is always on the left.
	let open = rings.map((ring, i) => {
		const points = ring.slice(0, -1);
		return area(points) > 0 === (i === 0) ? points : points.reverse();
	});
	for (let i = 0; i < convex.length && open.length; i++) open = cutAt(open, convex[i], convex[(i + 1) % convex.length]);

	const parts = open.map((ring) => ({ ring, size: area(ring) })).filter(({ ring, size }) => {
		const length = ring.reduce((sum, p, i) => sum + Math.hypot(p[0] - ring[(i + 1) % ring.length][0], p[1] - ring[(i + 1) % ring.length][1]), 0);
		return Math.abs(size) > MIN_PIECE && (2 * Math.abs(size)) / length > MIN_WIDTH;
	});
	const outlines = parts.filter((p) => p.size > 0).sort((a, b) => a.size - b.size).map(({ ring }) => [[...ring, ring[0]]]);
	for (const { ring, size } of parts) {
		// The smallest outline around it.
		if (size < 0) outlines.find(([outline]) => inside(ring[0], outline))?.push([...ring, ring[0]]);
	}
	return outlines;
}

/** The parts of rings on the left of a line. Where they cross the line, every second section of it is inside. */
function cutAt(rings: Point[][], a: Point, b: Point): Point[][] {
	const result: Point[][] = [];
	const chains: Point[][] = [];
	for (const ring of rings) {
		const sides = ring.map((p) => cross(a, b, p));
		const first = ring.findIndex((_, i) => sides[i] >= 0 && sides.at(i - 1)! < 0);
		if (first < 0) {
			if (sides[0] >= 0) result.push(ring);
			continue;
		}
		const crossing = (i: number, k: number): Point => {
			const t = sides[i] / (sides[i] - sides[k]);
			return [ring[i][0] + (ring[k][0] - ring[i][0]) * t, ring[i][1] + (ring[k][1] - ring[i][1]) * t];
		};
		for (let n = 0; n < ring.length; n++) {
			const i = (first + n) % ring.length;
			const [last, next] = [(i + ring.length - 1) % ring.length, (i + 1) % ring.length];
			if (sides[i] < 0) continue;
			if (sides[last] < 0) chains.push([crossing(last, i)]);
			chains.at(-1)!.push(ring[i]);
			if (sides[next] < 0) chains.at(-1)!.push(crossing(i, next));
		}
	}
	const along = ([x, y]: Point) => x * (b[0] - a[0]) + y * (b[1] - a[1]);
	const ends = chains.flatMap((chain, k) => [{ k, end: 0, at: along(chain[0]) }, { k, end: 1, at: along(chain.at(-1)!) }]).sort((p, q) => p.at - q.at);
	const partner = new Map<number, (typeof ends)[number]>();
	for (let i = 0; i + 1 < ends.length; i += 2) {
		const [p, q] = [ends[i], ends[i + 1]];
		partner.set(p.k * 2 + p.end, q);
		partner.set(q.k * 2 + q.end, p);
	}
	const done = new Set<number>();
	chains.forEach((_, start) => {
		if (done.has(start)) return;
		const ring: Point[] = [];
		// Crossings at the same point can be in the wrong order. Then a chain has to be followed backwards.
		let next = { k: start, end: 0 };
		do {
			done.add(next.k);
			ring.push(...(next.end ? chains[next.k].toReversed() : chains[next.k]));
			next = partner.get(next.k * 2 + 1 - next.end)!;
		} while (next.k !== start);
		const points = ring.filter((p, i) => p[0] !== ring.at(i - 1)![0] || p[1] !== ring.at(i - 1)![1]);
		if (points.length > 2) result.push(points);
	});
	return result;
}

/** The part of a line inside of a convex polygon that turns left. */
function cutLine([p, q]: [Point, Point], convex: Point[]): [Point, Point] | undefined {
	let [from, to] = [0, 1];
	for (let i = 0; i < convex.length; i++) {
		const [a, b] = [convex[i], convex[(i + 1) % convex.length]];
		const [dp, dq] = [cross(a, b, p), cross(a, b, q)];
		if (dp < 0 && dq < 0) return undefined;
		if (dp < 0) from = Math.max(from, dp / (dp - dq));
		else if (dq < 0) to = Math.min(to, dp / (dp - dq));
	}
	if (from >= to) return undefined;
	const at = (t: number): Point => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
	return [at(from), at(to)];
}

/** Part of the plane: convex pieces and, unless it is a part of an opening, its outline. */
interface Region {
	pieces: Point[][];
	outline?: Point[];
	box: [number, number, number, number];
}
const boxOf = (points: Point[]): Region['box'] => points.reduce<Region['box']>(
	([a, b, c, d], [x, y]) => [Math.min(a, x), Math.min(b, y), Math.max(c, x), Math.max(d, y)], [Infinity, Infinity, -Infinity, -Infinity],
);
const apart = (a: Region['box'], b: Region['box']) => a[0] > b[2] || b[0] > a[2] || a[1] > b[3] || b[1] > a[3];
const crossing = (a: Point, b: Point, c: Point, d: Point) => cross(a, b, c) > 0 !== cross(a, b, d) > 0 && cross(c, d, a) > 0 !== cross(c, d, b) > 0;

function isInside(ring: Point[], outline: Point[]): boolean {
	if (!ring.every((p) => inside(p, outline))) return false;
	return !ring.some((p, i) => i > 0 && outline.some((q, k) => k > 0 && crossing(ring[i - 1], p, outline[k - 1], q)));
}

/** Floors with known walls. There, the rooms and walls show everything that the rough outlines of the halls stand for. */
export const exactLevels = (venue: Venue) => new Set(venue.walls?.map(([level]) => level));

/** What one sees through the openings of one floor. */
export function belowShapes(venue: Venue, level: number): Below[] {
	const floors = venue.levels.filter((l) => !l.parent).map((l) => l.id);
	const floorOf = new Map(venue.levels.map((l) => [l.id, l.parent ?? l.id]));
	const decoded = (paths: Path[]) => paths.map((p) => decodePath(p, true));
	const top = floors.indexOf(level);
	// The lowest floor has no openings. Skipping the rest makes the start faster.
	if (!venue.holes.some(([l]) => floorOf.get(l) === level)) return [];
	/** `between` stands for escalators and stairs between two floors, which lie on top of the lower one. */
	interface Item { part: BelowPart; id: number; rings: Point[][]; box: Region['box']; between: boolean }
	const empty = () => new Map<number, Item[]>(floors.map((f) => [f, []]));
	const [items, openings] = [empty(), empty()];
	const add = (to: typeof items, part: BelowPart, shapes: Shape[]) => {
		for (const [level, paths, id] of shapes) {
			const rings = part === 'stair' ? [decodePath(paths[0], false)] : decoded(paths);
			to.get(floorOf.get(level)!)?.push({ part, id, rings, box: boxOf(rings[0]), between: floorOf.get(level) !== level });
		}
	};
	const exact = exactLevels(venue);
	const sources: Record<(typeof PARTS)[number], Shape[]> = {
		hall: [...(venue.closed ?? []), ...venue.halls.filter(([l]) => !exact.has(l))], room: venue.rooms, ramp: venue.ramps, area: venue.areas, obstacle: venue.obstacles, column: venue.columns,
		closed: [...(venue.walls ?? []), ...(venue.edits?.closed ?? [])],
	};
	for (const part of PARTS) add(items, part, sources[part]);
	add(items, 'stair', venue.stairs);
	add(openings, 'ground', venue.holes);

	/** How much of a region is covered. */
	function share(covers: Item[], { pieces, box }: Region): number {
		const near = covers.filter((i) => !apart(i.box, box));
		const covered = pieces.flatMap((p) => near.map((i) => Math.abs(area(clip(i.rings[0], p)))));
		return covered.reduce((a, b) => a + b, 0) / pieces.reduce((sum, p) => sum + Math.abs(area(p)), 0);
	}

	const result: Below[] = [];
	const bright: Below[] = [];
	const lines = new Map<string, Below>();
	/** Adds the outlines, but not the edges where a shape is cut. */
	function addLines({ part, id, rings, box }: Item, region: Region, isWhole: boolean, isBright: boolean): void {
		const color = id === LIGHT ? LIGHT : 0;
		const key = `${part} ${isBright} ${color}`;
		if (!lines.has(key)) lines.set(key, { part, id: color, rings: [], isLine: true, ...(isBright && { isBright }) });
		const to = lines.get(key)!.rings;
		if (isWhole) return void to.push(...rings);
		for (const piece of region.pieces) {
			if (apart(box, boxOf(piece))) continue;
			for (const ring of rings) {
				for (let i = 1; i < ring.length; i++) {
					const line = cutLine([ring[i - 1], ring[i]], piece);
					if (line) to.push(line);
				}
			}
		}
	}
	/** Everything of a floor and the floors below it that is visible in a region. `isNext` means that no other floor is in between. */
	function draw(floor: number, region: Region, isNext: boolean): void {
		if (floor < 0) return;
		const all = items.get(floors[floor])!.filter((i) => !apart(i.box, region.box));
		const stairs = all.filter((i) => i.between);
		const emit = (item: Item) => {
			const { part, id, rings, between } = item;
			const isBright = isNext && between;
			const isWhole = region.outline !== undefined && isInside(rings[0], region.outline);
			if (part !== 'stair') {
				const to = isBright ? bright : result;
				const more = isBright ? { isBright } : {};
				if (isWhole) to.push({ part, id, rings, ...more });
				else for (const piece of region.pieces) {
					if (apart(item.box, boxOf(piece))) continue;
					for (const polygon of cut(rings, piece)) to.push({ part, id, rings: polygon, ...more });
				}
			}
			if (part !== 'stair' && part !== 'obstacle' && part !== 'column' && part !== 'closed') return;
			// Lines are on top of everything, but furniture can stand below an escalator.
			if (!between && part !== 'closed' && stairs.some((s) => s.part === 'room' && rings[0].some((p) => inside(p, s.rings[0])))) return;
			addLines(item, region, isWhole, isBright);
		};
		// One looks past the few rooms of a mezzanine, like level Z. Other floors have rooms or openings everywhere.
		const isMezzanine = floor > 0 && share([...all.filter((i) => i.part === 'room'), ...openings.get(floors[floor])!], region) < 0.5;
		if (isMezzanine) draw(floor - 1, region, isNext);
		for (const item of all) if ((item.part === 'room' && !item.between) || (item.part === 'hall' && !isMezzanine)) emit(item);
		for (const opening of openings.get(floors[floor])!) {
			if (apart(opening.box, region.box)) continue;
			const pieces = triangles(opening.rings[0]).flatMap((t) => region.pieces.map((p) => clip([...p, p[0]], t).slice(0, -1))).filter((p) => p.length > 2 && area(p) > MIN_PIECE);
			if (pieces.length) look(floor, { pieces, box: boxOf(pieces.flat()) }, false);
		}
		const rest = all.filter((i) => i.part !== 'hall' && (i.part !== 'room' || i.between));
		const order = [rest.filter((i) => !i.between && i.part !== 'closed'), rest.filter((i) => i.between), rest.filter((i) => !i.between && i.part === 'closed')];
		for (const item of order.flat()) emit(item);
	}
	/** Looks through an opening of a floor. */
	function look(floor: number, region: Region, isNext: boolean): void {
		const whole = region.outline ? [region.outline] : region.pieces.map((p) => [...p, p[0]]);
		for (const ring of whole) result.push({ part: 'ground', id: 0, rings: [ring] });
		draw(floor - 1, region, isNext);
	}
	for (const { rings, box } of openings.get(level)!) {
		look(top, { pieces: triangles(rings[0]).filter((p) => area(p) > MIN_PIECE), outline: rings[0], box }, true);
		result.push({ part: 'shade', id: 0, rings: [rings[0]] });
	}
	return [...result, ...bright, ...lines.values()].filter((b) => b.rings.length);
}
