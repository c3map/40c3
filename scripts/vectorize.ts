/** Turns parts of an image into polygons with straight edges and sharp corners. */
import type { Point } from '../src/venue/format.ts';
import { inside, nearestOn } from '../src/venue/geometry.ts';

export interface Mask {
	width: number;
	height: number;
	/** 1 for every pixel that belongs to a shape. */
	data: Uint8Array;
}
/** Rings are closed. The first one is the outline, the others are holes. */
export type Polygon = Point[][];

/** Twice the area, positive for outlines and negative for holes. */
const signedArea = (ring: Point[]) => ring.reduce((sum, [x, y], i) => {
	const [u, v] = ring[(i + 1) % ring.length];
	return sum + x * v - u * y;
}, 0);
export const areaOf = (ring: Point[]) => Math.abs(signedArea(ring)) / 2;

/** Follows the edges between the pixels. Returns the middle of every edge. */
function contours({ width, height, data }: Mask): Point[][] {
	const isIn = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && data[y * width + x] === 1;
	const row = width + 1;
	/** Directions in which an edge leaves a corner, as bits: right, down, left, up. The shape is always on the right. */
	const leaving = new Map<number, number>();
	const add = (x: number, y: number, direction: number) => leaving.set(y * row + x, (leaving.get(y * row + x) ?? 0) | (1 << direction));
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			if (!data[y * width + x]) continue;
			if (!isIn(x, y - 1)) add(x, y, 0);
			if (!isIn(x + 1, y)) add(x + 1, y, 1);
			if (!isIn(x, y + 1)) add(x + 1, y + 1, 2);
			if (!isIn(x - 1, y)) add(x, y + 1, 3);
		}
	}
	const [DX, DY] = [[1, 0, -1, 0], [0, 1, 0, -1]];
	const result: Point[][] = [];
	for (const start of leaving.keys()) {
		while (leaving.get(start)) {
			const ring: Point[] = [];
			let [x, y] = [start % row, Math.floor(start / row)];
			let direction = [0, 1, 2, 3].find((d) => leaving.get(start)! & (1 << d))!;
			do {
				const key = y * row + x;
				const bits = leaving.get(key)!;
				// Around the same pixel first, so that pixels that only touch at a corner stay apart.
				if (ring.length) direction = [direction + 1, direction, direction + 3].map((d) => d % 4).find((d) => bits & (1 << d))!;
				leaving.set(key, bits & ~(1 << direction));
				ring.push([x + DX[direction] / 2, y + DY[direction] / 2]);
				x += DX[direction];
				y += DY[direction];
			} while (y * row + x !== start || ring.length < 4);
			result.push(ring);
		}
	}
	return result;
}

/** Indexes of the corners that are needed to stay within the tolerance (Douglas–Peucker). */
function corners(ring: Point[], tolerance: number): number[] {
	const n = ring.length;
	const farthest = (from: number) => ring.reduce((best, p, i) => {
		const d = Math.hypot(p[0] - ring[from][0], p[1] - ring[from][1]);
		return d > best.d ? { i, d } : best;
	}, { i: from, d: -1 }).i;
	const a = farthest(0);
	const b = farthest(a);
	const kept = new Set([a, b]);
	const stack: [number, number][] = [[a, b > a ? b : b + n], [b, a > b ? a : a + n]];
	while (stack.length) {
		const [from, to] = stack.pop()!;
		const [p, q] = [ring[from % n], ring[to % n]];
		let [worst, at] = [tolerance, -1];
		for (let i = from + 1; i < to; i++) {
			const { distance } = nearestOn([p, q], ring[i % n]);
			if (distance > worst) [worst, at] = [distance, i];
		}
		if (at < 0) continue;
		kept.add(at % n);
		stack.push([from, at], [at, to]);
	}
	return [...kept].sort((i, j) => i - j);
}

/** The line through the middle of the points, in their main direction. */
function fit(points: Point[]): { x: number; y: number; dx: number; dy: number } {
	const [x, y] = [0, 1].map((k) => points.reduce((sum, p) => sum + p[k], 0) / points.length);
	let [xx, xy, yy] = [0, 0, 0];
	for (const p of points) {
		xx += (p[0] - x) ** 2;
		xy += (p[0] - x) * (p[1] - y);
		yy += (p[1] - y) ** 2;
	}
	const angle = Math.atan2(2 * xy, xx - yy) / 2;
	return { x, y, dx: Math.cos(angle), dy: Math.sin(angle) };
}

/** Moves every corner to where the two edges next to it would meet. The pixels at the corners themselves are too round. */
function sharpen(ring: Point[], kept: number[]): Point[] {
	const n = ring.length;
	const edges = kept.map((from, k) => {
		const to = kept[(k + 1) % kept.length];
		const count = (to - from + n) % n || n;
		const points = Array.from({ length: count + 1 }, (_, i) => ring[(from + i) % n]);
		return points.length > 5 ? fit(points.slice(1, -1)) : undefined;
	});
	return kept.map((index, k) => {
		const p = ring[index];
		const [a, b] = [edges[(k + kept.length - 1) % kept.length], edges[k]];
		if (!a || !b) return p;
		const cross = a.dx * b.dy - a.dy * b.dx;
		if (Math.abs(cross) < 0.2) return p;
		const t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / cross;
		const met: Point = [a.x + t * a.dx, a.y + t * a.dy];
		return Math.hypot(met[0] - p[0], met[1] - p[1]) < 3 ? met : p;
	});
}

