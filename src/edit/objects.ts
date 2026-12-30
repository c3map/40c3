/** The lines of the files in map/, and which of them are at a position on the map. */
import { checkCategory, type OwnCategory } from '../../scripts/edits.ts';
import { parseLines, type Geometry, type Line } from '../../scripts/lines.ts';
import type { Level, Point } from '../venue/format.ts';
import { inside, nearestOn } from '../venue/geometry.ts';

/** The content of the files by their path in map/, made by tools/editor/server.ts. */
export type Files = Record<string, string>;

export interface MapObject {
	/** Like "c3nav/places.geojsonl" */
	file: string;
	/** In the file, from 1. */
	row: number;
	/** What it is, like "Table or other furniture". */
	kind: string;
	/** The id of its floor. Levels between two floors belong to the one below. */
	level: number;
	line: Line & { geometry: Geometry };
	/** Where somebody has corrected it, in corrections.geojsonl. */
	corrected?: { row: number; line: Line };
}

const C3NAV: Record<string, string> = {
	places: 'Place', areas: 'Area', rooms: 'Room', openings: 'Opening in the floor', furniture: 'Table or other furniture', columns: 'Column', ramps: 'Ramp', stairs: 'Step',
};
const KINDS: Record<string, string> = {
	area: 'Area', room: 'Room', opening: 'Opening in the floor', furniture: 'Table or other furniture', column: 'Column', ramp: 'Ramp', stairs: 'Step',
	closed: 'Closed part', wall: 'Wall', door: 'Door', solid: 'Wall or closed part', neighbour: 'Building that is not used',
};
/** Not visible, or the same as the room. */
const LEFT_OUT = new Set(['walls/traced.geojsonl seam', 'walls/traced.geojsonl room']);

/** Every line with its number. A line that is not complete is left out, because the page is only for looking. */
export function rowsOf(text = ''): { row: number; line: Line }[] {
	return text.split('\n').flatMap((json, i) => {
		try {
			return json.trim() ? [{ row: i + 1, line: JSON.parse(json) as Line }] : [];
		} catch {
			return [];
		}
	});
}

export const readCategories = (files: Files): OwnCategory[] => parseLines(files['categories.jsonl'] ?? '', 'map/categories.jsonl', checkCategory);

export function readObjects(files: Files, levels: Pick<Level, 'id' | 'label' | 'parent'>[]): MapObject[] {
	const floors = new Map(levels.map((l) => [l.label, l.parent ?? l.id]));
	const rooms = new Map(rowsOf(files['c3nav/rooms.geojsonl']).map(({ line }) => [line.id, line.properties.level]));
	const names = new Map(readCategories(files).map((c) => [c.id, c.name]));
	const corrections = new Map(rowsOf(files['corrections.geojsonl']).map((c) => [c.line.id, c]));
	// The paths have a view of their own, see paths.ts.
	return Object.entries(files).filter(([file]) => file.includes('/') && file.endsWith('.geojsonl') && !file.startsWith('routes/')).flatMap(([file, text]) => {
		const [folder, name] = file.replace('.geojsonl', '').split('/');
		return rowsOf(text).flatMap(({ row, line }): MapObject[] => {
			const { kind, level: label, room } = line.properties ?? {};
			const level = floors.get(String(label ?? rooms.get(room)));
			if (level === undefined || !line.geometry || LEFT_OUT.has(`${file} ${kind}`)) return [];
			const what = folder === 'places' ? names.get(name) : folder === 'c3nav' ? C3NAV[name] : KINDS[kind] ?? KINDS[{ areas: 'area', furniture: 'furniture' }[folder] ?? ''];
			return [{ file, row, kind: what ?? name, level, line: line as MapObject['line'], corrected: line.id === undefined ? undefined : corrections.get(line.id) }];
		});
	});
}

/** Metres on a plane around `center`, exact enough for a tap. */
function planeAt([lng, lat]: Point): (position: number[]) => Point {
	const perDegree = 111_320;
	const narrower = Math.cos((lat * Math.PI) / 180);
	return (position) => [(position[0] - lng) * perDegree * narrower, (position[1] - lat) * perDegree];
}

/** Metres from `position`, 0 inside of areas, and the size of areas in square metres. */
function measure(geometry: Geometry, position: Point): { distance: number; size: number } {
	const toPlane = planeAt(position);
	const here: Point = [0, 0];
	if (geometry.type === 'Point') return { distance: Math.hypot(...toPlane(geometry.coordinates)), size: 0 };
	if (geometry.type === 'LineString') return { distance: nearestOn(geometry.coordinates.map(toPlane), here).distance, size: 0 };
	let size = 0;
	let isInside = false;
	for (const [outline, ...holes] of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) {
		const ring = outline.map(toPlane);
		size += Math.abs(ring.reduce((sum, [x, y], i) => sum + x * ring[(i + 1) % ring.length][1] - y * ring[(i + 1) % ring.length][0], 0)) / 2;
		if (inside(here, ring) && !holes.some((hole) => inside(here, hole.map(toPlane)))) isInside = true;
	}
	return { distance: isInside ? 0 : Infinity, size };
}

/** After corrections. */
export const geometryOf = ({ line, corrected }: MapObject): Geometry => corrected?.line.geometry ?? line.geometry;

/** Points and lines within `reach` metres, the nearest one first, then areas around the position, the smallest one first. */
export function objectsAt(objects: MapObject[], position: Point, reach: number): MapObject[] {
	return objects
		.map((object) => ({ object, ...measure(geometryOf(object), position) }))
		.filter(({ distance }) => distance <= reach)
		.sort((a, b) => Number(a.size > 0) - Number(b.size > 0) || a.distance - b.distance || a.size - b.size)
		.map(({ object }) => object);
}
