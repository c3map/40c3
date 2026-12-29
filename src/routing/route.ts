/** Calculates routes in the browser, so that they also work offline. */
import { decodePath, OWN_IDS, WAYS, type Location, type Point, type Venue, type Way } from '../venue/format.ts';
import { inside, nearestOn } from '../venue/geometry.ts';
import { mainLevel, surroundings } from '../venue/places.ts';
import { createFloor, type Floor, type Target, type Walk } from './floor.ts';
import { planOf } from './plan.ts';

/** Where a route starts or ends. */
export interface Stop {
	name: string;
	/** Floor, never an intermediate level. */
	level: number;
	/** Outlines, or a single point, in metres. */
	shapes: Point[][];
	/** The room it is, or is in. */
	room?: number;
	/** For links to this page: a location id, or a level id with coordinates. */
	key: string;
	/** For links to c3nav. */
	official: string;
	location?: Location;
}

export interface Step {
	text: string;
	/** Metres walked until the next step. */
	distance: number;
}

export interface Route {
	/** Metres. */
	distance: number;
	/** Seconds. */
	duration: number;
	/** The line, cut wherever it changes floors. */
	parts: { level: number; points: Point[] }[];
	/** From the places to the nearest path. The exact way is not known there. */
	joins: { level: number; points: Point[] }[];
	steps: Step[];
}

/** Metres per second. c3nav's own times also result in this speed. */
const SPEED = 1;
/** Further away from all paths and free floors, a place counts as unreachable. */
const MAX_JOIN = 45;
/** All paths that are at most this much further away than the nearest one are possible starts, in metres. */
const JOIN_TOLERANCE = 8;
/** Shorter walks are not worth a step of their own, in metres. */
const LANDING = 8;
/** Elevators are only used if there is no other way, like in c3nav. */
const ELEVATOR_PENALTY = 100_000;

export function stopAtLocation(venue: Venue, location: Location): Stop {
	const outlines = [...venue.areas, ...venue.rooms].filter((s) => s[2] === location.id).map((s) => decodePath(s[1][0], true));
	const point = location.point?.map((v) => v / 100) as Point | undefined;
	return {
		name: location.en,
		level: mainLevel(venue, location.level),
		shapes: outlines.length ? outlines : point ? [[point]] : [],
		room: location.type === 'space' ? location.id : location.room,
		key: String(location.id),
		// c3nav does not know the places that we have added.
		official: location.id >= OWN_IDS && point ? positionInC3nav(venue, mainLevel(venue, location.level), point) : encodeURIComponent(location.slug ?? location.id),
		location,
	};
}

const positionInC3nav = (venue: Venue, level: number, [x, y]: Point) =>
	`c:${venue.levels.find((l) => l.id === level)?.index}:${x.toFixed(1)}:${y.toFixed(1)}`;

export function stopAtPoint(venue: Venue, level: number, [x, y]: Point): Stop {
	const { near, room } = surroundings(venue, level, [x, y]);
	const place = near ?? room;
	const position = `${x.toFixed(1)}:${y.toFixed(1)}`;
	return {
		name: place ? `Point ${near ? 'near' : 'in'} ${place.en}` : 'Point on the map',
		level,
		shapes: [[[x, y]]],
		key: `${level}:${position}`,
		official: positionInC3nav(venue, level, [x, y]),
	};
}

/** The reverse of Stop.key. */
export function stopFromKey(venue: Venue, key: string): Stop | undefined {
	const [id, x, y] = key.split(':').map(Number);
	if (Number.isFinite(x) && Number.isFinite(y)) {
		return venue.levels.some((l) => l.id === id && !l.parent) ? stopAtPoint(venue, id, [x, y]) : undefined;
	}
	const location = venue.locations.find((l) => l.id === id && l.type !== 'level');
	return location && stopAtLocation(venue, location);
}

export type Router = (from: Stop, to: Stop) => Route | undefined;

/**
 * Halls are open spaces: there, the way is searched on the free floor between the tables. The network of paths is needed
 * for everything else: doors, stairs, and rooms whose walls are not known.
 */
