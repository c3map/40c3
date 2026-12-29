/**
 * Our own shapes in scripts/edits.geojson: closed rooms, walls and doors that c3nav does not give to guests, drawn by
 * hand after a look on site. The drawing mode of "npm run compare" writes the file, but any GeoJSON editor can do it.
 */
import { EDIT_KINDS, type EditKind } from '../src/venue/format.ts';

export interface Edit {
	type: 'Feature';
	/** The floor is c3nav's short name for it, like "0" or "Z". Other properties are kept. */
	properties: { kind: EditKind; level: string; [name: string]: unknown };
	geometry: { type: 'Polygon'; coordinates: number[][][] } | { type: 'LineString'; coordinates: number[][] };
}
export interface Edits {
	type: 'FeatureCollection';
	features: Edit[];
}

/** About a centimetre. */
const round = (v: number) => Math.round(v * 1e7) / 1e7;

/** Returns the shapes in a uniform format, or throws an error that says which one is wrong. */
export function checkEdits(data: any): Edits {
	if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw new Error('Not a GeoJSON FeatureCollection.');
	return {
		type: 'FeatureCollection',
		features: data.features.map((feature: any, i: number): Edit => {
			const fail = (text: string) => new Error(`Shape ${i + 1}: ${text}`);
			const { kind, level, ...others } = feature?.properties ?? {};
			if (!EDIT_KINDS.includes(kind)) throw fail(`"kind" has to be one of ${EDIT_KINDS.join(', ')}.`);
			if (!['string', 'number'].includes(typeof level) || level === '') throw fail('"level" is missing, for example "0".');
			const type = kind === 'closed' ? 'Polygon' : 'LineString';
			if (feature.geometry?.type !== type) throw fail(`a ${kind} has to be a ${type}, not a ${feature.geometry?.type}.`);
			const line = (points: any, least: number): number[][] => {
				if (!Array.isArray(points) || points.length < least) throw fail('it has too few corners.');
				return points.map((p: any) => {
					if (!Number.isFinite(p?.[0]) || !Number.isFinite(p?.[1])) throw fail('a corner has no coordinates.');
					return [round(p[0]), round(p[1])];
				});
			};
			const { coordinates } = feature.geometry;
			return {
				type: 'Feature',
				properties: { kind, level: String(level), ...others },
				geometry: type === 'Polygon'
					? { type, coordinates: (Array.isArray(coordinates) ? coordinates : [[]]).map((ring: any) => line(ring, 4)) }
					: { type, coordinates: line(coordinates, 2) },
			};
		}),
	};
}

/** One line per shape, so that changes are easy to read in git. */
export const formatEdits = ({ type, features }: Edits) =>
	`{"type":"${type}","features":[\n${features.map((f) => JSON.stringify(f)).join(',\n')}\n]}\n`;
