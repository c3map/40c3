import type { Point } from '../../src/venue/format.ts';
import { nearestOn } from '../../src/venue/geometry.ts';

export interface Snapped {
	point: Point;
	/** Direction of the edge that it is on, as a unit vector. */
	along?: Point;
}

const direction = (a: Point, b: Point): Point | undefined => {
	const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
	return length ? [(b[0] - a[0]) / length, (b[1] - a[1]) / length] : undefined;
};

/** The nearest corner within reach or, if there is none, the nearest edge. Otherwise the point itself. */
export function snap(p: Point, lines: Point[][], reach: number): Snapped {
	let [corner, edge]: (Snapped & { distance: number } | undefined)[] = [];
	for (const line of lines) {
		line.forEach((b, i) => {
			const a = line[i - 1];
			const along = a && direction(a, b);
			const distance = Math.hypot(b[0] - p[0], b[1] - p[1]);
			if (distance <= (corner?.distance ?? reach)) corner = { point: b, along, distance };
			if (!a) return;
			const near = nearestOn([a, b], p);
			if (near.distance <= (edge?.distance ?? reach)) edge = { point: near.point, along, distance: near.distance };
		});
	}
	const { point, along } = corner ?? edge ?? { point: p };
	return { point, along };
}

/** The nearest point that one reaches from `from` parallel to a direction or at a right angle to it. */
export function square(p: Point, from: Point, [x, y]: Point = [1, 0]): Point {
	const [dx, dy] = [p[0] - from[0], p[1] - from[1]];
	const [parallel, across] = [dx * x + dy * y, dy * x - dx * y];
	return Math.abs(parallel) >= Math.abs(across)
		? [from[0] + parallel * x, from[1] + parallel * y]
		: [from[0] - across * y, from[1] + across * x];
}

/** The direction in which the last line of a drawing goes. */
export const lastDirection = (corners: Point[]) => (corners.length > 1 ? direction(corners.at(-2)!, corners.at(-1)!) : undefined);
