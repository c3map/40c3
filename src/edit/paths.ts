/**
 * The paths for the directions from map/routes/, and changes that are only in this browser. The same code as on GitHub
 * joins them to a network, so routes with the changes are like those on the map later.
 */
import type { Level } from '../../scripts/c3nav.ts';
import { applyEdits, checkAddition, checkEdit, type Merged } from '../../scripts/edits.ts';
import type { Line } from '../../scripts/lines.ts';
import type { PathLine } from '../../scripts/map.ts';
import { findObstacles, obstaclesOf, type Misfit } from '../../scripts/misfits.ts';
import { networkOf, packNetwork, surroundingsOf, type Network } from '../../scripts/network.ts';
import { planOf } from '../routing/plan.ts';
import { unproject, WAYS, type Paths, type Point, type Venue, type Way } from '../venue/format.ts';
import { isUnnamed, mainLevel } from '../venue/places.ts';
import { rowsOf, type Files } from './objects.ts';
import { CORRECTIONS, DRAWN_PATHS, type Change } from './proposal.ts';

const COLLECTED = 'routes/collected.geojsonl';

/** All positions are longitude and latitude. */
export interface DrawnPath {
	kind: Way;
	/** The short name of its floor, or of the floor at its start. */
	level: string;
	/** The floor at its end, if it is another one. */
	to_level?: string;
	points: Point[];
	note?: string;
}
export interface PathEdits {
	/** Collected paths by their id, like "401-402". */
	changed: Record<string, { hidden?: true; kind?: Way; note?: string }>;
	/** The new positions of collected points. */
	moved: Record<string, Point>;
	drawn: DrawnPath[];
	/** The lines that are in an issue on GitHub. */
	sent: string[];
}
export const NO_EDITS: PathEdits = { changed: {}, moved: {}, drawn: [], sent: [] };

export interface PathPoint {
	/** The number of a collected point, which can belong to several paths, or the id of the path and the position in it. */
	key: string;
	at: Point;
	floor: number;
	room?: number;
}
export interface PathObject {
	id: string;
	kind: Way;
	points: PathPoint[];
	/** Closed paths are only shown. Without a state, it is like in map/. */
	state?: 'closed' | 'changed' | 'new';
	/** Where its line is. */
	file?: string;
	row?: number;
	/** The line in map/corrections.geojsonl that has changed or closed it already. */
	corrected?: number;
	note?: string;
}
export interface Analysis {
	paths: Paths;
	/** What is wrong with a changed path, by its id. */
	problems: Map<string, string[]>;
	/** The names of rooms that no way leads to any more. */
	lost: string[];
}

const isCollected = (id: unknown) => /^\d+-\d+$/.test(String(id));
export const draftId = (index: number) => `new ${index + 1}`;
export const draftOf = (id: string) => (id.startsWith('new ') ? Number(id.slice(4)) - 1 : undefined);

/** About half a metre, in which the points of lines are joined, see networkOf(). */
const near = ([x, y]: Point, [u, v]: Point) => Math.hypot((x - u) * 66_000, (y - v) * 111_000) < 0.5;
const round = (at: Point): Point => [Math.round(at[0] * 1e7) / 1e7, Math.round(at[1] * 1e7) / 1e7];

