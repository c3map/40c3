/** Collects the Material Symbols used by the current map into src/map/icons.json. */
import { readFileSync, writeFileSync } from 'node:fs';
import type { Venue } from '../src/venue/format.ts';

const venue: Venue = JSON.parse(readFileSync(new URL('../public/venue.json', import.meta.url), 'utf8'));
const names = [...new Set(venue.locations.flatMap((l) => l.icon ?? []))].sort();
const icons: Record<string, string> = {};
for (const name of names) {
	try {
		const url = new URL(`../node_modules/@material-symbols/svg-400/outlined/${name}-fill.svg`, import.meta.url);
		icons[name] = readFileSync(url, 'utf8').match(/ d="([^"]+)"/)![1];
	} catch {
		console.warn(`No symbol for "${name}"; the viewer will show a dot.`);
	}
}
writeFileSync(new URL('../src/map/icons.json', import.meta.url), JSON.stringify(icons, null, '\t') + '\n');
console.log(`src/map/icons.json: ${Object.keys(icons).length} icons`);
