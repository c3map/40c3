/** Reads the map from map/: c3nav's data with our additions and corrections, see map/README.md. */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { OWN_IDS, type EditKind, type Point } from '../src/venue/format.ts';
import type { Category, Group, LabelStyle, Level, MapInfo } from './c3nav.ts';
import { applyEdits, applyPathEdits, checkAddition, checkCategory, checkCorrection, FARTHEST, FOLDERS, isKnownId, isOwnPath, type Folder, type Merged, type OwnCategory } from './edits.ts';
import { changePositions, parseLines, type Geometry, type Line } from './lines.ts';
import { exactInverse, exactProjection } from './projection.ts';

export const MAP = new URL('../map/', import.meta.url);
/** A personal key can give access to more than guests may see. That must not get into the repository. */
export const C3NAV = process.env.C3NAV_API_KEY ? new URL('../data/c3nav/', import.meta.url) : new URL('c3nav/', MAP);

/** These files come from scripts, and running them again replaces the files. All others in the folders are written by people. */
export const TRACED = 'walls/traced.geojsonl';
export const HALLS = 'walls/halls.geojsonl';
export const COLLECTED = 'routes/collected.geojsonl';
/** Paths with an obstacle in their way that somebody has looked at. */
export const ACCEPTED = 'routes/accepted.jsonl';
const CATEGORIES = 'categories.jsonl';
const CORRECTIONS = 'corrections.geojsonl';
const SOURCES = 'sources.json';

/** An object on c3nav's grid, in metres. */
export interface Item<G extends Geometry = Geometry> {
	id: number | string;
	kind: string;
	/** The id of its floor, which can also be one between two others. */
	level: number;
	/** The id of the room that it is in. */
	room?: number;
	geometry: G;
	/** Somebody has drawn this shape. */
	isDrawn: boolean;
	/** The room has to be looked up, or `room` is the one before it was moved. */
	hasMoved: boolean;
	/** c3nav's colour. */
	color?: string;
}
export type Shape = Item<Extract<Geometry, { type: 'Polygon' | 'MultiPolygon' }>>;
/** A room, an area or a point of interest. */
export interface Place extends Item {
	id: number;
	name: string;
	name_de?: string;
	subtitle?: string;
	slug?: string;
	icon?: string;
	label?: string;
	label_style?: number;
	label_at?: Point;
	keywords?: string;
	searchable?: false;
	groups: number[];
	/** Only for places that we have added: the id of a line in map/categories.jsonl. */
	category?: string;
	description?: string;
	outside?: true;
	/** The shape is only c3nav's rectangle. */
	simplified?: true;
}
export interface PathLine extends Item<Extract<Geometry, { type: 'LineString' }>> {
	/** At both ends. */
	rooms?: number[];
	to_level?: number;
}

const read = (file: URL) => readFileSync(file, 'utf8');
const readRows = <T>(name: string): T[] => parseLines<T>(read(new URL(name, C3NAV)), name);

/** Where the files of scripts come from, and for which map of c3nav they were made. */
export type Sources = Record<string, { source: string; mapUpdate?: string }>;
export const readSources = (): Sources => JSON.parse(read(new URL(SOURCES, MAP)));
/** Writes a file of a script, and for which map it is. */
export function writeGenerated(file: string, content: string, mapUpdate?: string): void {
	writeFileSync(new URL(file, MAP), content);
	const sources = readSources();
	if (mapUpdate) sources[file].mapUpdate = mapUpdate;
	writeFileSync(new URL(SOURCES, MAP), `${JSON.stringify(sources, null, '\t')}\n`);
}

/** The drawing of a Material Symbol. */
export const symbolFile = (name: string) => new URL(`../node_modules/@material-symbols/svg-400/outlined/${name}-fill.svg`, import.meta.url);
function checkSymbol(icon?: string): void {
	if (icon && !existsSync(symbolFile(icon))) throw new Error(`there is no symbol "${icon}". https://fonts.google.com/icons shows all of them.`);
}

/** The kinds of places that we have added to c3nav's. */
export function readCategories(): OwnCategory[] {
	const ids = new Set<string>();
	return parseLines(read(new URL(CATEGORIES, MAP)), `map/${CATEGORIES}`, (data) => {
		const category = checkCategory(data);
		checkSymbol(category.icon);
		if (ids.has(category.id)) throw new Error(`the id "${category.id}" is there twice.`);
		ids.add(category.id);
		return category;
	});
}

