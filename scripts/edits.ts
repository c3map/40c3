/** The rules for everything that people add or correct in map/, see map/README.md. This file also runs in the browser. */
import { OWN_IDS, type EditKind } from '../src/venue/format.ts';
import type { Geometry, Line } from './lines.ts';

type Check = (value: any) => boolean;
const text: Check = (v) => typeof v === 'string';
const yes: Check = (v) => typeof v === 'boolean';
const number: Check = (v) => Number.isFinite(v);
const position: Check = (v) => Array.isArray(v) && v.length === 2 && v.every(number);
const nameOrId: Check = (v) => text(v) || number(v);
const listOf = (check: Check): Check => (v) => Array.isArray(v) && v.every(check);

/** Allowed everywhere. */
const COMMON: Record<string, [Check, string]> = {
	kind: [text, 'a text'],
	level: [text, 'the short name of a floor, like "0"'],
	hidden: [yes, 'true or false'],
	note: [text, 'a text'],
};
const ROOM: Record<string, [Check, string]> = { room: [number, 'the id of a room'] };
const PLACE: Record<string, [Check, string]> = {
	...ROOM,
	...Object.fromEntries(['name', 'name_de', 'subtitle', 'label', 'icon', 'keywords'].map((name) => [name, [text, 'a text']])),
	groups: [listOf(nameOrId), 'a list like ["Assembly"], see map/c3nav/groups.jsonl'],
	label_style: [nameOrId, 'a name or an id, see map/c3nav/label-styles.jsonl'],
	searchable: [yes, 'true or false'],
};
const AREA: Record<string, [Check, string]> = { ...PLACE, label_at: [position, 'a position like [9.97, 53.56]'], outside: [yes, 'true or false'] };

const POLYGON: Geometry['type'][] = ['Polygon'];
const POLYGONS: Geometry['type'][] = ['Polygon', 'MultiPolygon'];
const LINE: Geometry['type'][] = ['LineString'];

/** The folders with their kinds of objects. The first kind is the default, except for walls. */
export const FOLDERS = {
	places: { kinds: { place: ['Point'] as Geometry['type'][] }, properties: PLACE },
	areas: { kinds: { area: POLYGONS, room: POLYGONS, opening: POLYGON }, properties: AREA },
	walls: { kinds: { closed: POLYGON, wall: LINE, door: LINE } satisfies Record<EditKind, Geometry['type'][]>, properties: {} },
	furniture: { kinds: { furniture: POLYGON, column: POLYGON, ramp: POLYGON, stairs: LINE }, properties: ROOM },
	routes: {
		kinds: { walk: LINE, stairs: LINE, escalator: LINE, elevator: LINE },
		properties: {
			to_level: [text, 'the short name of a floor, like "1"'],
			rooms: [listOf(number), 'a list with the ids of the rooms at both ends'],
		} as Record<string, [Check, string]>,
	},
} satisfies Record<string, { kinds: Record<string, Geometry['type'][]>; properties: Record<string, [Check, string]> }>;
export type Folder = keyof typeof FOLDERS;

/** About a centimetre. */
const round = (v: number) => Math.round(v * 1e7) / 1e7;
const LEAST: Record<string, number> = { LineString: 2, Polygon: 4, MultiPolygon: 4 };

function checkGeometry(geometry: any, types: Geometry['type'][], kind: string): Geometry {
	// Some programs save every shape like one with several parts.
	const simple = geometry.type?.replace('Multi', '');
	const isSingle = geometry.type !== simple && geometry.coordinates?.length === 1;
	const type = isSingle ? simple : geometry.type;
	if (!types.includes(type)) throw new Error(`a ${kind} has to be a ${types[0]}, not a ${geometry.type}.`);
	const depth = { Point: 0, LineString: 1, Polygon: 2, MultiPolygon: 3 }[type as Geometry['type']];
	const walk = (c: any, depth: number): any => {
		if (!depth) {
			if (!Number.isFinite(c?.[0]) || !Number.isFinite(c?.[1])) throw new Error('a corner has no coordinates.');
			// The third one is the altitude.
			return [round(c[0]), round(c[1]), ...(Number.isFinite(c[2]) ? [c[2]] : [])];
		}
		if (!Array.isArray(c) || c.length < (depth === 1 ? LEAST[type] : 1)) throw new Error('it has too few corners.');
		return c.map((part: any) => walk(part, depth - 1));
	};
	const coordinates = walk(isSingle ? geometry.coordinates[0] : geometry.coordinates, depth);
	for (const ring of type === 'Polygon' ? coordinates : type === 'MultiPolygon' ? coordinates.flat() : []) {
		if (String(ring[0]) !== String(ring.at(-1))) throw new Error('the last corner of an area has to be the same as the first one.');
	}
	return { type, coordinates };
}

