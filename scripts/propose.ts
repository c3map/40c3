/**
 * Adds the places of an issue to map/places/. The editor has written the issue, but anybody could have changed it. So its
 * text is only read as data, and has to follow the same rules as everything in map/. It comes from the standard input.
 * Prints a list of the places in Markdown for the pull request, or what is wrong.
 */
import { readFileSync } from 'node:fs';
import { readBody } from '../src/edit/proposal.ts';
import { addPlaces } from './additions.ts';
import { readCategories, readMap } from './map.ts';

/** As code, because otherwise GitHub would for example notify people whose name is in it. */
const asCode = (text: string) => `\`${text.replaceAll('`', '').replace(/\s+/g, ' ')}\``;

try {
	const additions = readBody(readFileSync(0, 'utf8'));
	if (!additions.length) throw new Error('There are no lines for a file in map/places/.');
	const places = addPlaces(additions);
	const categories = new Map(readCategories().map((c) => [c.id, c.name]));
	const levels = new Map(readMap().levels.map((l) => [l.id, l]));
	for (const { name, description, category, level, geometry } of places) {
		const [x, y] = geometry.coordinates as number[];
		const kind = categories.get(category!)!;
		const { label, on_top_of: below } = levels.get(level)!;
		const link = `https://40c3.c3map.de/#pin=${below ?? level}:${x.toFixed(1)}:${y.toFixed(1)}`;
		console.log(`- ${kind}${name === kind ? '' : ` ${asCode(name)}`} on [floor ${label}](${link})${description ? `: ${asCode(description)}` : ''}`);
	}
} catch (error) {
	console.log((error as Error).message);
	process.exitCode = 1;
}
