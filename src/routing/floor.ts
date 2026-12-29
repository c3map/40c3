/**
 * The open floor of a room as a grid, to find the way between tables. Halls are open spaces, so the direct way is
 * nearly always possible.
 */
import type { Point } from '../venue/format.ts';
import { inside, nearestOn } from '../venue/geometry.ts';

/** Size of a cell in metres. */
const CELL = 0.5;
/** A place behind tables can be reached from any side that is at most this much further away, in metres. */
const OTHER_SIDE = 4;
const BLOCKED = 0;
const FREE = 1;
/** Between the tables of an assembly. Possible, but the aisles are better. */
const SLOW = 2;
/** Lecture halls, cloakrooms and so on are not a passage, but one can start or end there. */
const PRIVATE = 3;
const EFFORT = [Infinity, 1, 1.4, 6];

export interface FloorPlan {
	/** Where one can walk. */
	outline: Point[];
	/** Only the parts within these outlines, for example the walls of a hall. */
	within?: Point[][];
	/** Closed areas: other rooms, or halls that stand on an outdoor area. */
	closed: Point[][];
	/** Areas between the tables of assemblies. */
	slow: Point[][];
	/** Areas that are no passage. */
	private: Point[][];
	/** Tables, columns, walls and stairs. */
	obstacles: Point[][];
	/** Gaps in walls. */
	doors?: Point[][];
	/** Known ways, which are free even if something seems to be in the way. */
	ways: Point[][];
}

/** The cells where a way can start or end. */
export interface Target {
	cells: number[];
	center: Point;
	/** Of all cells from the center. */
	radius: number;
}

export interface Walk {
	points: Point[];
	distance: number;
	/** Distance, with a surcharge for the ways between tables. */
	effort: number;
}

export interface Floor {
	/**
	 * The free cells in an area or right next to an area or a point. If there are none, for example because tables are
	 * all around it, the nearest ones, but not further away than `reach`.
	 */
	near(shape: Point[], reach: number): Target | undefined;
	walk(from: Target, to: Target): Walk | undefined;
}

