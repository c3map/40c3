import { inlineSources, osm } from '@versatiles/style';
import type { ExpressionSpecification, FillLayerSpecification, LayerSpecification, LineLayerSpecification, SourceSpecification, StyleSpecification, SymbolLayerSpecification } from 'maplibre-gl';
import { CATEGORIES, type Tier } from '../venue/format.ts';
import type { BelowPart } from './below.ts';
import { mix, type Scheme } from './themes.ts';

const TILE_SERVER = 'https://tiles.versatiles.org';
/** Pixels by which outlines may be simplified. With more, thin walls around a hall can fill a part of it, see test/fill.test.ts. */
export const TOLERANCE = 0.05;
/** Tiles are not needed above this zoom level, because their corners are exact to 5 mm. Every level can have wrongly filled shapes. */
export const TILE_ZOOM = 19;

/**
 * Zoom levels at which the symbol and the text of each tier appear, and where the label disappears again.
 * Where many places are close together, the symbols start as small dots and are only at `full` as large as the others.
 * The start view is at about zoom 16 on a computer and 15 on a phone. Later entries win if labels collide.
 */
const LABELS: { tier: Tier; symbol: number; full?: number; text: number; end?: number; size: number }[] = [
	{ tier: 'minor', symbol: 18.2, full: 20, text: 19.2, size: 11 },
	{ tier: 'project', symbol: 17.8, full: 20, text: 19.2, size: 11 },
	{ tier: 'small', symbol: 17.3, full: 19.7, text: 18.5, size: 12 },
	{ tier: 'toilet', symbol: 17, text: 19.2, size: 11 },
	{ tier: 'habitat', symbol: 16.5, text: 17.2, end: 19.2, size: 14 },
	{ tier: 'major', symbol: 16.5, text: 17.4, size: 13 },
	{ tier: 'stage', symbol: 0, text: 0, size: 15 },
	{ tier: 'hall', symbol: 0, text: 0, end: 18.6, size: 17 },
];
/** Size of a symbol that starts as a dot, compared to the image. */
const DOT = 0.22;

function basemapStyle(scheme: Scheme): StyleSpecification {
	const style = osm({ ...scheme.basemap, urls: { base: TILE_SERVER }, projection: 'mercator', sky: false });
	// Shops and house numbers of the city would compete with the venue's own labels.
	const layers = style.layers.filter((l) => !/^(poi-|label-address|marking-)/.test(l.id));
	// A theme without a street map has everything in the colour of the ground. Patterns are images, so they have to go
	// separately. They all have an opacity in the other themes, which brings them back.
	if (scheme.basemap.recolor?.blend?.amount === 1) {
		for (const l of layers) if (l.type === 'fill' && l.paint?.['fill-pattern']) l.paint['fill-opacity'] = 0;
	}
	return { ...style, layers };
}

/** The sources of the base map, or none if they cannot be reached. The venue also works without them. */
export async function loadBasemapSources(scheme: Scheme): Promise<Record<string, SourceSpecification>> {
	try {
		const style = await inlineSources(basemapStyle(scheme) as Parameters<typeof inlineSources>[0], {
			fetch: (url) => fetch(url, { signal: AbortSignal.timeout(6000) }),
		});
		return style.sources as StyleSpecification['sources'];
	} catch (error) {
		console.warn('The base map is not available.', error);
		return {};
	}
}

/** The complete style. Its layers are the same in every scheme, only their colours differ. */
export function buildStyle(scheme: Scheme, basemap: Record<string, SourceSpecification>): StyleSpecification {
	const style = basemapStyle(scheme);
	const empty: SourceSpecification = { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, maxzoom: TILE_ZOOM };
	return {
		...style,
		sources: { ...basemap, shapes: { ...empty, tolerance: TOLERANCE }, labels: empty, selected: empty, route: empty },
		layers: [
			...style.layers.filter((l) => l.type === 'background' || ('source' in l && l.source in basemap)),
			...venueLayers(scheme),
		],
	};
}

