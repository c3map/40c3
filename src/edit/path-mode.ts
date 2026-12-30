/** Shows the paths for the directions on the map, and lets people draw, move and close them and try routes. */
import type { Feature } from 'geojson';
import type { GeoJSONSource, Map as MapLibre, MapMouseEvent, Marker } from 'maplibre-gl';
import { collection } from '../map/geo.ts';
import { createRouter, stopAtPoint, type Router, type Stop } from '../routing/route.ts';
import { floorButtons, routeFeatures } from '../ui/directions.ts';
import { unproject, type Point, type Venue, type Way } from '../venue/format.ts';
import type { Files } from './objects.ts';
import { COLORS, drawCard, listCard, moveCard, pathCard, pointCard, tryCard } from './path-cards.ts';
import { change, changeDraft, createPaths, draftId, draftOf, NO_EDITS, turned, type Analysis, type DrawnPath, type PathEdits, type PathObject, type PathPoint } from './paths.ts';
import type { Change } from './proposal.ts';

const KEY = '40c3-paths';
/** Pixels between a tap and a point or a path that it still hits. */
const REACH = 14;
/** From this zoom level on, there is enough space for all points. The ones between floors are always there. */
const POINTS_FROM = 17.5;

type Tool =
	| { at: 'list' }
	| { at: 'path'; id: string }
	| { at: 'point' | 'move'; key: string }
	| { at: 'draw'; kind: Way; points: { at: Point; floor: number }[] }
	| { at: 'try'; stops: Stop[] };

export interface PathModeOptions {
	map: MapLibre;
	venue: Venue;
	files: Files;
	/** The visible floor. */
	level(): number;
	setLevel(level: number): void;
	/** Has to show the new content of the panel. */
	render(): void;
	say(text: string): void;
	send(): void;
	leave(): void;
}

