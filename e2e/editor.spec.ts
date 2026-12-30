import type { Page } from '@playwright/test';
import { readBody } from '../src/edit/proposal.ts';
import { button, card, expect, floor, pixelOf, reload, tapAt, test, title } from './fixtures.ts';
import { BOOTH, CAFE, CORRECTED, floorOf, LOFT, OWN_CATEGORY, type TestPlace } from './venue.ts';

const GITHUB = 'https://github.com/c3map/40c3';

async function ready(page: Page): Promise<void> {
	await expect(title(page)).toHaveText('Edit the map', { timeout: 30_000 });
	await expect(page.locator('#message')).toBeHidden();
}
async function open(page: Page): Promise<void> {
	await page.goto('/edit/');
	await ready(page);
}
/** Goes to a place, so that the map is large enough there, and back to the start. */
async function goTo(page: Page, place: TestPlace): Promise<void> {
	await page.getByRole('searchbox').fill(place.name);
	await page.locator('#results button').first().click();
	await expect(card(page)).toContainText(`${place.id}`);
	await button(page, 'Close').click();
}
/** Adds a place some metres away from an invented one. */
async function add(page: Page, near: TestPlace, name = ''): Promise<void> {
	await goTo(page, near);
	await button(page, 'Add a place').click();
	await button(page, OWN_CATEGORY).click();
	await tapAt(page, await pixelOf(page, { at: [near.at[0] + 2, near.at[1] - 2] }));
	await expect(title(page)).toHaveText(OWN_CATEGORY);
	if (name) await page.getByLabel('Name, if it has one').fill(name);
}
const lines = async (page: Page) => (await page.locator('.lines').inputValue()).trim().split('\n').map((line) => JSON.parse(line));

test('a tap shows the line of a place, and what was corrected', async ({ page }) => {
	await open(page);
	await goTo(page, CAFE);
	await expect(async () => {
		await tapAt(page, await pixelOf(page, CAFE));
		await expect(title(page)).toHaveText(CORRECTED, { timeout: 1000 });
	}).toPass({ timeout: 20_000 });
	await expect(card(page)).toContainText(CAFE.name);
	await expect(card(page)).toContainText('Test group');
	await expect(card(page).getByRole('link', { name: 'map/c3nav/places.geojsonl, line 2' })).toHaveAttribute('href', `${GITHUB}/blob/main/map/c3nav/places.geojsonl#L2`);
	await expect(card(page).getByRole('link', { name: 'map/corrections.geojsonl, line 1' })).toBeVisible();
	await button(page, 'Close').click();
	await expect(title(page)).toHaveText('Edit the map');
});

test('a new place stays after a reload, and GitHub opens with an issue that is filled in', async ({ page, context }) => {
	await context.route('https://github.com/**', (route) => route.fulfill({ contentType: 'text/html', body: 'GitHub' }));
	await open(page);
	await add(page, LOFT, 'My <b>box</b>');
	await page.getByLabel('Description, if it helps').fill('  Next to the stairs ');
	await button(page, 'Done').click();
	await reload(page);
	await ready(page);
	await expect(floor(page)).toHaveText(floorOf(LOFT).label);
	await expect(card(page)).toContainText(`My <b>box</b>, floor ${floorOf(LOFT).label}`);

	await button(page, 'Send').click();
	const [line] = await lines(page);
	expect(line.properties).toEqual({ level: floorOf(LOFT).label, name: 'My <b>box</b>', description: 'Next to the stairs' });
	const link = page.getByRole('link', { name: 'Open GitHub' });
	const [tab] = await Promise.all([page.waitForEvent('popup'), link.click()]);
	await expect(tab).toHaveURL(new RegExp(`^${GITHUB}/issues/new\\?`));
	const { searchParams } = new URL(tab.url());
	expect(searchParams.get('title')).toBe(`Add a place: ${OWN_CATEGORY}`);
	expect(readBody(searchParams.get('body')!)).toEqual([{ file: 'places/test-boxes.geojsonl', lines: JSON.stringify(line) }]);
	await tab.close();

	// Only the visitor knows if it was confirmed there.
	await expect(link).toBeHidden();
	await button(page, 'Not yet').click();
	await button(page, 'Send').click();
	await Promise.all([page.waitForEvent('popup'), link.click()]);
	await button(page, 'Yes, it is sent').click();
	await expect(card(page).getByRole('heading', { name: 'Sent, but not on the map yet' })).toBeVisible();
	await expect(button(page, 'Send')).toHaveCount(0);
	// A change has to be sent again.
	await card(page).getByRole('button', { name: /^My/ }).click();
	await page.getByLabel('Name, if it has one').fill('');
	await button(page, 'Done').click();
	await expect(button(page, 'Send')).toBeVisible();
	await expect(card(page)).toContainText(`${OWN_CATEGORY}, floor`);
});

test('a new place can be moved and deleted', async ({ page }) => {
	await open(page);
	await add(page, BOOTH);
	await button(page, 'Done').click();
	await button(page, 'Send').click();
	const [before] = await lines(page);
	await button(page, 'Close').click();

	await card(page).getByRole('button', { name: new RegExp(`^${OWN_CATEGORY}`) }).click();
	await button(page, 'Move').click();
	await page.keyboard.press('Escape');
	await expect(title(page)).toHaveText(OWN_CATEGORY);
	await button(page, 'Move').click();
	await tapAt(page, await pixelOf(page, { at: [BOOTH.at[0] - 3, BOOTH.at[1] - 3] }));
	await button(page, 'Done').click();
	await button(page, 'Send').click();
	const after = await lines(page);
	expect(after).toHaveLength(1);
	expect(after[0].geometry).not.toEqual(before.geometry);
	await button(page, 'Close').click();

	await card(page).getByRole('button', { name: new RegExp(`^${OWN_CATEGORY}`) }).click();
	await button(page, 'Delete').click();
	await expect(card(page)).not.toContainText('Only on this device');
});

test('the button for GitHub is readable and fits on the screen', async ({ page }) => {
	await open(page);
	await add(page, BOOTH);
	await button(page, 'Done').click();
	await button(page, 'Send').click();
	const link = page.getByRole('link', { name: 'Open GitHub' });
	await expect(link).toBeInViewport({ ratio: 1 });
	const [ink, ground] = await link.evaluate((e) => [getComputedStyle(e).color, getComputedStyle(e).backgroundColor]);
	expect(ink).not.toBe(ground);
});
