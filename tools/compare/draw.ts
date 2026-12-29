/** The drawing mode of the comparison page. It saves our own shapes in scripts/edits.geojson. */
import type { Feature } from 'geojson';
import type { GeoJSONSource, Map as MapLibre, MapMouseEvent } from 'maplibre-gl';
import { checkEdits, type Edit } from '../../scripts/edits.ts';
import { element } from '../../src/ui/dom.ts';
import { project, unproject, type EditKind, type Point, type Projection } from '../../src/venue/format.ts';
import { collection } from '../../src/map/geo.ts';
import { lastDirection, snap, square } from './snap.ts';

const FILE = '/scripts/edits.geojson';
const COLOR = '#e0007f';
/** Pixels in which a corner snaps to our other shapes, or to an earlier corner to finish the drawing. */
const REACH = 9;
const NAMES: Record<EditKind, string> = { closed: 'Closed room', wall: 'Wall', door: 'Door' };
const LEAST: Record<EditKind, number> = { closed: 3, wall: 2, door: 2 };
const HINTS: Record<EditKind, string> = {
	closed: 'Click on the corners. A click on the first or the last corner finishes the room.',
	wall: 'Click on the corners. A second click on the last corner finishes the wall.',
	door: 'Click on both ends of the door, on a wall.',
};

export interface DrawingOptions {
	map: MapLibre;
	projection: Projection;
	/** c3nav's short name of the visible floor. */
	floor(): string;
	/** Everything on this floor that a corner can snap to, in metres. */
	lines(): Point[][];
	metresPerPixel(): number;
	fit(points: Point[]): void;
	/** Called after every change of the shapes. */
	changed(): void;
	/** Called when someone starts or stops to draw. */
	toggled(isActive: boolean): void;
	/** Elements of the page. */
	tools: HTMLElement;
	hint: HTMLElement;
	status: HTMLElement;
	list: HTMLElement;
}

