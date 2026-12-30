/**
 * Adds the lines of an issue to the files in map/. The editor has written the issue, but anybody could have changed it. So
 * its text is only read as data, and has to follow the same rules as everything in map/. It comes from the standard input.
 * Prints a list of the changes in Markdown for the pull request, or what is wrong.
 */
import { readFileSync } from 'node:fs';
import { CORRECTIONS, DRAWN_PATHS, readBody } from '../src/edit/proposal.ts';
import { addLines, type Added } from './additions.ts';
import type { Item, VenueMap } from './map.ts';

/** As code, because otherwise GitHub would for example notify people whose name is in it. */
const asCode = (text: string) => `\`${text.replaceAll('`', '').replace(/\s+/g, ' ')}\``;

/** A link to a position on the map. Levels between two floors belong to the one below. */
function floorAt({ levels }: VenueMap, level: number, [x, y]: number[]): string {
	const { label, on_top_of: below } = levels.find((l) => l.id === level)!;
	return `[floor ${label}](https://40c3.c3map.de/#pin=${below ?? level}:${x.toFixed(1)}:${y.toFixed(1)})`;
}
const firstOf = (coordinates: any): number[] => (typeof coordinates[0] === 'number' ? coordinates : firstOf(coordinates[0]));

function describe({ file, line }: Added, before: VenueMap, after: VenueMap): string {
	const { note, hidden, ...properties } = line.properties;
	const because = note ? `: ${asCode(note)}` : '';
	if (file === CORRECTIONS) {
		const { rooms, areas, places, furniture, columns, ramps, stairs, openings, paths } = before;
		const item = ([rooms, areas, places, furniture, columns, ramps, stairs, openings, paths] as Item[][]).flat().find((i) => i.id === line.id);
		const names = [...Object.keys(properties), ...(line.geometry ? ['position'] : [])].join(', ');
		const what = `${paths.some((p) => p.id === line.id) ? 'path ' : ''}${asCode(String(line.id))}`;
		return `${hidden ? 'Remove' : 'Correct'} ${what}${item ? ` on ${floorAt(before, item.level, firstOf(item.geometry.coordinates))}` : ''}${hidden ? '' : ` (${names || 'nothing'})`}${because}`;
	}
	if (file === DRAWN_PATHS) {
		const { kind = 'walk', level, to_level = level } = properties;
		const points = line.geometry!.coordinates as number[][];
		const [from, to] = [[level, points[0]], [to_level, points.at(-1)!]].map(([label, [lng, lat]]) =>
			floorAt(after, after.levels.find((l) => l.label === label)!.id, after.toLocal(lng, lat)));
		return `New path (${kind}) from ${from} to ${to}${because}`;
	}
	const { name, description, category, level, geometry } = after.places.find((p) => p.id === line.id)!;
	const kind = after.ownCategories.find((c) => c.id === category)!.name;
	return `New ${kind}${name === kind ? '' : ` ${asCode(name)}`} on ${floorAt(after, level, firstOf(geometry.coordinates))}${description ? `: ${asCode(description)}` : ''}`;
}

try {
	const additions = readBody(readFileSync(0, 'utf8'));
	if (!additions.length) throw new Error('There are no lines for a file in map/.');
	const { added, before, after } = addLines(additions);
	for (const one of added) console.log(`- ${describe(one, before, after)}`);
} catch (error) {
	console.log((error as Error).message);
	process.exitCode = 1;
}
