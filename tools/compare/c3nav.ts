/** Draws c3nav's map images on a canvas, always in the same view as our map. */
import type { Map as MapLibre } from 'maplibre-gl';
import { project, unproject, type Point, type Projection } from '../../src/venue/format.ts';
import { sizeOf, tilesIn, zoomFor, type Tile } from './grid.ts';

const HOUR = 3_600_000;
/** Images that stay in memory, about 150 MB. */
const KEPT = 600;

interface Loaded {
	/** Missing where c3nav has no image. */
	image?: ImageBitmap;
	time: number;
}
export interface Images {
	/** Draws what is already there. */
	draw(): void;
	/** Loads what is missing for the current view, and calls `changed` after every image. */
	load(level: number): void;
	/** Whether the current view is complete. */
	isComplete(): boolean;
	/** False if c3nav has no images here at all. */
	hasImages(): boolean;
	failed(): number;
}

export function createImages(canvas: HTMLCanvasElement, map: MapLibre, projection: Projection, ground: string, metresPerPixel: () => number, changed: () => void): Images {
	const loaded = new Map<string, Loaded>();
	const running = new Set<string>();
	const errors = new Set<string>();
	let level = 0;
	const keyOf = ({ z, x, y }: Tile) => `${level}/${z}/${x}/${y}`;

	/** The visible part of the grid in metres. The map can be rotated. */
	function box(): [Point, Point] {
		const { clientWidth: w, clientHeight: h } = canvas;
		const corners = [[0, 0], [w, 0], [0, h], [w, h]].map((p) => map.unproject(p as Point)).map(({ lng, lat }) => unproject(projection, lng, lat));
		const [xs, ys] = [corners.map((p) => p[0]), corners.map((p) => p[1])];
		return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
	}
	const zoom = () => zoomFor(metresPerPixel() / devicePixelRatio);
	const wanted = () => tilesIn(box(), zoom()).map((tile) => ({ tile, key: keyOf(tile) }));
	const isFresh = (key: string) => Date.now() - (loaded.get(key)?.time ?? 0) < HOUR;

	function draw(): void {
		const [width, height] = [canvas.clientWidth * devicePixelRatio, canvas.clientHeight * devicePixelRatio].map(Math.round);
		if (canvas.width !== width || canvas.height !== height) [canvas.width, canvas.height] = [width, height];
		const context = canvas.getContext('2d')!;
		context.resetTransform();
		context.fillStyle = ground;
		context.fillRect(0, 0, width, height);
		// The projection is linear enough here, so three points tell how metres become pixels.
		const area = box();
		const [x, y] = [(area[0][0] + area[1][0]) / 2, (area[0][1] + area[1][1]) / 2];
		const [o, right, down] = ([[x, y], [x + 50, y], [x, y - 50]] as Point[]).map((p) => map.project(project(projection, ...p)));
		const s = devicePixelRatio;
		const [a, b, c, d] = [right.x - o.x, right.y - o.y, down.x - o.x, down.y - o.y].map((v) => (v / 50) * s);
		context.setTransform(a, b, c, d, o.x * s - a * x + c * y, o.y * s - b * x + d * y);
		context.imageSmoothingQuality = 'high';
		// Coarse images first. They are visible until the better ones are there.
		for (let z = 0; z <= zoom(); z++) {
			for (const tile of tilesIn(area, z)) {
				const { image } = loaded.get(keyOf(tile)) ?? {};
				const size = sizeOf(z);
				// One pixel more, because the last ones are also the first ones of the next image.
				const drawn = size + 1 / 2 ** z;
				if (image) context.drawImage(image, tile.x * size, tile.y * size, drawn, drawn);
			}
		}
	}

	async function fetchImage(key: string): Promise<void> {
		if (running.has(key)) return;
		running.add(key);
		errors.delete(key);
		try {
			const response = await fetch(`/c3nav-tiles/${key}`);
			if (!response.ok) throw new Error(await response.text());
			const image = response.status === 200 ? await createImageBitmap(await response.blob()) : undefined;
			loaded.delete(key);
			loaded.set(key, { image, time: Date.now() });
		} catch (error) {
			console.warn(`c3nav's image ${key} is not available.`, error);
			errors.add(key);
		}
		running.delete(key);
		changed();
	}

	return {
		draw,
		load(next) {
			level = next;
			const list = wanted();
			for (const { key } of list) if (!isFresh(key)) fetchImage(key);
			const needed = new Set(list.map(({ key }) => key));
			for (const key of loaded.keys()) {
				if (loaded.size <= KEPT) break;
				if (!needed.has(key)) loaded.delete(key);
			}
			draw();
		},
		isComplete: () => wanted().every(({ key }) => loaded.has(key) || errors.has(key)),
		hasImages: () => wanted().some(({ key }) => loaded.get(key)?.image),
		failed: () => wanted().filter(({ key }) => errors.has(key)).length,
	};
}
