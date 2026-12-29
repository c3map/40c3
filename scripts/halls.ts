/**
 * Downloads the outer walls of the halls and their neighbours from OpenStreetMap into map/walls/halls.geojsonl. They hardly
 * ever change, so this is not part of the hourly update. The Overpass server also refuses connections from GitHub Actions.
 */
import { formatLines, type Line } from './lines.ts';
import { HALLS, writeGenerated } from './map.ts';

/** Buildings next to the halls that help to recognise the surroundings: a hotel, a shop and two roofs. */
const NEIGHBOURS = [315491783, 54048757, 396533946, 396533952];

const query = `[out:json][timeout:30];
	(
		way["building"]["name"~"^([AB][1-7]|Eingang Ost)$"](53.5585,9.968,53.5650,9.986);
		way(id:${NEIGHBOURS});
	);
	out geom;`;
const response = await fetch('https://overpass-api.de/api/interpreter', {
	method: 'POST',
	headers: { 'User-Agent': 'venue-map' },
	body: new URLSearchParams({ data: query }),
	signal: AbortSignal.timeout(40_000),
});
if (!response.ok) throw new Error(`Overpass: HTTP ${response.status}`);
const { elements } = await response.json();
if (!elements?.length) throw new Error('Overpass returned no halls.');
writeGenerated(HALLS, formatLines(elements.map(({ id, tags, geometry }: any): Line => ({
	type: 'Feature', id: `way/${id}`,
	properties: { ...(tags.name && { name: tags.name }), building: tags.building },
	geometry: { type: 'Polygon', coordinates: [geometry.map((p: any) => [p.lon, p.lat])] },
}))));
console.log(`Downloaded the outlines of ${elements.length} halls and other buildings.`);