function venueLayers({ map: c, ui }: Scheme): LayerSpecification[] {
	const kind = (name: string): ExpressionSpecification => ['==', ['get', 'kind'], name];
	const isPoint: ExpressionSpecification = ['==', ['geometry-type'], 'Point'];
	const byCategory = (otherwise: string, own: string) =>
		(c.c3nav
			? ['to-color', ['get', 'color'], own]
			: ['match', ['get', 'category'], ...CATEGORIES.flatMap((k) => [k, c.categories[k].fill]), otherwise]) as unknown as ExpressionSpecification;
	const width = (at15: number, at21: number): ExpressionSpecification =>
		['interpolate', ['exponential', 2], ['zoom'], 15, at15, 21, at21];

	// What one sees of the floor below. c3nav darkens it to 80 %. Schemes with patterns have no colours in between, so
	// their openings stay empty.
	const shade = c.c3nav ? 0.2 : c.patterns ? 1 : 0.6;
	const part = (cases: Record<string, unknown>, otherwise: unknown) =>
		['match', ['get', 'part'], ...Object.entries(cases).flat(), otherwise] as unknown as ExpressionSpecification;
	const belowOpacity = (obstacles: number) => part({ shade, obstacle: obstacles, column: obstacles }, 1);

	/** Escalators and stairs between two floors. They lie on top of everything on the floor below them. */
	const between = (name: string): ExpressionSpecification => ['all', kind(name), ['has', 'between']];
	const onFloor = (name: string): ExpressionSpecification => ['all', kind(name), ['!', ['has', 'between']]];
	const stairsPaint = { 'line-color': c.stairs, 'line-width': 1 };
	// Black and white cannot be mixed.
	const light = c.c3nav ? '#cccccc' : c.patterns ? c.obstacle : mix(c.obstacle, c.room, 0.5);
	const lightLine = c.c3nav ? '#9c9c9c' : c.obstacleLine;
	const furniture: ExpressionSpecification = ['case', ['has', 'light'], light, c.obstacle];
	const furnitureLine: ExpressionSpecification = ['case', ['has', 'light'], lightLine, c.obstacleLine];
	const outlines = (color: string | ExpressionSpecification): LineLayerSpecification['paint'] => ({
		'line-color': color, 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 16, 0.084, 21, 2.7],
		'line-opacity': ['interpolate', ['linear'], ['zoom'], 16, 0, 17, 1],
	});
	/** Lines cannot lie below the shade of an opening, so they get its colour. */
	const shaded = (color: string): ExpressionSpecification => ['case', ['has', 'bright'], color, mix(color, c.c3nav ? '#000000' : c.hole, shade)];
	const belowLine = (...parts: BelowPart[]): ExpressionSpecification => ['all', kind('below-line'), ['in', ['get', 'part'], ['literal', parts]]];
	const obstaclesPaint: FillLayerSpecification['paint'] = {
		'fill-color': furniture,
		'fill-opacity': ['interpolate', ['linear'], ['zoom'], 16, 0, 17, 1],
	};

	/** Rooms that nobody can enter. */
	const closed = c.solid ? c.hall : c.obstacle;

	const layers: LayerSpecification[] = [
		// Halls on floors that the event does not use. Its neighbours are only needed where the street map does not show them.
		{
			id: 'closed', type: 'fill', source: 'shapes', filter: ['any', kind('closed'), kind('neighbour')],
			paint: { 'fill-color': c.solid ? c.hall : c.obstacle, 'fill-opacity': ['case', kind('neighbour'), c.solid ? 1 : 0, c.solid ? 1 : 0.5] },
		},
		{
			// Only where the walls are not known, because the outlines of the halls are a bit too large.
			id: 'halls', type: 'fill', source: 'shapes', filter: ['all', kind('hall'), ['!', ['has', 'exact']]],
			paint: { 'fill-color': c.hall },
		},
		{
			id: 'rooms', type: 'fill', source: 'shapes', filter: kind('room'),
			paint: { 'fill-color': byCategory(c.room, c.room), 'fill-opacity': ['case', ['has', 'outside'], c.solid ? 1 : 0.3, 1] },
		},
		{
			id: 'rooms-pattern', type: 'fill', source: 'shapes', filter: ['all', kind('room'), ['has', 'category']],
			paint: { 'fill-pattern': ['concat', 'pattern/', ['get', 'category']] },
		},
		{ id: 'holes', type: 'fill', source: 'shapes', filter: kind('hole'), paint: { 'fill-color': c.hole } },
		{
			// One layer for everything, because its shapes have to be drawn in the order of the data.
			id: 'below', type: 'fill', source: 'shapes', filter: kind('below'),
			paint: {
				'fill-antialias': false,
				'fill-color': part({
					ground: c.ground, hall: c.hall, room: byCategory(c.room, c.room), ramp: c.area, area: byCategory(c.area, 'transparent'),
					obstacle: furniture, column: closed, closed,
				}, c.c3nav ? '#000000' : c.hole),
				'fill-opacity': ['interpolate', ['linear'], ['zoom'], 16, belowOpacity(0), 17, belowOpacity(1)],
			},
		},
		{
			id: 'below-walls-line', type: 'line', source: 'shapes', filter: belowLine('closed', 'column'), minzoom: 16,
			paint: { 'line-color': shaded(c.wall), 'line-width': width(0.5, 3) },
		},
		{ id: 'below-obstacles-line', type: 'line', source: 'shapes', filter: belowLine('obstacle'), minzoom: 16, paint: outlines(['case', ['has', 'light'], shaded(lightLine), shaded(c.obstacleLine)]) },
		{ id: 'below-stairs', type: 'line', source: 'shapes', filter: belowLine('stair'), minzoom: 16.5, paint: { 'line-color': shaded(c.stairs), 'line-width': 1 } },
		{
			id: 'rooms-above', type: 'fill', source: 'shapes', filter: ['all', kind('room'), ['has', 'above']],
			paint: { 'fill-color': byCategory(c.room, c.room) },
		},
		{
			id: 'rooms-above-pattern', type: 'fill', source: 'shapes', filter: ['all', kind('room'), ['has', 'above'], ['has', 'category']],
			paint: { 'fill-pattern': ['concat', 'pattern/', ['get', 'category']] },
		},
		{ id: 'ramps', type: 'fill', source: 'shapes', filter: kind('ramp'), paint: { 'fill-color': c.area } },
		{ id: 'areas', type: 'fill', source: 'shapes', filter: kind('area'), paint: { 'fill-color': byCategory(c.area, 'transparent') } },
		{
			id: 'areas-pattern', type: 'fill', source: 'shapes', filter: ['all', kind('area'), ['has', 'category']],
			paint: { 'fill-pattern': ['concat', 'pattern/', ['get', 'category']] },
		},
		{
			// Where the walls are known, they have their own lines.
			id: 'rooms-line', type: 'line', source: 'shapes', filter: ['all', kind('room'), ['!', ['has', 'outside']], ['!', ['has', 'exact']]],
			paint: { 'line-color': c.roomLine, 'line-width': c.solid ? width(0.3, 1.5) : width(0.4, 3) },
		},
		{
			id: 'areas-line', type: 'line', source: 'shapes', filter: kind('area'), minzoom: 16.5,
			paint: { 'line-color': c.areaLine, 'line-width': 1 },
		},
		{ id: 'stairs', type: 'line', source: 'shapes', filter: onFloor('stair'), minzoom: 16.5, paint: stairsPaint },
		{ id: 'obstacles', type: 'fill', source: 'shapes', filter: onFloor('obstacle'), minzoom: 16, paint: obstaclesPaint },
		{ id: 'obstacles-line', type: 'line', source: 'shapes', filter: onFloor('obstacle'), minzoom: 16, paint: outlines(furnitureLine) },
		{
			id: 'columns', type: 'fill', source: 'shapes', filter: kind('column'), minzoom: 16,
			paint: { 'fill-color': closed },
		},
		{
			id: 'columns-line', type: 'line', source: 'shapes', filter: kind('column'), minzoom: 16,
			paint: { 'line-color': c.wall, 'line-width': width(0.5, 3) },
		},
		{ id: 'between-rooms', type: 'fill', source: 'shapes', filter: between('room'), paint: { 'fill-color': byCategory(c.room, c.room) } },
		{
			id: 'between-rooms-pattern', type: 'fill', source: 'shapes', filter: ['all', between('room'), ['has', 'category']],
			paint: { 'fill-pattern': ['concat', 'pattern/', ['get', 'category']] },
		},
		{ id: 'between-ramps', type: 'fill', source: 'shapes', filter: between('ramp'), paint: { 'fill-color': c.area } },
		{ id: 'between-stairs', type: 'line', source: 'shapes', filter: between('stair'), minzoom: 16.5, paint: stairsPaint },
		{ id: 'between-obstacles', type: 'fill', source: 'shapes', filter: between('obstacle'), minzoom: 16, paint: obstaclesPaint },
		{ id: 'between-obstacles-line', type: 'line', source: 'shapes', filter: between('obstacle'), minzoom: 16, paint: outlines(furnitureLine) },
		{ id: 'doors', type: 'fill', source: 'shapes', filter: kind('door'), paint: { 'fill-color': c.c3nav ? '#ffffff' : c.room } },
		{
			// Above the openings, which can reach up to these buildings.
			id: 'closed-line', type: 'line', source: 'shapes', filter: ['any', kind('closed'), kind('neighbour')],
			paint: { 'line-color': c.wall, 'line-width': width(0.8, 2), 'line-opacity': ['case', kind('neighbour'), c.solid ? 1 : 0, c.solid ? 1 : 0.4] },
		},
		{ id: 'solid', type: 'fill', source: 'shapes', filter: kind('solid'), paint: { 'fill-color': closed } },
		{
			id: 'solid-line', type: 'line', source: 'shapes', filter: kind('solid'),
			layout: { 'line-join': 'round' },
			paint: { 'line-color': c.wall, 'line-width': width(0.5, 3) },
		},
		{
			// Hides the outlines between closed parts that touch each other. In other schemes, their colours differ.
			id: 'seams', type: 'line', source: 'shapes', filter: kind('seam'),
			paint: { 'line-color': c.hall, 'line-width': width(2, 9), 'line-opacity': c.solid ? 1 : 0 },
		},
		{
			id: 'edit-closed', type: 'fill', source: 'shapes', filter: kind('edit-closed'),
			paint: { 'fill-color': closed },
		},
		{
			// About 25 cm wide.
			id: 'edit-walls', type: 'line', source: 'shapes', filter: ['any', kind('edit-closed'), kind('edit-wall')],
			layout: { 'line-join': 'round' },
			paint: { 'line-color': c.wall, 'line-width': width(0.8, 5.5) },
		},
		{
			// Not needed where the closed parts are filled, because these show the shape of the halls, too.
			id: 'walls', type: 'line', source: 'shapes', filter: c.solid ? ['all', kind('hall'), ['!', ['has', 'exact']]] : kind('hall'),
			layout: { 'line-join': 'round' },
			// Shows the shape of the halls from afar. It is not exact, so it makes way for the real walls.
			paint: { 'line-color': c.wall, 'line-width': c.solid ? width(0.8, 2) : width(1.2, 10), 'line-opacity': ['interpolate', ['linear'], ['zoom'], 16.5, 1, 17.2, 0] },
		},
		{
			// A gap in a wall that is drawn before it, also in the outer walls of a hall.
			id: 'edit-doors', type: 'line', source: 'shapes', filter: kind('edit-door'),
			paint: { 'line-color': c.room, 'line-width': c.solid ? width(1.5, 6) : width(1.8, 11) },
		},
		{
			id: 'selected-fill', type: 'fill', source: 'selected',
			paint: { 'fill-color': c.selected, 'fill-opacity': 0.2 },
		},
		{
			id: 'selected-line', type: 'line', source: 'selected',
			paint: { 'line-color': c.selected, 'line-width': 3 },
		},
		{
			// A ring around the symbol of a place that has no shape.
			id: 'selected-point', type: 'circle', source: 'selected', filter: isPoint,
			paint: { 'circle-radius': 15, 'circle-color': c.selected, 'circle-opacity': 0.2, 'circle-stroke-color': c.selected, 'circle-stroke-width': 3 },
		},
		{
			id: 'route-halo', type: 'line', source: 'route', filter: ['all', kind('path'), ['get', 'here']],
			layout: { 'line-join': 'round', 'line-cap': 'round' },
			paint: { 'line-color': c.halo, 'line-width': 10 },
		},
		{
			id: 'route-path', type: 'line', source: 'route', filter: kind('path'),
			layout: { 'line-join': 'round', 'line-cap': 'round', 'line-sort-key': ['case', ['get', 'here'], 1, 0] },
			paint: { 'line-color': ui.accent, 'line-width': 5, 'line-opacity': ['case', ['get', 'here'], 1, 0.25] },
		},
		{
			id: 'route-join', type: 'line', source: 'route', filter: ['all', kind('join'), ['get', 'here']],
			paint: { 'line-color': ui.accent, 'line-width': 4, 'line-dasharray': [0.8, 1.2] },
		},
		{
			id: 'route-ends', type: 'circle', source: 'route', filter: ['all', ['in', ['get', 'kind'], ['literal', ['start', 'end']]], ['get', 'here']],
			paint: {
				'circle-radius': 8, 'circle-stroke-width': 4, 'circle-stroke-color': ui.accent,
				'circle-color': ['case', kind('end'), ui.accent, c.halo],
			},
		},
	];

	const label = (id: string, filter: ExpressionSpecification, from: number, to: number, layout: SymbolLayerSpecification['layout']): LayerSpecification => ({
		id: `labels-${id}`, type: 'symbol', source: 'labels', filter, minzoom: from, maxzoom: to,
		layout: { 'symbol-sort-key': ['get', 'order'], ...layout },
		paint: { 'text-color': c.text, 'text-halo-color': c.halo, 'text-halo-width': 1.6 },
	});
	for (const { tier, symbol, full, text, end = 24, size } of LABELS) {
		const inTier: ExpressionSpecification = ['==', ['get', 'tier'], tier];
		const withSymbol: ExpressionSpecification = ['all', inTier, ['has', 'icon']];
		const largest = Math.min(1, size / 15);
		const words = {
			'text-field': ['get', 'label'] as ExpressionSpecification,
			'text-font': ['noto_sans_bold'],
			'text-size': size,
			'text-max-width': 8,
			'text-padding': 1,
		};
		layers.push(
			// Without a symbol, the text itself marks the place.
			label(`${tier}-text`, ['all', inTier, ['!', ['has', 'icon']]], text, end, words),
			label(`${tier}-beside`, withSymbol, text, end, {
				...words,
				'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
				'text-radial-offset': 0.95,
				'text-justify': 'auto',
			}),
			// Every symbol is always there, only texts make way for each other and for the symbols. The symbols have
			// their own layer, because otherwise MapLibre fades them out and in again when the text appears.
			label(`${tier}-symbol`, withSymbol, symbol, end, {
				'icon-image': ['get', 'icon'],
				// Grows as fast as the map, so that the distances between the symbols look the same.
				'icon-size': full ? ['interpolate', ['exponential', 2], ['zoom'], symbol, DOT, full, largest] : largest,
				'icon-padding': 0,
				'icon-allow-overlap': true,
			}),
		);
	}
	layers.push({
		// The symbol in the ring is always large and in front of the others, also where the normal ones are still dots.
		id: 'labels-selected', type: 'symbol', source: 'selected', filter: ['all', isPoint, ['has', 'icon']],
		layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
	});
	return layers;
}