export async function createDrawing(o: DrawingOptions) {
	const { map, projection } = o;
	const response = await fetch(FILE, { cache: 'no-store' });
	if (!response.ok) throw new Error(`${FILE} is missing.`);
	let edits = checkEdits(await response.json()).features;
	let saved = edits;
	const history: Edit[][] = [];
	let tool: EditKind | undefined;
	let corners: Point[] = [];
	/** Direction of the wall at the first corner. */
	let along: Point | undefined;

	map.addSource('drawing', { type: 'geojson', data: collection([]), maxzoom: 22 });
	map.addLayer({ id: 'drawing-line', type: 'line', source: 'drawing', paint: { 'line-color': COLOR, 'line-width': 2 } });
	map.addLayer({
		id: 'drawing-corners', type: 'circle', source: 'drawing', filter: ['==', ['geometry-type'], 'Point'],
		paint: { 'circle-radius': 4, 'circle-color': COLOR },
	});

	const toLngLat = ([x, y]: Point) => project(projection, x, y);
	const linesOf = ({ geometry: g }: Edit): Point[][] =>
		(g.type === 'Polygon' ? g.coordinates : [g.coordinates]).map((line) => line.map(([lng, lat]) => unproject(projection, lng, lat)));
	const here = () => edits.filter((e) => e.properties.level === o.floor());

	function show(pointer?: Point): void {
		const line = [...corners, ...(pointer ? [pointer] : [])].map(toLngLat);
		map.getSource<GeoJSONSource>('drawing')!.setData(collection([
			...(line.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } } as Feature] : []),
			...(pointer || corners.length ? line : []).map((coordinates): Feature => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates } })),
		]));
	}

	let saving = Promise.resolve();
	function save(): void {
		const after = edits;
		o.status.textContent = 'Saving…';
		saving = saving.then(async () => {
			const body = JSON.stringify({ before: collection(saved as Feature[]), after: collection(after as Feature[]) });
			const answer = await fetch(FILE, { method: 'PUT', body });
			if (!answer.ok) throw new Error(await answer.text());
			saved = after;
			if (edits === after) o.status.textContent = 'Saved in scripts/edits.geojson.';
		}).catch((error) => {
			o.status.textContent = `Not saved: ${error.message}`;
		});
	}
	function change(next: Edit[]): void {
		history.push(edits);
		edits = next;
		update();
		save();
	}
	function update(): void {
		o.list.replaceChildren(...here().map((edit) => {
			const points = linesOf(edit).flat();
			const length = points.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) : 0), 0);
			return element('li', '', {},
				element('button', `${NAMES[edit.properties.kind]}, ${length.toFixed(1)} m${edit.geometry.type === 'Polygon' ? ' around' : ''}`, { type: 'button', onclick: () => o.fit(points) }),
				element('button', 'Delete', { type: 'button', className: 'delete', onclick: () => change(edits.filter((e) => e !== edit)) }),
			);
		}));
		undo.disabled = !history.length;
		o.changed();
	}

	function finish(): void {
		if (!tool) return;
		if (corners.length >= LEAST[tool]) {
			const points = corners.map(toLngLat);
			const geometry: Edit['geometry'] = tool === 'closed'
				? { type: 'Polygon', coordinates: [[...points, points[0]]] }
				: { type: 'LineString', coordinates: points };
			const edit = { type: 'Feature', properties: { kind: tool, level: o.floor() }, geometry };
			change([...edits, ...checkEdits({ type: 'FeatureCollection', features: [edit] }).features]);
		}
		cancel();
	}
	function cancel(): void {
		corners = [];
		along = undefined;
		show();
	}
	function choose(next?: EditKind): void {
		if (tool !== next) {
			tool = next;
			cancel();
			map.getCanvas().style.cursor = tool ? 'crosshair' : '';
			// They would take the double clicks and the clicks with Shift.
			for (const handler of [map.doubleClickZoom, map.boxZoom]) handler[tool ? 'disable' : 'enable']();
			o.toggled(Boolean(tool));
		}
		o.hint.textContent = tool ? `${HINTS[tool]} Shift makes right angles, Backspace removes the last corner, and Escape cancels.` : '';
		for (const input of o.tools.querySelectorAll('input')) input.checked = input.dataset.value === (tool ?? 'off');
	}

	/** Where a click would set a corner. */
	function target({ lngLat, originalEvent }: MapMouseEvent) {
		const p = unproject(projection, lngLat.lng, lngLat.lat);
		const last = corners.at(-1);
		if (last && originalEvent.shiftKey) return { point: square(p, last, lastDirection(corners) ?? along) };
		return snap(p, [...o.lines(), ...here().flatMap(linesOf)], REACH * o.metresPerPixel());
	}
	map.on('mousemove', (event) => {
		if (tool) show(target(event).point);
	});
	map.on('click', (event) => {
		if (!tool) return;
		const { lng, lat } = event.lngLat;
		const p = unproject(projection, lng, lat);
		const isNear = (corner?: Point) => corner && Math.hypot(p[0] - corner[0], p[1] - corner[1]) <= REACH * o.metresPerPixel();
		if (isNear(corners.at(-1)) || (tool === 'closed' && corners.length > 2 && isNear(corners[0]))) {
			// Too early, for example by a double click on the first corner.
			if (corners.length >= LEAST[tool]) finish();
			return;
		}
		const next = target(event);
		if (!corners.length) along = 'along' in next ? next.along : undefined;
		corners.push(next.point);
		if (tool === 'door' && corners.length === 2) finish();
		else show();
	});
	window.addEventListener('keydown', (event) => {
		if (!tool || !['Enter', 'Escape', 'Backspace'].includes(event.key)) return;
		event.preventDefault();
		if (event.key === 'Enter') finish();
		else if (event.key === 'Backspace') {
			corners.pop();
			show();
		} else if (corners.length) cancel();
		else choose();
	});

	for (const [value, text] of Object.entries({ off: 'Off', ...NAMES })) {
		const input = element('input', '', { type: 'radio', name: 'tools', onchange: () => choose(value === 'off' ? undefined : value as EditKind) });
		input.dataset.value = value;
		o.tools.append(element('label', '', {}, input, new Text(` ${text}`)));
	}
	const undo = element('button', 'Undo', {
		type: 'button',
		onclick: () => {
			edits = history.pop()!;
			update();
			save();
		},
	});
	o.tools.append(undo);
	choose();

	return {
		stop: () => choose(),
		/** Unfinished drawings must not count as a difference. */
		isBusy: () => corners.length > 0,
		/** Another floor is visible now. */
		update() {
			cancel();
			update();
		},
		/** For the map, like the ones of src/map/geo.ts. */
		features: (level: number) => here().map((e): Feature => ({
			type: 'Feature', geometry: e.geometry, properties: { kind: `edit-${e.properties.kind}`, level, id: 0 },
		})),
	};
}
