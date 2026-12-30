/**
 * What all tests in the browser have in common. They never ask c3nav or any other server for anything: the map is a file,
 * and the street map below it is empty. Every test also fails if the page reports an error.
 */
import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';
import { project, type Point } from '../src/venue/format.ts';
import { MAP_FILES, NOW, projection, STATUS, VENUE, type TestPlace } from './venue.ts';

const TILE_SERVER = 'https://tiles.versatiles.org/';
const ORIGIN = /^(http:\/\/localhost:4185\/|data:|blob:)/;
/** One transparent pixel. */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/** Everything that went wrong on the page, and requests to other servers. */
type Problems = string[];

async function prepare(context: BrowserContext, problems: Problems): Promise<void> {
	const headers = { 'Access-Control-Allow-Origin': '*' };
	// The rule that was added last counts first.
	await context.route((url) => !ORIGIN.test(url.href), (route) => {
		problems.push(`The page asks another server: ${route.request().url()}`);
		return route.abort();
	});
	await context.route(`${TILE_SERVER}**`, (route) => {
		const { pathname } = new URL(route.request().url());
		if (pathname.endsWith('/tiles.json')) {
			const tiles = [`${TILE_SERVER}${pathname.slice(1).replace('tiles.json', '{z}/{x}/{y}')}`];
			return route.fulfill({ headers, json: { tilejson: '3.0.0', tiles, minzoom: 0, maxzoom: 14, attribution: '© OpenStreetMap contributors', vector_layers: [] } });
		}
		if (pathname.endsWith('.json')) return route.fulfill({ headers, json: {} });
		if (pathname.endsWith('.png')) return route.fulfill({ headers, contentType: 'image/png', body: PIXEL });
		// Tiles and fonts without any content.
		return route.fulfill({ headers, contentType: 'application/x-protobuf', body: '' });
	});
	await context.route('**/venue.json', (route) => route.fulfill({ contentType: 'application/json', body: VENUE }));
	await context.route('**/edit/map.json', (route) => route.fulfill({ json: MAP_FILES }));
	await context.route('**/status.json', (route) => route.fulfill({ json: STATUS }));
	// Safari's engine would only report the name of the class of an error.
	await context.addInitScript(() => {
		const log = console.error;
		console.error = (...list: any[]) => log(...list.map((item) => (item instanceof Error ? `${item.name}: ${item.message}` : item)));
	});
	context.on('weberror', (error) => problems.push(`Error: ${error.error().message}`));
	context.on('console', (message) => {
		if (message.type() === 'error') problems.push(`Error in the console: ${message.text()} ${message.location().url}`);
	});
}

export const test = base.extend<{ problems: Problems; fixedTime: boolean }>({
	fixedTime: [true, { option: true }],
	problems: [async ({ context }, use) => {
		const problems: Problems = [];
		await prepare(context, problems);
		await use(problems);
		expect(problems, 'The page has no errors and asks no other server').toEqual([]);
	}, { auto: true }],
	page: async ({ page, fixedTime }, use) => {
		if (fixedTime) await page.clock.setFixedTime(NOW);
		await use(page);
	},
});
export { expect };

/** Waits until the map is there. */
export async function ready(page: Page): Promise<void> {
	await expect(page.locator('#status')).toContainText('Map updated', { timeout: 30_000 });
	await expect(page.locator('#message')).toBeHidden();
}
/** `hash` is the part of the address after the "#". */
export async function open(page: Page, hash: string | number = ''): Promise<void> {
	await page.goto(hash === '' ? '/' : `/#${hash}`);
	await ready(page);
}

/** Waits for everything that is still loading, because Safari's engine reports requests as errors that a reload cancels. */
export async function reload(page: Page): Promise<void> {
	await page.waitForLoadState('networkidle');
	await page.reload();
}

