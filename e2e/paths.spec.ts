import type { Page } from '@playwright/test';
import { project } from '../src/venue/format.ts';
import { button, card, dragTo, expect, pixelOf, reload, tapAt, test, title } from './fixtures.ts';
import { BOOTH, floorOf, LOFT, PATH_END, projection, type TestPlace } from './venue.ts';

/** The booth is on a wall. This is next to it. */
const inHall = { at: [BOOTH.at[0] - 1, BOOTH.at[1] + 3] as TestPlace['at'] };
const GITHUB = 'https://github.com/c3map/40c3';
const NAMES = { stairs: `Stairs between floor ${floorOf(BOOTH).label} and ${floorOf(LOFT).label}`, walkway: `Walkway on floor ${floorOf(LOFT).label}` };

async function ready(page: Page): Promise<void> {
	await expect(title(page)).toHaveText('Edit the map', { timeout: 30_000 });
	await expect(page.locator('#message')).toBeHidden();
}
/** Opens the paths next to a place. */
async function open(page: Page, place: TestPlace = LOFT): Promise<void> {
	await page.goto('/edit/');
	await ready(page);
	await button(page, 'Paths').click();
	await goTo(page, place);
	await expect(title(page)).toHaveText('Paths for the directions');
}
/** Also shows its floor, and does not end what one is doing. */
async function goTo(page: Page, place: TestPlace): Promise<void> {
	await page.getByRole('searchbox').fill(place.name);
	await page.locator('#results button').first().click();
}
const between = (a: TestPlace, b: TestPlace) => ({ at: [(a.at[0] + b.at[0]) / 2, (a.at[1] + b.at[1]) / 2] as TestPlace['at'] });
const beside = ({ at }: Pick<TestPlace, 'at'>, x: number, y: number) => ({ at: [at[0] + x, at[1] + y] as TestPlace['at'] });
const tap = async (page: Page, place: Pick<TestPlace, 'at'>) => tapAt(page, await pixelOf(page, place));

/** The lines that would be sent, without the ones that are not visible. */
async function sentLines(page: Page) {
	await button(page, 'Send').click();
	const text = await page.locator('.lines').inputValue();
	await button(page, 'Close').click();
	return text.trim().split('\n').map((line) => JSON.parse(line));
}

test('a path can be closed and opened again', async ({ page }) => {
	await open(page);
	await tap(page, between(LOFT, PATH_END));
	await expect(title(page)).toHaveText(NAMES.walkway);
	await expect(card(page).getByRole('link', { name: 'map/routes/collected.geojsonl, line 2' })).toHaveAttribute('href', `${GITHUB}/blob/main/map/routes/collected.geojsonl#L2`);
	await button(page, 'Close this path').click();
	await expect(card(page)).toContainText('no route uses it');
	await page.getByLabel('Note for other editors').fill('locked');
	await button(page, 'Done').click();
	expect(await sentLines(page)).toEqual([{ type: 'Feature', id: '2-3', properties: { hidden: true, note: 'locked' }, geometry: null }]);

	await reload(page);
	await ready(page);
	await expect(card(page)).toContainText('1 change of the paths');
	await button(page, 'Paths').click();
	await card(page).getByRole('button', { name: `${NAMES.walkway}, closed` }).click();
	await button(page, 'Open again').click();
	await button(page, 'Done').click();
	await expect(button(page, 'Send')).toHaveCount(0);
});

/** On phones, one has to select a point first. Otherwise, one would move points instead of the map. */
async function drag(page: Page, from: Pick<TestPlace, 'at'>, to: Pick<TestPlace, 'at'>): Promise<void> {
	const [a, b] = [await pixelOf(page, from), await pixelOf(page, to)];
	await dragTo(page, a, b);
}

