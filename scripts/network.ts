/** Joins c3nav's answers to route requests into one network of paths. */

/** The part of c3nav's answer that is used here. */
export interface RouteAnswer {
	items: {
		/** Missing for the selected place itself, at the start or the end. */
		id: number | null;
		/** x, y and altitude, all in metres. */
		coordinates: [number, number, number];
		waytype?: { id: number } | null;
		/** Only present where the route enters another room. */
		space?: { id: number } | null;
	}[];
}

export interface Network {
	/** c3nav's map update during the collection. */
	mapUpdate: string;
	/** [id, room, x, y, altitude] */
	nodes: [number, number, number, number, number][];
	/** [from, to, way], see WAYS in src/venue/format.ts */
	edges: [number, number, number][];
}

/** From c3nav's ids, see /api/v2/mapdata/waytypes/, to the index in WAYS. */
const WAY_TYPES: Record<number, number> = { 1: 1, 2: 2, 3: 3, 34: 3 };
const ESCALATOR = 2;

export function joinRoutes(mapUpdate: string, answers: RouteAnswer[]): Network {
	const nodes = new Map<number, Network['nodes'][number]>();
	const edges = new Map<string, Network['edges'][number]>();
	for (const { items } of answers) {
		let space = 0;
		let previous: number | undefined;
		for (const item of items) {
			space = item.space?.id ?? space;
			if (item.id === null) continue;
			nodes.set(item.id, [item.id, space, ...item.coordinates]);
			if (previous !== undefined) {
				const way = item.waytype ? WAY_TYPES[item.waytype.id] : 0;
				if (way === undefined) throw new Error(`Unknown way type ${item.waytype?.id}`);
				// Everything except escalators is stored once, for both directions.
				const [from, to] = way === ESCALATOR || previous < item.id ? [previous, item.id] : [item.id, previous];
				edges.set(`${from} ${to}`, [from, to, way]);
			}
			previous = item.id;
		}
	}
	return {
		mapUpdate,
		nodes: [...nodes.values()].sort((a, b) => a[0] - b[0]),
		edges: [...edges.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]),
	};
}
