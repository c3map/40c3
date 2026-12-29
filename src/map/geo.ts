import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import { decodePath, EDIT_KINDS, LIGHT, project, type Path, type Point, type Shape, type Venue } from '../venue/format.ts';
import { inside } from '../venue/geometry.ts';
import { mainLevel } from '../venue/places.ts';
import { belowShapes, exactLevels } from './below.ts';

/** Icons are drawn once per category, because their colour depends on it. */
export const iconId = (icon: string, category?: string) => `${category ?? 'other'}/${icon}`;

export const collection = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features });

export function shapeFeatures(venue: Venue): Feature[] {
	const levels = new Map(venue.levels.map((l) => [l.id, l.parent ?? l.id]));
	const locations = new Map(venue.locations.map((l) => [l.id, l]));
	const path = (p: Path, closed: boolean): Position[] =>
		decodePath(p, closed).map(([x, y]) => project(venue.projection, x, y));

	const exact = exactLevels(venue);
	const openings = venue.holes.map(([level, paths, id]) => ({ level: levels.get(level), id, ring: decodePath(paths[0], true) }));
	/** Openings can reach a bit into the rooms next to them, which have to be drawn on top. */
	const isNextToOpening = (level: number, ring: Point[], id: number) => {
		const near = openings.filter((o) => o.level === levels.get(level));
		return near.length > 0 && !near.some((o) => o.id === id) && near.some((o) => ring.some((p) => inside(p, o.ring)));
	};
	const convert = (kind: string, shapes: Shape[], line = false): Feature[] =>
		shapes.map(([level, paths, id]) => {
			const geometry: Geometry = line
				? { type: 'LineString', coordinates: path(paths[0], false) }
				: { type: 'Polygon', coordinates: paths.map((p) => path(p, true)) };
			const properties: Record<string, unknown> = { kind, level: levels.get(level), id };
			const location = locations.get(id);
			if (location?.category) properties.category = location.category;
			if (location?.color) properties.color = location.color;
			if (location?.outside) properties.outside = true;
			if (levels.get(level) !== level) properties.between = true;
			if (id === LIGHT) properties.light = true;
			if ((kind === 'hall' || kind === 'room') && exact.has(levels.get(level)!)) properties.exact = true;
			if (kind === 'room' && isNextToOpening(level, decodePath(paths[0], true), id)) properties.above = true;
			return { type: 'Feature', geometry, properties };
		});

	return [
		...convert('neighbour', venue.neighbours ?? []),
		...convert('closed', venue.closed ?? []),
		...convert('hall', venue.halls),
		...convert('room', venue.rooms),
		...convert('hole', venue.holes),
		...convert('ramp', venue.ramps),
		...convert('area', venue.areas),
		...convert('stair', venue.stairs, true),
		...convert('obstacle', venue.obstacles),
		...convert('column', venue.columns),
		...convert('solid', venue.walls ?? []),
		...convert('seam', venue.seams ?? [], true),
		...convert('door', venue.doors ?? []),
		...EDIT_KINDS.flatMap((kind) => convert(`edit-${kind}`, venue.edits?.[kind] ?? [], kind !== 'closed')),
	];
}

/** What one sees through the openings of a floor. It has no ids, because one cannot select a place on another floor. */
export function belowFeatures(venue: Venue, level: number): Feature[] {
	const locations = new Map(venue.locations.map((l) => [l.id, l]));
	return belowShapes(venue, level).map(({ part, id, rings, isLine, isBright }) => {
		const { category, color } = locations.get(id) ?? {};
		const coordinates = rings.map((ring) => ring.map(([x, y]) => project(venue.projection, x, y)));
		return {
			type: 'Feature', geometry: isLine ? { type: 'MultiLineString', coordinates } : { type: 'Polygon', coordinates },
			properties: {
				kind: isLine ? 'below-line' : 'below', level, part,
				...(category && { category }), ...(color && { color }), ...(id === LIGHT && { light: true }), ...(isBright && { bright: true }),
			},
		};
	});
}

export function labelFeatures(venue: Venue): Feature[] {
	return venue.locations.flatMap((l, order): Feature[] => {
		if (!l.point || l.type === 'level') return [];
		const properties: Record<string, unknown> = {
			id: l.id, level: mainLevel(venue, l.level), label: l.label ?? l.en, order, tier: l.tier,
		};
		if (l.icon) properties.icon = iconId(l.icon, l.category);
		const coordinates = project(venue.projection, l.point[0] / 100, l.point[1] / 100);
		return [{ type: 'Feature', geometry: { type: 'Point', coordinates }, properties }];
	});
}