/** Everything that people have added to a folder. In map/places/, the name of a file is the category of its places. */
export function readAdditions(folder: Folder, check: (line: Line) => void = () => {}): Line[] {
	const directory = new URL(`${folder}/`, MAP);
	const files = readdirSync(directory).filter((name) => name.endsWith('.geojsonl') && ![TRACED, HALLS, COLLECTED].includes(`${folder}/${name}`)).sort();
	const categories = folder === 'places' ? readCategories() : [];
	return files.flatMap((file) => {
		const name = file.replace('.geojsonl', '');
		const category = categories.find((c) => c.id === name);
		if (folder === 'places' && !category) throw new Error(`map/places/${file}: there is no category "${name}" in map/${CATEGORIES}.`);
		const ids = new Set<unknown>();
		return parseLines(read(new URL(file, directory)), `map/${folder}/${file}`, (data) => {
			const line = checkAddition(folder, data, category);
			if (line.id !== undefined && ids.has(line.id)) throw new Error('it is there twice, with the same "id" or at the same position.');
			ids.add(line.id);
			checkSymbol(line.properties.icon);
			check(line);
			return line;
		});
	});
}

/** The files of c3nav's data by the folder for additions of the same kind, and the kind of their objects. */
export const C3NAV_FILES: Partial<Record<Folder, Record<string, string>>> = {
	places: { places: 'place' },
	areas: { rooms: 'room', areas: 'area', openings: 'opening' },
	furniture: { furniture: 'furniture', columns: 'column', ramps: 'ramp', stairs: 'stairs' },
};
/** Everything that can be corrected. */
function readBases(): Record<Folder, Line[]> {
	const c3nav = (folder: Folder) => Object.entries(C3NAV_FILES[folder]!).flatMap(([name, kind]) =>
		readRows<Line>(`${name}.geojsonl`).map((line): Line => ({ ...line, properties: { kind, ...line.properties } })));
	return { places: c3nav('places'), areas: c3nav('areas'), furniture: c3nav('furniture'), walls: [], routes: readGenerated(COLLECTED) };
}
const readGenerated = (name: string): Line[] => parseLines(read(new URL(name, MAP)), `map/${name}`);

/** The corrections of c3nav's objects, and in which folder additions of the same kind are. */
export function readCorrections(bases = readBases(), check: (line: Line) => void = () => {}): { folder: Folder; line: Line }[] {
	const folders = new Map(Object.entries(bases).flatMap(([folder, lines]) => lines.map((line) => [line.id, folder as Folder])));
	return parseLines(read(new URL(CORRECTIONS, MAP)), `map/${CORRECTIONS}`, (data) => {
		const correction = checkCorrection(data, (id) => folders.get(id));
		checkSymbol(correction.line.properties.icon);
		check(correction.line);
		return correction;
	});
}