/** Returns an addition or a correction in a uniform format, or throws an error that says what is wrong with it. */
export function checkEdit(folder: Folder, data: any): Line {
	if (data?.type === 'FeatureCollection') throw new Error('this is one large GeoJSON object. Save it as "GeoJSON, newline delimited" (GeoJSONSeq).');
	if (data?.type !== 'Feature') throw new Error('this is not a GeoJSON feature.');
	const { kinds, properties: known } = FOLDERS[folder] as { kinds: Record<string, Geometry['type'][]>; properties: Record<string, [Check, string]> };
	const { id: other, ...given } = data.properties ?? {};
	// Some programs move the id into the properties, or make a text of it.
	let id = data.id ?? other ?? undefined;
	if (/^\d+$/.test(id)) id = Number(id);

	const properties: Line['properties'] = {};
	for (let [name, value] of Object.entries<any>(given)) {
		// Programs that save objects as a table write this if a cell is empty.
		if (value === null) continue;
		const [isRight, expected] = COMMON[name] ?? known[name] ?? [];
		if (!isRight) throw new Error(`the property "${name}" is unknown. Possible are ${Object.keys({ ...COMMON, ...known }).join(', ')}.`);
		if (name.endsWith('level')) value = String(value);
		if (!isRight(value) || (name.endsWith('level') && !value)) throw new Error(`"${name}" has to be ${expected}.`);
		properties[name] = value;
	}
	const { kind } = properties;
	if (properties.name === '') throw new Error('"name" is empty. To remove the object, use "hidden": true.');
	if (kind !== undefined && !Object.hasOwn(kinds, kind)) throw new Error(`"kind" has to be one of ${Object.keys(kinds).join(', ')}.`);

	const isCorrection = typeof id === 'number' ? id < OWN_IDS : id !== undefined;
	if (!data.geometry) {
		if (!isCorrection) throw new Error('it has no geometry. Only corrections, which have the id of an existing object, can go without.');
		return { type: 'Feature', id, properties, geometry: null };
	}
	// The kind of an existing object is only known later.
	const types = kind ? kinds[kind] : isCorrection ? [...new Set(Object.values(kinds).flat())] : Object.values(kinds)[0];
	if (folder === 'walls' && !kind) throw new Error(`"kind" has to be one of ${Object.keys(kinds).join(', ')}.`);
	const geometry = checkGeometry(data.geometry, types, kind ?? Object.keys(kinds)[0]);
	if (!isCorrection) {
		if (!properties.level && !properties.room && !properties.rooms) throw new Error('"level" is missing, for example "0".');
		if ((folder === 'places' || folder === 'areas') && kind !== 'opening') {
			if (id === undefined) throw new Error(`it needs an "id" from ${OWN_IDS} on that nothing else has, because links to it use that.`);
			if (!properties.name) throw new Error('"name" is missing.');
		}
	}
	return { type: 'Feature', ...(id !== undefined && { id }), properties, geometry };
}

/** An object of the map after our corrections. */
export interface Merged extends Line {
	geometry: Geometry;
	/** Somebody has drawn this shape, so it counts more than traced ones. */
	isDrawn?: true;
	/** Whether c3nav's room has to be looked up again, because the object has moved. */
	hasMoved?: true;
}