test('a dragged point takes all its paths with it', async ({ page }) => {
	await open(page);
	await tap(page, LOFT);
	await expect(title(page)).toHaveText('2 paths meet here');
	await drag(page, LOFT, beside(LOFT, 0, -2));
	await expect(card(page)).toContainText(`${NAMES.stairs}, changed`);
	await expect(card(page)).toContainText(`${NAMES.walkway}, changed`);
	await button(page, 'Close').click();
	const lines = await sentLines(page);
	expect(lines.map((line) => line.id)).toEqual(['1-2', '2-3']);
	// Both still end at the same position, with their altitude.
	expect(lines[0].geometry.coordinates[1]).toEqual(lines[1].geometry.coordinates[0]);
	expect(lines[0].geometry.coordinates[1][2]).toBe(7);

	await button(page, 'Undo').click();
	await expect(button(page, 'Send')).toHaveCount(0);
	await expect(button(page, 'Undo')).toBeDisabled();
	await button(page, 'Redo').click();
	await expect(button(page, 'Send')).toBeVisible();
});

test('a path gets a point in the middle, which one can remove again', async ({ page }) => {
	await open(page);
	const middle = between(LOFT, PATH_END);
	await tap(page, middle);
	await expect(title(page)).toHaveText(NAMES.walkway);
	await drag(page, middle, beside(middle, 0, -2));
	await expect(title(page)).toHaveText('A point of a path');
	await button(page, 'Close').click();
	const [bent] = await sentLines(page);
	expect(bent.geometry.coordinates).toHaveLength(3);

	await button(page, 'Remove').click();
	await tap(page, beside(middle, 0, -2));
	await button(page, 'Select').click();
	await expect(card(page)).not.toContainText('Only on this device');
	// Where two kinds of paths meet, the point has to stay.
	await button(page, 'Remove').click();
	await tap(page, LOFT);
	await expect(page.locator('#message')).toContainText('Two kinds of paths meet here');
});

test('what is almost joined gets a hint and can be joined, and separated again', async ({ page }) => {
	const points = [beside(LOFT, 0.5, -0.6), beside(LOFT, 3, -4)].map((p) => project(projection, ...p.at));
	const stored = { changed: {}, drawn: [{ id: 'path-test01', kind: 'walk', level: floorOf(LOFT).label, points }], sent: [] };
	await page.addInitScript((text) => {
		if (!localStorage.getItem('40c3-paths')) localStorage.setItem('40c3-paths', text);
	}, JSON.stringify(stored));
	await open(page);
	await card(page).getByRole('button', { name: 'Almost joined' }).click();
	await expect(card(page)).toContainText('only 0.8 m from another one, but not connected');
	await button(page, 'Join').click();
	await expect(title(page)).toHaveText('3 paths meet here');
	await button(page, 'Separate').click();
	await card(page).getByRole('button', { name: `${NAMES.walkway}, new` }).click();
	await expect(title(page)).toHaveText(NAMES.walkway);
	await button(page, 'Done').click();
	await expect(card(page)).not.toContainText('Almost joined');
});

test('the toolbar covers nothing, and has keys', async ({ page }) => {
	await open(page);
	const boxes = await Promise.all(['#tools', '#panel', '#levels', '#colours', '.maplibregl-ctrl-attrib'].map((s) => page.locator(s).boundingBox()));
	const [tools, ...others] = boxes.map((box) => box!);
	for (const box of others) {
		expect(tools.x + tools.width <= box.x || box.x + box.width <= tools.x || tools.y + tools.height <= box.y || box.y + box.height <= tools.y).toBe(true);
	}
	await page.keyboard.press('d');
	await expect(button(page, 'Draw')).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('Escape');
	await expect(button(page, 'Select')).toHaveAttribute('aria-pressed', 'true');
	// In a text field, it is only a letter.
	await page.getByRole('searchbox').press('x');
	await expect(button(page, 'Remove')).toHaveAttribute('aria-pressed', 'false');
	await button(page, 'Clear search').click();
	await button(page, 'Close').click();
	await expect(page.locator('#tools')).toBeHidden();
});

