import { button, card, expect, floor, hashOf, open, pixelOf, tapAt, test, title } from './fixtures.ts';
import { BOOTH, CAFE, ISLAND, LOFT } from './venue.ts';

const ROUTE = `route=${BOOTH.id}/${LOFT.id}`;

test('from a place that one searches for', async ({ page }) => {
	await open(page, LOFT.id);
	await button(page, 'Directions').click();
	await expect(title(page)).toHaveText('Where are you?');
	await expect(page.locator('#query')).toHaveAttribute('placeholder', 'Where are you?');
	await page.locator('#query').fill('test booth');
	await page.keyboard.press('Enter');
	await expect(title(page)).toHaveText(/^\d+ min · \d+ m · Level 0 → 1$/);
	expect(hashOf(page)).toBe(`#${ROUTE}`);
	await card(page).getByText('Steps').click();
	await expect(card(page).getByRole('listitem').filter({ hasText: /up to Level 1/ })).toHaveCount(1);
	// c3nav does not know our own places, so the link to it contains their positions.
	await expect(card(page).getByRole('link', { name: 'Check in c3nav' })).toHaveAttribute('href', /^https:\/\/40c3\.c3nav\.de\/r\/c:0:[\d.]+:[\d.]+\/c:1:[\d.]+:[\d.]+\/$/);
});

test('from a position that one taps', async ({ page }) => {
	await open(page, CAFE.id);
	const position = await pixelOf(page, CAFE);
	await button(page, 'Directions').click();
	await tapAt(page, { x: position.x + 40, y: position.y + 60 });
	await expect(title(page)).toHaveText(/^\d+ min · \d+ m · Level 0$/);
	expect(hashOf(page)).toMatch(new RegExp(`^#route=.+/${CAFE.id}$`));
	const before = hashOf(page);
	await tapAt(page, { x: position.x - 30, y: position.y + 50 });
	await page.waitForTimeout(300);
	expect(hashOf(page), 'another tap does not lose the route').toBe(before);
});

test('the route leads over several floors', async ({ page }) => {
	await open(page, ROUTE);
	await expect(floor(page)).toHaveText('0');
	await button(page, 'Continue on Level 1').first().click();
	await expect(floor(page)).toHaveText('1');
	await button(page, 'Back to Level 0').first().click();
	await expect(floor(page)).toHaveText('0');
});

test('it can be turned around, changed and closed', async ({ page }) => {
	await open(page, ROUTE);
	await button(page, 'Swap start and destination').click();
	await expect(card(page).locator('.ends')).toHaveText(new RegExp(`From ${LOFT.name}To ${BOOTH.name}`));
	expect(hashOf(page)).toBe(`#route=${LOFT.id}/${BOOTH.id}`);
	await button(page, LOFT.name).click();
	await expect(title(page)).toHaveText('Where are you?');
	await button(page, 'Close directions').click();
	await expect(title(page)).toHaveText(BOOTH.name);
	await expect(page.locator('.floor')).toHaveCount(0);
	await expect(page.locator('#query')).toHaveAttribute('placeholder', /^Search/);
});

test('it says if there is no way', async ({ page }) => {
	await open(page, `route=${BOOTH.id}/${ISLAND.id}`);
	await expect(card(page)).toContainText('No path between these places is known here.');
	await expect(card(page).getByRole('link', { name: 'Check in c3nav' })).toBeVisible();
});
