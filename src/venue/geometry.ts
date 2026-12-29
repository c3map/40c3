import type { Point } from './format.ts';

/** Point in polygon by counting crossed edges. */
export function inside([x, y]: Point, ring: Point[]): boolean {
	let result = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, yi] = ring[i];
		const [xj, yj] = ring[j];
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) result = !result;
	}
	return result;
}

/** The point of a line or closed ring that is nearest to p. */
export function nearestOn(line: Point[], p: Point): { point: Point; distance: number } {
	let best = { point: line[0], distance: Math.hypot(line[0][0] - p[0], line[0][1] - p[1]) };
	for (let i = 1; i < line.length; i++) {
		const [[ax, ay], [bx, by]] = [line[i - 1], line[i]];
		const [dx, dy] = [bx - ax, by - ay];
		const t = Math.min(1, Math.max(0, ((p[0] - ax) * dx + (p[1] - ay) * dy) / (dx * dx + dy * dy || 1)));
		const point: Point = [ax + t * dx, ay + t * dy];
		const distance = Math.hypot(point[0] - p[0], point[1] - p[1]);
		if (distance < best.distance) best = { point, distance };
	}
	return best;
}
