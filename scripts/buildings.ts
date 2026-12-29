/** The buildings on every floor, with their outlines from OpenStreetMap. */
import type { Point } from '../src/venue/format.ts';
import { inside } from '../src/venue/geometry.ts';
import type { VenueMap } from './map.ts';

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
const HIGHEST: Record<string, string> = { A1: '3', A2: '1', A3: '1', A4: '3', 'way/54048757': '3', 'way/396533946': '3' };
const USUALLY_HIGHEST = '2';

export function readBuildings({ levels, rooms, halls, toLocal }: VenueMap): Building[] {
	const used = rooms.flatMap((r) => (r.label_at ? [{ level: levels.find((l) => l.id === r.level)?.on_top_of ?? r.level, point: r.label_at }] : []));
	const floors = levels.filter((l) => !l.on_top_of).sort((a, b) => a.altitude - b.altitude);
	return halls.flatMap(({ id, properties: { name, building }, geometry }) => {
		const ring = (geometry!.coordinates as Point[][])[0].map(([lng, lat]) => toLocal(lng, lat));
		const hallLevels = new Set(used.filter((u) => inside(u.point, ring)).map((u) => u.level));
		const isHall = name && hallLevels.size > 0;
		const highest = HIGHEST[name] ?? HIGHEST[id!] ?? USUALLY_HIGHEST;
		const top = floors.findIndex((f) => f.label === highest);
		return floors.flatMap(({ id: level }, i): Building[] => {
			// One can walk below a roof.
			if (building === 'roof' && i === 0) return [];
			if (i > top && !hallLevels.has(level)) return [];
			return [{ level, kind: !isHall ? 'neighbour' : hallLevels.has(level) ? 'hall' : 'closed', ring }];
		});
	});
}
