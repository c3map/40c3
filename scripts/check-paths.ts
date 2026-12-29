/**
 * Checks whether the collected paths in scripts/paths.json still fit the map, and lists the places where they do not, in
 * Markdown for a GitHub issue. It asks c3nav for nothing and needs the files of "npm run data".
 * With --accept, it adds the places to scripts/misfits.json. Do this after looking at them, if they do no harm.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { decodePath, type Shape, type Venue } from '../src/venue/format.ts';
import { findMisfits, withoutKnown, type Known, type Misfit, type Obstacle, type Room } from './misfits.ts';

const PAGE = 'https://40c3.c3map.de/';
/** An issue with more places would not be read anyway. */
const MOST = 30;
const KNOWN = new URL('misfits.json', import.meta.url);

const parse = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const venue: Venue = parse('../public/venue.json');
const footprints: Record<string, any> = parse('../data/footprints.json');

const rooms = new Map<number, Room>(parse('../data/spaces.json').map((s: any) => [
	s.id, { level: s.level, name: s.title, outline: (s.geometry ?? footprints[s.id]).coordinates[0] },
]));
const obstacles = (kind: Obstacle['kind'], shapes: Shape[] = []) =>
	shapes.map(([level, rings]): Obstacle => ({ kind, level, rings: rings.map((ring) => decodePath(ring, true)) }));
const all = findMisfits(parse('paths.json'), rooms, [
	...obstacles('wall', venue.walls), ...obstacles('column', venue.columns), ...obstacles('furniture', venue.obstacles),
]);
const known: Known[] = parse('misfits.json');
const found = withoutKnown(all, known);

if (process.argv.includes('--accept')) {
	const list = all.map(({ path, kind, size }): Known => {
		const note = known.find((k) => k.path === path && k.kind === kind)?.note;
		return { path, kind, size: Number(size.toFixed(2)), ...(note && { note }) };
	});
	writeFileSync(KNOWN, `[\n${list.map((k) => `\t${JSON.stringify(k)}`).join(',\n')}\n]\n`);
	console.log(`scripts/misfits.json: ${list.length} known places, ${found.length} of them new`);
} else {
	const TEXTS: Record<Misfit['kind'], (size: string) => string> = {
		'missing room': () => 'the room no longer exists',
		'outside of its room': (size) => `a point is ${size} m outside of its room`,
		wall: (size) => `${size} m through a wall or a closed part`,
		column: (size) => `${size} m through a column`,
		furniture: (size) => `${size} m through furniture`,
	};
	for (const { path, kind, size, level, at, rooms: names } of found.slice(0, MOST)) {
		const floor = venue.levels.find((l) => l.id === level)?.parent ?? level;
		// As code, because the names come from c3nav, and GitHub would for example notify people whose name is in them.
		const place = names.map((name) => `\`${name.replaceAll('`', '')}\``).join(' to ');
		const position = at.map((v) => v.toFixed(1)).join(':');
		console.log(`- ${floor === undefined ? place : `[${position}](${PAGE}#pin=${floor}:${position}) in ${place}`}: ${TEXTS[kind](size.toFixed(1))} (path ${path})`);
	}
	if (found.length > MOST) console.log(`- and ${found.length - MOST} more`);
}
