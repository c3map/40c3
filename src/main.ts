import { LngLat, Map as MapLibre, setWorkerUrl, type GeoJSONSource, type Marker } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { keepNear, minZoom, paddingFor, viewOf } from './map/camera.ts';
import { closeCredits } from './map/credits.ts';
import { belowFeatures, collection, iconId, labelFeatures, shapeFeatures } from './map/geo.ts';
import icons from './map/icons.json';
import { patternImage } from './map/patterns.ts';
import { buildStyle, loadBasemapSources } from './map/style.ts';
import { applyToPage, resolveMode, savedChoice, type Scheme } from './map/themes.ts';
import { createRouter, stopAtLocation, stopAtPoint, stopFromKey, type Stop } from './routing/route.ts';
import { floorButtons, routeFeatures, tripCard, type Trip } from './ui/directions.ts';
import { element } from './ui/dom.ts';
import { showInstallHint } from './ui/install.ts';
import { createPicker } from './ui/picker.ts';
import { onLongPress, pinButton, pinCard, pinMarker, type Pin } from './ui/pin.ts';
import { createSearch, type Result } from './ui/search.ts';
import { pinHash, placeHash, routeHash, shareButton } from './ui/share.ts';
import { talkSection } from './ui/talks.ts';
import { keepUpdated, lastUpdate, loadVenue } from './venue/data.ts';
import { CATEGORIES, decodePath, project, unproject, type Category, type Location, type Point, type Venue } from './venue/format.ts';
import { prepareOffline } from './venue/offline.ts';
import { mainLevel, surroundings } from './venue/places.ts';

setWorkerUrl(workerUrl);

const MAX_ZOOM = 23;
/** Pixels between a tap and the middle of a symbol that still select it. */
const REACH = 11;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const query = $<HTMLInputElement>('query');
const clear = $('clear');
const results = $('results');
const card = $('card');
const message = $('message');
const PLACEHOLDER = query.placeholder;

function showMessage(text: string): void {
	message.textContent = text;
	message.hidden = !text;
}

let hideMessage = 0;
function showBriefly(text: string): void {
	showMessage(text);
	clearTimeout(hideMessage);
	hideMessage = window.setTimeout(showMessage, 2500, '');
}

/** Everything that depends on the venue data, so that an update can replace it as a whole. */
function prepare(venue: Venue) {
	const below = new Map<number, GeoJSON.Feature[]>();
	return {
		venue,
		byId: new Map(venue.locations.map((l) => [l.id, l])),
		floors: venue.levels.filter((l) => !l.parent),
		shapes: shapeFeatures(venue),
		/** Only calculated for floors that someone opens. */
		below(level: number) {
			if (!below.has(level)) below.set(level, belowFeatures(venue, level));
			return below.get(level)!;
		},
		labels: labelFeatures(venue),
		search: createSearch(venue.locations, venue.levels),
		route: createRouter(venue),
	};
}

/** Draws the pattern of every category. Most schemes have none, then the images are empty. */
function drawPatterns(map: MapLibre, { map: { patterns } }: Scheme): void {
	for (const category of CATEGORIES) {
		const image = patternImage(patterns?.[category]);
		const id = `pattern/${category}`;
		if (map.hasImage(id)) map.updateImage(id, image);
		else map.addImage(id, image, { pixelRatio: 2 });
	}
}

async function drawIcons(map: MapLibre, venue: Venue, { map: colors }: Scheme): Promise<void> {
	const ratio = 2;
	const size = 22;
	const needed = new Map<string, { path: string; category?: Category }>();
	for (const { icon, category } of venue.locations) {
		// A symbol that is missing here becomes a dot.
		if (icon) needed.set(iconId(icon, category), { path: (icons as Record<string, string>)[icon] ?? '', category });
	}
	await Promise.all(
		[...needed].map(async ([id, { path, category }]) => {
			const fill = category ? colors.categories[category].icon : colors.icon;
			const circle = `<circle cx="11" cy="11" r="${path ? 10 : 4}" fill="${fill}" stroke="${colors.halo}" stroke-width="1.5"/>`;
			const symbol = path && `<svg x="4" y="4" width="14" height="14" viewBox="0 -960 960 960"><path fill="${colors.iconInk}" d="${path}"/></svg>`;
			const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size * ratio}" height="${size * ratio}" viewBox="0 0 ${size} ${size}">${circle}${symbol}</svg>`;
			const image = new Image();
			image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
			await image.decode();
			if (map.hasImage(id)) map.updateImage(id, image);
			else map.addImage(id, image, { pixelRatio: ratio });
		}),
	);
}

