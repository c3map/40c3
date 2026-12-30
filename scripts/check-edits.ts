/**
 * Lists our corrections in map/ that somebody has to look at, in Markdown for a GitHub issue: c3nav has changed the same
 * thing since the last commit of map/c3nav/, or has removed the object. It asks c3nav for nothing, so it is only useful
 * between "npm run fetch" and the next commit.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { outdatedEdits } from './edits.ts';
import { parseLines, type Line } from './lines.ts';
import { C3NAV, C3NAV_FILES, readCorrections } from './map.ts';

const FILES = Object.values(C3NAV_FILES).flatMap((files) => Object.keys(files)).map((name) => `${name}.geojsonl`);
const now = (name: string) => readFileSync(new URL(name, C3NAV), 'utf8');
const committed = (name: string) => execFileSync('git', ['show', `HEAD:./${name}`], { cwd: C3NAV, encoding: 'utf8', maxBuffer: 1e8 });
const read = (from: (name: string) => string) => FILES.flatMap((name) => parseLines<Line>(from(name), name));

// The paths are not from c3nav's data, but from "npm run paths".
const corrections = readCorrections().filter((c) => c.folder !== 'routes').map((c) => c.line);
for (const { id, name, changes } of corrections.length ? outdatedEdits(corrections, read(committed), read(now)) : []) {
	// As code, because the names come from c3nav, and GitHub would for example notify people whose name is in them.
	const object = `\`${id}\`${name ? ` (\`${name.replaceAll('`', '')}\`)` : ''}`;
	console.log(`- ${object}: ${changes[0] === 'removed' ? 'c3nav no longer has it' : `c3nav has changed its ${changes.join(', ')}`}`);
}
