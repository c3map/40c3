/**
 * The paths for the directions from map/routes/, and changes that are only in this browser. The same code as on GitHub
 * joins them to a network, so points that look connected here are connected on the map later.
 */
import type { Level } from '../../scripts/c3nav.ts';
import { applyPathEdits, checkAddition, checkEdit, isOwnPath, type Merged } from '../../scripts/edits.ts';
import type { Line } from '../../scripts/lines.ts';
import type { PathLine } from '../../scripts/map.ts';
import { findObstacles, obstaclesOf, type Misfit } from '../../scripts/misfits.ts';
import { isLevel, networkOf, packNetwork, REACH, surroundingsOf, type JoinedNetwork } from '../../scripts/network.ts';
import { planOf } from '../routing/plan.ts';
import { project, unproject, WAYS, type Paths, type Point, type Venue, type Way } from '../venue/format.ts';
import { nearestOn } from '../venue/geometry.ts';
import { isUnnamed, mainLevel } from '../venue/places.ts';
import { rowsOf, type Files } from './objects.ts';
import { CORRECTIONS, DRAWN_PATHS, type Change } from './proposal.ts';

const COLLECTED = 'routes/collected.geojsonl';

/** The altitude is only known for points that c3nav has, and for those that join them. */
export type Position = [lng: number, lat: number, altitude?: number];

interface Shape {
	kind: Way;
	/** The short name of the floor of all points except for the last one. */
	level: string;
	/** The floor of the last point, if it is another one. */
	to_level?: string;
	points: Position[];
}
export interface DrawnPath extends Shape {
	/** Like "path-1a2b3c" */
	id: string;
	note?: string;
}
export interface PathEdits {
	/** Paths in map/ by their id: only what is different. */
	changed: Record<string, Partial<Shape> & { hidden?: true; note?: string }>;
	drawn: DrawnPath[];
	/** The lines that are in an issue on GitHub. */
	sent: string[];
}
export const NO_EDITS: PathEdits = { changed: {}, drawn: [], sent: [] };

export interface PathPoint {
	at: Position;
	floor: number;
	room?: number;
	/** The id of the point of the network. Closed paths have none. */
	joint?: string;
}
export interface PathObject {
	id: string;
	kind: Way;
	points: PathPoint[];
	/** Closed paths are only shown. Without a state, it is like in map/. */
	state?: 'closed' | 'changed' | 'new';
	/** It can only be changed in its file, because it has no id there or is closed already. */
	isFixed: boolean;
	/** Where its line is. */
	file?: string;
	row?: number;
	/** The line in map/corrections.geojsonl that has changed or closed it already. */
	corrected?: number;
	note?: string;
}
/** A point of the network, at which paths meet. Its id is only valid for the same changes. */
export interface Joint {
	id: string;
	at: Position;
	floor: number;
	room?: number;
	/** Everything that begins, ends or passes here. */
	ends: { path: PathObject; index: number }[];
	/** How many ways lead from here. */
	arms: number;
	/** The floors to which a path leads from here. */
	to: number[];
	/** Nothing connects it with most of the others. */
	isApart: boolean;
}
/** Something that looks connected, but is not. */
export interface Hint {
	kind: 'close' | 'touch' | 'crossing' | 'apart';
	at: Position;
	floor: number;
	text: string;
	/** Where the point is after it was joined. */
	goal: Position;
	/** Missing if a path can only be changed in its file. */
	join?(): PathEdits;
}
export interface Analysis {
	paths: Paths;
	/** What is wrong with a changed path, by its id. */
	problems: Map<string, string[]>;
	/** The names of rooms that no way leads to any more. */
	lost: string[];
}

/** Points that are closer than this in metres, but not connected, are probably a mistake. */
const CLOSE = 1;
/** Unless there is a way between them that is not longer than this. */
const DETOUR = 5;
/** Metres by which a separated path ends earlier. Then it neither joins again nor looks like a mistake. */
const GAP = 1.2;