/** What a reload of the page brings back. The browser keeps it in its history, so it is not part of a link. */
interface Kept {
	view: { center: Point; zoom: number; bearing: number; pitch: number };
	level: number;
	pin?: { key: string; own: boolean };
}

async function start(): Promise<void> {
	const kept: Kept | undefined = history.state?.view && history.state;
	const choice = savedChoice();
	const mode = resolveMode(choice);
	let scheme = choice.theme[mode];
	applyToPage(choice.theme, mode);

	const [loaded, basemap] = await Promise.all([loadVenue(), loadBasemapSources(scheme)]);
	let data = prepare(loaded.venue);
	let level = data.floors.some((f) => f.id === kept?.level) ? kept!.level : data.venue.initialLevel;
	let selected: Location | undefined;
	/** Set while the visitor asks for directions. */
	let trip: Trip | undefined;
	let buttons: Marker[] = [];
	let pin: Pin | undefined;
	/** Whether the card shows the pin. The pin itself stays on the map until it is removed. */
	let pinOpen = false;
	let marker: Marker | undefined;
	/** The next tap on the map sets a pin. */
	let placing = false;

	const lngLat = (x: number, y: number) => project(data.venue.projection, x, y);

	const screenSize = () => ({ width: $('map').clientWidth, height: $('map').clientHeight });
	const lowestZoom = () => minZoom(data.venue.initialBounds, data.venue.projection, screenSize());

	const map = new MapLibre({
		container: 'map',
		style: buildStyle(scheme, basemap),
		center: lngLat(...data.venue.projection.center),
		zoom: 16,
		bearing: data.venue.projection.bearing,
		...kept?.view,
		minZoom: lowestZoom(),
		maxZoom: MAX_ZOOM,
		// MapLibre's own bounding box ignores the rotation of the map.
		transformConstrain: ({ lng, lat }, zoom) => ({
			center: new LngLat(...keepNear([lng, lat], data.venue.initialBounds, data.venue.projection)),
			zoom: Math.min(MAX_ZOOM, Math.max(lowestZoom(), zoom)),
		}),
		attributionControl: {
			// The hall outlines also come from OpenStreetMap, which the base map already credits.
			customAttribution: [
				'Venue: <a href="https://40c3.c3nav.de/">c3nav</a>',
				...(Object.keys(basemap).length ? [] : ['<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>']),
			],
			compact: window.innerWidth <= 800,
		},
	});
	const setPinButton = pinButton(() => setPlacing(!placing));
	$('levels').before(setPinButton);

	function fit(points: Point[], animate = true): void {
		const size = screenSize();
		const padding = paddingFor(size);
		// On phones, the card covers the upper part of the map.
		if (padding.left < padding.right) padding.top = Math.max(padding.top, $('panel').getBoundingClientRect().bottom + 24);
		const { center, zoom, offset } = viewOf(points, data.venue.projection, map.getBearing(), size, padding);
		map.easeTo({ center, zoom, offset, duration: animate ? 700 : 0 });
	}
	map.on('resize', () => map.setMinZoom(lowestZoom()));
	if (!kept) fit(data.venue.initialBounds, false);

	/** Also changes the part of the address after the #, if there is a new one. */
	function remember(hash?: string): void {
		const { lng, lat } = map.getCenter();
		const state: Kept = {
			view: { center: [lng, lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() },
			level, pin: pin && { key: pin.stop.key, own: pin.own },
		};
		try {
			history.replaceState(state, '', hash);
		} catch {
			// Safari refuses more than 100 changes in 10 seconds. A later one will succeed.
		}
	}

	// Not "load", which waits for all tiles and never comes while the tile server cannot be reached.
	await map.once('style.load');
	drawPatterns(map, scheme);
	await drawIcons(map, data.venue, scheme);

	const onLevel = (features: GeoJSON.Feature[]) => features.filter((f) => f.properties!.level === level);
	const setData = (source: string, features: GeoJSON.Feature[]) =>
		map.getSource<GeoJSONSource>(source)!.setData(collection(features));

	function drawLevel(): void {
		setData('shapes', [...onLevel(data.shapes), ...data.below(level)]);
		setData('labels', onLevel(data.labels));
		$('levels').replaceChildren(
			...data.floors.map((floor) => {
				const button = element('button', floor.label, { type: 'button', title: floor.title });
				button.setAttribute('aria-label', floor.title);
				button.setAttribute('aria-pressed', String(floor.id === level));
				button.dataset.level = String(floor.id);
				button.onclick = () => {
					setLevel(floor.id);
					$('levels').querySelector<HTMLElement>(`[data-level="${floor.id}"]`)?.focus();
				};
				return button;
			}),
		);
		drawSelection();
		drawRoute();
		drawPin();
	}

	function setLevel(id: number): void {
		if (id === level) return;
		level = id;
		drawLevel();
		remember();
	}

	function drawSelection(): void {
		const isSelected = (f: GeoJSON.Feature) => f.properties!.id === selected?.id;
		const shapes = selected ? data.shapes.filter(isSelected) : [];
		// Without a shape, its symbol is highlighted.
		setData('selected', onLevel(shapes.length || !selected ? shapes : data.labels.filter(isSelected)));
	}

	function drawRoute(): void {
		const { projection } = data.venue;
		setData('route', trip?.route ? routeFeatures(trip.route, level, projection) : []);
		for (const button of buttons) button.remove();
		buttons = trip?.route ? floorButtons(map, trip.route, level, data.floors, projection, setLevel) : [];
	}

	function drawPin(): void {
		marker?.remove();
		marker = pin?.stop.level === level ? pinMarker(map, pin, data.venue.projection, openPin) : undefined;
	}

	function setPlacing(next: boolean): void {
		if (next === placing) return;
		placing = next;
		setPinButton.setAttribute('aria-pressed', String(next));
		$('map').classList.toggle('placing', next);
		clearTimeout(hideMessage);
		showMessage(next ? 'Tap where you are' : '');
	}
	function setPin(stop: Stop, own: boolean, open = true): void {
		const [point] = stop.shapes[0];
		const { near, room } = surroundings(data.venue, stop.level, point);
		const floor = data.floors.find((f) => f.id === stop.level)?.title;
		const where = [near && `Near ${near.en}`, room?.en, floor].filter(Boolean).join(', ');
		pin = { stop, where, own };
		if (open) openPin();
		drawPin();
	}
	function openPin(): void {
		if (!pin) return;
		select(undefined, false);
		pinOpen = true;
		drawCard();
		remember(pinHash(pin.stop));
	}
	function removePin(): void {
		pin = undefined;
		drawPin();
		select(undefined, false);
	}

	/** Asks for the start of a route. */
	function askForStart(to: Stop): void {
		trip = { to };
		query.placeholder = 'Where are you?';
		drawRoute();
		drawCard();
		// On a touch screen, the keyboard would cover the map, which can also be tapped.
		if (matchMedia('(pointer: fine)').matches) query.focus();
	}

	function showRoute(from: Stop, to: Stop, move = true): void {
		setPlacing(false);
		trip = { from, to, route: data.route(from, to) };
		query.placeholder = PLACEHOLDER;
		selected = to.location;
		if (move) level = from.level;
		drawLevel();
		drawCard();
		if (move) fit([...(trip.route ? [...trip.route.parts, ...trip.route.joins].map((p) => p.points) : [...from.shapes, ...to.shapes])].flat());
		remember(routeHash(from, to));
	}

	function select(location: Location | undefined, move: boolean): void {
		setPlacing(false);
		selected = location;
		pinOpen = false;
		if (trip) {
			trip = undefined;
			query.placeholder = PLACEHOLDER;
			drawRoute();
		}
		if (location && move) setLevel(mainLevel(data.venue, location.level));
		drawSelection();
		// Before the map moves, because it keeps clear of the card.
		drawCard();
		if (location && move) {
			const outline = [...data.venue.areas, ...data.venue.rooms].filter((s) => s[2] === location.id);
			if (outline.length) fit(outline.flatMap((s) => decodePath(s[1][0], true)));
			else if (location.point) fit([[location.point[0] / 100, location.point[1] / 100]]);
		}
		remember(location ? placeHash(location.id) : window.location.pathname + window.location.search);
	}

	function drawCard(): void {
		card.replaceChildren();
		card.hidden = !selected && !trip && !pinOpen;
		if (trip) {
			const { from, to } = trip;
			card.append(...tripCard(trip, data.floors, {
				close: () => (to.key === pin?.stop.key ? openPin() : select(to.location, false)),
				swap: () => from && showRoute(to, from),
				restart: () => askForStart(to),
				say: showBriefly,
				fromPin: pin?.own && pin.stop.key !== to.key ? () => pin && showRoute(pin.stop, to) : undefined,
			}));
			return;
		}
		if (pinOpen && pin) {
			const { stop } = pin;
			card.append(...pinCard(pin, {
				close: () => select(undefined, false), directions: () => askForStart(stop), remove: removePin, say: showBriefly,
			}));
			return;
		}
		if (!selected) return;
		const place = selected;
		const close = element('button', '×', { type: 'button', className: 'close' });
		close.setAttribute('aria-label', 'Close');
		close.onclick = () => select(undefined, false);
		const directions = element('button', 'Directions', {
			type: 'button', className: 'primary', onclick: () => askForStart(stopAtLocation(data.venue, place)),
		});
		const link = element('p', '', { className: 'actions' }, directions, shareButton(placeHash(place.id), showBriefly));
		card.append(close, element('h2', selected.en), element('span', selected.subtitle, { className: 'subtitle' }));
		if (selected.description) card.append(element('p', selected.description));
		card.append(link);
		const talks = talkSection(data.venue, selected.id);
		if (talks) card.append(talks);
	}
	/** Time passes while a card is open. Only replaced if something changed, so that nothing jumps or is read out again. */
	setInterval(() => {
		const shown = card.querySelector('.talks');
		const fresh = shown && selected && talkSection(data.venue, selected.id);
		if (fresh && fresh.textContent !== shown.textContent) shown.replaceWith(fresh);
	}, 15_000);

	/** Distances count from the visitor's own pin, or else from the selected place, or the middle of the visible map. */
	function find(): Result[] {
		if (pin?.own) return data.search(query.value, { level: pin.stop.level, point: pin.stop.shapes[0][0] });
		if (selected?.point) return data.search(query.value, { level: selected.level, point: [selected.point[0] / 100, selected.point[1] / 100] });
		const { width, height } = screenSize();
		const { left, right, top, bottom } = paddingFor({ width, height });
		const { lng, lat } = map.unproject([(left + width - right) / 2, (top + height - bottom) / 2]);
		return data.search(query.value, { level, point: unproject(data.venue.projection, lng, lat) });
	}

	function drawResults(): void {
		const found = find();
		results.replaceChildren(
			...found.map(({ location: l, distance }) => {
				const button = element('button', l.en, { type: 'button' });
				const floor = data.floors.find((f) => f.id === mainLevel(data.venue, l.level));
				const away = pin?.own && distance !== undefined ? `${Math.max(5, Math.round(distance / 5) * 5)} m away · ` : '';
				button.append(element('small', `${away}${l.subtitle ?? floor?.title}`));
				button.onclick = () => choose(l);
				const item = element('li');
				item.append(button);
				return item;
			}),
		);
		if (query.value.trim() && !found.length) results.append(element('li', 'Nothing found.', { className: 'empty' }));
		results.hidden = !query.value.trim();
		clear.hidden = !query.value;
		card.hidden = !results.hidden || (!selected && !trip && !pinOpen);
	}
	function clearSearch(): void {
		query.value = '';
		drawResults();
	}
	function choose(l: Location): void {
		clearSearch();
		query.blur();
		if (trip && !trip.from) showRoute(stopAtLocation(data.venue, l), trip.to);
		else select(l, true);
	}
	query.oninput = drawResults;
	query.onkeydown = (event) => {
		if (event.key === 'Escape') clearSearch();
	};
	clear.onclick = () => {
		clearSearch();
		// On a touch screen, the keyboard would stay and cover the map.
		if (matchMedia('(pointer: fine)').matches) query.focus();
		else query.blur();
	};
	$<HTMLFormElement>('search').onsubmit = (event) => {
		event.preventDefault();
		const first = find()[0];
		if (first) choose(first.location);
	};

	function drawStatus(): void {
		const time = lastUpdate(data.venue).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
		const source = element('a', 'GitHub', { href: 'https://github.com/c3map/40c3', target: '_blank', rel: 'noopener' });
		$('status').replaceChildren(`Map updated ${time} · ${navigator.onLine ? '' : 'offline · '}`, source);
	}
	window.addEventListener('online', drawStatus);
	window.addEventListener('offline', drawStatus);

	async function setScheme(next: Scheme): Promise<void> {
		if (next === scheme) return;
		scheme = next;
		// Only colours differ between schemes, so the running map can be repainted without loading anything.
		for (const layer of buildStyle(next, basemap).layers) {
			for (const [property, value] of Object.entries(layer.paint ?? {})) {
				map.setPaintProperty(layer.id, property as Parameters<MapLibre['setPaintProperty']>[1], value, { validate: false });
			}
		}
		drawPatterns(map, next);
		await drawIcons(map, data.venue, next);
	}
	createPicker($('colours'), (theme, mode) => {
		applyToPage(theme, mode);
		setScheme(theme[mode]);
	});

	const labelLayers = map.getStyle().layers.map((l) => l.id).filter((id) => id.startsWith('labels-'));
	map.on('click', (event) => {
		// While the app asks for the start of a route, a tap answers that.
		if (placing && (!trip || trip.from)) return setPin(stopAt(event.lngLat), true);
		// A route stays until it is closed, so that a tap on the way does not lose it.
		if (trip?.from) return;
		// Labels win over areas, and areas over the rooms around them.
		const { x, y } = event.point;
		const away = (f: GeoJSON.Feature) => map.project((f.geometry as GeoJSON.Point).coordinates as Point).dist(event.point);
		const around = map.queryRenderedFeatures([[x - REACH, y - REACH], [x + REACH, y + REACH]], { layers: labelLayers });
		const hit = [
			// Small symbols are hard to hit, so the nearest one counts.
			...around.filter((f) => away(f) < REACH).sort((a, b) => away(a) - away(b)),
			...[labelLayers, ['areas'], ['rooms']].flatMap((layers) => map.queryRenderedFeatures(event.point, { layers })),
		]
			.map((f) => ({ location: data.byId.get(f.properties.id), isLabel: f.geometry.type === 'Point' }))
			.find(({ location }) => location !== undefined);
		if (!trip) return select(hit?.location, false);
		// A symbol means the place, anything else the exact position.
		showRoute(hit?.isLabel ? stopAtLocation(data.venue, hit.location!) : stopAt(event.lngLat), trip.to);
	});
	window.addEventListener('keydown', (event) => {
		if (event.key === 'Escape') setPlacing(false);
	});
	const stopAt = ({ lng, lat }: LngLat) => stopAtPoint(data.venue, level, unproject(data.venue.projection, lng, lat));
	onLongPress(map, ({ lngLat }) => {
		if (trip?.from && !placing) return;
		if (trip && !trip.from) showRoute(stopAt(lngLat), trip.to);
		else setPin(stopAt(lngLat), true);
	});
	for (const layer of [...labelLayers, 'areas']) {
		map.on('mouseenter', layer, () => (map.getCanvas().style.cursor = 'pointer'));
		map.on('mouseleave', layer, () => (map.getCanvas().style.cursor = ''));
	}

	/** Shows what the address says. `move` is false after a reload, because then the view stays as it was. */
	const openHash = (move: boolean) => {
		const old = !move && kept?.pin && stopFromKey(data.venue, kept.pin.key);
		if (old) setPin(old, kept!.pin!.own, false);
		const [, key] = /^#pin=(.+)$/.exec(window.location.hash) ?? [];
		const shared = key && stopFromKey(data.venue, key);
		if (shared && !shared.location) {
			if (move) level = shared.level;
			setPin(shared, !move && kept?.pin?.own === true);
			drawLevel();
			if (move) fit(around(shared.shapes[0][0]), false);
			return;
		}
		const [, from, to] = /^#route=(.+)\/(.+)$/.exec(window.location.hash)?.map((key) => stopFromKey(data.venue, key)) ?? [];
		if (from && to) return showRoute(from, to, move);
		const linked = data.byId.get(Number(window.location.hash.slice(1)));
		if (linked) select(linked, move);
	};
	/** Enough surroundings to recognise a position. */
	const around = ([x, y]: Point): Point[] => [[x - 20, y - 20], [x + 20, y + 20]];
	window.addEventListener('hashchange', () => openHash(true));
	drawLevel();
	drawStatus();
	openHash(!kept);
	remember();
	map.on('moveend', () => remember());
	// After a gesture, the map glides on for a while. Browsers do not reliably store anything when a page is left.
	let lastMove = 0;
	map.on('move', () => {
		if (performance.now() - lastMove < 300) return;
		lastMove = performance.now();
		remember();
	});
	showMessage('');
	closeCredits(map);
	showInstallHint($('panel'));

	keepUpdated(loaded, async (venue) => {
		data = prepare(venue);
		if (!data.floors.some((f) => f.id === level)) level = venue.initialLevel;
		selected = selected && data.byId.get(selected.id);
		await drawIcons(map, venue, scheme);
		if (trip) {
			// Points on the map stay valid, places could be gone.
			const renew = (stop: Stop) => (stop.location ? stopFromKey(venue, stop.key) : stop);
			const [from, to] = [trip.from && renew(trip.from), renew(trip.to)];
			trip = to && { to, from, route: from && data.route(from, to) };
			if (!trip?.from) query.placeholder = trip ? 'Where are you?' : PLACEHOLDER;
		}
		drawLevel();
		drawCard();
		drawResults();
	}, drawStatus);
	if (import.meta.env.PROD) map.once('idle', () => prepareOffline(map, data.venue, workerUrl));
	if (import.meta.env.DEV) Object.assign(window, { map });
}

start().catch((error) => {
	console.error(error);
	showMessage(error instanceof Error ? error.message : 'The map could not be loaded.');
});
