/**
 * An internal page that shows where our map differs from c3nav's images: "npm run compare". It is not part of the
 * published site. Its purpose is to find mistakes in our data. Walls and doors must not be traced from the images,
 * because c3nav does not give their shapes to guests. So the drawing mode only shows our own map, for adding what one
 * has seen on site.
 */
import { Map as MapLibre, setWorkerUrl, type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { viewOf } from '../../src/map/camera.ts';
import { element } from '../../src/ui/dom.ts';
import { decodePath, project, unproject, type Point, type Venue } from '../../src/venue/format.ts';
import { belowFeatures, collection, shapeFeatures } from '../../src/map/geo.ts';
import { mainLevel, surroundings } from '../../src/venue/places.ts';
import { buildStyle } from '../../src/map/style.ts';
import { themes } from '../../src/map/themes.ts';
import { createImages } from './c3nav.ts';
import { compare, KINDS, type Kind } from './difference.ts';
import { createDrawing } from './draw.ts';

setWorkerUrl(workerUrl);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const LISTED = 25;
const MODES = { slider: 'Slider', differences: 'Differences', ours: 'Ours', theirs: 'c3nav' };
type Mode = keyof typeof MODES;

const load = async (path: string) => {
	const response = await fetch(path);
	if (!response.ok || !response.headers.get('content-type')?.includes('json')) throw new Error(`${path} is missing.`);
	return response.json();
};

async function start(): Promise<void> {
	const packed: Venue = await load('/venue.json');
	// The page shows our own shapes itself, because they can change here.
	const venue: Venue = { ...packed, edits: undefined };
	const { projection } = venue;
	const scheme = themes.find((t) => t.id === 'c3nav')!.light;
	const shapes = shapeFeatures(venue);
	const floors = venue.levels.filter((l) => !l.parent);
	let level = venue.initialLevel;
	let mode: Mode = 'slider';

	const style = buildStyle(scheme, {});
	const plain: StyleSpecification = { ...style, layers: style.layers.filter((l) => l.type !== 'symbol' && !l.id.endsWith('-pattern')) };
	const ours = new MapLibre({
		container: 'ours', style: plain,
		// c3nav's images cannot be tilted.
		bearing: projection.bearing, center: project(projection, ...projection.center), zoom: 16, maxZoom: 22, maxPitch: 0,
		attributionControl: false, fadeDuration: 0, canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
	});
	await ours.once('style.load');

	const metresPerPixel = () => {
		const [[ax, ay], [bx, by]] = [[0, 0], [100, 0]].map((p) => ours.unproject(p as Point)).map(({ lng, lat }) => unproject(projection, lng, lat));
		return Math.hypot(bx - ax, by - ay) / 100;
	};
	const theirs = createImages($<HTMLCanvasElement>('theirs'), ours, projection, scheme.map.ground, metresPerPixel, () => {
		theirs.draw();
		update();
	});
	ours.on('move', theirs.draw);

	function showFloor(): void {
		ours.getSource<GeoJSONSource>('shapes')!.setData(collection([...shapes.filter((f) => f.properties!.level === level), ...belowFeatures(packed, level), ...drawing.features(level)]));
		theirs.load(level);
		update();
	}
	const size = () => ({ width: $('maps').clientWidth, height: $('maps').clientHeight });
	function fit(points: Point[], around: number): void {
		ours.jumpTo(viewOf(points, projection, projection.bearing, size(), { left: around, right: around, top: around, bottom: around }));
	}

	const canvas = $<HTMLCanvasElement>('differences');
	function read(source: HTMLCanvasElement): ImageData {
		const { width, height } = size();
		const context = new OffscreenCanvas(width, height).getContext('2d')!;
		context.drawImage(source, 0, 0, width, height);
		return context.getImageData(0, 0, width, height);
	}

	function calculate(): void {
		const { width, height } = size();
		[canvas.width, canvas.height] = [width, height];
		const context = canvas.getContext('2d')!;
		const image = context.createImageData(width, height);
		const { share, regions } = compare(read(ours.getCanvas()), read($<HTMLCanvasElement>('theirs')), image, Number($<HTMLInputElement>('limit').value));
		context.putImageData(image, 0, 0);
		const area = metresPerPixel() ** 2;
		$('summary').textContent = `${(share * 100).toFixed(1)} % of this view differs. The largest differences:`;
		const inMetres = regions.map((r) => {
			const { lng, lat } = ours.unproject([r.x, r.y]);
			return { ...r, middle: unproject(projection, lng, lat) };
		});
		// For scripts that go through the whole map.
		Object.assign(window, { ours, differences: { share, metresPerPixel: Math.sqrt(area), regions: inMetres } });
		$('list').replaceChildren(...inMetres.slice(0, LISTED).map((r) => {
			const { middle } = r;
			const { near, room } = surroundings(venue, level, middle);
			const text = `${Math.round(r.size * area)} m² ${KINDS[r.kind].text}${near || room ? `, ${near ? `near ${near.en}` : `in ${room!.en}`}` : ''} (${middle.map((v) => v.toFixed(0)).join(', ')})`;
			const [w, h] = [r.width * Math.sqrt(area) / 2, r.height * Math.sqrt(area) / 2];
			const button = element('button', '', { type: 'button', onclick: () => fit([[middle[0] - w, middle[1] - h], [middle[0] + w, middle[1] + h]], 120) }, mark(r.kind), new Text(text));
			return element('li', '', {}, button);
		}));
		document.body.dataset.done = String(Number(document.body.dataset.done ?? 0) + 1);
	}
	const mark = (kind: Kind) => {
		const box = element('i');
		box.style.background = `rgb(${KINDS[kind].color.join(' ')})`;
		return box;
	};

	function setMode(next: Mode): void {
		mode = next;
		for (const input of $('modes').querySelectorAll('input')) input.checked = input.dataset.value === mode;
		update();
	}

	let waiting = 0;
	/** Both maps have to be complete before they can be compared. */
	function update(): void {
		clearTimeout(waiting);
		const split = Number($<HTMLInputElement>('split').value);
		$('limit-value').textContent = $<HTMLInputElement>('limit').value;
		$('slider').hidden = $('edge').hidden = mode !== 'slider';
		$('edge').style.left = `${split}%`;
		$('theirs').style.clipPath = mode === 'slider' ? `inset(0 ${100 - split}% 0 0)` : '';
		$('theirs').style.opacity = mode === 'slider' || mode === 'theirs' ? '1' : '0';
		canvas.hidden = true;
		waiting = window.setTimeout(() => {
			if (!ours.loaded() || !theirs.isComplete() || ours.isMoving() || drawing.isBusy()) return update();
			const missing = theirs.failed();
			$('source').textContent = `Our data is from ${new Date(venue.fetchedAt).toLocaleString('en-GB')}, c3nav's images are at most an hour old.${missing ? ` ${missing} images could not be loaded.` : ''}`;
			if (theirs.hasImages()) calculate();
			else {
				$('summary').textContent = 'c3nav has no images of this floor here.';
				$('list').replaceChildren();
				document.body.dataset.done = String(Number(document.body.dataset.done ?? 0) + 1);
			}
			canvas.hidden = mode !== 'differences';
		}, 250);
	}

	const outlines = new Map<number, Point[][]>();
	/** Halls, rooms and places of the visible floor. */
	function linesHere(): Point[][] {
		if (!outlines.has(level)) {
			const shapes = [...venue.halls, ...venue.rooms, ...venue.areas].filter((s) => mainLevel(venue, s[0]) === level);
			outlines.set(level, shapes.flatMap((s) => s[1].map((path) => decodePath(path, true))));
		}
		return outlines.get(level)!;
	}
	const drawing = await createDrawing({
		map: ours, projection, metresPerPixel, lines: linesHere,
		floor: () => floors.find((f) => f.id === level)!.label,
		fit: (points) => fit(points, 160),
		changed: showFloor,
		toggled(isActive) {
			if (isActive) setMode('ours');
		},
		tools: $('tools'), hint: $('hint'), status: $('status'), list: $('own'),
	});

	const choice = (parent: string, name: string, text: string, checked: boolean, run: () => void) => {
		const input = element('input', '', { type: 'radio', name: parent, checked, onchange: run });
		input.dataset.value = name;
		$(parent).append(element('label', '', {}, input, new Text(` ${text}`)));
	};
	for (const floor of floors) {
		choice('levels', floor.label, floor.label, floor.id === level, () => {
			level = floor.id;
			drawing.update();
		});
	}
	const all = element('button', 'Show all', { type: 'button', onclick: () => fit(venue.initialBounds, 10) });
	$('levels').append(all);
	for (const [id, text] of Object.entries(MODES)) {
		choice('modes', id, text, id === mode, () => {
			if (id !== 'ours') drawing.stop();
			setMode(id as Mode);
		});
	}
	$('legend').replaceChildren(...(Object.keys(KINDS) as Kind[]).flatMap((k) => [mark(k), new Text(KINDS[k].text), element('br')]));
	$('split').oninput = $('limit').oninput = update;
	ours.on('moveend', () => {
		theirs.load(level);
		update();
	});
	ours.on('resize', update);
	fit(venue.initialBounds, 10);
	drawing.update();
}

start().catch((error) => {
	console.error(error);
	$('summary').textContent = `${error instanceof Error ? error.message : error} Start this page with "npm run compare".`;
});
