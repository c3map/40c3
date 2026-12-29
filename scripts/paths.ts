/**
 * Collects the main paths of the venue from c3nav's public route search into map/routes/collected.geojsonl,
 * with 100 requests, one at a time. Run it by hand if the paths have changed, not regularly.
 * With --reuse, it only converts the answers in data/routes.json again, for example after adding some.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { Point } from '../src/venue/format.ts';
import { formatLines } from './lines.ts';
import { COLLECTED, readMap, writeGenerated } from './map.ts';
import { joinRoutes, linesOf, type RouteAnswer } from './network.ts';

const API = process.env.C3NAV_API ?? 'https://40c3.c3nav.de/api/v2';
const HEADERS = { 'X-API-Key': 'anonymous', 'Content-Type': 'application/json' };
/** Requests between the places that are furthest from all known paths. */
const TARGETED = 80;
/** Requests between random places. They find connections that the others miss. */
const RANDOM = 20;
/** Milliseconds between two requests, so that c3nav's server has time for its visitors. */
const PAUSE = 1000;

interface Place {
	id: number;
	level: number;
	x: number;
	y: number;
	/** Distance to the nearest known point on the same floor. */
	gap: number;
}
interface Collection {
	mapUpdate: string;
	answers: RouteAnswer[];
}

const ANSWERS = new URL('../data/routes.json', import.meta.url);
/** Without our corrections, because c3nav does not know them. */
const { info, levels, rooms, areas, places: points, toLngLat } = readMap({ withEdits: false });

async function collect(): Promise<Collection> {
	const floorOf = (level: number) => levels.find((l) => l.id === level)?.on_top_of ?? level;
	const floorOfRoom = new Map(rooms.map((r) => [r.id, floorOf(r.level)]));
	let places = [...rooms, ...areas, ...points].flatMap(({ id, level, geometry, label_at }): Place[] => {
		const point = geometry.type === 'Point' ? geometry.coordinates as Point : label_at;
		return point ? [{ id, level: floorOf(level), x: point[0], y: point[1], gap: Infinity }] : [];
	});
	const answers: RouteAnswer[] = [];
	let failures = 0;

	async function ask(from: Place, to: Place): Promise<void> {
		await new Promise((done) => setTimeout(done, PAUSE));
		const response = await fetch(`${API}/routing/route/`, {
			method: 'POST', headers: HEADERS, signal: AbortSignal.timeout(30_000),
			body: JSON.stringify({ origin: from.id, destination: to.id }),
		});
		// A single place can cause an error, but the server should not be bothered while it has a problem.
		failures = response.status >= 500 ? failures + 1 : 0;
		if (response.status === 429 || failures > 1) throw new Error(`c3nav answers with HTTP ${response.status}, stopping.`);
		const result: RouteAnswer | undefined = response.ok ? (await response.json()).result : undefined;
		if (!result) {
			places = places.filter((p) => p !== from && p !== to);
			return;
		}
		answers.push(result);
		from.gap = to.gap = 0;
		let floor: number | undefined;
		for (const { space, coordinates: [x, y] } of result.items) {
			if (space) floor = floorOfRoom.get(space.id);
			for (const p of places) if (p.level === floor) p.gap = Math.min(p.gap, Math.hypot(p.x - x, p.y - y));
		}
	}

	for (let i = 0; i < TARGETED; i++) {
		const [from, ...others] = [...places].sort((a, b) => b.gap - a.gap || a.id - b.id);
		await ask(from, others.find((p) => p.level !== from.level || Math.hypot(p.x - from.x, p.y - from.y) > 40)!);
	}
	const random = () => places[Math.floor(Math.random() * places.length)];
	for (let i = 0; i < RANDOM; i++) await ask(random(), random());
	console.log(`${answers.length} routes, no place is more than ${Math.max(...places.map((p) => p.gap)).toFixed(0)} m from a path.`);
	return { mapUpdate: info.mapUpdate, answers };
}

const reuse = process.argv.includes('--reuse');
const collection: Collection = reuse ? JSON.parse(readFileSync(ANSWERS, 'utf8')) : await collect();
if (!reuse) writeFileSync(ANSWERS, JSON.stringify(collection));

const network = joinRoutes(collection.answers);
const labels = new Map(rooms.map((r) => [r.id, levels.find((l) => l.id === r.level)?.label]));
writeGenerated(COLLECTED, formatLines(linesOf(network, toLngLat, (room) => labels.get(room))), collection.mapUpdate);
console.log(`map/${COLLECTED}: ${network.edges.length} connections between ${network.nodes.length} points`);