/** Without corrections, everything is like in c3nav, for comparing with its images. */
export function readMap({ withEdits = true } = {}) {
	const info: MapInfo = JSON.parse(read(new URL('map.json', C3NAV)));
	const toLocal = exactInverse(info.projection);
	const toLngLat = exactProjection(info.projection);
	const [[x0, y0], [x1, y1]] = info.bounds;
	const levels = readRows<Level>('levels.jsonl');
	const groups = readRows<Group>('groups.jsonl');
	const categories = readRows<Category>('categories.jsonl');
	const labelStyles = readRows<LabelStyle>('label-styles.jsonl');
	/** What does not fit c3nav's data (any more). It is left out, because an update must not fail because of it. */
	const problems: string[] = [];

	const inCentimetres = (position: number[]) => {
		const [x, y] = toLocal(position[0], position[1]);
		return [Math.round(x * 100) / 100, Math.round(y * 100) / 100, ...position.slice(2)];
	};
	const levelId = (label: string) => levels.find((l) => l.label === label)?.id;

	function checkPosition({ geometry }: Line): void {
		if (geometry) changePositions(geometry, (position) => {
			const [x, y] = toLocal(position[0], position[1]);
			if (Math.hypot(x - (x0 + x1) / 2, y - (y0 + y1) / 2) < FARTHEST) return position;
			throw new Error(`it is not at the venue, but at ${position.slice(0, 2).join(', ')}. The longitude comes first.`);
		});
	}
	const bases = readBases();
	const corrections = withEdits ? readCorrections(bases, checkPosition) : [];
	const merge = (folder: Folder): Merged[] => {
		const additions = withEdits ? readAdditions(folder, checkPosition) : [];
		const ours = corrections.filter((c) => c.folder === folder).map((c) => c.line);
		const report = (text: string) => problems.push(`map/${CORRECTIONS}: ${text}`);
		return folder === 'routes' ? applyPathEdits(bases.routes, additions, ours, report) : applyEdits(bases[folder], [...additions, ...ours], report);
	};

	/** The level of an object from its own property, or from its room. */
	function toItem({ id, properties, geometry, isDrawn, hasMoved }: Merged, folder: Folder, levelOfRoom: (id: number) => number | undefined): Item[] {
		const { level: label, label_at, groups: chosen, label_style, to_level, ...others } = properties;
		const file = isKnownId(id) && !isOwnPath(id) ? CORRECTIONS : `${folder}/${others.category ? `${others.category}.geojsonl` : ''}`;
		const name = `map/${file}: ${id ?? 'an object without an id'}${others.name ? ` (${others.name})` : ''}`;
		const level = label === undefined ? levelOfRoom(others.room ?? others.rooms?.[0]) : levelId(label);
		if (level === undefined) {
			problems.push(label === undefined ? `${name} is in a room that does not exist (any more).` : `${name} is on the floor "${label}", which does not exist (any more).`);
			return [];
		}
		/** The id of a line, for which people can also write the name. */
		const idOf = (list: { id: number; name: string }[], value: string | number): number[] => {
			const found = list.find((g) => (typeof value === 'number' ? g.id === value : g.name.trim().toLowerCase() === value.trim().toLowerCase()));
			// Only people write names. c3nav has groups that guests cannot see, and those do not matter.
			if (!found && typeof value === 'string') problems.push(`${name}: there is no "${value}" in c3nav (any more).`);
			return found ? [found.id] : [];
		};
		return [{
			id: id ?? '', kind: Object.keys(FOLDERS[folder].kinds)[0], ...others, level,
			geometry: changePositions(geometry, isDrawn ? ([lng, lat, ...z]) => [...toLocal(lng, lat), ...z] : inCentimetres),
			...(label_at && { label_at: inCentimetres(label_at) }),
			...((folder === 'places' || folder === 'areas') && { groups: (chosen ?? []).flatMap((g: string | number) => idOf(groups, g)) }),
			...(label_style !== undefined && { label_style: idOf(labelStyles, label_style)[0] }),
			...(to_level !== undefined && { to_level: levelId(to_level) }),
			isDrawn: Boolean(isDrawn), hasMoved: Boolean(hasMoved) || (others.room === undefined && Boolean(isDrawn)),
		} as Item];
	}

	const areaLines = merge('areas');
	const rooms = areaLines.filter((l) => l.properties.kind === 'room').flatMap((l) => toItem(l, 'areas', () => undefined)) as Place[];
	const levelOfRoom = new Map(rooms.map((r) => [r.id, r.level]));
	const items = (folder: Folder, lines: Merged[]) => lines.flatMap((l) => toItem(l, folder, (id) => levelOfRoom.get(id)));
	const others = items('areas', areaLines.filter((l) => l.properties.kind !== 'room'));
	const places = items('places', merge('places')) as Place[];
	const furniture = items('furniture', merge('furniture'));
	const areas = others.filter((a) => a.kind !== 'opening') as Place[];

	const ownIds = [...rooms, ...areas, ...places].map((item) => item.id).filter((id) => id >= OWN_IDS);
	const twice = ownIds.find((id, i) => ownIds.indexOf(id) !== i);
	if (twice) throw new Error(`map/places/ and map/areas/: two objects have the id ${twice}.`);

	// The subtitles of c3nav's places contain the names of their rooms.
	const namesBefore = new Map(bases.areas.map((l) => [l.id, l.properties.name]));
	const renamed = new Map(rooms.filter((r) => namesBefore.has(r.id) && namesBefore.get(r.id) !== r.name).map((r) => [r.id, r.name]));
	for (const place of [...areas, ...places]) {
		const name = renamed.get(place.room!);
		if (name) place.subtitle = place.subtitle?.replace(`, ${namesBefore.get(place.room!)}, `, `, ${name}, `);
	}

	return {
		info, levels, groups, categories, labelStyles, problems, toLocal, toLngLat,
		ownCategories: readCategories(),
		rooms, areas, places,
		openings: others.filter((a) => a.kind === 'opening') as Shape[],
		furniture: furniture.filter((f) => f.kind === 'furniture') as Shape[],
		columns: furniture.filter((f) => f.kind === 'column') as Shape[],
		ramps: furniture.filter((f) => f.kind === 'ramp') as Shape[],
		stairs: furniture.filter((f) => f.kind === 'stairs'),
		walls: items('walls', merge('walls')) as (Item & { kind: EditKind })[],
		/** What scripts/walls.ts has found in c3nav's images. */
		traced: items('walls', readGenerated(TRACED).map((l) => ({ ...l, isDrawn: true }) as Merged)),
		/** The outlines of the halls and other buildings from OpenStreetMap. */
		halls: existsSync(new URL(HALLS, MAP)) ? readGenerated(HALLS) : [],
		paths: items('routes', merge('routes')) as PathLine[],
	};
}
export type VenueMap = ReturnType<typeof readMap>;
