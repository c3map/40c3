/**
 * Traces walls, closed parts, unused buildings, doors and the floors of rooms from c3nav's public map images into scripts/walls.geojson,
 * because its API does not give their shapes to guests, only a rectangle for every room. Run it by hand with "npm run walls". Everything from this source is in that one file.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { chromium } from 'playwright';
import { decodePath, project, type Point, type Venue } from '../src/venue/format.ts';
import { inside } from '../src/venue/geometry.ts';
import { createCache } from '../tools/compare/cache.ts';
import { sizeOf, tilesIn } from '../tools/compare/grid.ts';
import { readBuildings } from './buildings.ts';
import { createClock, createPace } from './pace.ts';
import { areaOf, grow, paint, polygonsOf, seamsOf, type Mask, type Polygon } from './vectorize.ts';

/** 6 centimetres per pixel. */
const ZOOM = 4;
const SCALE = 2 ** ZOOM;
const TILE = 256;
/** Square metres. Rooms that leave less than this of their rectangle free are rectangles, so its exact corners count. */
const RECTANGULAR = 0.5;
/** Metres by which c3nav's buildings can be larger than the outlines from OpenStreetMap. */
const REACH = 4;
/** The images are one pixel larger. The last row and column are the first ones of the next image. */
const IMAGE = 257;
const read = async (path: string) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));

const venue: Venue = await read('../public/venue.json');
const spaces: { id: number; level: number; outside: boolean; geometry?: any }[] = await read('../data/spaces.json');
const holes: { space: number; geometry: any }[] = await read('../data/holes.json');
const footprints: Record<string, any> = await read('../data/footprints.json');
const points = new Map<number, [level: number, x: number, y: number]>((await read('../data/locations.json')).map((l: any) => [l.id, l.point]));
/** Milliseconds between two requests of all threads together, so that c3nav's server has time for its visitors. */
const PAUSE = 200;
const clock: BigInt64Array = isMainThread ? createClock() : workerData.clock;
const wait = createPace(clock, PAUSE);
/** Every thread asks for one image at a time. */
const get = createCache(undefined, async (...request) => {
	await wait();
	return fetch(...request);
}, undefined, 1);
/** Older images can show the map before its last change. */
const since = Date.parse(venue.fetchedAt);
/** Every floor has its own thread and its own browser, which decodes the images. */
const browser = isMainThread ? undefined : await chromium.launch({ channel: 'chrome' });
const page = await browser?.newPage();

/**
 * Only the brightness, because the image format blurs the colours. But some colours are as bright as closed parts, and
 * strong ones like red are as dark as outlines, so they become brighter. The grey next to them also gets some of the
 * colour, but less than what is around it.
 */
async function decode(images: Buffer[]): Promise<Buffer[]> {
	const result = await page!.evaluate(async (list) => Promise.all(list.map(async (text) => {
		const image = await createImageBitmap(await (await fetch(`data:image/webp;base64,${text}`)).blob());
		const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
		context.drawImage(image, 0, 0);
		const { data } = context.getImageData(0, 0, image.width, image.height);
		const { width, height } = image;
		const colors = new Uint8Array(width * height);
		for (let i = 0, k = 0; i < colors.length; i++, k += 4) colors[i] = Math.max(data[k], data[k + 1], data[k + 2]) - Math.min(data[k], data[k + 1], data[k + 2]);
		/** The strongest colour nearby. */
		const around = (i: number) => {
			const [x, y] = [i % width, Math.floor(i / width)];
			let most = 0;
			for (let v = Math.max(0, y - 4); v <= Math.min(height - 1, y + 4); v += 2) {
				for (let u = Math.max(0, x - 4); u <= Math.min(width - 1, x + 4); u += 2) most = Math.max(most, colors[v * width + u]);
			}
			return most;
		};
		let out = '';
		for (let i = 0; i < colors.length; i++) {
			const brightness = Math.round(0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]);
			const isSimilar = colors[i] > 60 ? brightness < 0xb5 : colors[i] > 14 && Math.abs(brightness - 0xaa) < 6;
			out += String.fromCharCode(isSimilar && colors[i] > 0.6 * around(i) ? 0xc0 : brightness);
		}
		return btoa(out);
	})), images.map((i) => i.toString('base64')));
	return result.map((text) => Buffer.from(text, 'base64'));
}