export function createFloor(plan: FloorPlan): Floor {
	const xs = plan.outline.map((p) => p[0]);
	const ys = plan.outline.map((p) => p[1]);
	const [left, bottom] = [Math.min(...xs) - CELL, Math.min(...ys) - CELL];
	const width = Math.ceil((Math.max(...xs) - left) / CELL) + 1;
	const height = Math.ceil((Math.max(...ys) - bottom) / CELL) + 1;
	const cells = new Uint8Array(width * height);
	const pointOf = (cell: number): Point => [left + ((cell % width) + 0.5) * CELL, bottom + (Math.floor(cell / width) + 0.5) * CELL];
	const column = (x: number) => Math.min(width - 1, Math.max(0, Math.floor((x - left) / CELL)));
	const row = (y: number) => Math.min(height - 1, Math.max(0, Math.floor((y - bottom) / CELL)));

	/** Calls `visit` for every cell in the bounding box of the points. */
	function eachCell(points: Point[], margin: number, visit: (cell: number, center: Point) => void): void {
		const px = points.map((p) => p[0]);
		const py = points.map((p) => p[1]);
		for (let y = row(Math.min(...py) - margin); y <= row(Math.max(...py) + margin); y++) {
			for (let x = column(Math.min(...px) - margin); x <= column(Math.max(...px) + margin); x++) visit(y * width + x, pointOf(y * width + x));
		}
	}
	/** Fills an outline row by row, which is much faster than checking every cell. */
	const fill = (ring: Point[], value: number, only?: number, grid = cells) => {
		const py = ring.map((p) => p[1]);
		for (let y = row(Math.min(...py)); y <= row(Math.max(...py)); y++) {
			const cy = bottom + (y + 0.5) * CELL;
			const crossings: number[] = [];
			for (let i = 1; i < ring.length; i++) {
				const [[ax, ay], [bx, by]] = [ring[i - 1], ring[i]];
				if (ay > cy !== by > cy) crossings.push((ax + ((cy - ay) * (bx - ax)) / (by - ay) - left) / CELL - 0.5);
			}
			crossings.sort((p, q) => p - q);
			for (let i = 1; i < crossings.length; i += 2) {
				for (let x = Math.max(0, Math.ceil(crossings[i - 1])); x <= Math.min(width - 1, crossings[i]); x++) {
					if (only === undefined || grid[y * width + x] === only) grid[y * width + x] = value;
				}
			}
		}
	};
	/** A line with a certain width. */
	const draw = (line: Point[], reach: number, value: number) => {
		for (let i = 1; i < line.length; i++) {
			const segment = [line[i - 1], line[i]];
			eachCell(segment, reach, (cell, p) => {
				if (nearestOn(segment, p).distance <= reach) cells[cell] = value;
			});
		}
	};

	fill(plan.outline, FREE);
	if (plan.within) {
		const allowed = new Uint8Array(cells.length);
		for (const ring of plan.within) fill(ring, 1, undefined, allowed);
		allowed.forEach((isAllowed, cell) => {
			if (!isAllowed) cells[cell] = BLOCKED;
		});
	}
	for (const ring of plan.closed) fill(ring, BLOCKED);
	for (const ring of plan.slow) fill(ring, SLOW, FREE);
	for (const ring of plan.private) {
		fill(ring, PRIVATE, FREE);
		fill(ring, PRIVATE, SLOW);
	}
	for (const line of plan.obstacles) {
		fill(line, BLOCKED);
		// At least as wide as the distance between two cells, so that no way slips through a thin line.
		draw(line, CELL * 0.71, BLOCKED);
	}
	for (const door of plan.doors ?? []) draw(door, CELL * 0.71, FREE);
	for (const way of plan.ways) draw(way, CELL * 0.71, FREE);

	/** Connected cells have the same number, starting with 1. */
	const regions = new Int32Array(cells.length);
	const sizes = [0];
	for (let first = 0; first < cells.length; first++) {
		if (!cells[first] || regions[first]) continue;
		const id = sizes.length;
		const stack = [first];
		regions[first] = id;
		let size = 0;
		while (stack.length) {
			const cell = stack.pop()!;
			size++;
			for (const next of [cell - 1, cell + 1, cell - width, cell + width]) {
				if (cells[next] && !regions[next]) {
					regions[next] = id;
					stack.push(next);
				}
			}
		}
		sizes.push(size);
	}
	// Gaps between tables that cannot be reached must not become the start of a way. Some rooms have several parts that
	// are connected by stairs, and there is a known way in each of them.
	const reachable = new Set(plan.ways.map(([p]) => regions[row(p[1]) * width + column(p[0])]));
	if (!plan.ways.length) reachable.add(sizes.indexOf(Math.max(...sizes)));
	reachable.delete(0);

	function target(list: number[]): Target | undefined {
		if (!list.length) return undefined;
		const points = list.map(pointOf);
		const center: Point = [0, 1].map((i) => points.reduce((sum, p) => sum + p[i], 0) / points.length) as Point;
		return { cells: list, center, radius: Math.max(...points.map((p) => Math.hypot(p[0] - center[0], p[1] - center[1]))) };
	}

	/** True if the straight line is free and not slower than `worst`. */
	function isFree(a: Point, b: Point, worst: number): boolean {
		const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (CELL / 3));
		for (let i = 1; i < steps; i++) {
			const cell = row(a[1] + ((b[1] - a[1]) * i) / steps) * width + column(a[0] + ((b[0] - a[0]) * i) / steps);
			if (!cells[cell] || cells[cell] > worst) return false;
		}
		return true;
	}

	/** Pulls the zigzag of the grid tight, like a string. */
	function tighten(path: number[]): Point[] {
		const points = path.map(pointOf);
		const result = [points[0]];
		for (let from = 0; from < points.length - 1; ) {
			let to = from + 1;
			let worst = Math.max(cells[path[from]], cells[path[to]]);
			while (to + 1 < points.length) {
				worst = Math.max(worst, cells[path[to + 1]]);
				if (!isFree(points[from], points[to + 1], worst)) break;
				to++;
			}
			result.push(points[to]);
			from = to;
		}
		return result;
	}

	/** The A* algorithm. */
	function walk(from: Target, to: Target): Walk | undefined {
		const goals = new Set(to.cells);
		const parts = new Set(to.cells.map((cell) => regions[cell]));
		if (!from.cells.some((cell) => parts.has(regions[cell]))) return undefined;
		const cost = new Map<number, number>();
		const cameFrom = new Map<number, number>();
		const done = new Set<number>();
		const heap = createHeap();
		const guess = (cell: number) => {
			const [x, y] = pointOf(cell);
			return Math.max(0, Math.hypot(x - to.center[0], y - to.center[1]) - to.radius);
		};
		for (const cell of from.cells) {
			cost.set(cell, 0);
			heap.push(cell, guess(cell));
		}
		for (let cell = heap.pop(); cell !== undefined; cell = heap.pop()) {
			if (done.has(cell)) continue;
			done.add(cell);
			if (goals.has(cell)) {
				const path = [cell];
				for (let previous = cameFrom.get(cell); previous !== undefined; previous = cameFrom.get(previous)) path.unshift(previous);
				const points = path.length > 1 ? tighten(path) : [pointOf(cell)];
				const distance = points.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) : 0), 0);
				return { points, distance, effort: Math.max(distance, cost.get(cell)! * 0.93) };
			}
			for (const [dx, dy] of NEIGHBOURS) {
				const next = cell + dx + dy * width;
				if (!cells[next] || done.has(next)) continue;
				// Not diagonally past a corner.
				if (dx && dy && (!cells[cell + dx] || !cells[cell + dy * width])) continue;
				const total = cost.get(cell)! + Math.hypot(dx, dy) * CELL * ((EFFORT[cells[cell]] + EFFORT[cells[next]]) / 2);
				if (total < (cost.get(next) ?? Infinity)) {
					cost.set(next, total);
					cameFrom.set(next, cell);
					heap.push(next, total + guess(next));
				}
			}
		}
		return undefined;
	}

	return {
		walk,
		near(shape, reach) {
			// First only right next to it, because that is nearly always enough.
			for (const margin of [CELL, reach]) {
				const found: { cell: number; distance: number }[] = [];
				eachCell(shape, margin, (cell, p) => {
					if (!reachable.has(regions[cell])) return;
					const distance = shape.length > 3 && inside(p, shape) ? 0 : nearestOn(shape, p).distance;
					if (distance <= margin) found.push({ cell, distance });
				});
				if (!found.length) continue;
				const nearest = found.reduce((a, b) => (b.distance < a.distance ? b : a));
				if (margin === CELL) return target(shape.length > 1 ? found.map((f) => f.cell) : [nearest.cell]);
				// Right behind the tables, and not somewhere on the free floor.
				const isEdge = (cell: number) => [cell - 1, cell + 1, cell - width, cell + width].some((next) => !cells[next]);
				return target(found.filter((f) => f === nearest || (f.distance <= nearest.distance + OTHER_SIDE && isEdge(f.cell))).map((f) => f.cell));
			}
			return undefined;
		},
	};
}

const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/** A binary heap that returns the value with the lowest priority first. */
function createHeap() {
	const values: number[] = [];
	const priorities: number[] = [];
	const swap = (a: number, b: number) => {
		[values[a], values[b]] = [values[b], values[a]];
		[priorities[a], priorities[b]] = [priorities[b], priorities[a]];
	};
	return {
		push(value: number, priority: number): void {
			let i = values.push(value) - 1;
			priorities.push(priority);
			for (let parent = (i - 1) >> 1; i > 0 && priorities[i] < priorities[parent]; parent = (i - 1) >> 1) {
				swap(i, parent);
				i = parent;
			}
		},
		pop(): number | undefined {
			if (!values.length) return undefined;
			swap(0, values.length - 1);
			const result = values.pop();
			priorities.pop();
			for (let i = 0; ; ) {
				const [a, b] = [2 * i + 1, 2 * i + 2];
				let lowest = i;
				if (a < values.length && priorities[a] < priorities[lowest]) lowest = a;
				if (b < values.length && priorities[b] < priorities[lowest]) lowest = b;
				if (lowest === i) return result;
				swap(i, lowest);
				i = lowest;
			}
		},
	};
}
