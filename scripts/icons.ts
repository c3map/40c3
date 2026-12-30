/** Collects the Material Symbols of the current map and of all our categories into src/map/icons.json. */
import { readFileSync, writeFileSync } from 'node:fs';
import type { Venue } from '../src/venue/format.ts';
import { readCategories, symbolFile } from './map.ts';

const venue: Venue = JSON.parse(readFileSync(new URL('../public/venue.json', import.meta.url), 'utf8'));
const names = [...new Set([...venue.locations.flatMap((l) => l.icon ?? []), ...readCategories().map((c) => c.icon)])].sort();
const icons: Record<string, string> = {};
for (const name of names) {
	try {
		icons[name] = readFileSync(symbolFile(name), 'utf8').match(/ d="([^"]+)"/)![1];
	} catch {
		console.warn(`No symbol for "${name}"; the viewer will show a dot.`);
	}
}
writeFileSync(new URL('../src/map/icons.json', import.meta.url), JSON.stringify(icons, null, '\t') + '\n');
console.log(`src/map/icons.json: ${Object.keys(icons).length} icons`);
