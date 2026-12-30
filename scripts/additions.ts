/** Adds new places to map/places/, for the editor while developing and for the issues that it writes on GitHub. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Addition } from '../src/edit/proposal.ts';
import { checkAddition } from './edits.ts';
import { formatLines, parseLines, type Line } from './lines.ts';
import { MAP, readCategories, readMap, type Place } from './map.ts';

/** Adds lines at the end of the text of a file, if they are valid and not there yet. */
export function append(text: string, lines: string, check: (data: unknown) => Line): { text: string; ids: Line['id'][] } {
	const known = new Set(parseLines(text, 'the file', check).map((line) => line.id));
	const ids: Line['id'][] = [];
	const added = parseLines(lines, 'the new places', (data) => {
		const { id } = check(data);
		if (known.has(id)) throw new Error('it is already there, with the same "id" or at the same position.');
		known.add(id);
		ids.push(id);
		return data;
	});
	return { text: `${text}${text && !text.endsWith('\n') ? '\n' : ''}${formatLines(added)}`, ids };
}

/** Returns the new places. If one of them has a mistake, no file is changed. */
export function addPlaces(additions: Addition[]): Place[] {
	const categories = readCategories();
	const before = new Map<string, string>();
	const after = new Map<string, string>();
	const added = new Set<unknown>();
	for (const { file, lines } of additions) {
		const category = categories.find((c) => file === `places/${c.id}.geojsonl`);
		if (!category) throw new Error(`"map/${file}" is not a file for places. There is one for every category in map/categories.jsonl.`);
		const url = new URL(file, MAP);
		if (!before.has(file)) before.set(file, existsSync(url) ? readFileSync(url, 'utf8') : '');
		const { text, ids } = append(after.get(file) ?? before.get(file)!, lines, (data) => checkAddition('places', data, category));
		after.set(file, text);
		for (const id of ids) added.add(id);
	}
	if (!added.size) throw new Error('There are no new places.');

	const write = (files: Map<string, string>) => files.forEach((text, file) => writeFileSync(new URL(file, MAP), text));
	const known = new Set(readMap().problems);
	write(after);
	try {
		const { places, problems } = readMap();
		const problem = problems.find((p) => !known.has(p));
		if (problem) throw new Error(problem);
		return places.filter((place) => added.has(place.id));
	} catch (error) {
		write(before);
		throw error;
	}
}
