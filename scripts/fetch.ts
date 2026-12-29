/**
 * Downloads the map from the c3nav API into map/c3nav/. If the map has not changed, it only notes the time of this check.
 * Set C3NAV_API_KEY to use a personal key instead of guest access. Then the map gets into data/c3nav/, which is not part of
 * the repository.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { convertMap, type MapInfo } from './c3nav.ts';
import { C3NAV } from './map.ts';

const API = process.env.C3NAV_API ?? 'https://40c3.c3nav.de/api/v2';
const KEY = process.env.C3NAV_API_KEY ?? 'anonymous';
const PARALLEL = 4; // be kind to the server
const DATA = new URL('../data/', import.meta.url);

async function get(path: string): Promise<any> {
	for (let attempt = 1; ; attempt++) {
		try {
			const response = await fetch(`${API}/${path}`, {
				headers: { 'X-API-Key': KEY },
				signal: AbortSignal.timeout(60_000),
			});
			if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
			return await response.json();
		} catch (error) {
			if (attempt === 3) throw error;
			await new Promise((r) => setTimeout(r, 1000 * attempt));
		}
	}
}

async function inParallel<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const i = next++;
			results[i] = await run(items[i]);
		}
	};
	await Promise.all(Array.from({ length: PARALLEL }, worker));
	return results;
}

await mkdir(DATA, { recursive: true });
await mkdir(C3NAV, { recursive: true });

const update = (await get('updates/fetch/')).last_map_update as string;
const checkedAt = new Date().toISOString();
// Not next to the map, because that would be a change in the repository every hour.
const noteCheck = () => writeFile(new URL('checked.json', DATA), JSON.stringify({ mapUpdate: update, checkedAt }));
const previous: MapInfo | null = await readFile(new URL('map.json', C3NAV), 'utf8').then(JSON.parse, () => null);
if (previous?.mapUpdate === update && !process.argv.includes('--force')) {
	await noteCheck();
	console.log(`Map ${update} is already up to date (use --force to download again).`);
	process.exit(0);
}

const endpoints: Record<string, string> = {
	settings: 'map/settings/',
	projection: 'map/projection/',
	locations: 'map/locations/full/',
	levels: 'mapdata/levels/',
	labelsettings: 'mapdata/labelsettings/',
	locationgroups: 'mapdata/locationgroups/',
	locationgroupcategories: 'mapdata/locationgroupcategories/',
};
for (const name of ['spaces', 'areas', 'pois', 'stairs', 'ramps', 'holes', 'columns', 'obstacles', 'lineobstacles']) {
	endpoints[name] = `mapdata/${name}/?geometry=true`;
}

const names = Object.keys(endpoints);
const results = await inParallel(names, (name) => get(endpoints[name]));
const files = Object.fromEntries(names.map((name, i) => [name, results[i]]));

// Guests do not get room outlines, but c3nav offers a simplified rectangle for each room.
const hidden = files.spaces.filter((space: any) => !space.geometry);
const footprints = await inParallel(hidden, (space: any) => get(`map/locations/${space.id}/geometry/`));
files.footprints = Object.fromEntries(footprints.map((f) => [f.id, f.geometry]));

// A mistake of the server must not empty the map.
for (const name of ['spaces', 'areas', 'pois', 'levels', 'locations']) if (!files[name].length) throw new Error(`c3nav has sent no ${name}.`);
for (const [name, content] of Object.entries(convertMap(files, update, new Date().toISOString()))) await writeFile(new URL(name, C3NAV), content);
await noteCheck();
console.log(`Downloaded map ${update}: ${files.spaces.length} rooms, ${hidden.length} of them simplified.`);
