/** The page for looking at the data in map/ and adding places, at /edit/. It has its own code, so that the map stays small. */
import { LngLat, Map as MapLibre, setWorkerUrl, type GeoJSONSource, type MapMouseEvent } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import '../style.css';
import './edit.css';
import type { Group } from '../../scripts/c3nav.ts';
import { checkAddition, FARTHEST, type OwnCategory } from '../../scripts/edits.ts';
import { parseLines } from '../../scripts/lines.ts';
import { keepNear, minZoom, paddingFor, viewOf } from '../map/camera.ts';
import { closeCredits } from '../map/credits.ts';
import { belowFeatures, collection, iconId, labelFeatures, shapeFeatures } from '../map/geo.ts';
import { drawImages, repaint } from '../map/paint.ts';
import { buildStyle, loadBasemapSources } from '../map/style.ts';
import { applyToPage, resolveMode, savedChoice } from '../map/themes.ts';
import { drawLevels } from '../ui/levels.ts';
import { createPicker } from '../ui/picker.ts';
import { drawResults } from '../ui/results.ts';
import { createSearch } from '../ui/search.ts';
import { decodePath, project, unproject, type Location, type Point, type Venue } from '../venue/format.ts';
import { mainLevel } from '../venue/places.ts';
import { categoryCard, draftCard, objectCard, positionCard, sendCard, startCard } from './cards.ts';
import { changeOf, loadDrafts, previewOf, storeDrafts, type Draft } from './drafts.ts';
import { geometryOf, objectsAt, readCategories, readObjects, type Files, type MapObject } from './objects.ts';
import { createPathMode } from './path-mode.ts';
import { additionsOf, issueFor, type Change } from './proposal.ts';

setWorkerUrl(workerUrl);

const MAX_ZOOM = 23;
/** Pixels between a tap and something that it still hits. */
const REACH = 11;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const card = $('card');
const query = $<HTMLInputElement>('query');
const message = $('message');

let hideMessage = 0;
function say(text: string, isShort = true): void {
	clearTimeout(hideMessage);
	message.textContent = text;
	message.hidden = !text;
	if (text && isShort) hideMessage = window.setTimeout(say, 4000, '');
}

async function load<T>(path: string): Promise<T> {
	const response = await fetch(new URL(path, document.baseURI), { cache: 'no-cache', signal: AbortSignal.timeout(30_000) });
	if (!response.ok) throw new Error(`${path} could not be loaded (HTTP ${response.status}).`);
	return response.json();
}

/** What the panel shows. */
type View =
	| { at: 'start' }
	| { at: 'object'; objects: MapObject[]; index: number }
	| { at: 'category' }
	/** The next tap on the map sets the position of a new place, or moves an existing one. */
	| { at: 'position'; category: OwnCategory; draft?: Draft }
	| { at: 'draft'; draft: Draft }
	| { at: 'paths' }
	| { at: 'send'; from: 'start' | 'paths' };