/** Metres between two positions at the venue. */
const between = ([x, y]: Position | Point, [u, v]: Position | Point) => Math.hypot((x - u) * 66_100, (y - v) * 111_300);
const isSame = (a: Position, b: Position) => between(a, b) < 0.03;
const round = ([lng, lat, z]: Position): Position => [Math.round(lng * 1e7) / 1e7, Math.round(lat * 1e7) / 1e7, ...(z === undefined ? [] as const : [z] as const)];
const without = <T>(record: Record<string, T>, id: string): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([key]) => key !== id));
export const newId = () => `path-${Array.from({ length: 6 }, () => Math.floor(Math.random() * 36).toString(36)).join('')}`;

export function createPaths(files: Files, venue: Venue) {
	const levels = rowsOf(files['c3nav/levels.jsonl']).map(({ line }) => line as unknown as Level);
	const levelIds = new Map(levels.map((l) => [l.label, l.id]));
	const labels = new Map(venue.levels.map((l) => [l.id, l.label]));
	const rooms = new Map(venue.locations.filter((l) => l.type === 'space').map((l) => [l.id, { level: l.level, name: l.en, isUnnamed: isUnnamed(l) }]));
	const surroundings = surroundingsOf(venue, levels);
	const levelOf = (label: unknown, room?: number) => levelIds.get(String(label)) ?? rooms.get(room!)?.level ?? venue.initialLevel;
	const floorOf = (label: unknown, room?: number) => mainLevel(venue, levelOf(label, room));
	const toLocal = ([lng, lat]: Position): Point => unproject(venue.projection, lng, lat);
	const roomAt = (at: Position, level: number) => surroundings.roomAt(toLocal(at), level);

	const correctionRows = rowsOf(files[CORRECTIONS]).filter(({ line }) => /^\d+-\d+$/.test(String(line.id)) || isOwnPath(line.id));
	const correctedIn = new Map(correctionRows.map(({ row, line }) => [String(line.id), row]));
	const collected = rowsOf(files[COLLECTED]).map((r) => ({ file: COLLECTED, ...r }));
	const others = Object.entries(files).filter(([file]) => /^routes\/.+\.geojsonl$/.test(file) && file !== COLLECTED)
		.flatMap(([file, text]) => rowsOf(text).filter(({ line }) => !line.properties.hidden).map(({ row, line }) => ({ file, row, line })));
	/** Everything in map/routes/ by its id. Lines without one get their place in the file. */
	const lines = new Map([...collected, ...others].map((r) => [String(r.line.id ?? `${r.file}:${r.row}`), r]));
	/** After the corrections in map/. */
	const published = new Map(applyPathEdits(
		collected.map((r) => r.line), others.map((r) => r.line).filter((line) => isOwnPath(line.id)), correctionRows.map((r) => r.line),
	).map((line) => [String(line.id), line]));
	for (const { file, row, line } of others) {
		if (!isOwnPath(line.id)) published.set(String(line.id ?? `${file}:${row}`), { ...line, isDrawn: true } as Merged);
	}
	const isEditable = (id: string) => published.has(id) && (isOwnPath(id) || /^\d+-\d+$/.test(id));

	const pointsOf = (line: Line) => line.geometry!.coordinates as Position[];
	const shapeOfLine = (line: Line): Shape => {
		const { kind = WAYS[0], level, to_level, rooms: ends } = line.properties;
		return { kind, level: level ?? labels.get(levelOf(undefined, ends?.[0]))!, to_level, points: pointsOf(line) };
	};
	/** What a path is after the changes. */
	function shapeOf(edits: PathEdits, id: string): Shape {
		const drawn = edits.drawn.find((d) => d.id === id);
		return drawn ?? { ...shapeOfLine(published.get(id) ?? lines.get(id)!.line), ...edits.changed[id] };
	}
	/** The names of the floors of every point. */
	const labelsOf = ({ points, level, to_level }: Shape) => points.map((_, i) => (i === points.length - 1 ? to_level : undefined) ?? level);

	/** The rooms at both ends. At doors, the outlines are not exact enough, so c3nav's own ones count where nothing has moved. */
	function roomsOf(id: string, shape: Shape): (number | undefined)[] {
		const line = published.get(id) ?? lines.get(id)?.line;
		const names = labelsOf(shape);
		return shape.points.map((at, i) => {
			const known = line?.properties.rooms as number[] | undefined;
			const end = line && known && [0, pointsOf(line).length - 1].findIndex((k) => between(pointsOf(line)[k], at) < 0.05);
			return (end !== undefined && end >= 0 ? known![end] : undefined) ?? roomAt(at, levelOf(names[i], known?.[0]));
		});
	}

	const lineOf = ({ id, kind, level, to_level, points, note }: DrawnPath): Line => checkAddition('routes', {
		type: 'Feature', id, properties: { kind, level, ...(to_level && to_level !== level && { to_level }), ...(note?.trim() && { note: note.trim() }) },
		geometry: { type: 'LineString', coordinates: points },
	});
	function correctionOf(edits: PathEdits, id: string): Line {
		const { hidden, points, note, ...others } = edits.changed[id];
		const remark = note?.trim() ? { note: note.trim() } : {};
		if (hidden) return checkEdit('routes', { type: 'Feature', id, properties: { hidden, ...remark }, geometry: null });
		const { rooms: before } = published.get(id)!.properties;
		const all = points && before ? roomsOf(id, shapeOf(edits, id)) : [];
		const after = [all[0], all.at(-1)];
		const hasOtherRooms = points && before && after.every((room) => room !== undefined) && String(after) !== String(before);
		return checkEdit('routes', {
			type: 'Feature', id, properties: { ...others, ...(hasOtherRooms && { rooms: after }), ...remark },
			geometry: points ? { type: 'LineString', coordinates: points } : null,
		});
	}
	/** New lines for the files in map/. */
	const changes = (edits: PathEdits): Change[] => [
		...[...published.keys()].filter((id) => edits.changed[id]).map((id) => ({ file: CORRECTIONS, line: correctionOf(edits, id) })),
		...edits.drawn.map((path) => ({ file: DRAWN_PATHS, line: lineOf(path) })),
	];

	const toItem = (line: Merged, id: number | string): PathLine => {
		const { kind = WAYS[0], level, to_level, rooms: ends } = line.properties;
		return {
			id, kind, level: levelOf(level, ends?.[0]), ...(to_level !== undefined && { to_level: levelOf(to_level) }), rooms: ends,
			isDrawn: Boolean(line.isDrawn), hasMoved: false,
			geometry: { type: 'LineString', coordinates: pointsOf(line).map(([lng, lat, ...z]) => [...unproject(venue.projection, lng, lat), ...z] as number[]) },
		};
	};
	function networkWith(edits: PathEdits, problem: (text: string, id: string) => void = () => {}): JoinedNetwork {
		const ours = Object.keys(edits.changed).map((id) => correctionOf(edits, id));
		return networkOf([
			...applyPathEdits([...published].map(([id, line]) => ({ ...line, id })), [], ours).map((line) => toItem(line, line.id!)),
			...edits.drawn.map((path) => toItem({ ...lineOf(path), isDrawn: true } as Merged, path.id)),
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
	/** The points that are connected with most of the others. Escalators count in both directions, which is good enough here. */
	function connected({ nodes, edges }: JoinedNetwork): Set<number | string> {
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
		const groups = new Map<string, (number | string)[]>();
		for (const [id] of nodes) {
			const root = rootOf(`${id}`);
			if (!groups.get(root)?.push(id)) groups.set(root, [id]);
		}
		return new Set([...groups.values()].reduce((best, group) => (group.length > best.length ? group : best), []));
	}

	/** The paths and the points where they meet. */
	interface State { objects: PathObject[]; joints: Map<string, Joint>; network: JoinedNetwork }
	const states = new WeakMap<PathEdits, State>();
	function read(edits: PathEdits): State {
		const known = states.get(edits);
		if (known) return known;
		const network = networkWith(edits);
		const objectOf = (id: string, state: PathObject['state'], others: Partial<PathObject>): PathObject => {
			const shape = shapeOf(edits, id);
			const names = labelsOf(shape);
			const joints = state === 'closed' ? [] : network.joints.get(id) ?? [];
			const ends = roomsOf(id, shape);
			const points = shape.points.map((at, i): PathPoint => ({ at, floor: floorOf(names[i], ends[i]), room: ends[i], ...(joints[i] !== undefined && { joint: `${joints[i]}` }) }));
			return { id, kind: shape.kind, points, state, isFixed: false, ...others };
		};
		const objects = [
			...[...lines].map(([id, { file, row }]) => {
				const line = published.get(id);
				const change = edits.changed[id];
				return objectOf(id, !line || change?.hidden ? 'closed' : change ? 'changed' : undefined, {
					file, row, corrected: correctedIn.get(id), note: change?.note ?? line?.properties.note, isFixed: !isEditable(id),
				});
			}),
			...edits.drawn.map(({ id, note }) => objectOf(id, 'new', { note })),
		];
		const main = connected(network);
		const joints = new Map<string, Joint>();
		const roomOf = new Map(network.nodes.map(([id, room]) => [`${id}`, room]));
		for (const path of objects) {
			path.points.forEach(({ at, floor, joint: id }, index) => {
				if (id === undefined) return;
				const joint = joints.get(id) ?? { id, at, floor, room: roomOf.get(id), ends: [], arms: 0, to: [], isApart: !main.has(id) && !main.has(Number(id)) };
				// The altitude is only at some of the paths.
				if (joint.at.length < 3 && at.length > 2) joint.at = at;
				joint.ends.push({ path, index });
				for (const next of [path.points[index - 1], path.points[index + 1]]) {
					if (!next) continue;
					joint.arms++;
					if (next.floor !== floor && !joint.to.includes(next.floor)) joint.to.push(next.floor);
				}
				joints.set(id, joint);
			});
		}
		const state = { objects, joints, network };
		states.set(edits, state);
		return state;
	}
	/** After a change, the points have other ids. */
	const jointNear = (edits: PathEdits, at: Position, floor: number): Joint | undefined =>
		[...read(edits).joints.values()].filter((j) => j.floor === floor && isLevel(j.at[2], at[2]) && between(j.at, at) < REACH)
			.sort((a, b) => between(a.at, at) - between(b.at, at))[0];

	/** Changes a path. If nothing is different from map/, nothing is left. */
	function change(edits: PathEdits, id: string, next: Partial<Shape> & { hidden?: true; note?: string }): PathEdits {
		if (edits.drawn.some((d) => d.id === id)) {
			return { ...edits, drawn: next.hidden ? edits.drawn.filter((d) => d.id !== id) : edits.drawn.map((d) => (d.id === id ? { ...d, ...next } : d)) };
		}
		const before = shapeOfLine(published.get(id)!);
		const { hidden, note, ...all } = { ...edits.changed[id], ...next };
		const shape = { ...before, ...all };
		const isMoved = shape.points.length !== before.points.length || shape.points.some((p, i) => !isSame(p, before.points[i]));
		const hasOtherFloors = String(labelsOf(shape)) !== String(labelsOf({ ...before, points: shape.points }));
		const rest = {
			...(hidden && { hidden }), ...(shape.kind !== before.kind && { kind: shape.kind }),
			...(hasOtherFloors && { level: shape.level, to_level: shape.to_level ?? shape.level }), ...((isMoved || hasOtherFloors) && { points: shape.points }),
		};
		const others = without(edits.changed, id);
		return { ...edits, changed: Object.keys(rest).length ? { ...others, [id]: { ...rest, ...(note && { note }) } } : others };
	}
	/** Drawn paths are deleted. All others stay visible, so that one can open them again. */
	const close = (edits: PathEdits, id: string) => change(edits, id, { hidden: true });
	const reopen = (edits: PathEdits, id: string) => change(edits, id, { hidden: undefined });

	/** Without two points at the same position. An elevator has them, but on different floors. */
	function reshape(edits: PathEdits, id: string, next: Partial<Shape> & { points: Position[] }): PathEdits {
		const names = labelsOf({ ...shapeOf(edits, id), ...next });
		const points = next.points.filter((p, i, all) => !i || names[i] !== names[i - 1] || !isSame(p, all[i - 1])).map(round);
		return points.length < 2 ? close(edits, id) : change(edits, id, { ...next, points });
	}
	const canMove = (joint: Joint) => joint.ends.every((e) => !e.path.isFixed);

	/** Moves a point together with every path there. Without an altitude, it keeps its own. */
	function move(edits: PathEdits, joint: Joint, to: Position): PathEdits {
		const moved = (p: Position): Position => (to.length > 2 || p.length < 3 ? to : [to[0], to[1], p[2]!]);
		return [...new Set(joint.ends.map((e) => e.path.id))].reduce((result, id) => reshape(result, id, {
			points: shapeOf(edits, id).points.map((p, i) => (joint.ends.some((e) => e.path.id === id && e.index === i) ? moved(p) : p)),
		}), edits);
	}

	/** Adds a point to a path, at the nearest place. */
	function insert(edits: PathEdits, id: string, at: Position): PathEdits {
		const { points } = shapeOf(edits, id);
		const spot = toLocal(at);
		const distances = points.slice(1).map((p, i) => nearestOn([toLocal(points[i]), toLocal(p)], spot).distance);
		const index = distances.indexOf(Math.min(...distances));
		const [a, b] = [points[index], points[index + 1]];
		const share = between(a, at) / ((between(a, at) + between(at, b)) || 1);
		const z = at[2] ?? (a.length > 2 && b.length > 2 ? Math.round((a[2]! + share * (b[2]! - a[2]!)) * 100) / 100 : undefined);
		return reshape(edits, id, { points: points.toSpliced(index + 1, 0, [at[0], at[1], ...(z === undefined ? [] as const : [z] as const)]) });
	}

	const reversed = (shape: Shape): Shape => ({ ...shape, level: shape.to_level ?? shape.level, to_level: shape.level, points: shape.points.toReversed() });
	/** Escalators only go one way. */
	const turn = (edits: PathEdits, id: string): PathEdits => {
		const { level, to_level, points } = reversed(shapeOf(edits, id));
		return change(edits, id, { level, ...(to_level !== level ? { to_level } : { to_level: undefined }), points });
	};

	/** Removes a point, but not the path: what was before and after it is connected then. Or says why this is not possible. */
	function remove(edits: PathEdits, joint: Joint): PathEdits | string {
		if (!canMove(joint)) return 'One of these paths can only be changed in its file.';
		if (joint.arms > 2) return `${joint.arms} ways meet here. Remove or move the others first.`;
		if (joint.ends.length === 1) {
			const [{ path: { id }, index }] = joint.ends;
			const shape = shapeOf(edits, id);
			const isEnd = index === shape.points.length - 1;
			return reshape(edits, id, { points: shape.points.toSpliced(index, 1), ...(isEnd && shape.to_level !== undefined && { to_level: shape.level }) });
		}
		const [a, b] = joint.ends;
		if (joint.ends.length !== 2 || a.path.id === b.path.id) return 'The path goes in a circle here. Move the point instead.';
		if (a.path.kind !== b.path.kind) return 'Two kinds of paths meet here, so this point has to stay.';
		// The first one has to end here, and the second one has to begin here.
		const [first, second] = [shapeOf(edits, a.path.id), shapeOf(edits, b.path.id)];
		let [one, two] = [a.index ? first : reversed(first), b.index ? reversed(second) : second];
		if (first.kind === 'escalator') {
			if (Boolean(a.index) === Boolean(b.index)) return 'Two escalators in opposite directions meet here, so this point has to stay.';
			if (!a.index) [one, two] = [second, first];
		}
		const join = (p: Shape, q: Shape) => {
			const names = [...labelsOf(p).slice(0, -1), ...labelsOf(q).slice(1)];
			return names.slice(0, -1).every((name) => floorOf(name) === floorOf(names[0]))
				? { level: names[0], to_level: names.at(-1) === names[0] ? undefined : names.at(-1), points: [...p.points.slice(0, -1), ...q.points.slice(1)] } : undefined;
		};
		const joined = join(one, two) ?? (first.kind === 'escalator' ? undefined : join(reversed(two), reversed(one)));
		if (!joined) return 'The path changes the floor here, so this point has to stay.';
		// Fewer lines: a path from map/ gets another shape, and a drawn one goes.
		const [stays, goes] = a.path.state === 'new' && b.path.state !== 'new' ? [b, a] : [a, b];
		return reshape(close(edits, goes.path.id), stays.path.id, joined);
	}

	/** Takes a path away from a point where others are, or says why this is not possible. */
	function separate(edits: PathEdits, joint: Joint, id: string): PathEdits | string {
		const { points } = shapeOf(edits, id);
		const index = joint.ends.find((e) => e.path.id === id)!.index;
		if (index > 0 && index < points.length - 1) return reshape(edits, id, { points: points.toSpliced(index, 1) });
		const [at, next] = [points[index], points[index ? index - 1 : 1]];
		const share = GAP / between(at, next);
		if (share > 0.7) return 'This path is too short for that. Move its other end first.';
		return reshape(edits, id, { points: points.with(index, [at[0] + share * (next[0] - at[0]), at[1] + share * (next[1] - at[1]), ...(at.length > 2 ? [at[2]!] as const : [] as const)]) });
	}

	/** What looks connected, but is not. */
	function hints(edits: PathEdits): Hint[] {
		const { objects, joints, network } = read(edits);
		const all = [...joints.values()].map((joint) => ({ joint, spot: toLocal(joint.at) }));
		const spots = new Map(all.map((s) => [s.joint.id, s]));
		const links = new Map<string, { to: string; length: number }[]>(all.map((s) => [s.joint.id, []]));
		for (const [a, b] of network.edges) {
			const [p, q] = [spots.get(`${a}`), spots.get(`${b}`)];
			if (!p || !q) continue;
			const length = Math.hypot(p.spot[0] - q.spot[0], p.spot[1] - q.spot[1]);
			links.get(p.joint.id)!.push({ to: q.joint.id, length });
			links.get(q.joint.id)!.push({ to: p.joint.id, length });
		}
		/** Whether a short way leads from one point to one of the others. */
		const isConnected = (from: string, to: string[]) => {
			const lengths = new Map([[from, 0]]);
			for (const [id, length] of lengths) {
				if (to.includes(id)) return true;
				for (const next of links.get(id)!) if (length + next.length <= DETOUR && !lengths.has(next.to)) lengths.set(next.to, length + next.length);
			}
			return false;
		};
		const result: Hint[] = [];
		const inMetres = (distance: number) => `${Math.max(0.1, distance).toFixed(1)} m`;

		for (const [i, a] of all.entries()) {
			for (const b of all.slice(i + 1)) {
				if (Math.abs(a.spot[0] - b.spot[0]) > CLOSE || Math.abs(a.spot[1] - b.spot[1]) > CLOSE || a.joint.floor !== b.joint.floor) continue;
				const distance = Math.hypot(a.spot[0] - b.spot[0], a.spot[1] - b.spot[1]);
				if (distance > CLOSE || !isLevel(a.joint.at[2], b.joint.at[2]) || isConnected(a.joint.id, [b.joint.id])) continue;
				const [from, to] = canMove(a.joint) && (!canMove(b.joint) || a.joint.ends.length <= b.joint.ends.length) ? [a.joint, b.joint] : [b.joint, a.joint];
				result.push({
					kind: 'close', at: from.at, goal: to.at, floor: from.floor, text: `This point is only ${inMetres(distance)} from another one, but not connected with it.`,
					...(canMove(from) && { join: () => move(edits, from, to.at) }),
				});
			}
		}

		interface Segment { path: PathObject; ends: string[]; floor: number; line: [Point, Point]; heights: (number | undefined)[]; isInHall: boolean }
		const segments = objects.filter((o) => o.kind === 'walk' && o.state !== 'closed').flatMap((path) => path.points.slice(1).flatMap((q, i): Segment[] => {
			const p = path.points[i];
			if (p.joint === undefined || q.joint === undefined || p.floor !== q.floor || p.joint === q.joint) return [];
			const [a, b] = [joints.get(p.joint)!, joints.get(q.joint)!];
			return [{ path, ends: [p.joint, q.joint], floor: p.floor, line: [toLocal(p.at), toLocal(q.at)], heights: [a.at[2], b.at[2]], isInHall: a.room !== undefined && a.room === b.room && isOpen(a.room) }];
		}));
		const heightAt = ({ heights: [a, b] }: Segment, share: number) => (a === undefined || b === undefined ? undefined : a + share * (b - a));
		const shareOf = ([a, b]: [Point, Point], p: Point) => Math.hypot(p[0] - a[0], p[1] - a[1]) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1);
		for (const segment of segments) {
			for (const { joint, spot } of all) {
				if (joint.floor !== segment.floor || segment.ends.includes(joint.id)) continue;
				const { distance, point } = nearestOn(segment.line, spot);
				if (distance > REACH || !isLevel(joint.at[2], heightAt(segment, shareOf(segment.line, point))) || isConnected(joint.id, segment.ends)) continue;
				result.push({
					kind: 'touch', at: joint.at, goal: joint.at, floor: joint.floor, text: 'This point is on a path, but not connected with it.',
					...(!segment.path.isFixed && { join: () => insert(edits, segment.path.id, joint.at) }),
				});
			}
		}
		for (const [i, a] of segments.entries()) {
			const [[ax, ay], [bx, by]] = a.line;
			for (const b of segments.slice(i + 1)) {
				// In open halls, the directions do not depend on such a point.
				if (a.floor !== b.floor || (a.isInHall && b.isInHall) || a.ends.some((id) => b.ends.includes(id))) continue;
				const [[cx, cy], [dx, dy]] = b.line;
				const cross = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
				if (!cross) continue;
				const s = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / cross;
				const t = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / cross;
				if (s <= 0 || s >= 1 || t <= 0 || t >= 1 || !isLevel(heightAt(a, s), heightAt(b, t))) continue;
				const height = heightAt(a, s) ?? heightAt(b, t);
				const at: Position = round([...project(venue.projection, ax + s * (bx - ax), ay + s * (by - ay)), ...(height === undefined ? [] as const : [Math.round(height * 100) / 100] as const)]);
				// Then the point itself has a hint already, or is nearly there.
				if (result.some((h) => h.floor === a.floor && between(h.at, at) < CLOSE) || a.ends.some((id) => isConnected(id, b.ends))) continue;
				result.push({
					kind: 'crossing', at, goal: at, floor: a.floor, text: 'Two paths cross here, but are not connected.',
					...(!a.path.isFixed && !b.path.isFixed && { join: () => insert(insert(edits, a.path.id, at), b.path.id, at) }),
				});
			}
		}
		const apart = new Set(all.filter((s) => s.joint.isApart).map((s) => s.joint.id));
		for (const first of apart) {
			// Only once for everything that belongs together.
			const group = new Set([first]);
			for (const id of group) for (const { to } of links.get(id)!) group.add(to);
			for (const id of group) apart.delete(id);
			const { at, floor } = joints.get(first)!;
			result.push({ kind: 'apart', at, goal: at, floor, text: 'No way leads from here to the other paths, so no route uses this.' });
		}
		return result;
	}

	let obstacles: ReturnType<typeof obstaclesOf> | undefined;
	const THROUGH: Partial<Record<Misfit['kind'], string>> = { wall: 'a wall or a closed part', column: 'a column', furniture: 'furniture' };
	const roomsWith = (network: JoinedNetwork) => {
		const main = connected(network);
		return new Set(network.nodes.filter(([id]) => main.has(id)).map(([, room]) => room));
	};
	const connectedBefore = roomsWith(networkWith(NO_EDITS));

	function analyse(edits: PathEdits): Analysis {
		const problems = new Map<string, string[]>();
		const report = (id: string, text: string) => problems.set(id, [...(problems.get(id) ?? []), text]);
		const network = networkWith(edits, (text, id) => report(id, `${/point \d+/.exec(text)?.[0].replace('p', 'P') ?? 'A point'} is not in a room, but maybe on a wall. So the path has no effect there.`));
		const now = roomsWith(network);
		const roomOf = new Map(network.nodes.map(([id, room]) => [id, room]));
		obstacles ??= obstaclesOf(venue);
		for (const object of read(edits).objects) {
			if (object.state !== 'new' && object.state !== 'changed') continue;
			const edges = network.edges.filter((_, i) => String(network.origins[i]) === object.id);
			const ends = edges.flatMap(([a, b]) => [roomOf.get(a)!, roomOf.get(b)!]);
			if (!ends.length) {
				if (!problems.has(object.id)) report(object.id, 'It is too short to have an effect.');
				continue;
			}
			if (!ends.some((room) => now.has(room))) report(object.id, 'It is not connected with the other paths, so no route uses it.');
			else if (object.state === 'new' && object.kind === 'walk' && new Set(ends).size === 1 && isOpen(ends[0])) {
				report(object.id, `It stays in ${rooms.get(ends[0])?.name}. In open halls, the directions find a way on their own, so it hardly changes them.`);
			}
			for (const { kind, size } of findObstacles({ nodes: network.nodes, edges }, rooms, obstacles)) {
				report(object.id, `It goes ${size.toFixed(1)} m through ${THROUGH[kind]}.`);
			}
		}
		const lost = [...connectedBefore].filter((room) => !now.has(room) && rooms.has(room)).map((room) => rooms.get(room)!.name);
		return { paths: packNetwork(network, (id) => rooms.has(id)), problems, lost };
	}

	/**
	 * Leaves out what is on the map meanwhile or no longer works. The text comes from the browser's storage, so it can
	 * contain anything.
	 */
	function restore(text: string | null): PathEdits {
		let stored: Record<string, any>;
		try {
			stored = JSON.parse(text ?? '{}') ?? {};
		} catch {
			return NO_EDITS;
		}
		const isShape = ({ kind, level, to_level, points }: any) => WAYS.includes(kind) && levelIds.has(level) && (to_level === undefined || levelIds.has(to_level))
			&& Array.isArray(points) && points.length > 1 && points.every((at) => Array.isArray(at) && at.length > 1 && at.length < 4 && at.every(Number.isFinite));
		const inMap = new Set(others.map(({ line }) => JSON.stringify(pointsOf(line))));
		let result = NO_EDITS;
		for (const path of Array.isArray(stored.drawn) ? stored.drawn : []) {
			if (!path || !isShape(path)) continue;
			const { kind, level, to_level, points, note } = path;
			const drawn: DrawnPath = { id: isOwnPath(path.id) ? path.id : newId(), kind, level, ...(to_level && { to_level }), points: points.map(round), ...(typeof note === 'string' && { note }) };
			if (!lines.has(drawn.id) && !inMap.has(JSON.stringify(drawn.points))) result = { ...result, drawn: [...result.drawn, drawn] };
		}
		for (const [id, next] of Object.entries<any>(stored.changed ?? {})) {
			if (!next || !isEditable(id)) continue;
			const { hidden, kind, level, to_level, points, note } = next;
			const shape = { ...(kind && { kind }), ...(level && { level }), ...(to_level && { to_level }), ...(points && { points }) };
			if (!isShape({ ...shapeOfLine(published.get(id)!), ...shape })) continue;
			result = change(result, id, { ...shape, ...(hidden === true && { hidden }), ...(typeof note === 'string' && { note }) });
		}
		const current = new Set(changes(result).map((c) => JSON.stringify(c.line)));
		return { ...result, sent: (Array.isArray(stored.sent) ? stored.sent : []).filter((line) => current.has(line)) };
	}

	return {
		changes, analyse, hints, change, close, reopen, turn, move, insert, remove, separate, restore, jointNear, canMove,
		objects: (edits: PathEdits) => read(edits).objects,
		joints: (edits: PathEdits) => read(edits).joints,
		labelOf: (floor: number) => labels.get(floor) ?? '',
		roomName: (room?: number) => (room !== undefined && rooms.has(room) && !rooms.get(room)!.isUnnamed ? rooms.get(room)!.name : undefined),
	};
}
export type PathData = ReturnType<typeof createPaths>;
