import type { Map as MapLibre } from 'maplibre-gl';

/** How long OpenStreetMap wants its name to be visible, see https://osmfoundation.org/wiki/Licence/Attribution_Guidelines */
const VISIBLE = 0;

/**
 * On small screens, MapLibre shows the credits as an open line with a button. This closes it once, after a few seconds or
 * as soon as the map is used. On large screens, the line has no button and stays.
 */
export function closeCredits(map: MapLibre): void {
	const credits = map.getContainer().querySelector('.maplibregl-ctrl-attrib');
	const done = new AbortController();
	const close = () => {
		done.abort();
		clearTimeout(timer);
		credits?.classList.remove('maplibregl-compact-show');
	};
	const timer = setTimeout(close, VISIBLE);
	for (const event of ['pointerdown', 'wheel']) {
		map.getCanvasContainer().addEventListener(event, close, { signal: done.signal, passive: true });
	}
	// Whoever opens or closes it by hand decides from then on.
	credits?.addEventListener('click', () => {
		done.abort();
		clearTimeout(timer);
	}, { signal: done.signal });
}