interface View {
	center: Point;
	zoom: number;
	bearing: number;
}
/** The map keeps it in the history, and the editor in the address. */
const viewOf = (page: Page): Promise<View> => page.evaluate(() => {
	const [zoom, lat, lng, bearing = 0] = (/#view=([^&]+)/.exec(location.hash)?.[1] ?? '').split('/').map(Number);
	return history.state?.view ?? { center: [lng, lat], zoom, bearing };
});

/** Waits until the map no longer moves. */
export async function settled(page: Page): Promise<View> {
	let last = '';
	let same = 0;
	// More than once, because a slow computer can take longer for a single step of the movement.
	await expect(async () => {
		const view = JSON.stringify(await viewOf(page));
		same = view === last ? same + 1 : 0;
		last = view;
		expect(same).toBeGreaterThan(1);
	}).toPass({ intervals: [350], timeout: 20_000 });
	return JSON.parse(last);
}

/** Where a position in the venue is on the screen. */
export async function pixelOf(page: Page, { at }: Pick<TestPlace, 'at'>): Promise<{ x: number; y: number }> {
	const { center, zoom, bearing } = await settled(page);
	const world = ([lng, lat]: Point): Point => {
		const s = Math.sin((lat * Math.PI) / 180);
		return [((lng + 180) / 360) * 512 * 2 ** zoom, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 512 * 2 ** zoom];
	};
	const [[x, y], [cx, cy]] = [world(project(projection, ...at)), world(center)];
	const angle = (-bearing * Math.PI) / 180;
	const [dx, dy] = [x - cx, y - cy];
	const box = (await page.locator('#map').boundingBox())!;
	return {
		x: box.x + box.width / 2 + dx * Math.cos(angle) - dy * Math.sin(angle),
		y: box.y + box.height / 2 + dx * Math.sin(angle) + dy * Math.cos(angle),
	};
}

/** How much of a circle around a position on the screen has a colour like "#5b21d6", from 0 to 1. */
export async function shareOfCircle(page: Page, { x, y }: { x: number; y: number }, radius: number, colour: string): Promise<number> {
	const size = 2 * Math.ceil(radius + 2);
	const [left, top] = [Math.round(x - size / 2), Math.round(y - size / 2)];
	const picture = await page.screenshot({ clip: { x: left, y: top, width: size, height: size }, scale: 'css' });
	return page.evaluate(async ({ source, size, middle, radius, colour }) => {
		const image = new Image();
		image.src = source;
		await image.decode();
		const context = Object.assign(document.createElement('canvas'), { width: size, height: size }).getContext('2d')!;
		context.drawImage(image, 0, 0, size, size);
		const wanted = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
		const steps = 60;
		let found = 0;
		for (let i = 0; i < steps; i++) {
			const angle = (i / steps) * 2 * Math.PI;
			const [r, g, b] = context.getImageData(Math.floor(middle[0] + radius * Math.cos(angle)), Math.floor(middle[1] + radius * Math.sin(angle)), 1, 1).data;
			if ([r, g, b].every((v, k) => Math.abs(v - wanted[k]) < 50)) found++;
		}
		return found / steps;
	}, { source: `data:image/png;base64,${picture.toString('base64')}`, size, middle: [x - left, y - top], radius, colour });
}

/** Taps with a finger on phones, and clicks everywhere else. */
export async function tapAt(page: Page, { x, y }: { x: number; y: number }): Promise<void> {
	if (await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) await page.touchscreen.tap(x, y);
	else await page.mouse.click(x, y);
}

/** Drags something on the map with the mouse, or with a finger on phones. */
export async function dragTo(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
	if (!await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) {
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(to.x, to.y, { steps: 5 });
		await page.mouse.up();
		return;
	}
	// Playwright only knows taps.
	await page.evaluate(([from, to]) => {
		const target = document.elementFromPoint(from.x, from.y)!;
		const send = (type: string, { x, y }: { x: number; y: number }) => {
			const touch = { identifier: 1, target, clientX: x, clientY: y, pageX: x, pageY: y };
			const isEnd = type === 'touchend';
			const event = new Event(type, { bubbles: true, cancelable: true });
			for (const [name, list] of Object.entries({ touches: isEnd ? [] : [touch], targetTouches: isEnd ? [] : [touch], changedTouches: [touch] })) Object.defineProperty(event, name, { value: list });
			target.dispatchEvent(event);
		};
		send('touchstart', from);
		for (let i = 1; i <= 5; i++) send('touchmove', { x: from.x + ((to.x - from.x) * i) / 5, y: from.y + ((to.y - from.y) * i) / 5 });
		send('touchend', to);
	}, [from, to]);
}

export const hashOf = (page: Page) => new URL(page.url()).hash;
export const card = (page: Page) => page.locator('#card');
/** The name of the place, or for example the time and distance of a route. */
export const title = (page: Page) => page.locator('#card h2');
/** Taps on the symbol of a place until its card opens, because a slow computer only draws the symbols after a while. */
export async function tapPlace(page: Page, place: TestPlace): Promise<void> {
	await expect(async () => {
		await tapAt(page, await pixelOf(page, place));
		await expect(title(page)).toHaveText(place.name, { timeout: 1000 });
	}).toPass({ timeout: 20_000 });
}
export const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
/** The visible floor, like "Level 0". */
export const floor = (page: Page) => page.locator('#levels [aria-pressed="true"]');