const boxOf = (points: Point[]) => {
	const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
	return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]] as [Point, Point];
};
const main = (level: number) => venue.levels.find((l) => l.id === level)?.parent ?? level;
const ringsOn = (level: number, shapes = venue.halls) => shapes.filter((s) => main(s[0]) === level).map((s) => decodePath(s[1][0], true));

/** Square metres, roughly. */
function sharedArea(a: Point[], b: Point[]): number {
	const [[x0, y0], [x1, y1]] = boxOf(a);
	let count = 0;
	for (let x = x0 + 0.5; x < x1; x++) for (let y = y0 + 0.5; y < y1; y++) if (inside([x, y], a) && inside([x, y], b)) count++;
	return count;
}

/**
 * Walls and columns cast a soft shadow on the floor, which has the colour of closed parts somewhere. But those always
 * have an outline, or at least a flat colour. So everything else that one reaches from the floor is a shadow.
 */
function shadowsOf({ width, height, data: grey }: Mask): Mask {
	const data = new Uint8Array(width * height);
	// Some of the 25 pixels around it can differ, because the image format adds noise next to edges.
	const isFlat = (i: number) => {
		let count = 0;
		for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) if (Math.abs(grey[i + y * width + x] - 0xaa) < 4) count++;
		return count > 17;
	};
	const isShadow = (i: number) => grey[i] >= 0x84 && grey[i] <= 0xb4 && !data[i] && !isFlat(i);
	let next: number[] = [];
	for (let y = 2; y < height - 2; y++) {
		for (let x = 2; x < width - 2; x++) {
			const i = y * width + x;
			if (grey[i] <= 0xb4 && (grey[i - 1] > 0xb4 || grey[i + 1] > 0xb4 || grey[i - width] > 0xb4 || grey[i + width] > 0xb4) && isShadow(i)) next.push(i);
		}
	}
	// Not farther than the shadows reach, in case that an outline has a gap.
	for (let step = 0; step < 0.75 * SCALE && next.length; step++) {
		const from = next;
		next = [];
		for (const i of from) data[i] = 1;
		for (const i of from) {
			const [x, y] = [i % width, Math.floor(i / width)];
			if (x < 3 || y < 3 || x > width - 4 || y > height - 4) continue;
			for (const k of [i - 1, i + 1, i - width, i + width]) if (isShadow(k)) next.push(k);
		}
	}
	return { width, height, data };
}

