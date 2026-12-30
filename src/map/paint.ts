/** Everything in the running map that depends on the colours: patterns, symbols and the paint of the layers. */
import type { Map as MapLibre, SourceSpecification } from 'maplibre-gl';
import { CATEGORIES, type Category, type Location } from '../venue/format.ts';
import { iconId } from './geo.ts';
import icons from './icons.json';
import { patternImage } from './patterns.ts';
import { buildStyle } from './style.ts';
import type { Scheme } from './themes.ts';

/** What says which symbols are needed. */
type WithSymbol = Pick<Location, 'icon' | 'category'>;

/** Draws the pattern of every category. Most schemes have none, then the images are empty. */
function drawPatterns(map: MapLibre, { map: { patterns } }: Scheme): void {
	for (const category of CATEGORIES) {
		const image = patternImage(patterns?.[category]);
		const id = `pattern/${category}`;
		if (map.hasImage(id)) map.updateImage(id, image);
		else map.addImage(id, image, { pixelRatio: 2 });
	}
}

export async function drawIcons(map: MapLibre, places: WithSymbol[], { map: colors }: Scheme): Promise<void> {
	const ratio = 2;
	const size = 22;
	const needed = new Map<string, { path: string; category?: Category }>();
	for (const { icon, category } of places) {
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

/** Has to be called once before the first places are drawn. */
export async function drawImages(map: MapLibre, places: WithSymbol[], scheme: Scheme): Promise<void> {
	drawPatterns(map, scheme);
	await drawIcons(map, places, scheme);
}

/** Only colours differ between schemes, so the running map can be repainted without loading anything. */
export async function repaint(map: MapLibre, places: WithSymbol[], scheme: Scheme, basemap: Record<string, SourceSpecification>): Promise<void> {
	for (const layer of buildStyle(scheme, basemap).layers) {
		for (const [property, value] of Object.entries(layer.paint ?? {})) {
			map.setPaintProperty(layer.id, property as Parameters<MapLibre['setPaintProperty']>[1], value, { validate: false });
		}
	}
	await drawImages(map, places, scheme);
}
