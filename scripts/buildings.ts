/** The buildings on every floor, with their outlines from OpenStreetMap. */
import { readFileSync } from 'node:fs';
import type { Point } from '../src/venue/format.ts';
import { inside } from '../src/venue/geometry.ts';
import { exactInverse } from './projection.ts';

const parse = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const read = (name: string) => parse(`../data/${name}.json`);

export interface Building {
	level: number;
	/** The event uses rooms of a "hall" on this floor. It only uses other floors of a "closed" one, and nothing of a "neighbour". */
	kind: 'hall' | 'closed' | 'neighbour';
	/** In metres. */
	ring: Point[];
}

/**
 * The highest floor on which a building still stands, by its name or its id in OpenStreetMap, which knows no heights
 * here. Found with "npm run compare".
 */
const HIGHEST: Record<string, string> = { A1: '3', A2: '1', A3: '1', A4: '3', 54048757: '3', 396533946: '3' };
const USUALLY_HIGHEST = '2';

export function readBuildings(): Building[] {
	const toLocal = exactInverse(read('projection'));
	const levels: any[] = read('levels');
	const points = new Map<number, [level: number, x: number, y: number] | undefined>(read('locations').map((l: any) => [l.id, l.point]));
	const used = (read('spaces') as any[]).flatMap((s): { level: number; point: Point }[] => {
		const point = points.get(s.id);
		return point ? [{ level: levels.find((l) => l.id === s.level)?.on_top_of ?? s.level, point: [point[1], point[2]] }] : [];
	});
	const floors = levels.filter((l) => !l.on_top_of).sort((a, b) => a.base_altitude - b.base_altitude);
	return (parse('halls.json') as any[]).flatMap((building) => {
		const ring: Point[] = building.geometry.map((p: any) => toLocal(p.lon, p.lat));
		const hallLevels = new Set(used.filter((u) => inside(u.point, ring)).map((u) => u.level));
		const isHall = building.tags.name && hallLevels.size > 0;
		const highest = HIGHEST[building.tags.name] ?? HIGHEST[building.id] ?? USUALLY_HIGHEST;
		const top = floors.findIndex((f) => f.short_label === highest);
		return floors.flatMap(({ id: level }, i): Building[] => {
			// One can walk below a roof.
			if (building.tags.building === 'roof' && i === 0) return [];
			if (i > top && !hallLevels.has(level)) return [];
			return [{ level, kind: !isHall ? 'neighbour' : hallLevels.has(level) ? 'hall' : 'closed', ring }];
		});
	});
}
