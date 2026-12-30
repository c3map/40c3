import { button, card, expect, hashOf, open, test, title } from './fixtures.ts';
import { BOOTH, CAFE, LOFT } from './venue.ts';

test('a place is found by its name', async ({ page }) => {
	await open(page);
	await page.locator('#query').fill('test loft');
	await expect(page.locator('#results button').first()).toContainText(LOFT.name);
	await page.keyboard.press('Enter');
	await expect(title(page)).toHaveText(LOFT.name);
	await expect(page.locator('#levels [aria-pressed="true"]')).toHaveText('1');
	await expect(page.locator('#results')).toBeHidden();
	expect(hashOf(page)).toBe(`#${LOFT.id}`);
});

test('accents, German names and other words for it work as well', async ({ page }) => {
	await open(page);
	for (const query of ['test cafe', 'TEST CAFÉ', 'prufstand', 'klo test café']) {
		await page.locator('#query').fill(query);
		await expect(page.locator('#results button').first(), query).toContainText(CAFE.name);
	}
	await page.locator('#results button').first().click();
	await expect(title(page)).toHaveText(CAFE.name);
});

test('a place is found by its category', async ({ page }) => {
	await open(page);
	for (const query of ['trial boxes', 'probekiste']) {
		await page.locator('#query').fill(query);
		await expect(page.locator('#results button'), query).toHaveCount(1);
		await expect(page.locator('#results button')).toContainText(LOFT.name);
	}
});

test('the nearest places come first', async ({ page }) => {
	const names = () => page.locator('#results button').evaluateAll((list) => list.map((b) => b.firstChild!.textContent));
	for (const start of [LOFT, BOOTH]) {
		await page.goto('about:blank');
		await open(page, start.id);
		await page.locator('#query').fill('subtitle of test');
		await expect(page.locator('#results button')).toHaveCount(4);
		expect((await names())[0]).toBe(start.name);
	}
	expect((await names())[1], 'the other place in the same hall').toBe(CAFE.name);
});

test('the search can be cleared', async ({ page }) => {
	await open(page, BOOTH.id);
	await page.locator('#query').fill('there is no such place');
	await expect(page.locator('#results')).toHaveText('Nothing found.');
	await expect(card(page)).toBeHidden();
	await button(page, 'Clear search').click();
	await expect(page.locator('#query')).toHaveValue('');
	await expect(page.locator('#results')).toBeHidden();
	await expect(card(page)).toBeVisible();
	await page.locator('#query').fill('test');
	await page.keyboard.press('Escape');
	await expect(page.locator('#results')).toBeHidden();
});
