/** Shows the paths for the directions on the map, and lets people draw, move, join and remove them and try routes. */
import type { Feature } from 'geojson';
import type { GeoJSONSource, Map as MapLibre, MapMouseEvent, MapTouchEvent, Marker, Point as Pixel } from 'maplibre-gl';
import { collection } from '../map/geo.ts';
import { createRouter, stopAtPoint, type Router, type Stop } from '../routing/route.ts';
import { floorButtons, routeFeatures } from '../ui/directions.ts';
import { unproject, type Point, type Venue, type Way } from '../venue/format.ts';
import type { Files } from './objects.ts';
import { COLORS, drawCard, hintCard, listCard, pathCard, pointCard, removeCard, separateCard, tryCard } from './path-cards.ts';
import { createPaths, newId, NO_EDITS, type Analysis, type DrawnPath, type Hint, type Joint, type PathEdits, type PathObject, type Position } from './paths.ts';
import type { Change } from './proposal.ts';
import { createToolbar, type Tool as ToolButton } from './toolbar.ts';

const KEY = '40c3-paths';
/** Pixels between a tap and a point or a path that it still hits. */
const REACH = 14;
/** Pixels until a press becomes a movement. */
const TREMBLE = 4;
/** From this zoom level on, there is enough space for all points. The ones between floors are always there. */
const POINTS_FROM = 17.5;
const JOINED = '#16a34a';