/**
 * Applies additions and corrections to the objects from c3nav. Corrections of objects that c3nav no longer has are
 * reported to `problem` instead of throwing an error, because c3nav can remove them at any time.
 */
export function applyEdits(base: Line[], edits: Line[], problem: (text: string) => void = () => {}): Merged[] {
	const result = new Map<unknown, Merged>(base.map((line, i) => [line.id ?? `line ${i}`, line as Merged]));
	const known = new Set(base.map((line) => line.id));
	const own = new Set<unknown>();
	edits.forEach((edit, i) => {
		const { id, properties: { hidden, ...properties } } = edit;
		const isNew = id === undefined || (typeof id === 'number' && id >= OWN_IDS);
		if (isNew) {
			if (id !== undefined && own.has(id)) throw new Error(`Two objects have the id ${id}.`);
			own.add(id);
			if (!hidden) result.set(id ?? `edit ${i}`, { ...edit, properties, isDrawn: true, geometry: edit.geometry! });
			return;
		}
		const before = result.get(id);
		if (!before) {
			// Removed twice, or not only corrected but also removed.
			if (!known.has(id)) problem(`${typeof id === 'number' ? `${id}` : `"${id}"`} does not exist in c3nav (any more), so its correction has no effect.`);
			return;
		}
		if (hidden) {
			result.delete(id);
			return;
		}
		const typeOf = (geometry: Geometry) => geometry.type.replace('Multi', '');
		if (edit.geometry && typeOf(edit.geometry) !== typeOf(before.geometry)) throw new Error(`${id} has to be a ${before.geometry.type}, not a ${edit.geometry.type}.`);
		// An empty text or list deletes the property.
		const filled = Object.entries({ ...before.properties, ...properties }).filter(([, value]) => value !== '' && value?.length !== 0);
		const after: Merged = { ...before, properties: Object.fromEntries(filled) };
		if (edit.geometry) Object.assign(after, { geometry: edit.geometry, isDrawn: true });
		// They come from the groups, unless they are given.
		if (properties.groups) for (const name of ['icon', 'label_style']) if (properties[name] === undefined) delete after.properties[name];
		if (properties.room !== undefined && properties.level === undefined) delete after.properties.level;
		if (properties.room === undefined && (properties.level !== undefined || edit.geometry)) after.hasMoved = true;
		// The old position of the label would be outside of the new shape.
		if (edit.geometry && !properties.label_at) delete after.properties.label_at;
		result.set(id, after);
	});
	return [...result.values()];
}

/**
 * Corrections that somebody has to look at, because c3nav has changed the same thing between two versions of its map, or
 * no longer has the object. Changes of everything else do no harm.
 */
export function outdatedEdits(edits: Line[], before: Line[], after: Line[]): { id: number | string; name?: string; changes: string[] }[] {
	const [old, now] = [before, after].map((lines) => new Map(lines.map((line) => [line.id, line])));
	return edits.flatMap(({ id, properties: { hidden, note, ...properties }, geometry }) => {
		if (id === undefined || (typeof id === 'number' && id >= OWN_IDS)) return [];
		const [was, is] = [old.get(id), now.get(id)];
		const name = (is ?? was)?.properties.name;
		if (!is) return [{ id, name, changes: ['removed'] }];
		if (!was) return [];
		// Whether something has to stay hidden can depend on everything.
		const names = hidden ? [...new Set([was, is].flatMap((line) => Object.keys(line.properties)))] : Object.keys(properties);
		const changes = names.filter((key) => JSON.stringify(was.properties[key]) !== JSON.stringify(is.properties[key]));
		if ((geometry || hidden) && JSON.stringify(was.geometry) !== JSON.stringify(is.geometry)) changes.push('shape or position');
		return changes.length ? [{ id, name, changes }] : [];
	});
}

/** Our own shapes for the map: closed rooms, walls and doors, also for the drawing mode of "npm run compare". */
export interface Edit extends Line {
	properties: { kind: EditKind; level: string; note?: string };
	geometry: Extract<Geometry, { type: 'Polygon' | 'LineString' }>;
}
export const checkWall = (data: any) => checkEdit('walls', data) as Edit;