export function createPathMode({ map, venue, files, level, setLevel, render, say, send, leave }: PathModeOptions) {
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
	const history: PathEdits[] = [];
	let tool: Tool = { at: 'list' };
	let isActive = false;
	let pointer: Point | undefined;
	let markers: Marker[] = [];

	// All of these are only calculated if somebody needs them.
	let objects: PathObject[] | undefined;
	let analysis: Analysis | undefined;
	let router: Router | undefined;
	let routerBefore: Router | undefined;
	const all = () => (objects ??= data.objects(edits));
	const result = () => (analysis ??= data.analyse(edits));
	const hasChanges = () => data.changes(edits).length > 0;

	function store(next: PathEdits): void {
		edits = next;
		objects = analysis = router = undefined;
		try {
			localStorage.setItem(KEY, JSON.stringify(edits));
		} catch {
			say('This browser does not store anything. Send the changes before you leave this page.');
		}
	}
	function apply(next: PathEdits): void {
		history.push(edits);
		store(next);
	}
	function go(next: Tool): void {
		tool = next;
		pointer = undefined;
		// They would take the second tap on the last point.
		map.doubleClickZoom[tool.at === 'draw' ? 'disable' : 'enable']();
		draw();
		render();
	}
	const home = () => go({ at: 'list' });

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
		map.addLayer({ id: 'paths-selected', type: 'line', source: 'paths', filter: isLine(['get', 'isSelected']), layout, paint: { 'line-color': '#ffc800', 'line-width': grow(9, 14), 'line-opacity': 0.8 } });
		map.addLayer({ id: 'paths-changed', type: 'line', source: 'paths', filter: isLine(['get', 'isChanged']), layout, paint: { 'line-color': ['get', 'color'], 'line-width': grow(6, 12), 'line-opacity': 0.35 } });
		map.addLayer({ id: 'paths-line', type: 'line', source: 'paths', filter: isLine(['!', ['get', 'isClosed']]), layout, paint: { 'line-color': ['get', 'color'], 'line-width': grow(1.2, 4) } });
		map.addLayer({ id: 'paths-closed', type: 'line', source: 'paths', filter: isLine(['get', 'isClosed']), paint: { 'line-color': '#808080', 'line-width': grow(1.2, 4), 'line-dasharray': [1.5, 1.5] } });
		map.addLayer({
			id: 'paths-arrows', type: 'symbol', source: 'paths', filter: isLine(['get', 'isOneWay']),
			layout: { 'icon-image': 'path-arrow', 'symbol-placement': 'line-center', 'icon-allow-overlap': true, 'icon-rotation-alignment': 'map' },
		});
		const isPoint = ['==', ['geometry-type'], 'Point'];
		map.addLayer({
			id: 'paths-points', type: 'circle', source: 'paths', minzoom: POINTS_FROM, filter: ['all', isPoint, ['!', ['has', 'to']]] as unknown as true,
			paint: { 'circle-radius': grow(2, 6), 'circle-color': ['case', ['get', 'isSelected'], '#ffc800', '#fff'], 'circle-stroke-color': '#333', 'circle-stroke-width': 1.5 },
		});
		map.addLayer({
			id: 'paths-floors', type: 'circle', source: 'paths', filter: ['all', isPoint, ['has', 'to']] as unknown as true,
			paint: { 'circle-radius': grow(4, 8), 'circle-color': ['case', ['get', 'isSelected'], '#ffc800', ['get', 'color']], 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 },
		});
		map.addLayer({
			id: 'paths-to', type: 'symbol', source: 'paths', minzoom: POINTS_FROM, filter: ['all', isPoint, ['has', 'to']] as unknown as true,
			layout: { 'text-field': ['concat', 'to ', ['get', 'to']], 'text-font': ['noto_sans_bold'], 'text-size': 12, 'text-variable-anchor': ['top', 'bottom', 'left', 'right'], 'text-radial-offset': 0.9 },
			paint: { 'text-color': '#222', 'text-halo-color': '#fff', 'text-halo-width': 1.6 },
		});
	}

	function features(): Feature[] {
		const floor = level();
		const isTrying = tool.at === 'try' && tool.stops.length > 1;
		const line = (coordinates: Point[], properties: object): Feature => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates } });
		const point = (coordinates: Point, properties: object): Feature => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates } });
		// A route is easier to see without everything else.
		const shown = all().filter((o) => o.points.some((p) => p.floor === floor) && (!isTrying || o.state));
		const points = new Map<string, Feature>();
		for (const { id, kind, points: list, state } of isTrying ? [] : shown) {
			const other = list.find((p) => p.floor !== floor);
			for (const p of list) {
				if (p.floor !== floor || state === 'closed' && points.has(p.key)) continue;
				const before = points.get(p.key)?.properties;
				if (before?.to && !other) continue;
				const isSelected = (tool.at === 'point' || tool.at === 'move') && tool.key === p.key;
				points.set(p.key, point(p.at, { id, color: COLORS[kind], isSelected, ...(other && state !== 'closed' && { to: data.labelOf(other.floor) }) }));
			}
		}
		const drawn = tool.at === 'draw' ? tool : undefined;
		const corners = [...(drawn?.points.map((p) => p.at) ?? []), ...(drawn?.points.length && pointer ? [pointer] : [])];
		return [
			...shown.map(({ id, kind, points, state }) => line(points.map((p) => p.at), {
				color: COLORS[kind], isSelected: tool.at === 'path' && tool.id === id, isClosed: state === 'closed',
				isChanged: Boolean(state && state !== 'closed'), isOneWay: kind === 'escalator' && state !== 'closed',
			})),
			...(corners.length > 1 ? [line(corners, { color: COLORS[drawn!.kind], isSelected: false, isClosed: false, isChanged: true, isOneWay: false })] : []),
			...points.values(),
			...(drawn?.points ?? []).filter((p) => p.floor === floor).map((p) => point(p.at, { isSelected: true, color: COLORS[drawn!.kind], to: '' })),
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

	/** The nearest point on this floor that a tap hits. */
	function pointAt({ point }: MapMouseEvent, isShown: (p: PathPoint, o: PathObject) => boolean): PathPoint | undefined {
		let best: { point: PathPoint; distance: number } | undefined;
		for (const object of all()) {
			for (const p of object.points) {
				if (p.floor !== level() || !isShown(p, object)) continue;
				const distance = map.project(p.at).dist(point);
				if (distance <= REACH && distance < (best?.distance ?? Infinity)) best = { point: p, distance };
			}
		}
		return best?.point;
	}
	function pathAt({ point }: MapMouseEvent): PathObject | undefined {
		let best: { object: PathObject; distance: number } | undefined;
		for (const object of all()) {
			if (!object.points.some((p) => p.floor === level())) continue;
			const corners = object.points.map((p) => map.project(p.at));
			corners.slice(1).forEach((b, i) => {
				const a = corners[i];
				const [dx, dy] = [b.x - a.x, b.y - a.y];
				const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
				const distance = Math.hypot(a.x + t * dx - point.x, a.y + t * dy - point.y);
				if (distance <= REACH && distance < (best?.distance ?? Infinity)) best = { object, distance };
			});
		}
		return best?.object;
	}
	/** Where a tap sets a point: at one that is there already, so that the paths are connected. */
	function target(event: MapMouseEvent, except?: string): Point {
		const known = pointAt(event, (p, o) => o.state !== 'closed' && p.key !== except);
		return known?.at ?? [event.lngLat.lng, event.lngLat.lat].map((v) => Math.round(v * 1e7) / 1e7) as Point;
	}

	function finish(): void {
		if (tool.at !== 'draw' || tool.points.length < 2) return;
		const { kind, points } = tool;
		const [from, to] = [points[0], points.at(-1)!].map((p) => data.labelOf(p.floor));
		const path: DrawnPath = { kind, level: from, ...(to !== from && { to_level: to }), points: points.map((p) => p.at) };
		apply({ ...edits, drawn: [...edits.drawn, path] });
		go({ at: 'path', id: draftId(edits.drawn.length - 1) });
	}

	function click(event: MapMouseEvent): void {
		switch (tool.at) {
			case 'draw': {
				const { kind, points } = tool;
				const last = points.at(-1);
				if (last && last.floor === level() && map.project(last.at).dist(event.point) <= REACH && (kind === 'walk' || kind === 'stairs')) {
					// A second tap finishes a way. Elevators have both ends at the same position, but on different floors.
					if (points.length > 1) finish();
					return;
				}
				if (kind === 'walk' && last && last.floor !== level()) return say('A walkway stays on one floor. Use stairs, an escalator or an elevator to change it.');
				tool = { ...tool, points: [...points, { at: target(event), floor: level() }] };
				if (kind !== 'walk' && tool.points.length === 2) return finish();
				return go(tool);
			}
			case 'move': {
				const { key } = tool;
				apply(data.move(edits, key, target(event, key)));
				return go({ at: 'point', key });
			}
			case 'try': {
				const { lng, lat } = event.lngLat;
				const stop = stopAtPoint(venue, level(), unproject(venue.projection, lng, lat));
				startPositions.set(stop, [lng, lat]);
				return go({ at: 'try', stops: tool.stops.length < 2 ? [...tool.stops, stop] : [stop] });
			}
			default: {
				const point = pointAt(event, (p, o) => map.getZoom() >= POINTS_FROM || (p.floor === level() && o.points.some((q) => q.floor !== p.floor)));
				if (point) return go({ at: 'point', key: point.key });
				const path = pathAt(event);
				go(path ? { at: 'path', id: path.id } : { at: 'list' });
			}
		}
	}

	function card(): Node[] {
		const { labelOf, roomName } = data;
		const names = { labelOf, roomName };
		switch (tool.at) {
			case 'list': {
				const { problems, lost } = hasChanges() ? result() : { problems: new Map<string, string[]>(), lost: [] };
				const changed = all().filter((o) => o.state && (o.state !== 'closed' || edits.changed[o.id]?.hidden));
				return listCard({
					names, changed, problems, lost, isSent: hasChanges() && !unsent().length, canUndo: history.length > 0,
					open(id) {
						const { points } = all().find((o) => o.id === id)!;
						if (!points.some((p) => p.floor === level())) setLevel(points[0].floor);
						go({ at: 'path', id });
						map.easeTo({ center: points[0].at, zoom: Math.max(map.getZoom(), 19) });
					},
					draw: (kind) => go({ at: 'draw', kind, points: [] }), try: () => go({ at: 'try', stops: [] }),
					undo() {
						store(history.pop()!);
						home();
					},
					send, close: leave,
				});
			}
			case 'path': {
				const { id } = tool;
				const path = all().find((o) => o.id === id);
				if (!path) return [];
				const problems = path.state ? result().problems.get(id) ?? [] : [];
				const index = draftOf(id);
				const update = (next: PathEdits) => {
					apply(next);
					go({ at: 'path', id });
				};
				if (index !== undefined) {
					const draft = edits.drawn[index];
					return pathCard({
						names, path, problems, close: home,
						setKind: (kind) => update(changeDraft(edits, index, { ...draft, kind })),
						setNote: (note) => store(changeDraft(edits, index, { ...edits.drawn[index], note })),
						turn: path.kind === 'escalator' ? () => update(changeDraft(edits, index, turned(draft))) : undefined,
						remove() {
							apply(changeDraft(edits, index));
							home();
						},
					});
				}
				const own = edits.changed[id] ?? {};
				// Closed in map/ already, or a path that somebody has added there.
				const isFixed = !/^\d+-\d+$/.test(id) || (path.state === 'closed' && !own.hidden);
				const original = data.objects(NO_EDITS).find((o) => o.id === id)!.kind;
				return pathCard({
					names, path, problems, close: home,
					setKind: (kind) => update(change(edits, id, { ...own, kind: kind === original ? undefined : kind })),
					setNote: (note) => store(edits.changed[id] ? change(edits, id, { ...edits.changed[id], note }) : edits),
					toggle: isFixed ? undefined : () => update(change(edits, id, { ...own, hidden: own.hidden ? undefined : true })),
					turn: isFixed || path.kind !== 'escalator' ? undefined : () => {
						apply(data.turn(edits, id));
						go({ at: 'path', id: draftId(edits.drawn.length - 1) });
					},
				});
			}
			case 'point': {
				const { key } = tool;
				const paths = data.pathsAt(edits, key);
				const point = paths.flatMap((o) => o.points).find((p) => p.key === key);
				if (!point) return [];
				return pointCard({
					names, paths, room: point.room, floor: point.floor, close: home, open: (id) => go({ at: 'path', id }),
					move: data.canMove(key, paths) ? () => go({ at: 'move', key }) : undefined,
					reset: edits.moved[key] ? () => {
						const { [key]: _, ...moved } = edits.moved;
						// First everything back to the old position, then without this change.
						const before = data.objects({ ...edits, moved }).flatMap((o) => o.points).find((p) => p.key === key)!;
						const back = data.move(edits, key, before.at);
						apply({ ...back, moved });
						go({ at: 'point', key });
					} : undefined,
				});
			}
			case 'move': {
				const { key } = tool;
				return moveCard(() => go({ at: 'point', key }));
			}
			case 'draw': {
				const { kind, points } = tool;
				return drawCard({ kind, count: points.length, finish, cancel: home, back: () => go({ at: 'draw', kind, points: points.slice(0, -1) }) });
			}
			case 'try': {
				const { route, before } = attempt();
				return tryCard({ count: tool.stops.length, route, before, hasChanges: hasChanges(), restart: () => go({ at: 'try', stops: [] }), close: home });
			}
		}
	}

	const unsent = (): Change[] => data.changes(edits).filter((c) => !edits.sent.includes(JSON.stringify(c.line)));

	map.on('mousemove', (event) => {
		if (!isActive || tool.at !== 'draw' || !tool.points.length) return;
		pointer = target(event);
		draw();
	});

	return {
		card, click, draw, unsent,
		/** How many paths are different from the ones in map/. */
		count: () => data.changes(edits).length,
		isTapping: () => tool.at === 'draw' || tool.at === 'move' || tool.at === 'try',
		start(): void {
			prepare();
			isActive = true;
			tool = { at: 'list' };
			draw();
		},
		stop(): void {
			isActive = false;
			tool = { at: 'list' };
			map.doubleClickZoom.enable();
			draw();
		},
		/** The changes are in an issue on GitHub. */
		markSent(changes: Change[]): void {
			store({ ...edits, sent: [...edits.sent, ...changes.map((c) => JSON.stringify(c.line))] });
		},
		/** The changes are in the files. */
		clear: () => store(NO_EDITS),
		key(name: string): void {
			if (name === 'Enter') finish();
			else if (name === 'Escape' && tool.at !== 'list') go(tool.at === 'move' ? { at: 'point', key: tool.key } : { at: 'list' });
		},
	};
}