const TOOLS: ToolButton[][] = [[
	{ id: 'select', name: 'Select', key: 'V', icon: 'M5 3l14 8-6 2-3 6z' },
	{ id: 'draw', name: 'Draw', key: 'D', icon: 'M4 20l1-5L16 4l4 4L9 19zM13 7l4 4' },
	{ id: 'remove', name: 'Remove', key: 'X', icon: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5' },
	{ id: 'try', name: 'Try a route', key: 'R', icon: 'M6 19a2 2 0 1 0 .01 0M18 5a2 2 0 1 0 .01 0M8 21h8a3.5 3.5 0 0 0 0-7H8a3.5 3.5 0 0 1 0-7h7' },
], [
	{ id: 'undo', name: 'Undo', key: 'Ctrl+Z', icon: 'M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10h-4' },
	{ id: 'redo', name: 'Redo', key: 'Ctrl+Shift+Z', icon: 'M16 5l4 4-4 4M20 9H10a5 5 0 0 0 0 10h4' },
]];

/** Where a point goes. */
interface Target {
	at: Position;
	/** It joins something that is there. */
	isJoined?: true;
	/** The path in whose middle it is. */
	on?: string;
}
type Tool =
	| { at: 'list' }
	| { at: 'path'; id: string }
	| { at: 'point' | 'separate'; id: string }
	| { at: 'hint'; hint: Hint }
	| { at: 'draw'; kind: Way; points: (Target & { floor: number })[] }
	| { at: 'remove' }
	| { at: 'try'; stops: Stop[] };

export interface PathModeOptions {
	map: MapLibre;
	venue: Venue;
	files: Files;
	/** For the buttons of the tools. */
	bar: HTMLElement;
	/** The visible floor. */
	level(): number;
	setLevel(level: number): void;
	/** Has to show the new content of the panel. */
	render(): void;
	/** Moves the map if the panel covers a position. */
	reveal(position: Point): void;
	say(text: string): void;
	send(): void;
	leave(): void;
}

export function createPathMode({ map, venue, files, bar, level, setLevel, render, reveal, say, send, leave }: PathModeOptions) {
	const data = createPaths(files, venue);
	const floors = venue.levels.filter((l) => !l.parent);
	const read = () => {
		try {
			return localStorage.getItem(KEY);
		} catch {
			return null;
		}
	};
	let edits = data.restore(read());
	let past: PathEdits[] = [];
	let future: PathEdits[] = [];
	let tool: Tool = { at: 'list' };
	let isActive = false;
	/** Where the next point would go. */
	let target: Target | undefined;
	let markers: Marker[] = [];

	/** A point that somebody moves at the moment. */
	interface Drag {
		/** Before the movement, but with a new point in the middle of a path. */
		base: PathEdits;
		joint: Joint;
		from: Pixel;
		preview?: PathEdits;
		isTouch: boolean;
	}
	let drag: Drag | undefined;
	const shown = () => drag?.preview ?? edits;

	// All of these are only calculated if somebody needs them.
	let analysis: Analysis | undefined;
	let hints: Hint[] | undefined;
	let router: Router | undefined;
	let routerBefore: Router | undefined;
	const all = () => data.objects(shown());
	const joints = () => data.joints(shown());
	const result = () => (analysis ??= data.analyse(edits));
	const allHints = () => (hints ??= data.hints(edits));
	const hasChanges = () => data.changes(edits).length > 0;

	const toolbar = createToolbar(bar, TOOLS, (id) => use(id));
	function use(id: string): void {
		if (id === 'undo') undo();
		else if (id === 'redo') redo();
		else if (id === 'draw') go({ at: 'draw', kind: 'walk', points: [] });
		else if (id === 'remove') go({ at: 'remove' });
		else if (id === 'try') go({ at: 'try', stops: [] });
		else go({ at: 'list' });
	}
	const isSelecting = () => !['draw', 'remove', 'try'].includes(tool.at);
	const updateToolbar = () => toolbar.update({
		active: isSelecting() ? 'select' : tool.at,
		disabled: [...(past.length || (tool.at === 'draw' && tool.points.length) ? [] : ['undo']), ...(future.length ? [] : ['redo'])],
	});

	function store(next: PathEdits): void {
		edits = next;
		analysis = hints = router = undefined;
		try {
			localStorage.setItem(KEY, JSON.stringify(edits));
		} catch {
			say('This browser does not store anything. Send the changes before you leave this page.');
		}
	}
	function apply(next: PathEdits): void {
		past.push(edits);
		future = [];
		store(next);
	}
	function undo(): void {
		// While drawing, first the points of the new path.
		if (tool.at === 'draw' && tool.points.length) return go({ ...tool, points: tool.points.slice(0, -1) });
		const before = past.pop();
		if (!before) return;
		future.push(edits);
		store(before);
		home();
	}
	function redo(): void {
		const next = future.pop();
		if (!next) return;
		past.push(edits);
		store(next);
		home();
	}
	function go(next: Tool): void {
		tool = next;
		target = undefined;
		// They would take the second tap on the last point.
		map.doubleClickZoom[tool.at === 'draw' ? 'disable' : 'enable']();
		updateToolbar();
		draw();
		render();
	}
	const home = () => go({ at: 'list' });
	/** Selects the point at a position, because after a change it has another id. */
	function goToPoint({ at, floor }: Pick<Joint, 'at' | 'floor'>): void {
		const joint = data.jointNear(edits, at, floor);
		go(joint ? { at: 'point', id: joint.id } : { at: 'list' });
	}
	/** Applies a change, or says why it is not possible. */
	function attemptChange(next: PathEdits | string): next is PathEdits {
		if (typeof next === 'string') say(next);
		else apply(next);
		return typeof next !== 'string';
	}

	function prepare(): void {
		if (map.getSource('paths')) return;
		// An arrow to the right, because MapLibre turns symbols along the line.
		const size = 24;
		const context = Object.assign(document.createElement('canvas'), { width: size, height: size }).getContext('2d')!;
		context.fillStyle = COLORS.escalator;
		context.strokeStyle = '#fff';
		context.lineWidth = 2;
		context.fill(new Path2D('M6 3 21 12 6 21z'));
		context.stroke(new Path2D('M6 3 21 12 6 21z'));
		map.addImage('path-arrow', context.getImageData(0, 0, size, size), { pixelRatio: 2 });
		map.addSource('paths', { type: 'geojson', data: collection([]), maxzoom: 22 });
		const grow = (at15: number, at20: number) => ['interpolate', ['linear'], ['zoom'], 15, at15, 20, at20] as unknown as number;
		const layout = { 'line-cap': 'round', 'line-join': 'round' } as const;
		const isLine = (...more: unknown[]) => ['all', ['==', ['geometry-type'], 'LineString'], ...more] as unknown as true;
		const is = (kind: string, ...more: unknown[]) => ['all', ['==', ['get', 'kind'], kind], ...more] as unknown as true;
		const source = 'paths';
		map.addLayer({ id: 'paths-selected', type: 'line', source, filter: isLine(['get', 'isSelected']), layout, paint: { 'line-color': '#ffc800', 'line-width': grow(9, 14), 'line-opacity': 0.8 } });
		map.addLayer({ id: 'paths-changed', type: 'line', source, filter: isLine(['get', 'isChanged']), layout, paint: { 'line-color': ['get', 'color'], 'line-width': grow(6, 12), 'line-opacity': 0.35 } });
		map.addLayer({ id: 'paths-line', type: 'line', source, filter: isLine(['!', ['get', 'isClosed']]), layout, paint: { 'line-color': ['get', 'color'], 'line-width': grow(1.2, 4) } });
		map.addLayer({ id: 'paths-closed', type: 'line', source, filter: isLine(['get', 'isClosed']), paint: { 'line-color': '#808080', 'line-width': grow(1.2, 4), 'line-dasharray': [1.5, 1.5] } });
		map.addLayer({
			id: 'paths-arrows', type: 'symbol', source, filter: isLine(['get', 'isOneWay']),
			layout: { 'icon-image': 'path-arrow', 'symbol-placement': 'line-center', 'icon-allow-overlap': true, 'icon-rotation-alignment': 'map' },
		});
		map.addLayer({
			id: 'paths-hints', type: 'circle', source, filter: is('hint'),
			paint: { 'circle-radius': grow(6, 15), 'circle-color': ['get', 'color'], 'circle-opacity': 0.15, 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 3 },
		});
		// Hollow at a loose end, and filled where paths are joined.
		map.addLayer({
			id: 'paths-points', type: 'circle', source, minzoom: POINTS_FROM, filter: is('point', ['!', ['has', 'to']]),
			paint: {
				'circle-radius': grow(2, 6), 'circle-color': ['case', ['get', 'isSelected'], '#ffc800', ['get', 'isLoose'], '#fff', '#333'],
				'circle-stroke-color': ['case', ['get', 'isLoose'], '#333', '#fff'], 'circle-stroke-width': ['case', ['get', 'isLoose'], 2, 1.5],
			},
		});
		map.addLayer({
			id: 'paths-floors', type: 'circle', source, filter: is('point', ['has', 'to']),
			paint: { 'circle-radius': grow(4, 8), 'circle-color': ['case', ['get', 'isSelected'], '#ffc800', ['get', 'color']], 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 },
		});
		map.addLayer({
			id: 'paths-to', type: 'symbol', source, minzoom: POINTS_FROM, filter: is('point', ['has', 'to']),
			layout: { 'text-field': ['get', 'to'], 'text-font': ['noto_sans_bold'], 'text-size': 12, 'text-variable-anchor': ['top', 'bottom', 'left', 'right'], 'text-radial-offset': 0.9 },
			paint: { 'text-color': '#222', 'text-halo-color': '#fff', 'text-halo-width': 1.6 },
		});
		map.addLayer({
			id: 'paths-middles', type: 'circle', source, filter: is('middle'),
			paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': '#b38600', 'circle-stroke-width': 2 },
		});
		map.addLayer({
			id: 'paths-target', type: 'circle', source, filter: is('target'),
			paint: { 'circle-radius': 13, 'circle-color': JOINED, 'circle-opacity': 0.2, 'circle-stroke-color': JOINED, 'circle-stroke-width': 3.5 },
		});
	}

	const flat = ([lng, lat]: Position): Point => [lng, lat];
	/** The middles of the selected path, where one can add a point. */
	function middles(): { id: string; at: Point }[] {
		const path = tool.at === 'path' && !drag ? all().find((o) => o.id === (tool as { id: string }).id) : undefined;
		if (!path || path.isFixed || path.state === 'closed') return [];
		return path.points.slice(1).flatMap((b, i) => {
			const a = path.points[i];
			// Too small for a third point in between.
			if (a.floor !== level() || b.floor !== level() || map.project(flat(a.at)).dist(map.project(flat(b.at))) < 40) return [];
			return [{ id: path.id, at: [(a.at[0] + b.at[0]) / 2, (a.at[1] + b.at[1]) / 2] }];
		});
	}

	function features(): Feature[] {
		const floor = level();
		const isTrying = tool.at === 'try' && tool.stops.length > 1;
		const line = (coordinates: Position[], properties: object): Feature => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates: coordinates.map(flat) } });
		const point = (kind: string, coordinates: Position, properties: object = {}): Feature => ({ type: 'Feature', properties: { kind, ...properties }, geometry: { type: 'Point', coordinates: flat(coordinates) } });
		// A route is easier to see without everything else.
		const visible = all().filter((o) => o.points.some((p) => p.floor === floor) && (!isTrying || o.state));
		const here = isTrying ? [] : [...joints().values()].filter((j) => j.floor === floor);
		const selected = drag?.preview ? data.jointNear(shown(), target!.at, floor) : tool.at === 'point' || tool.at === 'separate' ? joints().get(tool.id) : undefined;
		const lit = new Set(tool.at === 'path' && !drag ? [tool.id] : selected?.ends.map((e) => e.path.id));
		const drawn = tool.at === 'draw' ? tool : undefined;
		const corners = [...(drawn?.points ?? []), ...(drawn?.points.length && target ? [target] : [])].map((p) => p.at);
		return [
			...visible.map(({ id, kind, points, state }) => line(points.map((p) => p.at), {
				color: COLORS[kind], isSelected: lit.has(id), isClosed: state === 'closed',
				isChanged: Boolean(state && state !== 'closed'), isOneWay: kind === 'escalator' && state !== 'closed',
			})),
			...(corners.length > 1 ? [line(corners, { color: COLORS[drawn!.kind], isSelected: false, isClosed: false, isChanged: true, isOneWay: false })] : []),
			...(isTrying || drag ? [] : allHints().filter((h) => h.floor === floor).map((h) => point('hint', h.at, { color: h.kind === 'apart' ? '#e5261f' : '#f59e0b' }))),
			...here.map(({ id, at, arms, to, isApart, ends }) => point('point', at, {
				isSelected: id === selected?.id, isLoose: arms < 2, color: isApart ? '#e5261f' : COLORS[ends[0].path.kind],
				...(to.length && { to: `to ${to.map(data.labelOf).join(', ')}` }),
			})),
			...middles().map((m) => point('middle', m.at)),
			...(drawn?.points ?? []).filter((p) => p.floor === floor).map((p) => point('point', p.at, { isSelected: true, isLoose: false })),
			// On touch screens, there is no pointer that shows this before the tap.
			...[...(drawn?.points.filter((p) => p.floor === floor) ?? []), ...(target ? [target] : [])].filter((t) => t.isJoined).map((t) => point('target', t.at)),
		];
	}

	/** The route that somebody tries, with and without the changes. */
	function attempt() {
		if (tool.at !== 'try' || tool.stops.length < 2) return {};
		const [from, to] = tool.stops;
		router ??= createRouter({ ...venue, paths: result().paths });
		routerBefore ??= createRouter({ ...venue, paths: data.analyse(NO_EDITS).paths });
		return { route: router(from, to), before: hasChanges() ? routerBefore(from, to) : undefined };
	}

	function draw(): void {
		for (const marker of markers) marker.remove();
		markers = [];
		if (!map.getSource('paths')) return;
		map.getSource<GeoJSONSource>('paths')!.setData(collection(isActive ? features() : []));
		const { route } = isActive ? attempt() : {};
		const [start] = tool.at === 'try' ? tool.stops : [];
		map.getSource<GeoJSONSource>('route')!.setData(collection(
			!isActive ? [] : route ? routeFeatures(route, level(), venue.projection)
				: start ? [{ type: 'Feature', properties: { kind: 'start', here: start.level === level() }, geometry: { type: 'Point', coordinates: positionOf(start) } }] : [],
		));
		if (route) markers = floorButtons(map, route, level(), floors, venue.projection, setLevel);
	}
	const startPositions = new WeakMap<Stop, Point>();
	const positionOf = (stop: Stop) => startPositions.get(stop)!;

	type Tap = Pick<MapMouseEvent, 'point' | 'lngLat'>;
	function nearest<T>(list: Iterable<T>, distanceOf: (item: T) => number, reach = REACH): T | undefined {
		let best: { item: T; distance: number } | undefined;
		for (const item of list) {
			const distance = distanceOf(item);
			if (distance <= reach && distance < (best?.distance ?? Infinity)) best = { item, distance };
		}
		return best?.item;
	}
	/** The nearest point on this floor that a tap hits. */
	const pointAt = ({ point }: Tap, from: Iterable<Joint> = data.joints(edits).values()) =>
		nearest([...from].filter((j) => j.floor === level() && (j.to.length || map.getZoom() >= POINTS_FROM)), (j) => map.project(flat(j.at)).dist(point));
	/** The nearest path on this floor, and where on it. */
	function pathAt({ point }: Tap, edits_: PathEdits, reach = REACH, isPossible: (path: PathObject) => boolean = () => true): { path: PathObject; at: Point } | undefined {
		const spots = data.objects(edits_).filter((o) => o.points.some((p) => p.floor === level()) && isPossible(o)).flatMap((path) => {
			const corners = path.points.map((p) => map.project(flat(p.at)));
			return corners.slice(1).map((b, i) => {
				const a = corners[i];
				const [dx, dy] = [b.x - a.x, b.y - a.y];
				const share = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
				const [p, q] = [path.points[i].at, path.points[i + 1].at];
				return { path, at: [p[0] + share * (q[0] - p[0]), p[1] + share * (q[1] - p[1])] as Point, distance: Math.hypot(a.x + share * dx - point.x, a.y + share * dy - point.y) };
			});
		});
		return nearest(spots, (s) => s.distance, reach);
	}
	/** Where a point goes: to one that is there already or on a path, so that both are connected. */
	function targetOf(event: Tap, base: PathEdits, moving?: Joint): Target {
		const known = pointAt(event, [...data.joints(base).values()].filter((j) => j.id !== moving?.id));
		if (known) return { at: known.at, isJoined: true };
		const isOwn = (path: PathObject) => moving?.ends.some((e) => e.path.id === path.id);
		const on = pathAt(event, base, 9, (path) => path.kind === 'walk' && path.state !== 'closed' && !path.isFixed && !isOwn(path));
		if (on) return { at: on.at.map((v) => Math.round(v * 1e7) / 1e7) as Point, isJoined: true, on: on.path.id };
		return { at: [event.lngLat.lng, event.lngLat.lat].map((v) => Math.round(v * 1e7) / 1e7) as Point };
	}

	function finish(): void {
		if (tool.at !== 'draw' || tool.points.length < 2) return;
		const { kind, points } = tool;
		const [level, end] = [points[0], points.at(-1)!].map((p) => data.labelOf(p.floor));
		const path: DrawnPath = { id: newId(), kind, level, ...(end !== level && { to_level: end }), points: points.map((p) => p.at) };
		// Paths that are met in the middle get a point there.
		apply(points.reduce((result, { on, at }) => (on ? data.insert(result, on, at) : result), { ...edits, drawn: [...edits.drawn, path] }));
		go({ at: 'path', id: path.id });
	}
	/** Joins what a hint is about, and shows the point. */
	function join(hint: Hint): void {
		const joined = hint.join!();
		apply(joined);
		goToPoint({ at: hint.goal, floor: hint.floor });
	}
	function toggle(path: PathObject): void {
		apply(path.state === 'closed' ? data.reopen(edits, path.id) : data.close(edits, path.id));
		go(path.state === 'new' ? { at: 'list' } : { at: 'path', id: path.id });
	}

	function click(event: MapMouseEvent): void {
		switch (tool.at) {
			case 'draw': {
				const { kind, points } = tool;
				const last = points.at(-1);
				if (last && last.floor === level() && map.project(flat(last.at)).dist(event.point) <= REACH && (kind === 'walk' || kind === 'stairs')) {
					// A second tap finishes a way. Elevators have both ends at the same position, but on different floors.
					if (points.length > 1) finish();
					return;
				}
				if (kind === 'walk' && last && last.floor !== level()) return say('A walkway stays on one floor. Use stairs, an escalator or an elevator to change it.');
				tool = { ...tool, points: [...points, { ...targetOf(event, edits), floor: level() }] };
				if (kind !== 'walk' && tool.points.length === 2) return finish();
				return go(tool);
			}
			case 'remove': {
				const joint = pointAt(event);
				if (joint) {
					if (attemptChange(data.remove(edits, joint))) go(tool);
					return;
				}
				const path = pathAt(event, edits, REACH, (o) => o.state !== 'closed')?.path;
				if (path && attemptChange(path.isFixed ? 'This path can only be changed in its file.' : data.close(edits, path.id))) go(tool);
				return;
			}
			case 'try': {
				const { lng, lat } = event.lngLat;
				const stop = stopAtPoint(venue, level(), unproject(venue.projection, lng, lat));
				startPositions.set(stop, [lng, lat]);
				return go({ at: 'try', stops: tool.stops.length < 2 ? [...tool.stops, stop] : [stop] });
			}
			default: {
				const joint = pointAt(event);
				if (joint) {
					go({ at: 'point', id: joint.id });
					return reveal(flat(joint.at));
				}
				const hint = nearest(allHints().filter((h) => h.floor === level()), (h) => map.project(flat(h.at)).dist(event.point), REACH + 4);
				if (hint) return go({ at: 'hint', hint });
				const path = pathAt(event, edits)?.path;
				go(path ? { at: 'path', id: path.id } : { at: 'list' });
			}
		}
	}

	/**
	 * A press on a point moves it. On touch screens, only what is selected can be moved, because otherwise one would move
	 * points instead of the map.
	 */
	function press(event: MapMouseEvent | MapTouchEvent, isTouch: boolean): void {
		if (!isActive || !isSelecting() || drag) return;
		const middle = nearest(middles(), (m) => map.project(m.at).dist(event.point));
		let base = edits;
		let joint = pointAt(event);
		const isSelected = joint && (tool.at === 'point' ? tool.id === joint.id : tool.at === 'path' && joint.ends.some((e) => e.path.id === (tool as { id: string }).id));
		if (middle && !isSelected) {
			base = data.insert(edits, middle.id, middle.at);
			joint = data.jointNear(base, middle.at, level());
		} else if (isTouch && !isSelected) return;
		if (!joint) return;
		if (!data.canMove(joint)) return;
		// So that the map stays where it is.
		event.preventDefault();
		drag = { base, joint, from: event.point, isTouch };
	}
	let frame = 0;
	function pull(event: MapMouseEvent | MapTouchEvent): void {
		if (!drag || (!drag.preview && event.point.dist(drag.from) < TREMBLE)) return;
		target = targetOf(event, drag.base, drag.joint);
		drag.preview = data.move(drag.base, drag.joint, target.at);
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(draw);
	}
	function release(isCancelled = false): void {
		if (!drag) return;
		const { preview, joint } = drag;
		drag = undefined;
		cancelAnimationFrame(frame);
		if (!preview || !target || isCancelled) {
			target = undefined;
			return draw();
		}
		const { at, on } = target;
		apply(on ? data.insert(preview, on, at) : preview);
		goToPoint({ at, floor: joint.floor });
	}
	map.on('mousedown', (event) => {
		if (!event.originalEvent.button) press(event, false);
	});
	map.on('touchstart', (event) => {
		if (event.points.length > 1) release(true);
		else press(event, true);
	});
	map.on('touchmove', pull);
	map.on('mousemove', (event) => {
		if (!isActive) return;
		if (drag) return pull(event);
		if (tool.at === 'draw') {
			target = targetOf(event, edits);
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(draw);
		}
		const joint = tool.at === 'draw' || tool.at === 'try' ? undefined : pointAt(event);
		const isMovable = isSelecting() && ((joint && data.canMove(joint)) || nearest(middles(), (m) => map.project(m.at).dist(event.point)));
		map.getCanvas().style.cursor = isMovable ? 'move' : joint || (tool.at !== 'draw' && tool.at !== 'try' && pathAt(event, edits)) ? 'pointer' : '';
	});
	// The pointer can leave the map in between.
	window.addEventListener('mouseup', () => release());
	window.addEventListener('touchend', () => release());
	window.addEventListener('touchcancel', () => release(true));

	function card(): Node[] {
		const { labelOf, roomName } = data;
		const names = { labelOf, roomName };
		const open = (id: string) => go({ at: 'path', id });
		/** Moves the map to something that is selected in the panel. */
		const show = (at: Position, floor: number) => {
			setLevel(floor);
			map.easeTo({ center: flat(at), zoom: Math.max(map.getZoom(), 19) });
		};
		switch (tool.at) {
			case 'list': {
				const { problems, lost } = hasChanges() ? result() : { problems: new Map<string, string[]>(), lost: [] };
				const changed = all().filter((o) => o.state && (o.state !== 'closed' || edits.changed[o.id]));
				return listCard({
					names, changed, problems, lost, hints: allHints(), isSent: hasChanges() && !unsent().length, send, close: leave,
					open(id) {
						const { points } = all().find((o) => o.id === id)!;
						const { at, floor } = points.find((p) => p.floor === level()) ?? points[0];
						open(id);
						show(at, floor);
					},
					show(hint) {
						go({ at: 'hint', hint });
						show(hint.at, hint.floor);
					},
				});
			}
			case 'path': {
				const { id } = tool;
				const path = all().find((o) => o.id === id);
				if (!path) return [];
				const update = (next: PathEdits) => {
					apply(next);
					open(id);
				};
				return pathCard({
					names, path, problems: path.state ? result().problems.get(id) ?? [] : [], close: home,
					setKind: (kind) => update(data.change(edits, id, { kind })),
					// Without a step for every letter.
					setNote: (note) => store(data.change(edits, id, { note })),
					toggle: () => toggle(path), turn: () => update(data.turn(edits, id)),
				});
			}
			case 'point': {
				const joint = joints().get(tool.id);
				if (!joint) return [];
				return pointCard({
					names, joint, paths: [...new Set(joint.ends.map((e) => e.path))], canMove: data.canMove(joint), close: home, open,
					hints: allHints().filter((h) => h.floor === joint.floor && String(h.at) === String(joint.at)), join,
					remove() {
						if (attemptChange(data.remove(edits, joint))) home();
					},
					separate: () => go({ at: 'separate', id: joint.id }),
				});
			}
			case 'separate': {
				const joint = joints().get(tool.id);
				if (!joint) return [];
				const back = () => go({ at: 'point', id: joint.id });
				return separateCard(names, [...new Set(joint.ends.map((e) => e.path))], (id) => {
					if (attemptChange(data.separate(edits, joint, id))) open(id);
				}, back);
			}
			case 'hint': {
				const { hint } = tool;
				return hintCard(hint, () => join(hint), home);
			}
			case 'draw': {
				const { kind, points } = tool;
				return drawCard({ kind, count: points.length, setKind: (kind) => go({ at: 'draw', kind, points: [] }), finish, cancel: home });
			}
			case 'remove':
				return removeCard(home);
			case 'try': {
				const { route, before } = attempt();
				return tryCard({ count: tool.stops.length, route, before, hasChanges: hasChanges(), restart: () => go({ at: 'try', stops: [] }), close: home });
			}
		}
	}

	const unsent = (): Change[] => data.changes(edits).filter((c) => !edits.sent.includes(JSON.stringify(c.line)));

	return {
		card, click, draw, unsent,
		/** How many paths are different from the ones in map/. */
		count: () => data.changes(edits).length,
		isTapping: () => tool.at === 'draw' || tool.at === 'try',
		start(): void {
			prepare();
			isActive = true;
			tool = { at: 'list' };
			toolbar.show(true);
			updateToolbar();
			draw();
		},
		stop(): void {
			isActive = false;
			tool = { at: 'list' };
			target = drag = undefined;
			toolbar.show(false);
			map.doubleClickZoom.enable();
			draw();
		},
		/** The changes are in an issue on GitHub. */
		markSent(changes: Change[]): void {
			store({ ...edits, sent: [...edits.sent, ...changes.map((c) => JSON.stringify(c.line))] });
		},
		/** The changes are in the files. */
		clear: () => {
			past = [];
			future = [];
			store(NO_EDITS);
		},
		key(event: KeyboardEvent): void {
			const key = event.key.toLowerCase();
			if (event.ctrlKey || event.metaKey) {
				if (key !== 'z' && key !== 'y') return;
				event.preventDefault();
				return key === 'y' || event.shiftKey ? redo() : undo();
			}
			if (event.altKey) return;
			const [id] = TOOLS[0].filter((t) => t.key.toLowerCase() === key).map((t) => t.id);
			if (id) use(id);
			else if (key === 'enter') finish();
			else if (key === 'escape') {
				if (drag) release(true);
				else if (tool.at !== 'list') go(tool.at === 'separate' ? { at: 'point', id: tool.id } : { at: 'list' });
			} else if (key === 'delete' || key === 'backspace') {
				const { id } = tool as { id?: string };
				const joint = tool.at === 'point' ? joints().get(id!) : undefined;
				const path = tool.at === 'path' ? all().find((o) => o.id === id) : undefined;
				if (joint && attemptChange(data.remove(edits, joint))) home();
				else if (path && !path.isFixed && path.state !== 'closed') toggle(path);
			}
		},
	};
}