const buildings = readBuildings();
const features: unknown[] = [];
async function trace({ id: level, label }: Venue['levels'][number]): Promise<void> {
	const halls = ringsOn(level);
	const rooms = spaces.filter((s) => main(s.level) === level).map((s) => ({ ...s, ring: (s.geometry ?? footprints[s.id]).coordinates[0] as Point[] }));
	// Bridges and other rooms between the halls.
	const between = rooms.filter((r) => {
		const [[x0, y0], [x1, y1]] = boxOf(r.ring);
		return !r.outside && !halls.some((h) => inside([(x0 + x1) / 2, (y0 + y1) / 2], h));
	}).map((r) => r.ring);
	if (!halls.length && !between.length) return;
	// The opening of a floor can reach into a hall that is not used there, so not all of that hall is closed.
	const onFloor = holes.filter((h) => rooms.some((r) => r.id === h.space)).flatMap(({ geometry }): Point[][] => (geometry.type === 'Polygon' ? [geometry.coordinates[0]] : geometry.coordinates.map((p: Point[][]) => p[0])));
	const unused = [...new Map(venue.halls.map((s) => [JSON.stringify(s[1]), decodePath(s[1][0], true)])).values()]
		.filter((ring) => !halls.some((h) => JSON.stringify(h) === JSON.stringify(ring)) && onFloor.some((o) => sharedArea(o, ring) > 20));
	const areas = [...halls, ...between, ...unused];
	const ofKind = (kind: string) => buildings.filter((b) => b.level === level && b.kind === kind).map((b) => b.ring);
	const [closedHalls, neighbours] = [ofKind('closed'), ofKind('neighbour')];

	const surroundings: [Point[], margin: number][] = [
		...[...areas, ...rooms.map((r) => r.ring)].map((ring): [Point[], number] => [ring, 1]),
		...[...closedHalls, ...neighbours].map((ring): [Point[], number] => [ring, REACH + 1]),
	];
	const tiles = new Map(surroundings.flatMap(([ring, margin]) => {
		const [[x0, y0], [x1, y1]] = boxOf(ring);
		return tilesIn([[x0 - margin, y0 - margin], [x1 + margin, y1 + margin]], ZOOM);
	}).map((t) => [`${level}/${t.z}/${t.x}/${t.y}`, t]));
	// Level Z has no images at all, which some of them already show.
	const some = [...tiles.keys()].filter((_, i) => i % Math.ceil(tiles.size / 20) === 0);
	if ((await Promise.all(some.map((key) => get(key, since)))).every((a) => a.fresh && !a.image)) return;
	const answers = await Promise.all([...tiles].map(async ([key, tile]) => ({ tile, ...(await get(key, since)) })));
	// The cache returns an old image if c3nav cannot be reached, for example because the computer was asleep.
	const unchecked = answers.filter((a) => !a.fresh).length;
	if (unchecked) throw new Error(`Level ${label}: ${unchecked} images could be outdated, because c3nav did not answer. Start again soon, then only these are loaded.`);
	const found = answers.filter((a) => a.image);
	if (!found.length) return;

	const [left, top] = [Math.min(...found.map((a) => a.tile.x)), Math.min(...found.map((a) => a.tile.y))];
	const width = (Math.max(...found.map((a) => a.tile.x)) - left + 1) * TILE;
	const height = (Math.max(...found.map((a) => a.tile.y)) - top + 1) * TILE;
	const grey = new Uint8Array(width * height);
	for (let i = 0; i < found.length; i += 50) {
		const batch = found.slice(i, i + 50);
		(await decode(batch.map((a) => a.image!))).forEach((pixels, k) => {
			const { x, y } = batch[k].tile;
			for (let row = 0; row < TILE; row++) grey.set(pixels.subarray(row * IMAGE, row * IMAGE + TILE), ((y - top) * TILE + row) * width + (x - left) * TILE);
		});
	}
	const [x0, y0] = [left * sizeOf(ZOOM), -top * sizeOf(ZOOM)];
	const toPixels = (ring: Point[]) => ring.map(([x, y]): Point => [(x - x0) * SCALE, (y0 - y) * SCALE]);
	const toLngLat = ([x, y]: Point) => project(venue.projection, x0 + x / SCALE, y0 - y / SCALE).map((v) => Math.round(v * 1e7) / 1e7);
	const mask = (): Mask => ({ width, height, data: new Uint8Array(width * height) });

	const allowed = mask();
	for (const ring of areas) paint(allowed, toPixels(ring));
	const around = grow(allowed, Math.round(0.5 * SCALE));
	// In openings, one sees the darker floor below, but closed parts can stand there. The same goes for everything around
	// the halls, except for the buildings that are known from OpenStreetMap.
	const openings = mask();
	for (const { space, geometry } of holes) {
		if (rooms.some((r) => r.id === space)) for (const polygon of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) paint(openings, toPixels(polygon[0]));
	}
	const allOpenings: Mask = { width, height, data: openings.data.slice() };
	// Elevators can stand in an opening. The rectangles of such small rooms are exact, but do not include the walls.
	const small = mask();
	for (const { ring } of rooms) if (areaOf(ring) < 15) paint(small, toPixels(ring));
	grow(small, 6).data.forEach((v, i) => {
		if (v) openings.data[i] = 0;
	});
	// The data has openings that reach across other rooms. Nothing on the floor below is as bright as a room.
	const bright = mask();
	grey.forEach((v, i) => {
		if (v > 0xd2) bright.data[i] = 1;
	});
	const lit = grow(bright, 6);
	openings.data.forEach((v, i) => {
		if (v && lit.data[i]) openings.data[i] = 0;
	});
	const others = mask();
	for (const ring of [...closedHalls, ...neighbours]) paint(others, toPixels(ring));
	const otherBuildings = grow(others, SCALE);
	// The outlines of the halls are not exact, so some outer walls are farther out.
	grow(allowed, 2 * SCALE).data.forEach((v, i) => {
		if (v && !otherBuildings.data[i]) around.data[i] = 1;
	});

	// Closed parts are #aaaaaa with an outline of #666666. Tables have the same shape in other greys, with an outline of
	// #8c8c8c. So the search starts from pixels that only closed parts have.
	const solid = mask();
	const shadows = shadowsOf({ width, height, data: grey });
	const isFill = (i: number) => Math.abs(grey[i] - 0xaa) < 2 && !shadows.data[i];
	for (let y = 1; y < height - 1; y++) {
		for (let x = 1; x < width - 1; x++) {
			const i = y * width + x;
			if (isFill(i) && isFill(i - 1) && isFill(i + 1) && isFill(i - width) && isFill(i + width)) solid.data[i] = 1;
			// Thin walls only have an outline.
			else if (around.data[i] && !openings.data[i] && grey[i] > 0 && grey[i] < 0x7c) solid.data[i] = 1;
		}
	}
	// Then come the outlines around them, and their soft pixels. The outlines of tables are a bit brighter.
	for (const [reach, brightest] of [[4, 0x7c], [1, 0x84]]) {
		const near = grow(solid, reach);
		near.data.forEach((v, i) => {
			if (v && grey[i] > 0 && grey[i] < brightest) solid.data[i] = 1;
		});
	}
	// And the soft pixels between the outlines and the inside.
	for (let round = 0; round < 2; round++) {
		const near = grow(solid, 1);
		near.data.forEach((v, i) => {
			if (v && grey[i] > 0 && grey[i] < 0xb4 && !shadows.data[i]) solid.data[i] = 1;
		});
	}
	// The API has the exact shapes of the columns. Only walls that go through them or along them remain there.
	const columns = ringsOn(level, venue.columns);
	const pillars = mask();
	const order = venue.levels.map((l) => l.id);
	const isBelow = (other: number) => order.indexOf(main(other)) < order.indexOf(level);
	// Through openings, one also sees the columns of the floors below.
	for (const shape of venue.columns) if (isBelow(shape[0])) paint(pillars, toPixels(decodePath(shape[1][0], true)));
	pillars.data.forEach((v, i) => {
		if (v && !openings.data[i]) pillars.data[i] = 0;
	});
	for (const ring of columns) paint(pillars, toPixels(ring));
	// The outlines of furniture on a darker floor below are as dark as walls.
	const furniture = mask();
	for (const shape of venue.obstacles) if (isBelow(shape[0])) paint(furniture, toPixels(decodePath(shape[1][0], true)));
	const [outside, within] = [grow(furniture, 2), grow(furniture, -2)];
	const freePillars = grow(pillars, 3);
	const outlined = grow(pillars, 2);
	const nearOpenings = grow(openings, 8);
	outside.data.forEach((v, i) => {
		if (v && !within.data[i] && allOpenings.data[i] && nearOpenings.data[i]) outlined.data[i] = 1;
	});
	const apart = mask();
	solid.data.forEach((v, i) => {
		if (v && !outlined.data[i]) apart.data[i] = 1;
	});
	const through = grow(grow(apart, 8), -8);
	// Thin walls are columns, too. Behind them can be a closed part, which has to reach up to them.
	const behind = mask();
	grow(apart, 3).data.forEach((v, i) => {
		if (v && solid.data[i] && Math.abs(grey[i] - 0xaa) < 4 && !pillars.data[i]) behind.data[i] = 1;
	});
	const kept = grow(behind, 2);
	outlined.data.forEach((v, i) => {
		if (v && !through.data[i] && !kept.data[i]) solid.data[i] = 0;
	});
	const doors = mask();
	around.data.forEach((v, i) => {
		if (v && !openings.data[i] && grey[i] > 0xfa) doors.data[i] = 1;
	});

	const floors: { id: number; polygon: Polygon }[] = [];
	const missing: string[] = [];
	/** The ground outside. Ramps in the halls have the same colour, but are part of a room. */
	const isGround = (i: number) => !allowed.data[i] && Math.abs(grey[i] - 0xdc) < 3 && Math.abs(grey[i + 3] - 0xdc) < 3 && Math.abs(grey[i + 3 * width] - 0xdc) < 3;
	for (const room of rooms) {
		const floor = floorOf(room.ring, points.get(room.id));
		if (!floor) {
			missing.push(`${room.id} (${Math.round(areaOf(room.ring))} m²)`);
			continue;
		}
		if (floor.share < 0.95 || (1 - floor.share) * areaOf(room.ring) > RECTANGULAR) {
			floors.push({ id: room.id, polygon: floor.polygon });
			continue;
		}
		const ring = toPixels(room.ring);
		floors.push({ id: room.id, polygon: [ring] });
		paint(solid, ring, 0);
	}


	// Every part belongs to the nearest building. Buildings that touch each other become one shape.
	const owners = new Uint8Array(width * height);
	const groups = [[...halls, ...between], [...unused, ...closedHalls], neighbours].map((rings) => {
		const painted = mask();
		for (const ring of rings) paint(painted, toPixels(ring));
		return painted;
	});
	for (const reach of [0, 1, REACH]) {
		groups.forEach((painted, k) => {
			grow(painted, reach * SCALE).data.forEach((v, i) => {
				if (v && !owners[i]) owners[i] = k + 1;
			});
		});
	}
	// Only the massive parts of unused buildings get another colour than the closed parts of halls in use.
	const inUse: Mask = { width, height, data: solid.data.slice() };
	const [closed, neighbour] = [2, 3].map((owner) => {
		const own = mask();
		solid.data.forEach((v, i) => {
			if (v && owners[i] === owner) own.data[i] = 1;
		});
		const massive = grow(grow(own, -SCALE / 2), SCALE);
		own.data.forEach((v, i) => {
			if (v && massive.data[i]) inUse.data[i] = 0;
			else own.data[i] = 0;
		});
		return own;
	});

	// Walls along them end where they are thinner than about 12 cm. A ring that is so thin would be filled wrongly when
	// zoomed out, see test/fill.test.ts.
	const thick = grow(grow(inUse, -1), 1);
	for (const own of [closed, neighbour]) {
		grow(own, 4).data.forEach((v, i) => {
			if (v && inUse.data[i] && !thick.data[i]) [own.data[i], inUse.data[i]] = [1, 0];
		});
	}

	// Columns and fences are in the API, so small parts that are mostly made of them are not needed.
	const known = mask();
	for (const ring of [...columns, ...ringsOn(level, venue.obstacles)]) paint(known, toPixels(ring));
	const isKnown = (p: Polygon) => {
		if (areaOf(p[0]) > 6 * SCALE ** 2) return false;
		const [[a, b], [c, d]] = boxOf(p[0]);
		let [all, covered] = [0, 0];
		for (let y = Math.ceil(b); y < d; y++) {
			for (let x = Math.ceil(a); x < c; x++) {
				if (!solid.data[y * width + x] || !inside([x + 0.5, y + 0.5], p[0])) continue;
				all++;
				covered += grownKnown.data[y * width + x];
			}
		}
		return covered > all * 0.6;
	};
	const grownKnown = grow(known, 2);
	/** Remains of other buildings and lines around the halls. */
	const isScrap = (p: Polygon) => areaOf(p[0]) < 5 * SCALE ** 2 && !p[0].some(([x, y]) => around.data[Math.floor(y) * width + Math.floor(x)]);
	const walls = polygonsOf(inUse, 0.9, 0.03 * SCALE ** 2).filter((p) => !isKnown(p) && !isScrap(p));
	const gaps = polygonsOf(doors, 1.1, 0.06 * SCALE ** 2);
	// Where a part touches another one, c3nav has no line between them.
	for (const own of [closed, neighbour]) {
		for (const line of seamsOf(own, solid, SCALE)) features.push({ type: 'Feature', properties: { kind: 'seam', level: label }, geometry: { type: 'LineString', coordinates: line.map(toLngLat) } });
	}
	const [closedParts, neighbourParts] = [closed, neighbour].map((m) => polygonsOf(m, 0.9, 5 * SCALE ** 2));
	for (const [kind, polygons] of [['solid', walls], ['door', gaps], ['closed', closedParts], ['neighbour', neighbourParts]] as const) {
		for (const polygon of polygons) {
			features.push({ type: 'Feature', properties: { kind, level: label }, geometry: { type: 'Polygon', coordinates: polygon.map((ring) => ring.map(toLngLat)) } });
		}
	}
	/** Fills the floor from the known point of a room up to its walls and doors, but not beyond its rectangle. */
	function floorOf(rectangle: Point[], point?: [number, number, number]): { polygon: Polygon; share: number } | undefined {
		if (!point) return;
		const ring = toPixels(rectangle);
		const [[a, b], [c, d]] = boxOf(ring);
		const [x1, y1] = [Math.max(0, Math.floor(a) - 4), Math.max(0, Math.floor(b) - 4)];
		const [w, h] = [Math.min(width, Math.ceil(c) + 4) - x1, Math.min(height, Math.ceil(d) + 4) - y1];
		if (w < 1 || h < 1) return;
		const free: Mask = { width: w, height: h, data: new Uint8Array(w * h) };
		paint(free, ring.map(([x, y]): Point => [x - x1, y - y1]));
		for (let i = 0; i < free.data.length; i++) {
			const at = (y1 + Math.floor(i / w)) * width + x1 + (i % w);
			if (!grey[at] || doors.data[at] || (solid.data[at] && !freePillars.data[at]) || isGround(at)) free.data[i] = 0;
		}
		// There are hairlines between doors and walls. Through them, the floor would get into the shadow outside.
		free.data = grow(free, -2).data;
		const [[px, py]] = toPixels([[point[1], point[2]]]);
		const [sx, sy] = [Math.floor(px) - x1, Math.floor(py) - y1];
		let start = -1;
		// The point can be in a thin wall. Then the nearest free pixel counts.
		for (let reach = 0; reach < SCALE * 1.5 && start < 0; reach++) {
			for (let y = Math.max(0, sy - reach); y <= Math.min(h - 1, sy + reach) && start < 0; y++) {
				for (let x = Math.max(0, sx - reach); x <= Math.min(w - 1, sx + reach); x++) {
					if (free.data[y * w + x]) {
						start = y * w + x;
						break;
					}
				}
			}
		}
		if (start < 0) return;
		const floor: Mask = { width: w, height: h, data: new Uint8Array(w * h) };
		const stack = [start];
		floor.data[start] = 1;
		while (stack.length) {
			const i = stack.pop()!;
			for (const [next, isInside] of [[i - 1, i % w > 0], [i + 1, i % w < w - 1], [i - w, i >= w], [i + w, i < w * (h - 1)]] as const) {
				if (!isInside || floor.data[next] || !free.data[next]) continue;
				floor.data[next] = 1;
				stack.push(next);
			}
		}
		// Without the outlines of the walls, which are half inside.
		const inner: Mask = { width: w, height: h, data: new Uint8Array(w * h) };
		paint(inner, ring.map(([x, y]): Point => [x - x1, y - y1]));
		let [all, covered] = [0, 0];
		grow(inner, -5).data.forEach((v, i) => {
			if (!v) return;
			all++;
			if (floor.data[i] || freePillars.data[(y1 + Math.floor(i / w)) * width + x1 + (i % w)]) covered++;
		});
		// A bit below the walls, so that there are no gaps.
		const [largest] = polygonsOf(grow(floor, 4), 1.2, 0.5 * SCALE ** 2).sort((p, q) => areaOf(q[0]) - areaOf(p[0]));
		return largest && { polygon: largest.map((r) => r.map(([x, y]): Point => [x + x1, y + y1])), share: all ? covered / all : 0 };
	}

	// Some rooms have several parts, and only one of them contains the known point. The other parts belong to the room with
	// an opening there, or else to the one with the smallest rectangle around them.
	const unclaimed = mask();
	allowed.data.forEach((v, i) => {
		if (v && grey[i] > 0 && !doors.data[i] && !solid.data[i]) unclaimed.data[i] = 1;
	});
	for (const { polygon } of floors) paint(unclaimed, polygon[0], 0);
	for (const polygon of polygonsOf(grow(grow(unclaimed, -3), 5), 1.2, 0.5 * SCALE ** 2)) {
		const area = areaOf(polygon[0]) / SCALE ** 2;
		const [[a, b], [c, d]] = boxOf(polygon[0]);
		const step = Math.max(1, Math.sqrt(((c - a) * (d - b)) / 2000));
		const samples: Point[] = [];
		let ground = 0;
		for (let y = b + step / 2; y < d; y += step) {
			for (let x = a + step / 2; x < c; x += step) {
				const at = Math.floor(y) * width + Math.floor(x);
				if (!unclaimed.data[at] || !inside([x, y], polygon[0])) continue;
				samples.push([x0 + x / SCALE, y0 - y / SCALE]);
				// #dcdcdc, or darker in the shadow of a wall. The floor below an opening is still darker.
				if (grey[at] > 0xc6 && grey[at] < 0xe0) ground++;
			}
		}
		// The outlines of the halls are a bit too large, so there is also some ground.
		if (area < 1 || samples.length < 3 || ground > samples.length / 2) continue;
		const share = (ring: Point[]) => samples.filter((p) => inside(p, ring)).length / samples.length;
		const owner = holes.filter((h) => h.geometry.type === 'Polygon' && rooms.some((r) => r.id === h.space)).find((h) => share(h.geometry.coordinates[0]) > 0.6)?.space
			?? rooms.filter((r) => share(r.ring) > 0.8).sort((p, q) => areaOf(p.ring) - areaOf(q.ring))[0]?.id;
		if (owner) floors.push({ id: owner, polygon });
		if (!owner || area > 20) console.log(`  ${Math.round(area)} m² at ${samples[0].map(Math.round).join(', ')} belong to ${owner ? `room ${owner}` : 'no room'}`);
	}
	for (const { id, polygon } of floors) {
		features.push({ type: 'Feature', properties: { kind: 'room', level: label, id }, geometry: { type: 'Polygon', coordinates: polygon.map((ring) => ring.map(toLngLat)) } });
	}
	const corners = (list: Polygon[]) => list.reduce((sum, p) => sum + p.reduce((s, r) => s + r.length - 1, 0), 0);
	console.log(`Level ${label}: ${found.length} images, ${walls.length} closed parts with ${corners(walls)} corners, ${gaps.length} doors with ${corners(gaps)} corners, ${new Set(floors.map((f) => f.id)).size} rooms with ${corners(floors.map((f) => f.polygon))} corners${missing.length ? `, not found: ${missing.join(', ')}` : ''}`);
}

if (isMainThread) {
	const floors = await Promise.all(venue.levels.filter((l) => !l.parent).map((level) => new Promise<unknown[]>((resolve, reject) => {
		const worker = new Worker(new URL(import.meta.url), { workerData: { level, clock } });
		worker.once('message', resolve).once('error', reject);
	})));
	const source = 'Traced from the public map images of https://40c3.c3nav.de/, not from its API. See scripts/walls.ts.';
	await writeFile(new URL('walls.geojson', import.meta.url), `{"type":"FeatureCollection","source":${JSON.stringify(source)},"mapUpdate":${JSON.stringify(venue.mapUpdate)},"features":[\n${floors.flat().map((f) => JSON.stringify(f)).join(',\n')}\n]}\n`);
} else {
	await trace(workerData.level);
	await browser!.close();
	parentPort!.postMessage(features);
}
