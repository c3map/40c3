import type { Page } from '@playwright/test';
import { button, card, expect, pixelOf, reload, tapAt, test, title } from './fixtures.ts';
import { BOOTH, floorOf, LOFT, PATH_END, type TestPlace } from './venue.ts';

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

test('a point moves all paths that end there, and can be put back', async ({ page }) => {
	await open(page);
	await tap(page, LOFT);
	await expect(title(page)).toHaveText('A point of 2 paths');
	await button(page, 'Move').click();
	await tap(page, beside(LOFT, 0, -2));
	await expect(button(page, 'Put it back')).toBeVisible();
	await button(page, 'Close').click();
	const lines = await sentLines(page);
	expect(lines.map((line) => line.id)).toEqual(['1-2', '2-3']);
	// Both still end at the same position, with their altitude.
	expect(lines[0].geometry.coordinates[1]).toEqual(lines[1].geometry.coordinates[0]);
	expect(lines[0].geometry.coordinates[1][2]).toBe(7);

	await tap(page, beside(LOFT, 0, -2));
	await button(page, 'Put it back').click();
	await button(page, 'Close').click();
	await expect(button(page, 'Send')).toHaveCount(0);
	await button(page, 'Undo').click();
	await expect(button(page, 'Send')).toBeVisible();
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

test('a path without a connection gets a warning, and a second tap finishes a walkway', async ({ page }) => {
	await open(page);
	await button(page, 'Walkway').click();
	await tap(page, beside(LOFT, 1, -2));
	await tap(page, beside(LOFT, 3, -2));
	await button(page, 'Remove the last point').click();
	await tap(page, beside(LOFT, 4, -3));
	await tap(page, beside(LOFT, 4, -3));
	await expect(title(page)).toHaveText(NAMES.walkway);
	await expect(card(page).locator('.error')).toContainText(/open halls|not connected/);
	await button(page, 'Delete').click();
	await expect(button(page, 'Send')).toHaveCount(0);
});
