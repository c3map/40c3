import { project, unproject, type Point, type Projection } from '../venue/format.ts';

/** Space in pixels that the controls cover. */
export interface Padding {
	left: number;
	right: number;
	top: number;
	bottom: number;
}
export interface Size {
	width: number;
	height: number;
}
export interface View {
	center: Point;
	zoom: number;
	offset: Point;
}

const MAX_FIT_ZOOM = 20;
/** How far the centre of the screen may leave the venue, in metres. */
const MARGIN = 60;
/** How many zoom levels one can zoom out from the view that shows the whole venue. */
const ZOOM_OUT = 0.7;

/** The panel is on the left of wide screens and at the top of phones. */
export function paddingFor({ width }: Size): Padding {
	return width > 800 ? { left: 400, right: 80, top: 40, bottom: 50 } : { left: 20, right: 64, top: 76, bottom: 50 };
}

/**
 * The view that shows all points of the local grid. MapLibre's fitBounds fits a north-aligned box, which is far too
 * big on a rotated map.
 */
export function viewOf(points: Point[], projection: Projection, bearing: number, size: Size, padding = paddingFor(size)): View {
	const turn = ((bearing - projection.bearing) * Math.PI) / 180;
	const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
	const us = points.map(([x, y]) => x * cos - y * sin);
	const vs = points.map(([x, y]) => x * sin + y * cos);
	const middle = (values: number[]) => (Math.min(...values) + Math.max(...values)) / 2;
	const extent = (values: number[]) => Math.max(1, Math.max(...values) - Math.min(...values));
	const [u, v] = [middle(us), middle(vs)];
	const center = project(projection, u * cos + v * sin, v * cos - u * sin);

	const pixelsPerMetre = Math.min(
		(size.width - padding.left - padding.right) / extent(us),
		(size.height - padding.top - padding.bottom) / extent(vs),
	);
	const metresPerPixel = (40_075_017 * Math.cos((center[1] * Math.PI) / 180)) / 512; // at zoom 0
	return {
		center,
		zoom: Math.min(MAX_FIT_ZOOM, Math.log2(Math.max(pixelsPerMetre, 0.01) * metresPerPixel)),
		offset: [(padding.left - padding.right) / 2, (padding.top - padding.bottom) / 2],
	};
}

/** The lowest zoom level: the whole venue with some surroundings, on any screen. */
export function minZoom(bounds: [Point, Point], projection: Projection, size: Size): number {
	return viewOf(bounds, projection, projection.bearing, size).zoom - ZOOM_OUT;
}

/** Moves a position to the nearest one that is not too far from the venue. */
export function keepNear(lngLat: Point, [[x0, y0], [x1, y1]]: [Point, Point], projection: Projection): Point {
	const [x, y] = unproject(projection, ...lngLat);
	const nearX = Math.min(Math.max(x, x0 - MARGIN), x1 + MARGIN);
	const nearY = Math.min(Math.max(y, y0 - MARGIN), y1 + MARGIN);
	// Unchanged positions stay exactly as they are, so that panning does not pick up rounding errors.
	return nearX === x && nearY === y ? lngLat : project(projection, nearX, nearY);
}