async function start(): Promise<void> {
	const choice = savedChoice();
	let scheme = choice.theme[resolveMode(choice)];
	applyToPage(choice.theme, resolveMode(choice));

	const [venue, files, basemap] = await Promise.all([load<Venue>('../venue.json'), load<Files>('map.json'), loadBasemapSources(scheme)]);
	const { projection, initialBounds } = venue;
	const floors = venue.levels.filter((l) => !l.parent);
	const locations = new Map(venue.locations.map((l) => [l.id, l]));
	const categories = readCategories(files);
	const categoryOf = (draft: Draft) => categories.find((c) => c.id === draft.category)!;
	const objects = readObjects(files, venue.levels);
	const groups = new Map(parseLines<Group>(files['c3nav/groups.jsonl'], 'groups').map((g): [unknown, string] => [g.id, g.name.trim()]));
	const published = new Set(categories.flatMap((c) => parseLines(files[`places/${c.id}.geojsonl`] ?? '', c.id, (data) => checkAddition('places', data, c).id)));
	let drafts = loadDrafts(categories, venue, published);

	// Both survive a reload: the browser keeps them in the address and the history.
	let level = floors.some((f) => f.id === history.state?.level) ? history.state.level as number : venue.initialLevel;
	const isReturning = window.location.hash.startsWith('#view=');
	let view: View = { at: 'start' };

	const screenSize = () => ({ width: $('map').clientWidth, height: $('map').clientHeight });
	const lowestZoom = () => minZoom(initialBounds, projection, screenSize());
	const map = new MapLibre({
		container: 'map',
		style: buildStyle(scheme, basemap),
		center: project(projection, ...projection.center),
		zoom: 16,
		bearing: projection.bearing,
		minZoom: lowestZoom(),
		maxZoom: MAX_ZOOM,
		hash: 'view',
		transformConstrain: ({ lng, lat }, zoom) => ({
			center: new LngLat(...keepNear([lng, lat], initialBounds, projection)),
			zoom: Math.min(MAX_ZOOM, Math.max(lowestZoom(), zoom)),
		}),
		attributionControl: { customAttribution: 'Venue: <a href="https://40c3.c3nav.de/">c3nav</a>', compact: window.innerWidth <= 800 },
	});
	map.on('resize', () => map.setMinZoom(lowestZoom()));

	/** Shows positions in metres next to the panel. */
	function fit(points: Point[], animate = true): void {
		const size = screenSize();
		const padding = paddingFor(size);
		if (padding.left < padding.right) padding.top = Math.max(padding.top, $('panel').getBoundingClientRect().bottom + 24);
		const { center, zoom, offset } = viewOf(points, projection, map.getBearing(), size, padding);
		map.easeTo({ center, zoom, offset, duration: animate ? 700 : 0 });
	}
	/** Moves the map if the panel covers a position, which happens on phones. */
	function reveal(position: Point): void {
		const margin = 40;
		const { x, y } = map.project(position);
		const { right, bottom, width } = $('panel').getBoundingClientRect();
		if (x > right + margin || y > bottom + margin) return;
		map.panBy(width > window.innerWidth / 2 ? [0, y - bottom - margin] : [x - right - margin, 0]);
	}
	if (!isReturning) fit(initialBounds, false);
	await map.once('style.load');
	/** Also the symbols of categories without any place on the map. */
	const withSymbols = [...venue.locations, ...categories.map((c) => ({ icon: c.icon, category: c.color }))];
	await drawImages(map, withSymbols, scheme);

	const shapes = shapeFeatures(venue);
	const labels = labelFeatures(venue);
	const onLevel = (features: GeoJSON.Feature[]) => features.filter((f) => f.properties!.level === level);
	const setData = (source: string, features: GeoJSON.Feature[]) => map.getSource<GeoJSONSource>(source)!.setData(collection(features));

	let previews = new Map<number, { draft: Draft; location: Location }>();
	function renewPreviews(): void {
		previews = new Map(drafts.map((draft) => {
			const location = previewOf(draft, categoryOf(draft), venue);
			return [location.id, { draft, location }];
		}));
	}
	const previewed = () => labelFeatures({ ...venue, locations: [...previews.values()].map((p) => p.location) });

	/** The new places are always highlighted. */
	function drawPlaces(): void {
		const news = onLevel(previewed());
		setData('labels', [...onLevel(labels), ...news]);
		const object = view.at === 'object' ? view.objects[view.index] : undefined;
		const location = locations.get(object?.line.id as number);
		setData('selected', [...news, ...(object?.level === level ? [{
			type: 'Feature', geometry: geometryOf(object),
			properties: { id: object.line.id, ...(location?.icon && { icon: iconId(location.icon, location.category) }) },
		} satisfies GeoJSON.Feature] : [])]);
	}
	function drawLevel(): void {
		setData('shapes', [...onLevel(shapes), ...belowFeatures(venue, level)]);
		drawLevels($('levels'), floors, level, setLevel);
		drawPlaces();
		paths.draw();
	}
	function setLevel(id: number): void {
		if (id === level) return;
		level = id;
		history.replaceState({ ...history.state, level }, '');
		drawLevel();
	}

	const paths = createPathMode({
		map, venue, files, bar: $('tools'), setLevel, level: () => level, say, reveal,
		render() {
			clearSearch();
			drawCard();
		},
		send: () => show({ at: 'send', from: 'paths' }), leave: () => show({ at: 'start' }),
	});

	function show(next: View): void {
		if (next.at === 'paths' && view.at !== 'paths') paths.start();
		if (next.at !== 'paths' && view.at === 'paths') paths.stop();
		view = next;
		clearSearch();
		drawCard();
		drawPlaces();
	}
	const home = () => show({ at: 'start' });

	function store(): void {
		if (!storeDrafts(drafts)) say('This browser does not store anything. Send the places before you leave this page.');
		renewPreviews();
	}

	function drawCard(): void {
		$('map').classList.toggle('placing', view.at === 'position' || (view.at === 'paths' && paths.isTapping()));
		card.replaceChildren(...contents());
		card.scrollTop = 0;
	}
	function contents(): Node[] {
		switch (view.at) {
			case 'start':
				return startCard({
					drafts: drafts.map((draft) => ({ draft, category: categoryOf(draft) })),
					paths: { changed: paths.count(), unsent: paths.unsent().length }, showPaths: () => show({ at: 'paths' }),
					add: () => show({ at: 'category' }), open: openDraft, send: () => show({ at: 'send', from: 'start' }),
				});
			case 'object': {
				const { objects, index } = view;
				return objectCard({ objects, index, groups, choose: (index) => show({ at: 'object', objects, index }), close: home });
			}
			case 'category':
				return categoryCard(categories, (category) => show({ at: 'position', category }), home);
			case 'position': {
				const { category, draft } = view;
				return positionCard(category, Boolean(draft), () => show(draft ? { at: 'draft', draft } : { at: 'start' }));
			}
			case 'draft':
				return formOf(view.draft);
			case 'send':
				return sendContents(view.from);
			case 'paths':
				return paths.card();
		}
	}
	function formOf(draft: Draft): Node[] {
		const category = categoryOf(draft);
		const { room, level } = describe(draft);
		let timer = 0;
		return draftCard({
			draft, category, where: [room, level].filter(Boolean).join(', '),
			changed: () => {
				store();
				clearTimeout(timer);
				timer = window.setTimeout(drawPlaces, 150);
			},
			move: () => show({ at: 'position', category, draft }),
			remove: () => {
				drafts = drafts.filter((d) => d !== draft);
				store();
				home();
			},
			done: home,
		});
	}
	/** The name of the category is already in the title of the card. */
	function describe(draft: Draft): { room?: string; level: string } {
		const { level } = draft;
		const parts = previewOf({ ...draft, texts: {} }, categoryOf(draft), venue).subtitle!.split(', ');
		return { room: parts.slice(0, -1).join(', ') || undefined, level: parts.at(-1) ?? level };
	}
	/** Like "Add 2 places: Sticker box, Art project" */
	function titleOf(changes: (Change & { draft?: Draft })[]): string {
		const news = changes.flatMap((c) => c.draft ?? []);
		const others = changes.length - news.length;
		const names = categories.filter((c) => news.some((d) => d.category === c.id)).map((c) => c.name);
		return [
			...(news.length ? [`Add ${news.length > 1 ? `${news.length} places` : 'a place'}: ${names.join(', ')}`] : []),
			...(others ? [`Change ${others > 1 ? `${others} paths` : 'a path'}`] : []),
		].join('. ');
	}
	function sendContents(from: 'start' | 'paths'): Node[] {
		const back = () => show({ at: from });
		const all: (Change & { draft?: Draft })[] = [...drafts.filter((d) => !d.isSent).map((draft) => ({ ...changeOf(draft), draft })), ...paths.unsent()];
		const { changes, link } = issueFor(all, titleOf);
		return sendCard({
			changes: import.meta.env.DEV ? all : changes, left: all.length - changes.length, link, back,
			sent: () => {
				for (const { draft } of changes) if (draft) draft.isSent = true;
				store();
				paths.markSent(changes.filter((c) => !c.draft));
				back();
				say('Thank you! They stay here until they are on the map.');
			},
			save: import.meta.env.DEV ? async () => {
				const answer = await fetch(new URL('map.json', document.baseURI), { method: 'PUT', body: JSON.stringify(additionsOf(all)) });
				if (!answer.ok) return say(`Not saved: ${await answer.text()}`);
				drafts = drafts.filter((d) => d.isSent);
				store();
				paths.clear();
				window.location.reload();
			} : undefined,
		});
	}
	function openDraft(draft: Draft): void {
		const { level, point } = previewOf(draft, categoryOf(draft), venue);
		setLevel(mainLevel(venue, level));
		show({ at: 'draft', draft });
		fit([[point![0] / 100, point![1] / 100]]);
	}

	function place({ lngLat }: MapMouseEvent, category: OwnCategory, draft?: Draft): void {
		const position: Point = [Math.round(lngLat.lng * 1e7) / 1e7, Math.round(lngLat.lat * 1e7) / 1e7];
		const [x, y] = unproject(projection, ...position);
		const [middleX, middleY] = [0, 1].map((k) => (initialBounds[0][k] + initialBounds[1][k]) / 2);
		if (Math.hypot(x - middleX, y - middleY) > FARTHEST) return say('This is too far away from the venue.');
		const next = { level: floors.find((f) => f.id === level)!.label, position };
		if (draft) {
			Object.assign(draft, next);
			delete draft.isSent;
		} else {
			draft = { category: category.id, texts: {}, ...next };
			drafts.push(draft);
		}
		store();
		show({ at: 'draft', draft });
		reveal(position);
	}

	const labelLayers = map.getStyle().layers.map((l) => l.id).filter((id) => id.startsWith('labels-'));
	map.on('click', (event) => {
		if (view.at === 'position') return place(event, view.category, view.draft);
		if (view.at === 'paths') return paths.click(event);
		const { x, y } = event.point;
		const away = (f: GeoJSON.Feature) => map.project((f.geometry as GeoJSON.Point).coordinates as Point).dist(event.point);
		const ids = map.queryRenderedFeatures([[x - REACH, y - REACH], [x + REACH, y + REACH]], { layers: labelLayers })
			.filter((f) => away(f) < REACH).sort((a, b) => away(a) - away(b)).map((f) => f.properties.id as number);
		const mine = ids.map((id) => previews.get(id)).find((p) => p);
		if (mine) return show({ at: 'draft', draft: mine.draft });
		const { lng, lat } = event.lngLat;
		const metresPerPixel = (40_075_017 * Math.cos((lat * Math.PI) / 180)) / 512 / 2 ** map.getZoom();
		const here = objects.filter((o) => o.level === level);
		// What has a symbol or a name there comes first, although a table below it is nearer.
		const labelled = ids.flatMap((id) => here.find((o) => o.line.id === id) ?? []);
		const found = [...new Set([...labelled, ...objectsAt(here, [lng, lat], REACH * metresPerPixel)])];
		if (found.length) show({ at: 'object', objects: found, index: 0 });
		else home();
	});
	for (const layer of labelLayers) {
		map.on('mouseenter', layer, () => (map.getCanvas().style.cursor = 'pointer'));
		map.on('mouseleave', layer, () => (map.getCanvas().style.cursor = ''));
	}
	window.addEventListener('keydown', (event) => {
		const target = event.target as HTMLElement;
		// In a text field, letters are text. On a button, Enter presses it.
		const isTaken = target.matches('input, textarea') || (event.key === 'Enter' && target.matches('button, a'));
		if (view.at === 'paths' && !isTaken) paths.key(event);
		if (event.key === 'Escape' && view.at === 'position') show(view.draft ? { at: 'draft', draft: view.draft } : { at: 'start' });
	});

	function find() {
		const { lng, lat } = map.getCenter();
		const all = [...venue.locations, ...[...previews.values()].map((p) => p.location)];
		return createSearch(all, venue.levels)(query.value, { level, point: unproject(projection, lng, lat) });
	}
	function choose(location: Location): void {
		query.blur();
		const mine = previews.get(location.id);
		if (mine) return openDraft(mine.draft);
		setLevel(mainLevel(venue, location.level));
		const object = objects.find((o) => o.line.id === location.id);
		// While working on the paths, the search only leads to a place.
		if (view.at === 'paths') clearSearch();
		else show(object ? { at: 'object', objects: [object], index: 0 } : { at: 'start' });
		const outline = [...venue.areas, ...venue.rooms].filter((s) => s[2] === location.id).flatMap((s) => decodePath(s[1][0], true));
		if (outline.length) fit(outline);
		else if (location.point) fit([[location.point[0] / 100, location.point[1] / 100]]);
	}
	function showResults(): void {
		const isSearching = Boolean(query.value.trim());
		if (isSearching) drawResults($('results'), find(), ({ location: l }) => l.subtitle ?? '', choose);
		$('results').hidden = !isSearching;
		$('clear').hidden = !query.value;
		card.hidden = isSearching;
	}
	function clearSearch(): void {
		query.value = '';
		showResults();
	}
	query.oninput = showResults;
	query.onkeydown = (event) => {
		if (event.key === 'Escape') clearSearch();
	};
	$('clear').onclick = clearSearch;
	$<HTMLFormElement>('search').onsubmit = (event) => {
		event.preventDefault();
		const first = query.value.trim() && find()[0];
		if (first) choose(first.location);
	};

	createPicker($('colours'), (theme, mode) => {
		applyToPage(theme, mode);
		if (theme[mode] === scheme) return;
		scheme = theme[mode];
		repaint(map, withSymbols, scheme, basemap);
	});
	renewPreviews();
	drawLevel();
	home();
	// Again, because now the panel has its size.
	if (!isReturning) fit(initialBounds, false);
	closeCredits(map);
	say('');
	if (import.meta.env.DEV) Object.assign(window, { map });
}

start().catch((error) => {
	console.error(error);
	say(`The editor could not be loaded: ${error.message}`, false);
});
