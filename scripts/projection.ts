import proj4 from 'proj4';
import type { Point, Projection } from '../src/venue/format.ts';

export interface C3navProjection {
	proj4: string;
	zero_point: [number, number];
	rotation: number;
	/** 4×4, row by row. */
	rotation_matrix: number[];
}

/** Exact conversion from c3nav's local grid to [lng, lat]. */
export function exactProjection(source: C3navProjection): (x: number, y: number) => Point {
	const [a, b, , , c, d] = source.rotation_matrix;
	const [x0, y0] = source.zero_point;
	// local = R · (utm − zero), and R is a rotation, so its inverse is its transpose
	return (x, y) => proj4(source.proj4, 'WGS84', [a * x + c * y + x0, b * x + d * y + y0]) as Point;
}

/** Exact conversion from lng/lat to c3nav's local grid. */
export function exactInverse(source: C3navProjection): (lng: number, lat: number) => Point {
	const [a, b, , , c, d] = source.rotation_matrix;
	const [x0, y0] = source.zero_point;
	return (lng, lat) => {
		const [x, y] = proj4('WGS84', source.proj4, [lng, lat]);
		return [a * (x - x0) + b * (y - y0), c * (x - x0) + d * (y - y0)];
	};
}

/** Approximates the conversion, so that the browser does not need proj4. */
export function fitProjection(source: C3navProjection, center: Point): Projection {
	const exact = exactProjection(source);
	const h = 0.4; // km, about the half size of the venue
	const at = (u: number, v: number) => exact(center[0] + u * 1000, center[1] + v * 1000);
	const fit = (axis: 0 | 1) => {
		const f = (u: number, v: number) => at(u, v)[axis];
		const f0 = f(0, 0);
		return [
			f0,
			(f(h, 0) - f(-h, 0)) / (2 * h),
			(f(0, h) - f(0, -h)) / (2 * h),
			(f(h, 0) - 2 * f0 + f(-h, 0)) / (2 * h * h),
			(f(h, h) - f(h, -h) - f(-h, h) + f(-h, -h)) / (4 * h * h),
			(f(0, h) - 2 * f0 + f(0, -h)) / (2 * h * h),
		];
	};
	const west = at(0, 0);
	const north = at(0, 0.1);
	const dx = (north[0] - west[0]) * Math.cos((west[1] * Math.PI) / 180);
	const bearing = (Math.atan2(dx, north[1] - west[1]) * 180) / Math.PI;
	return { center, bearing: Math.round(bearing * 100) / 100, lng: fit(0), lat: fit(1) };
}
