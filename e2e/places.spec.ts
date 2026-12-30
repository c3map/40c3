import { themes } from '../src/map/themes.ts';
import { button, card, expect, open, pixelOf, shareOfCircle, test, title } from './fixtures.ts';
import { BOOTH, CAFE, LOFT, NOW } from './venue.ts';

test('the card shows the talks at this time', async ({ page }) => {
	await open(page, BOOTH.id);
	const talks = card(page).locator('.talks');
	await expect(talks.getByRole('heading')).toHaveText(['Now, until 12:30', 'Next']);
	await expect(talks.locator('ul').first().getByRole('listitem')).toHaveText([/^11:30\s*Running now en$/]);
	await expect(talks.locator('ul').last().getByRole('listitem')).toHaveText([/^12:45\s*Coming next en$/, /^Tue 12:00\s*Tomorrow en$/]);
	await expect(talks.getByRole('link', { name: 'Running now' })).toHaveAttribute('href', /^https:\/\/fahrplan\.events\.ccc\.de\/.+\/running-now\/$/);
	await expect(talks).not.toContainText('Over already');
	await expect(talks).toContainText('from Mon 11:40');
});

test('after the last talk, and at places without talks', async ({ page }) => {
	await page.clock.setFixedTime(NOW + 3 * 24 * 3_600_000);
	await open(page, BOOTH.id);
	await expect(card(page).locator('.talks')).toContainText('Nothing more is planned here.');
	await page.goto('about:blank');
	await open(page, CAFE.id);
	await expect(title(page)).toHaveText(CAFE.name);
	await expect(card(page).locator('.talks')).toHaveCount(0);
});

test('the card shows what people have written about a place', async ({ page }) => {
	await open(page, LOFT.id);
	await expect(card(page)).toContainText('Behind the <b>blue</b> stairs.');
	await page.goto('about:blank');
	await open(page, CAFE.id);
	await expect(card(page).locator('p')).toHaveCount(1);
});

test('a ring shows where the selected place is, only on its floor', async ({ page }) => {
	await open(page, LOFT.id);
	const at = await pixelOf(page, LOFT);
	const ring = () => shareOfCircle(page, at, 16.5, themes[0].light.map.selected);
	await expect.poll(ring).toBeGreaterThan(0.8);
	await button(page, 'Level 0').click();
	await expect.poll(ring).toBeLessThan(0.1);
	await button(page, 'Level 1').click();
	await expect.poll(ring).toBeGreaterThan(0.8);
	await button(page, 'Close').click();
	await expect.poll(ring).toBeLessThan(0.1);
});

test('a link to the place can be shared', async ({ page, baseURL }) => {
	// Tests cannot see the menu of the system or the clipboard in every browser.
	await page.addInitScript(() => {
		const shared: unknown[] = [];
		Object.assign(window, { shared });
		Object.defineProperty(navigator, 'share', { configurable: true, value: async (data: unknown) => void shared.push(data) });
		Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => void shared.push(text) } });
	});
	await open(page, BOOTH.id);
	const shared = () => page.evaluate(() => (window as unknown as { shared: unknown[] }).shared);
	const link = `${baseURL}#${BOOTH.id}`;
	await button(page, 'Share').click();
	await expect.poll(shared).toEqual([{ url: link }]);
	await page.evaluate(() => Object.defineProperty(navigator, 'share', { value: undefined }));
	await button(page, 'Share').click();
	await expect(page.locator('#message')).toHaveText('Link copied');
	expect(await shared()).toEqual([{ url: link }, link]);
});
