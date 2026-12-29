import type { Map as MapLibre, SourceSpecification } from 'maplibre-gl';
import { project, type Venue } from './format.ts';

/** All tiles of the base map around the venue, from an overview down to the deepest zoom level of the tiles. */
export function venueTiles(venue: Venue, sources: Record<string, SourceSpecification>): string[] {
	const [[x0, y0], [x1, y1]] = venue.initialBounds;
	const margin = 200; // metres
	const corners = [x0 - margin, x1 + margin].flatMap((x) =>
		[y0 - margin, y1 + margin].map((y) => project(venue.projection, x, y)),
	);
	const urls: string[] = [];
	for (const source of Object.values(sources)) {
		if (source.type !== 'vector' || !source.tiles) continue;
		const deepest = source.maxzoom ?? 14;
		for (let z = Math.max(0, deepest - 2); z <= deepest; z++) {
			const xs = corners.map(([lng]) => Math.floor(((lng + 180) / 360) * 2 ** z));
			const ys = corners.map(([, lat]) => {
				const phi = (lat * Math.PI) / 180;
				return Math.floor(((1 - Math.asinh(Math.tan(phi)) / Math.PI) / 2) * 2 ** z);
			});
			for (let x = Math.min(...xs); x <= Math.max(...xs); x++) {
				for (let y = Math.min(...ys); y <= Math.max(...ys); y++) {
					urls.push(source.tiles[0].replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`));
				}
			}
		}
	}
	return urls;
}

/** Font files are split into blocks of 256 characters. */
function glyphRange(character: string): string {
	const start = Math.floor(character.codePointAt(0)! / 256) * 256;
	return `${start}-${start + 255}`;
}

/** Fonts in use, with the letters of western European languages and all characters of the venue's labels. */
function glyphs(map: MapLibre, venue: Venue): string[] {
	const characters = venue.locations.flatMap((l) => [...(l.label ?? l.en)]);
	const ranges = new Set(['0-255', '256-511', ...characters.map(glyphRange)]);
	const style = map.getStyle();
	const fonts = new Set<string>();
	for (const layer of style.layers) {
		const font = layer.type === 'symbol' ? layer.layout?.['text-font'] : undefined;
		if (Array.isArray(font) && font.length === 1 && typeof font[0] === 'string') fonts.add(font[0]);
	}
	return [...fonts].flatMap((font) =>
		[...ranges].map((range) => style.glyphs!.replace('{fontstack}', font).replace('{range}', range)),
	);
}

/** Hands everything the page needs to the service worker, so that the next visit works offline. */
export async function prepareOffline(map: MapLibre, venue: Venue, workerUrl: string): Promise<void> {
	if (!('serviceWorker' in navigator)) return;
	try {
		await navigator.serviceWorker.register(new URL('sw.js', document.baseURI));
		const registration = await navigator.serviceWorker.ready;
		const loaded = performance
			.getEntriesByType('resource')
			.map((entry) => entry.name)
			.filter((url) => /^https?:/.test(url) && !/\/(venue|status)\.json$/.test(url));
		const urls = new Set([
			new URL('./', document.baseURI).href,
			new URL(workerUrl, document.baseURI).href,
			...loaded,
			...glyphs(map, venue),
			...venueTiles(venue, map.getStyle().sources),
		]);
		registration.active?.postMessage({ type: 'keep', urls: [...urls] });
	} catch (error) {
		console.warn('The map will not be available offline.', error);
	}
}