export function createPaths(files: Files, venue: Venue) {
	const levels = rowsOf(files['c3nav/levels.jsonl']).map(({ line }) => line as unknown as Level);
	const levelIds = new Map(levels.map((l) => [l.label, l.id]));
	const labels = new Map(venue.levels.map((l) => [l.id, l.label]));
	const rooms = new Map(venue.locations.filter((l) => l.type === 'space').map((l) => [l.id, { level: l.level, name: l.en, isUnnamed: isUnnamed(l) }]));
	const surroundings = surroundingsOf(venue, levels);
	const levelOf = (label: unknown, room?: number) => levelIds.get(String(label)) ?? rooms.get(room!)?.level ?? venue.initialLevel;
	const floorOf = (label: unknown, room?: number) => mainLevel(venue, levelOf(label, room));
	const roomAt = ([lng, lat]: Point, level: number) => surroundings.roomAt(unproject(venue.projection, lng, lat), level);

	const collected = rowsOf(files[COLLECTED]);
	const corrections = rowsOf(files[CORRECTIONS]).filter(({ line }) => isCollected(line.id));
	const correctedIn = new Map(corrections.map(({ row, line }) => [line.id, row]));
	/** Collected paths after the corrections in map/. */
	const published = new Map(applyEdits(collected.map((c) => c.line), corrections.map((c) => c.line)).map((line) => [line.id, line]));
	const others = Object.entries(files).filter(([file]) => /^routes\/.+\.geojsonl$/.test(file) && file !== COLLECTED)
		.flatMap(([file, text]) => rowsOf(text).filter(({ line }) => !line.properties.hidden).map(({ row, line }) => ({ file, row, line })));

	const coordinatesOf = (line: Line) => line.geometry!.coordinates as number[][];
	/** The position of every collected point. */
	const positions = new Map<string, Point>();
	for (const { line } of collected) {
		String(line.id).split('-').forEach((number, i) => {
			const at = coordinatesOf(published.get(line.id) ?? line)[i] as [number, number];
			if (!positions.has(number)) positions.set(number, [at[0], at[1]]);
		});
	}
	/** The number of the point at one end, unless only this path has been moved away from it. */
	const numberOf = (line: Line, i: number): string | undefined => {
		const number = String(line.id).split('-')[i];
		const at = coordinatesOf(line)[i];
		return near([at[0], at[1]], positions.get(number)!) ? number : undefined;
	};

	function pointsOf(line: Line, id: string, numbers: (i: number) => string | undefined, moved: PathEdits['moved']): PathPoint[] {
		const { level, to_level, rooms: ends } = line.properties;
		return coordinatesOf(line).map(([lng, lat], i, { length }) => {
			const key = numbers(i) ?? `${id}/${i}`;
			const isLast = i === length - 1;
			const room = i === 0 ? ends?.[0] : isLast ? ends?.at(-1) : undefined;
			const label = (isLast ? to_level : undefined) ?? level;
			const at: Point = moved[key] ?? [lng, lat];
			return { key, at, floor: floorOf(label, room), room: (moved[key] ? undefined : room) ?? roomAt(at, levelOf(label, room)) ?? room };
		});
	}
	const lineOf = ({ kind, level, to_level, points, note }: DrawnPath): Line => checkAddition('routes', {
		type: 'Feature', properties: { kind, level, ...(to_level && to_level !== level && { to_level }), ...(note?.trim() && { note: note.trim() }) },
		geometry: { type: 'LineString', coordinates: points },
	});

	/** Everything to show on the map. */
	function objects(edits: PathEdits): PathObject[] {
		return [
			...collected.map(({ row, line: base }): PathObject => {
				const id = String(base.id);
				const line = published.get(base.id);
				const change = edits.changed[id];
				const points = pointsOf(line ?? base, id, (i) => numberOf(line ?? base, i), edits.moved);
				const isChanged = Boolean(change?.kind) || points.some((p) => edits.moved[p.key]);
				return {
					id, kind: change?.kind ?? (line ?? base).properties.kind, points, file: COLLECTED, row, corrected: correctedIn.get(base.id),
					note: change?.note ?? line?.properties.note,
					state: !line || change?.hidden ? 'closed' : isChanged ? 'changed' : undefined,
				};
			}),
			...others.map(({ file, row, line }): PathObject => {
				const id = `${file}:${row}`;
				return { id, kind: line.properties.kind ?? WAYS[0], points: pointsOf(line, id, () => undefined, {}), file, row, note: line.properties.note };
			}),
			...edits.drawn.map((path, i): PathObject => ({
				id: draftId(i), kind: path.kind, points: pointsOf(lineOf(path), draftId(i), () => undefined, {}), state: 'new', note: path.note,
			})),
		];
	}

	/** New lines for the files in map/. */
	function changes(edits: PathEdits): Change[] {
		const corrected = [...published.values()].flatMap((line): Line[] => {
			const change = edits.changed[line.id!] ?? {};
			const note = change.note?.trim() ? { note: change.note.trim() } : {};
			if (change.hidden) return [checkEdit('routes', { type: 'Feature', id: line.id, properties: { hidden: true, ...note }, geometry: null })];
			const numbers = [0, 1].map((i) => numberOf(line, i));
			const isMoved = numbers.some((number) => number && edits.moved[number]);
			if (!isMoved && !change.kind) return [];
			const rooms = pointsOf(line, String(line.id), (i) => numbers[i], edits.moved).map((p) => p.room);
			const hasOtherRooms = isMoved && rooms.every((room) => room !== undefined) && String(rooms) !== String(line.properties.rooms);
			return [checkEdit('routes', {
				type: 'Feature', id: line.id,
				properties: { ...(change.kind && { kind: change.kind }), ...(hasOtherRooms && { rooms }), ...note },
				geometry: isMoved ? {
					type: 'LineString', coordinates: coordinatesOf(line).map(([lng, lat, ...z], i) => [...(edits.moved[numbers[i]!] ?? [lng, lat]), ...z]),
				} : null,
			})];
		});
		return [
			...corrected.map((line) => ({ file: CORRECTIONS, line })),
			...edits.drawn.map((path) => ({ file: DRAWN_PATHS, line: lineOf(path) })),
		];
	}

	const toItem = (line: Merged, id: number | string): PathLine => {
		const { kind = WAYS[0], level, to_level, rooms: ends } = line.properties;
		return {
			id, kind, level: levelOf(level, ends?.[0]), ...(to_level !== undefined && { to_level: levelOf(to_level) }), rooms: ends,
			isDrawn: Boolean(line.isDrawn), hasMoved: false,
			geometry: { type: 'LineString', coordinates: coordinatesOf(line).map(([lng, lat, ...z]) => [...unproject(venue.projection, lng, lat), ...z]) },
		};
	};
	function networkWith(edits: PathEdits, problem: (text: string, id: string) => void = () => {}) {
		const drawn = (line: Line) => ({ ...line, isDrawn: true }) as Merged;
		const ours = changes(edits).filter((c) => c.file === CORRECTIONS).map((c) => c.line);
		return networkOf([
			...applyEdits([...published.values()], ours).map((line) => toItem(line, line.id!)),
			...others.map(({ file, row, line }) => toItem(drawn(line), `${file}:${row}`)),
			...edits.drawn.map((path, i) => toItem(drawn(lineOf(path)), draftId(i))),
		], { ...surroundings, problem: (text, id) => problem(text, String(id)) });
	}

	/** In open halls, the directions find a way between all doors on their own. */
	const isOpen = (() => {
		const known = new Map<number, boolean>();
		return (room: number) => {
			if (!known.has(room)) known.set(room, Boolean(planOf(venue, room, [])));
			return known.get(room)!;
		};
	})();
	/** The rooms that are connected with most of the others. Escalators count in both directions, which is good enough here. */
	function connected({ nodes, edges }: Network): Set<number> {
		const parents = new Map<string, string>();
		const rootOf = (key: string): string => {
			let root = key;
			while (parents.has(root)) root = parents.get(root)!;
			if (root !== key) parents.set(key, root);
			return root;
		};
		const join = (a: string, b: string) => {
			const [p, q] = [rootOf(a), rootOf(b)];
			if (p !== q) parents.set(p, q);
		};
		for (const [from, to] of edges) join(`${from}`, `${to}`);
		for (const [id, room] of nodes) if (isOpen(room)) join(`${id}`, `room ${room}`);
		const groups = new Map<string, Set<number>>();
		for (const [id, room] of nodes) {
			const root = rootOf(`${id}`);
			groups.set(root, (groups.get(root) ?? new Set()).add(room));
		}
		return [...groups.values()].reduce((best, group) => (group.size > best.size ? group : best), new Set<number>());
	}

	let obstacles: ReturnType<typeof obstaclesOf> | undefined;
	const THROUGH: Partial<Record<Misfit['kind'], string>> = { wall: 'a wall or a closed part', column: 'a column', furniture: 'furniture' };

	const before = networkWith(NO_EDITS);
	const connectedBefore = connected(before);

	function analyse(edits: PathEdits): Analysis {
		const problems = new Map<string, string[]>();
		const report = (id: string, text: string) => problems.set(id, [...(problems.get(id) ?? []), text]);
		const network = networkWith(edits, (text, id) => report(id, `${/point \d+/.exec(text)?.[0].replace('p', 'P') ?? 'A point'} is not in a room, but maybe on a wall. So the path has no effect there.`));
		const now = connected(network);
		const roomOf = new Map(network.nodes.map(([id, room]) => [id, room]));
		obstacles ??= obstaclesOf(venue);
		for (const object of objects(edits)) {
			if (object.state !== 'new' && object.state !== 'changed') continue;
			const edges = network.edges.filter((_, i) => String(network.origins[i]) === object.id);
			const ends = edges.flatMap(([a, b]) => [roomOf.get(a)!, roomOf.get(b)!]);
			if (!ends.length) {
				if (!problems.has(object.id)) report(object.id, 'It is too short to have an effect.');
				continue;
			}
			if (!ends.some((room) => now.has(room))) report(object.id, 'It is not connected with the other paths, so no route uses it.');
			else if (object.state === 'new' && object.kind === 'walk' && new Set(ends).size === 1 && isOpen(ends[0])) {
				report(object.id, `It stays in ${rooms.get(ends[0])?.name}. In open halls, the directions find a way on their own, so it is only needed through doors.`);
			}
			for (const { kind, size } of findObstacles({ nodes: network.nodes, edges }, rooms, obstacles)) {
				report(object.id, `It goes ${size.toFixed(1)} m through ${THROUGH[kind]}.`);
			}
		}
		const lost = [...connectedBefore].filter((room) => !now.has(room) && rooms.has(room)).map((room) => rooms.get(room)!.name);
		return { paths: packNetwork(network, (id) => rooms.has(id)), problems, lost };
	}

	/** Every path that ends at a point. Those without numbers for their points join the others where they are near. */
	function pathsAt(edits: PathEdits, key: string): PathObject[] {
		const all = objects(edits);
		const point = all.flatMap((o) => o.points).find((p) => p.key === key);
		return point ? all.filter((o) => o.points.some((p) => p.key === key || (o.file !== COLLECTED && p.floor === point.floor && near(p.at, point.at)))) : [];
	}
	/** Own paths in map/ cannot be changed here, and would lose their connection if such a point moved. */
	const canMove = (key: string, paths: PathObject[]) =>
		(positions.has(key) || key.startsWith('new ')) && paths.every((o) => !o.file || o.file === COLLECTED);

	/** Moves a point together with every path that ends there. */
	function move(edits: PathEdits, key: string, at: Point): PathEdits {
		const point = objects(edits).flatMap((o) => o.points).find((p) => p.key === key);
		if (!point) return edits;
		const to = round(at);
		const label = labels.get(point.floor);
		return {
			...edits,
			moved: positions.has(key) ? { ...edits.moved, [key]: to } : edits.moved,
			drawn: edits.drawn.map((path, i) => ({
				...path,
				points: path.points.map((p, k) => {
					const floor = k === path.points.length - 1 ? path.to_level ?? path.level : path.level;
					return `${draftId(i)}/${k}` === key || (floor === label && near(p, point.at)) ? to : p;
				}),
			})),
		};
	}

	/** Escalators only go one way. The other direction of a collected one is another path, which replaces it. */
	function turn(edits: PathEdits, id: string): PathEdits {
		const { kind, points: [from, to] } = objects(edits).find((o) => o.id === id)!;
		const [level, end] = [from, to].map((p) => labels.get(p.floor)!);
		const path = turned({ kind, level, ...(end !== level && { to_level: end }), points: [from.at, to.at] });
		return { ...change(edits, id, { ...edits.changed[id], hidden: true }), drawn: [...edits.drawn, path] };
	}

	/**
	 * Leaves out what is on the map meanwhile or no longer works. The text comes from the browser's storage, so it can
	 * contain anything.
	 */
	function restore(text: string | null): PathEdits {
		let stored: Partial<PathEdits>;
		try {
			stored = JSON.parse(text ?? '{}') ?? {};
		} catch {
			return NO_EDITS;
		}
		const isPosition = (at: unknown): at is Point => Array.isArray(at) && at.length === 2 && at.every(Number.isFinite);
		const inMap = new Set(others.map(({ line }) => JSON.stringify(checkAddition('routes', line))));
		const result: PathEdits = {
			changed: Object.fromEntries(Object.entries(stored.changed ?? {}).flatMap(([id, change]) => {
				const line = published.get(id);
				if (!line || !change) return [];
				const kind = WAYS.find((way) => way === change.kind && way !== line.properties.kind);
				return change.hidden || kind ? [[id, { ...(change.hidden && { hidden: true as const }), ...(kind && { kind }), ...(typeof change.note === 'string' && { note: change.note }) }]] : [];
			})),
			moved: Object.fromEntries(Object.entries(stored.moved ?? {}).filter(([key, at]) => {
				const now = positions.get(key);
				return now && isPosition(at) && Math.hypot(now[0] - at[0], now[1] - at[1]) > 2e-7;
			})),
			drawn: (Array.isArray(stored.drawn) ? stored.drawn : []).filter((path) => {
				try {
					return path.points.every(isPosition) && levelIds.has(path.level) && !inMap.has(JSON.stringify(lineOf(path)));
				} catch {
					return false;
				}
			}),
			sent: [],
		};
		const lines = new Set(changes(result).map((c) => JSON.stringify(c.line)));
		return { ...result, sent: (Array.isArray(stored.sent) ? stored.sent : []).filter((line) => lines.has(line)) };
	}

	return {
		objects, changes, analyse, pathsAt, canMove, move, turn, restore,
		labelOf: (floor: number) => labels.get(floor) ?? '',
		roomName: (room?: number) => (room !== undefined && rooms.has(room) && !rooms.get(room)!.isUnnamed ? rooms.get(room)!.name : undefined),
	};
}
export type PathData = ReturnType<typeof createPaths>;

/** Changes a collected path. If nothing is different from map/, nothing is left. */
export function change(edits: PathEdits, id: string, next: PathEdits['changed'][string]): PathEdits {
	const { [id]: _, ...others } = edits.changed;
	return { ...edits, changed: next.hidden || next.kind ? { ...others, [id]: next } : others };
}
export const changeDraft = (edits: PathEdits, index: number, next?: DrawnPath): PathEdits => ({
	...edits, drawn: next ? edits.drawn.with(index, next) : edits.drawn.toSpliced(index, 1),
});
/** Escalators only go one way. */
export const turned = ({ points, level, to_level, ...rest }: DrawnPath): DrawnPath => ({
	...rest, level: to_level ?? level, ...(to_level && { to_level: level }), points: points.toReversed(),
});