/** Replaces the short edge at a corner that was cut off by the corner itself, but only between two much longer edges. */
function restore(ring: Point[]): Point[] {
	const result = ring.slice();
	for (let i = 0; i < result.length && result.length > 4; i++) {
		const n = result.length;
		const [a, b, c, d] = [0, 1, 2, 3].map((k) => result[(i + k) % n]);
		const length = Math.hypot(c[0] - b[0], c[1] - b[1]);
		const [before, after] = [Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(d[0] - c[0], d[1] - c[1])];
		if (length > 9 || Math.min(before, after) < Math.max(8, 1.5 * length)) continue;
		const [ux, uy, vx, vy] = [(b[0] - a[0]) / before, (b[1] - a[1]) / before, (d[0] - c[0]) / after, (d[1] - c[1]) / after];
		const cross = ux * vy - uy * vx;
		if (Math.abs(cross) < 0.5) continue;
		const t = ((c[0] - b[0]) * vy - (c[1] - b[1]) * vx) / cross;
		const met: Point = [b[0] + t * ux, b[1] + t * uy];
		// The edges have to meet behind the short one, and not far from it.
		if (t < 0 || (met[0] - c[0]) * vx + (met[1] - c[1]) * vy > 0 || Math.max(t, Math.hypot(met[0] - c[0], met[1] - c[1])) > length) continue;
		result[(i + 1) % n] = met;
		result.splice((i + 2) % n, 1);
		i = -1;
	}
	return result;
}

/** All shapes of a mask in pixels. Holes smaller than `least` pixels are filled, and shapes smaller than that left out. */
export function polygonsOf(mask: Mask, tolerance = 0.9, least = 4): Polygon[] {
	const simplify = (ring: Point[]) => restore(sharpen(ring, corners(ring, tolerance)));
	const rings = contours(mask).filter((ring) => areaOf(ring) >= least).map((ring) => ({ ring, area: signedArea(ring) }));
	const outlines = rings.filter((r) => r.area > 0).sort((a, b) => a.area - b.area).map(({ ring }) => ({ ring, polygon: [simplify(ring)] }));
	for (const { ring, area } of rings) {
		// The smallest shape around it.
		if (area < 0) outlines.find((o) => areaOf(o.ring) > -area / 2 && inside(ring[0], o.ring))?.polygon.push(simplify(ring));
	}
	return outlines.map(({ polygon }) => polygon.filter((r) => r.length > 2).map((r) => [...r, r[0]])).filter((p) => p.length);
}

/** Sets all pixels whose middle is within a ring. */
export function paint({ width, height, data }: Mask, ring: Point[], value = 1): void {
	const ys = ring.map((p) => p[1]);
	for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(height, Math.max(...ys)); y++) {
		const crossings: number[] = [];
		for (let i = 1; i < ring.length; i++) {
			const [[ax, ay], [bx, by]] = [ring[i - 1], ring[i]];
			if (ay > y + 0.5 !== by > y + 0.5) crossings.push(ax + ((y + 0.5 - ay) * (bx - ax)) / (by - ay) - 0.5);
		}
		crossings.sort((p, q) => p - q);
		for (let i = 1; i < crossings.length; i += 2) {
			const [from, to] = [Math.max(0, Math.ceil(crossings[i - 1])), Math.min(width - 1, Math.floor(crossings[i]))];
			if (from <= to) data.fill(value, y * width + from, y * width + to + 1);
		}
	}
}

/** Grows a mask by a number of pixels, or shrinks it if the number is negative. */
export function grow(mask: Mask, by: number): Mask {
	const { width, height } = mask;
	if (!by) return { width, height, data: mask.data.slice() };
	const value = by > 0 ? 1 : 0;
	let { data } = mask;
	const reach = Math.abs(by);
	// First along the rows, then along the columns.
	for (const [step, length, lines, stride] of [[1, width, height, width], [width, height, width, 1]]) {
		const next = data.slice();
		for (let line = 0; line < lines; line++) {
			let last = -Infinity;
			for (let i = 0; i < length; i++) {
				if (data[line * stride + i * step] === value) last = i;
				else if (i - last <= reach) next[line * stride + i * step] = value;
			}
			last = Infinity;
			for (let i = length - 1; i >= 0; i--) {
				if (data[line * stride + i * step] === value) last = i;
				else if (last - i <= reach) next[line * stride + i * step] = value;
			}
		}
		data = next;
	}
	return { width, height, data };
}

/** The edges of a mask with another solid part behind them. `scale` is the number of pixels per metre. */
export function seamsOf(own: Mask, solid: Mask, scale: number): Point[][] {
	const { width } = own;
	return polygonsOf(own, 0.9, 5 * scale ** 2).flat().flatMap((ring) => ring.slice(1).flatMap((b, k): Point[][] => {
		const a = ring[k];
		const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
		const at = (d: number): Point => [a[0] + ((b[0] - a[0]) * d) / length, a[1] + ((b[1] - a[1]) * d) / length];
		// To both sides, because holes turn the other way.
		const isSeam = (d: number) => [-4, 4].every((side) => {
			const [x, y] = at(d);
			return solid.data[Math.floor(y + (side * (b[0] - a[0])) / length) * width + Math.floor(x - (side * (b[1] - a[1])) / length)];
		});
		const result: Point[][] = [];
		let from = -1;
		for (let d = 0; d <= length + 1; d++) {
			const isIn = d <= length && isSeam(d);
			if (isIn && from < 0) from = d;
			if (isIn || from < 0) continue;
			if (d - 1 - from > scale) result.push([at(from), at(d - 1)]);
			from = -1;
		}
		return result;
	}));
}
