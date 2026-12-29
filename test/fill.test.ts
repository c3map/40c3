import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GeoJSONVT } from '@maplibre/geojson-vt';
import earcut from 'earcut';
import type { Feature, Polygon } from 'geojson';
import { clip, cut } from '../src/map/below.ts';
import type { Point, Venue } from '../src/venue/format.ts';
import { belowFeatures, collection, shapeFeatures } from '../src/map/geo.ts';
import { TILE_ZOOM, TOLERANCE } from '../src/map/style.ts';

/** Square metres. Smaller mistakes come from rounding, and nobody sees them. */
const ALLOWED = 20;
/** Corners in a tile, and how many of them are in a pixel. */
const [EXTENT, PER_PIXEL] = [8192, 16];
/** Pixels around a tile that also belong to it, as in MapLibre. */
const MARGIN = 128;
const VENUE = new URL('../public/venue.json', import.meta.url);

/** The size of the world at the latitude of the venue, in metres. */
const WORLD = 40_075_017 * Math.cos((53.5615 * Math.PI) / 180);
const toWorld = ([lng, lat]: number[]): Point => {
	const s = Math.sin((lat * Math.PI) / 180);
	return [(lng + 180) / 360, 0.5 - (0.25 * Math.log((1 + s) / (1 - s))) / Math.PI];
};
const signedArea = (ring: Point[]) => ring.reduce((sum, [x, y], i) => {
	const [u, v] = ring[(i + 1) % ring.length];
	return sum + (x * v - u * y) / 2;
}, 0);

/** The area that MapLibre fills too much in one tile: rings that turn like the first one start a new polygon, others are holes. */
function excess(rings: Point[][]): number {
	const polygons: Point[][][] = [];
	const direction = Math.sign(rings.map(signedArea).find((a) => a) ?? 0);
	for (const ring of rings) {
		if (Math.sign(signedArea(ring)) === direction) polygons.push([ring]);
		else if (signedArea(ring)) polygons.at(-1)?.push(ring);
	}
	return polygons.reduce((sum, polygon) => {
		const corners = polygon.flat();
		let start = 0;
		const triangles = earcut(corners.flat(), polygon.slice(0, -1).map((ring) => (start += ring.length)));
		for (let i = 0; i < triangles.length; i += 3) sum += Math.abs(signedArea([0, 1, 2].map((k) => corners[triangles[i + k]])));
		const [outer, ...holes] = polygon.map((ring) => Math.abs(signedArea(ring)));
		return sum - holes.reduce((a, b) => a - b, outer);
	}, 0);
}

/** Shapes that look wrong at a zoom level, because the browser cuts them into tiles, rounds their corners and then fills too much. */
function wrong(features: Feature<Polygon>[], zoom: number): string[] {
	const size = 2 ** zoom;
	const outlines = features.map((f) => f.geometry.coordinates[0].map(toWorld));
	const index = new GeoJSONVT(collection(features.map((f, i) => ({ ...f, properties: { i } }))), {
		maxZoom: TILE_ZOOM, tolerance: TOLERANCE * PER_PIXEL, extent: EXTENT, buffer: MARGIN * PER_PIXEL, indexMaxZoom: 5,
	});
	const tiles = new Set<string>();
	for (const ring of outlines) {
		const [[left, right], [top, bottom]] = [0, 1].map((k) => {
			const values = ring.map((p) => p[k] * size);
			return [Math.floor(Math.min(...values)), Math.floor(Math.max(...values))];
		});
		for (let x = left; x <= right; x++) for (let y = top; y <= bottom; y++) tiles.add(`${x},${y}`);
	}
	return [...tiles].flatMap((tile) => {
		const [x, y] = tile.split(',').map(Number);
		return (index.getTile(zoom, x, y)?.features ?? []).flatMap(({ geometry, tags }) => {
			const area = excess(geometry as unknown as Point[][]) * (WORLD / size / EXTENT) ** 2;
			const { part, kind, level } = features[tags!.i].properties!;
			return area > ALLOWED ? [`${part ?? kind} on level ${level}: ${Math.round(area)} m² too much in tile ${zoom}/${tile}`] : [];
		});
	});
}

test('a wall around a hall that is cut at an opening is filled correctly', () => {
	const box = (d: number): Point[] => [[d, d], [90 - d, d], [90 - d, 60 - d], [d, 60 - d], [d, d]];
	const wall = [box(0), box(0.4)];
	const triangle: Point[] = [[-1, -1], [91, -1], [91, 61]];
	const feature = (rings: Point[][]): Feature<Polygon> => ({
		type: 'Feature', properties: { kind: 'wall' },
		geometry: { type: 'Polygon', coordinates: rings.map((ring) => ring.map(([x, y]) => [9.97 + x / 66_100, 53.56 + y / 111_300])) },
	});
	const mistakes = (features: Feature<Polygon>[]) => [15, 16, 17, 18, 19].flatMap((zoom) => wrong(features, zoom));
	assert.deepEqual(mistakes(cut(wall, triangle).map(feature)), []);
	assert.notDeepEqual(mistakes([feature(wall.map((ring) => clip(ring, triangle)))]), [], 'outline and hole must not be cut separately');
});

// A new map must not stop the hourly update, so this only runs when the code changes.
const skip = !existsSync(VENUE) ? 'needs "npm run data"' : process.env.GITHUB_EVENT_NAME === 'schedule' && 'not in the hourly update';
test('no shape on any floor covers more than it should', { skip }, () => {
	const venue: Venue = JSON.parse(readFileSync(VENUE, 'utf8'));
	const shapes = [shapeFeatures(venue), ...venue.levels.filter((l) => !l.parent).map((l) => belowFeatures(venue, l.id))]
		.map((features) => features.filter((f): f is Feature<Polygon> => f.geometry.type === 'Polygon'));
	for (let zoom = 14; zoom <= TILE_ZOOM; zoom++) {
		// Furniture only appears later.
		const isVisible = (f: Feature) => zoom >= 16 || (f.properties!.part ?? f.properties!.kind) !== 'obstacle';
		for (const features of shapes) assert.deepEqual(wrong(features.filter(isVisible), zoom), [], `at zoom ${zoom}`);
	}
});
