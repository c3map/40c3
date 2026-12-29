/**
 * Lists our corrections in map/ that somebody has to look at, in Markdown for a GitHub issue: c3nav has changed the same
 * thing since the last commit of map/c3nav/, or has removed the object. It asks c3nav for nothing, so it is only useful
 * between "npm run fetch" and the next commit.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { outdatedEdits, type Folder } from './edits.ts';
import { parseLines, type Line } from './lines.ts';
import { C3NAV, readEdits } from './map.ts';

const FILES: Partial<Record<Folder, string[]>> = {
	places: ['places'],
	areas: ['rooms', 'areas', 'openings'],
	furniture: ['furniture', 'columns', 'ramps', 'stairs'],
};
const now = (name: string) => readFileSync(new URL(name, C3NAV), 'utf8');
const committed = (name: string) => execFileSync('git', ['show', `HEAD:./${name}`], { cwd: C3NAV, encoding: 'utf8', maxBuffer: 1e8 });

for (const [folder, names] of Object.entries(FILES)) {
	const read = (from: (name: string) => string) => names.flatMap((name) => parseLines<Line>(from(`${name}.geojsonl`), name));
	for (const { id, name, changes } of outdatedEdits(readEdits(folder as Folder), read(committed), read(now))) {
		// As code, because the names come from c3nav, and GitHub would for example notify people whose name is in them.
		const object = `\`${id}\`${name ? ` (\`${name.replaceAll('`', '')}\`)` : ''}`;
		console.log(`- ${object} in \`map/${folder}/\`: ${changes[0] === 'removed' ? 'c3nav no longer has it' : `c3nav has changed its ${changes.join(', ')}`}`);
	}
}