export function createRouter(venue: Venue): Router {
	interface Place {
		room: number;
		x: number;
		y: number;
		z: number;
		level: number;
		/** In a stairwell between two floors. */
		isBetween: boolean;
	}
	interface Link { to: number; way: Way; length: number }

	const rooms = new Map(venue.locations.filter((l) => l.type === 'space').map((l) => [l.id, l]));
	const titles = new Map(venue.levels.map((l) => [l.id, l.title]));
	/** From the lowest to the highest. */
	const floors = venue.levels.map((l) => l.id);
	const nodes = venue.paths.points.map(([room, x, y, z]): Place => ({
		room, x: x / 100, y: y / 100, z: z / 100, level: mainLevel(venue, rooms.get(room)?.level ?? 0),
		isBetween: venue.levels.some((l) => l.id === rooms.get(room)?.level && l.parent !== undefined),
	}));
	const links: Link[][] = nodes.map(() => []);
	/** The doors and stairs of each room. */
	const exits = new Map<number, Set<number>>();
	const waysOf = new Map<number, Point[][]>();
	const at = (i: number): Point => [nodes[i].x, nodes[i].y];
	for (const [a, b, index] of venue.paths.links) {
		const way = WAYS[index];
		const length = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y, nodes[a].z - nodes[b].z);
		links[a].push({ to: b, way, length });
		if (way !== 'escalator') links[b].push({ to: a, way, length });
		if (way === 'walk' && nodes[a].room === nodes[b].room) {
			waysOf.set(nodes[a].room, [...(waysOf.get(nodes[a].room) ?? []), [at(a), at(b)]]);
		} else {
			for (const i of [a, b]) exits.set(nodes[i].room, (exits.get(nodes[i].room) ?? new Set()).add(i));
		}
	}

	const remember = <K, V>(create: (key: K) => V) => {
		const known = new Map<K, V>();
		return (key: K): V => {
			if (!known.has(key)) known.set(key, create(key));
			return known.get(key)!;
		};
	};
	const planOfRoom = remember((room: number) => planOf(venue, room, waysOf.get(room) ?? []));
	const floorOf = remember((room: number): Floor | undefined => {
		const plan = planOfRoom(room);
		return plan && createFloor(plan);
	});
	const targetOf = remember((node: number) => floorOf(nodes[node].room)?.near([at(node)], 3));
	/** Ways from exit to exit are the same for every route. */
	const passages = new Map<string, Walk | undefined>();

	/** A start or end on the open floor of a hall. */
	interface Spot { room: number; target: Target }
	function spotOf({ location, level, shapes, room }: Stop): Spot | undefined {
		if (location?.type === 'space' || !shapes.length) return undefined;
		const [ring] = shapes;
		const candidates = room !== undefined ? [room] : [...exits.keys()].filter((id) => {
			const plan = rooms.get(id) && mainLevel(venue, rooms.get(id)!.level) === level && planOfRoom(id);
			return plan && inside(ring[0], plan.outline);
		});
		for (const id of candidates) {
			const target = floorOf(id)?.near(ring, MAX_JOIN);
			if (target) return { room: id, target };
		}
		return undefined;
	}

	/** The points of the network from which any other place can be reached. */
	function joinsOf(stop: Stop): Map<number, { point: Point; distance: number }> {
		const joins = nodes.flatMap((node, i) => {
			if (node.level !== stop.level || !stop.shapes.length) return [];
			// The outlines of rooms are only approximate, but it is known which room every path is in.
			const isWithin = stop.location?.type === 'space' ? node.room === stop.room : stop.shapes.some((s) => s.length > 3 && inside(at(i), s));
			if (isWithin) return [{ i, room: node.room, point: at(i), distance: 0 }];
			const nearest = stop.shapes.map((s) => nearestOn(s, at(i))).sort((a, b) => a.distance - b.distance)[0];
			return nearest.distance <= MAX_JOIN ? [{ i, room: node.room, ...nearest }] : [];
		});
		// The nearest path in the same room, because there can be a wall in front of all others.
		const sameRoom = joins.filter((j) => j.room === stop.room);
		const candidates = sameRoom.length ? sameRoom : joins;
		const limit = Math.min(...candidates.map((j) => j.distance)) + JOIN_TOLERANCE;
		return new Map(candidates.filter((j) => j.distance <= limit).map((j) => [j.i, j]));
	}

	const [START, END] = [nodes.length, nodes.length + 1];
	/** A part of a route, by default along a link of the network. */
	interface Move {
		from: number;
		to: number;
		way: Way;
		cost: number;
		length: number;
		/** Across an open floor. */
		walk?: Walk;
		/** Across an open floor, but only the straight distance is known so far. */
		isGuess?: boolean;
		/** Between a place and the nearest known path. */
		isJoin?: boolean;
	}

	function find(from: Stop, to: Stop): { moves: Move[]; startRoom?: number; endRoom?: number } | undefined {
		const spots = new Map([[START, spotOf(from)], [END, spotOf(to)]]);
		const starts = spots.get(START) ? undefined : joinsOf(from);
		const ends = spots.get(END) ? undefined : joinsOf(to);
		const walks = new Map<string, Walk | undefined>();
		const joined = [...(starts?.keys() ?? []), ...(ends?.keys() ?? [])];
		/** Where a way across the floor of a room can start or end. */
		const doorsOf = remember((room: number) => new Set([...(exits.get(room) ?? []), ...joined.filter((i) => nodes[i].room === room)]));
		const [startRoom, endRoom] = [spots.get(START)?.room, spots.get(END)?.room];

		const targetAt = (i: number) => (i >= START ? spots.get(i)?.target : targetOf(i));
		const roomAt = (i: number) => (i >= START ? spots.get(i)?.room : nodes[i].room);
		const known = (a: number, b: number) => (a >= START || b >= START ? walks : passages);
		const isWalkKnown = (a: number, b: number) => known(a, b).has(`${a} ${b}`);

		/** Searches the way across a floor. Before that, a move only has the straight distance. */
		function explore({ from: a, to: b }: Move): void {
			const [source, goal] = [targetAt(a), targetAt(b)];
			const walk = source && goal && floorOf(roomAt(a)!)!.walk(source, goal);
			known(a, b).set(`${a} ${b}`, walk);
			known(a, b).set(`${b} ${a}`, walk && { ...walk, points: walk.points.toReversed() });
		}
		function* across(a: number, b: number): Generator<Move> {
			const walk = known(a, b).get(`${a} ${b}`);
			if (walk) yield { from: a, to: b, way: 'walk', cost: walk.effort, length: walk.distance, walk };
			if (isWalkKnown(a, b)) return;
			const [p, q] = [a, b].map((i) => (i >= START ? targetAt(i)! : { center: at(i), radius: 0 }));
			const straight = Math.max(0, Math.hypot(p.center[0] - q.center[0], p.center[1] - q.center[1]) - p.radius - q.radius);
			yield { from: a, to: b, way: 'walk', cost: straight, length: straight, isGuess: true };
		}
		function* movesFrom(i: number): Generator<Move> {
			if (i === END) return;
			if (i === START && starts) {
				for (const [node, { distance }] of starts) yield { from: i, to: node, way: 'walk', cost: distance, length: distance, isJoin: true };
				return;
			}
			if (i !== START) {
				for (const { to: next, way, length } of links[i]) {
					yield { from: i, to: next, way, length, cost: length + (way === 'elevator' ? ELEVATOR_PENALTY : 0) };
				}
				const end = ends?.get(i);
				if (end) yield { from: i, to: END, way: 'walk', cost: end.distance, length: end.distance, isJoin: true };
			}
			const room = i === START ? startRoom! : nodes[i].room;
			if (i !== START && !doorsOf(room).has(i)) return;
			if (!planOfRoom(room)) return;
			for (const door of doorsOf(room)) if (door !== i) yield* across(i, door);
			if (room === endRoom) yield* across(i, END);
		}

		/** Dijkstra's algorithm. The network is so small that it needs no priority queue. */
		function search(): Move[] | undefined {
			const cost = new Map([[START, 0]]);
			const cameFrom = new Map<number, Move>();
			const done = new Set<number>();
			while (!done.has(END)) {
				let current = -1;
				let lowest = Infinity;
				for (const [i, c] of cost) if (c < lowest && !done.has(i)) [current, lowest] = [i, c];
				if (current < 0) return undefined;
				done.add(current);
				for (const move of movesFrom(current)) {
					if (lowest + move.cost >= (cost.get(move.to) ?? Infinity)) continue;
					cost.set(move.to, lowest + move.cost);
					cameFrom.set(move.to, move);
				}
			}
			const moves: Move[] = [];
			for (let i = END; i !== START; i = moves[0].from) moves.unshift(cameFrom.get(i)!);
			return moves;
		}

		// Exploring all floors would take too long. But the straight distance is never longer than the real one, so once
		// the best route contains no guesses, there cannot be a better one.
		for (;;) {
			const moves = search();
			const guesses = moves?.filter((move) => move.isGuess);
			if (!moves || !guesses) return undefined;
			if (!guesses.length) return { moves, startRoom, endRoom };
			guesses.forEach(explore);
		}
	}

	/** `places` are the start, all points in between, and the end. */
	function describe(places: Place[], moves: Move[]): Step[] {
		/** `from` and `to` are positions in `places`. */
		interface Run { way: Way; room: number; from: number; to: number; distance: number }
		const runs: Run[] = [];
		for (const [i, { way, length }] of moves.entries()) {
			const { room } = places[i + 1];
			let last = runs.at(-1);
			const before = runs.at(-2);
			// A landing between two flights of stairs does not start a new step.
			if (way !== 'walk' && last?.way === 'walk' && last.distance < LANDING && before?.way === way) {
				before.distance += last.distance;
				runs.pop();
				last = before;
			}
			if (last?.way === way && (way !== 'walk' || last.room === room)) {
				last.to = i + 1;
				last.distance += length;
			} else runs.push({ way, room, from: i, to: i + 1, distance: length });
		}
		return runs.flatMap(({ way, room, from, to, distance }): Step[] => {
			if (way === 'walk') {
				const name = rooms.get(room)?.en ?? '';
				// Stairwells and rooms without a name of their own do not help to find the way.
				return distance < LANDING || places[to].isBetween || /^Space \d+$/.test(name) ? [] : [{ text: `Walk through ${name}`, distance }];
			}
			// Look for the floors on both sides of the stairwell. Altitudes are less reliable: some escalators have the
			// same one at both ends.
			const before = (places.slice(0, from + 1).findLast((p) => !p.isBetween) ?? places[from]).level;
			const after = (places.slice(to).find((p) => !p.isBetween) ?? places[to]).level;
			if (before === after) return [{ text: `Take the ${way} ${places[to].z > places[from].z ? 'up' : 'down'}`, distance }];
			return [{ text: `Take the ${way} ${floors.indexOf(after) > floors.indexOf(before) ? 'up' : 'down'} to ${titles.get(after)}`, distance }];
		});
	}

	return (from, to) => {
		const found = find(from, to);
		if (!found) return undefined;
		const moves = found.moves.filter((m) => !m.isJoin);
		const placeOf = (i: number, [x, y]: Point): Place => {
			const [room, { level }] = i === START ? [found.startRoom!, from] : [found.endRoom!, to];
			return nodes[i] ?? { room, x, y, z: 0, level, isBetween: false };
		};
		const lineOf = (m: Move) => m.walk?.points ?? [at(m.from), at(m.to)];

		// Without any other move, both places are next to the same point of the network.
		const places = [moves.length ? placeOf(moves[0].from, lineOf(moves[0])[0]) : nodes[found.moves[0].to]];
		const parts: Route['parts'] = [{ level: places[0].level, points: [[places[0].x, places[0].y]] }];
		for (const move of moves) {
			const line = lineOf(move);
			const place = placeOf(move.to, line.at(-1)!);
			places.push(place);
			parts.at(-1)!.points.push(...line);
			// The connection between two floors is drawn on both.
			if (place.level !== parts.at(-1)!.level) parts.push({ level: place.level, points: [...line] });
		}
		for (const part of parts) part.points = part.points.filter((p, i, all) => !i || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1]);

		const nearest = (stop: Stop, p: Point): Point => (stop.location?.type === 'space' || stop.shapes[0].length > 3 && inside(p, stop.shapes[0]) ? p : nearestOn(stop.shapes[0], p).point);
		const [a, b] = [parts[0].points[0], parts.at(-1)!.points.at(-1)!];
		const joins = [
			{ level: from.level, points: [nearest(from, a), a] },
			{ level: to.level, points: [b, nearest(to, b)] },
		];
		const lengthOf = ([p, q]: Point[]) => Math.hypot(p[0] - q[0], p[1] - q[1]);
		const distance = joins.reduce((sum, j) => sum + lengthOf(j.points), 0) + moves.reduce((sum, m) => sum + m.length, 0);
		return { distance, duration: distance / SPEED, parts, joins, steps: describe(places, moves) };
	};
}
