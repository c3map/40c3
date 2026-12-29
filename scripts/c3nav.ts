/** Turns the answers of c3nav's API into the lines of map/c3nav/, with the same properties as our own files. */
import type { Point } from '../src/venue/format.ts';
import { changePositions, formatLines, type Geometry, type Line } from './lines.ts';
import { exactProjection, type C3navProjection } from './projection.ts';

/** map/c3nav/map.json */
export interface MapInfo {
	/** Changes whenever c3nav's map changes. */
	mapUpdate: string;
	fetchedAt: string;
	/** In metres on c3nav's grid: [[x0, y0], [x1, y1]] */
	bounds: [Point, Point];
	initialLevel: number;
	projection: C3navProjection;
}
export interface Level {
	id: number;
	/** The short name that all other files use. */
	label: string;
	name: string;
	name_de?: string;
	subtitle?: string;
	slug?: string;
	icon?: string;
	keywords?: string;
	searchable?: false;
	index: string;
	altitude: number;
	/** Only for floors between two others. */
	on_top_of?: number;
}
export interface Group {
	id: number;
	name: string;
	name_de?: string;
	/** Id of a line in categories.jsonl. */
	category: number;
	hierarchy: number;
	priority: number;
	color?: string;
	/** Symbol and label style of its places, if they have no own ones. */
	icon?: string;
	label_style?: number;
}
export interface Category {
	id: number;
	name: string;
	priority: number;
}
export interface LabelStyle {
	id: number;
	name: string;
	min_zoom: number;
	max_zoom: number;
	font_size: number;
}

/** One hundred-millionth of a degree is less than a millimetre, so c3nav's centimetres stay exact. */
const round = (v: number) => Math.round(v * 1e8) / 1e8;

/** Without everything that is empty. */
const tidy = (item: Record<string, unknown>) =>
	Object.fromEntries(Object.entries(item).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)));

/** `answers` are named like in scripts/fetch.ts. The result has the content of every file. */
export function convertMap(answers: Record<string, any>, mapUpdate: string, fetchedAt: string): Record<string, string> {
	const { projection: { proj4, zero_point, rotation, rotation_matrix }, settings, footprints } = answers;
	/** Sorted, and without objects that have no shape. */
	const list = (name: string): any[] => answers[name].filter((item: any) => item.geometry !== null).sort((a: any, b: any) => a.id - b.id);
	const toLngLat = exactProjection({ proj4, zero_point, rotation, rotation_matrix });
	const project = ([x, y]: number[]) => toLngLat(x, y).map(round);
	const details = new Map<number, any>(answers.locations.map((l: any) => [l.id, l]));
	const levels = new Map<number, string>(answers.levels.map((l: any) => [l.id, l.short_label]));
	const levelOfRoom = new Map<number, string>(answers.spaces.map((s: any) => [s.id, levels.get(s.level)]));

	const names = (item: any) => {
		const name = item.titles.en ?? item.title;
		return { name, name_de: item.titles.de === name ? undefined : item.titles.de };
	};
	const place = (item: any) => {
		const detail = details.get(item.id);
		return {
			...names(item),
			subtitle: detail?.subtitle ?? item.subtitle,
			slug: item.slug,
			icon: item.effective_icon,
			keywords: item.add_search === item.titles.de ? undefined : item.add_search,
			searchable: item.can_search && detail ? undefined : false,
		};
	};
	const labelStyle = (chosen: any) => answers.labelsettings.find(
		(s: any) => chosen && s.min_zoom === chosen.min_zoom && s.max_zoom === chosen.max_zoom && s.font_size === chosen.font_size,
	)?.id;
	const label = (item: any) => ({
		label: item.label_override === (item.titles.en ?? item.title) ? undefined : item.label_override,
		label_style: labelStyle(item.effective_label_settings),
		groups: item.groups,
	});
	const line = (id: number | string, properties: Record<string, unknown>, geometry: Geometry): Line =>
		({ type: 'Feature', id, properties: tidy(properties), geometry: changePositions(geometry, project) });
	/** Rooms and areas, which can have a point for their label. */
	const area = (item: any, properties: Record<string, unknown>, geometry: Geometry) => {
		const point = details.get(item.id)?.point;
		return line(item.id, { ...place(item), ...properties, ...label(item), label_at: point && project(point.slice(1)) }, geometry);
	};
	const inRoom = (item: any) => ({ level: levelOfRoom.get(item.space), room: item.space });
	/** These have ids of their own, which can be the same as the ids of places. */
	const things = (prefix: string, items: any[]) => items.map((item) => line(`${prefix}-${item.id}`, { ...inRoom(item), color: item.color }, item.buffered_geometry ?? item.geometry));

	// Openings have no id, so they are numbered inside of their room.
	const holes: any[] = list('holes')
		.map((hole: any) => ({ ...hole, key: JSON.stringify(hole.geometry) }))
		.sort((a: any, b: any) => a.space - b.space || (a.key < b.key ? -1 : 1));
	const openings = holes.map((hole, i) => line(`opening-${hole.space}-${i + 1 - holes.findIndex((h) => h.space === hole.space)}`, inRoom(hole), hole.geometry));

	// Guests only get a rectangle.
	const rooms = answers.spaces.map((s: any) => ({ ...s, simplified: s.geometry ? undefined : true, geometry: s.geometry ?? footprints[s.id] }));
	const info: MapInfo = {
		mapUpdate, fetchedAt,
		bounds: settings.initial_bounds,
		initialLevel: settings.initial_level,
		projection: { proj4, zero_point, rotation, rotation_matrix },
	};
	const files: Record<string, unknown[]> = {
		'levels.jsonl': list('levels').map((l) => tidy({
			id: l.id, label: l.short_label, ...place(l), index: l.level_index, altitude: l.base_altitude, on_top_of: l.on_top_of,
		})),
		'groups.jsonl': list('locationgroups').map((g) => tidy({
			id: g.id, ...names(g), category: g.category, hierarchy: g.hierarchy, priority: g.priority, color: g.color, icon: g.effective_icon, label_style: g.label_settings,
		})),
		'categories.jsonl': list('locationgroupcategories').map(({ id, name, priority }) => ({ id, name, priority })),
		'label-styles.jsonl': list('labelsettings').map((s) => ({ id: s.id, name: names(s).name, min_zoom: s.min_zoom, max_zoom: s.max_zoom, font_size: s.font_size })),
		'rooms.geojsonl': rooms.filter((r: any) => r.geometry).sort((a: any, b: any) => a.id - b.id)
			.map((r: any) => area(r, { level: levels.get(r.level), outside: r.outside || undefined, simplified: r.simplified }, r.geometry)),
		'areas.geojsonl': list('areas').map((a) => area(a, inRoom(a), a.geometry)),
		'places.geojsonl': list('pois').map((p) => line(p.id, { ...place(p), ...inRoom(p), ...label(p) }, p.geometry)),
		'openings.geojsonl': openings,
		'furniture.geojsonl': [
			...things('obstacle', list('obstacles')),
			...things('lineobstacle', list('lineobstacles')),
		],
		'columns.geojsonl': things('column', list('columns')),
		'ramps.geojsonl': things('ramp', list('ramps')),
		'stairs.geojsonl': things('stairs', list('stairs')),
	};
	return {
		...Object.fromEntries(Object.entries(files).map(([name, list]) => [name, formatLines(list)])),
		// Last, so that an interrupted download is not mistaken for a complete one.
		'map.json': `${JSON.stringify(info, null, '\t')}\n`,
	};
}
