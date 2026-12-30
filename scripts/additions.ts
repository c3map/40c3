/** Adds new lines to the files in map/, for the editor while developing and for the issues that it writes on GitHub. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { CORRECTIONS, DRAWN_PATHS, type Addition } from '../src/edit/proposal.ts';
import { checkAddition, checkCorrection } from './edits.ts';
import { formatLines, parseLines, type Line } from './lines.ts';
import { MAP, readCategories, readMap, type VenueMap } from './map.ts';

type Check = (data: unknown) => Line;
/** Only places have an id that says if they are the same. */
const keyOf = (line: Line, file: string) => (file.startsWith('places/') ? line.id : JSON.stringify(line));

/** Adds lines at the end of the text of a file, if they are valid and not there yet. */
export function append(text: string, lines: string, file: string, check: Check): { text: string; added: Line[] } {
	const known = new Set(parseLines(text, 'the file', check).map((line) => keyOf(line, file)));
	const added: Line[] = [];
	const data = parseLines(lines, 'the new lines', (data) => {
		const line = check(data);
		const key = keyOf(line, file);
		if (known.has(key)) throw new Error(`it is already there${file.startsWith('places/') ? ', with the same "id" or at the same position' : ''}.`);
		known.add(key);
		added.push(line);
		return data;
	});
	return { text: `${text}${text && !text.endsWith('\n') ? '\n' : ''}${formatLines(data)}`, added };
}

export interface Added {
	file: string;
	line: Line;
}
/** Returns the new lines, and the map before and after. If one of them has a mistake, no file is changed. */
export function addLines(additions: Addition[]): { added: Added[]; before: VenueMap; after: VenueMap } {
	const categories = readCategories();
	const checkOf = (file: string): Check => {
		if (file === CORRECTIONS) return (data) => checkCorrection(data, () => undefined).line;
		if (file === DRAWN_PATHS) return (data) => checkAddition('routes', data);
		const category = categories.find((c) => file === `places/${c.id}.geojsonl`);
		if (category) return (data) => checkAddition('places', data, category);
		throw new Error(`"map/${file}" cannot be changed like this. Possible are ${CORRECTIONS}, ${DRAWN_PATHS}, and the file of every category in places/.`);
	};
	const old = new Map<string, string>();
	const now = new Map<string, string>();
	const added: Added[] = [];
	for (const { file, lines } of additions) {
		const check = checkOf(file);
		const url = new URL(file, MAP);
		if (!old.has(file)) old.set(file, existsSync(url) ? readFileSync(url, 'utf8') : '');
		const result = append(now.get(file) ?? old.get(file)!, lines, file, check);
		now.set(file, result.text);
		added.push(...result.added.map((line) => ({ file, line })));
	}
	if (!added.length) throw new Error('There is nothing new.');

	const write = (files: Map<string, string>) => files.forEach((text, file) => writeFileSync(new URL(file, MAP), text));
	const before = readMap();
	write(now);
	try {
		const after = readMap();
		const problem = after.problems.find((p) => !before.problems.includes(p));
		if (problem) throw new Error(problem);
		return { added, before, after };
	} catch (error) {
		write(old);
		throw error;
	}
}