/** From the hall of the booth to the other one, which are only connected by stairs. */
async function tryRoute(page: Page): Promise<void> {
	await button(page, 'Try a route').click();
	await goTo(page, BOOTH);
	await tap(page, inHall);
	await expect(card(page)).toContainText('destination');
	await goTo(page, LOFT);
	await tap(page, beside(PATH_END, 0, -1));
}
async function closeStairs(page: Page): Promise<void> {
	await goTo(page, BOOTH);
	// The end of the stairs, which is always visible.
	await tap(page, BOOTH);
	await card(page).getByRole('button', { name: NAMES.stairs }).click();
	await button(page, 'Close this path').click();
	await button(page, 'Done').click();
	await expect(card(page)).toContainText('no way leads to');
}

test('one can try routes, and they use the changes at once', async ({ page }) => {
	await open(page, BOOTH);
	await tryRoute(page);
	await expect(title(page)).toHaveText(/^\d+ min · \d+ m$/);
	await expect(card(page)).toContainText('Take the stairs up');
	await expect(card(page)).not.toContainText('Without your changes');
	await button(page, 'Back to the paths').click();
	await closeStairs(page);
	await tryRoute(page);
	await expect(title(page)).toHaveText('No route');
	await expect(card(page)).toContainText(/Without your changes: \d+ min/);
});

test('new stairs replace closed ones, and both can be sent', async ({ page, context }) => {
	await context.route('https://github.com/**', (route) => route.fulfill({ contentType: 'text/html', body: 'GitHub' }));
	await open(page, BOOTH);
	await closeStairs(page);
	await button(page, 'Draw').click();
	await button(page, 'Stairs').click();
	await tap(page, inHall);
	await expect(card(page)).toContainText('floor of the other end');
	await goTo(page, LOFT);
	// Next to the point at the end of the other path, which is where it ends then.
	await tap(page, beside(PATH_END, 0.2, 0));
	await expect(title(page)).toHaveText(NAMES.stairs);
	await expect(card(page).locator('.error')).toHaveCount(0);
	await button(page, 'Done').click();
	await expect(card(page)).not.toContainText('no way leads to');

	const [closed, drawn] = await sentLines(page);
	expect(closed).toMatchObject({ id: '1-2', properties: { hidden: true } });
	expect(drawn.properties).toEqual({ kind: 'stairs', level: floorOf(BOOTH).label, to_level: floorOf(LOFT).label });
	await button(page, 'Send').click();
	const [tab] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', { name: 'Open GitHub' }).click()]);
	const { searchParams } = new URL(tab.url());
	expect(searchParams.get('title')).toBe('Change 2 paths');
	expect(searchParams.get('body')).toMatch(/`map\/corrections\.geojsonl`[^]+`map\/routes\/drawn\.geojsonl`/);
	await tab.close();
	await button(page, 'Yes, it is sent').click();
	await expect(card(page)).toContainText('Sent, but not on the map yet');
	await expect(button(page, 'Send')).toHaveCount(0);
});

test('a second tap finishes a walkway, and it joins a path that it meets', async ({ page }) => {
	await open(page);
	await button(page, 'Draw').click();
	await tap(page, beside(LOFT, 1, -3));
	await tap(page, beside(LOFT, 3, -3));
	await button(page, 'Undo').click();
	await tap(page, between(LOFT, PATH_END));
	await tap(page, between(LOFT, PATH_END));
	await expect(title(page)).toHaveText(NAMES.walkway);
	await expect(card(page)).toContainText('In open halls');
	await button(page, 'Done').click();
	const [met, drawn] = await sentLines(page);
	expect(met.id).toBe('2-3');
	expect(met.geometry.coordinates).toHaveLength(3);
	expect(drawn.id).toMatch(/^path-/);
	expect(drawn.geometry.coordinates[1].slice(0, 2)).toEqual(met.geometry.coordinates[1].slice(0, 2));
	await card(page).getByRole('button', { name: `${NAMES.walkway}, new` }).click();
	await button(page, 'Delete').click();
	await expect(card(page)).not.toContainText(', new');
});
