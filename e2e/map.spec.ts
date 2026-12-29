import { button, card, expect, floor, hashOf, open, pixelOf, ready, reload, settled, tapAt, test, title } from './fixtures.ts';
import { BOOTH, FLOORS } from './venue.ts';

test('the map opens and says how old it is', async ({ page }) => {
	await open(page);
	await expect(page.locator('#status')).toHaveText('Map updated Mon 11:50 · GitHub');
	await expect(page.locator('#levels button')).toHaveCount(FLOORS.length);
	await expect(floor(page)).toHaveText('0');
	const credits = page.locator('.maplibregl-ctrl-attrib-inner');
	await expect(credits).toContainText('Venue: c3nav');
	await expect(credits).toContainText('OpenStreetMap');
	await expect(card(page)).toBeHidden();
});

test('a link opens a place, and a tap on its symbol, too', async ({ page }) => {
	await open(page, BOOTH.id);
	await expect(title(page)).toHaveText(BOOTH.name);
	await expect(card(page)).toContainText(`Subtitle of ${BOOTH.name}`);
	const position = await pixelOf(page, BOOTH);
	await button(page, 'Close').first().click();
	await expect(card(page)).toBeHidden();
	expect(hashOf(page)).toBe('');
	await tapAt(page, position);
	await expect(title(page)).toHaveText(BOOTH.name);
	expect(hashOf(page)).toBe(`#${BOOTH.id}`);
});

test('the floor can be changed', async ({ page }) => {
	await open(page, BOOTH.id);
	const position = await pixelOf(page, BOOTH);
	await button(page, 'Close').first().click();
	const symbol = async () => (await page.screenshot({ clip: { x: position.x - 15, y: position.y - 15, width: 30, height: 30 } })).toString('base64');
	const before = await symbol();
	await page.locator('#levels').getByText('1', { exact: true }).click();
	await expect(floor(page)).toHaveText('1');
	// A slow computer still shows the old floor for a moment, and a tap opens what is visible.
	await expect.poll(symbol).not.toBe(before);
	await page.waitForTimeout(1000);
	await tapAt(page, position);
	await settled(page);
	await expect(title(page).filter({ hasText: BOOTH.name }), 'it is on another floor').toHaveCount(0);
});

test('a reload changes nothing', async ({ page }) => {
	await open(page);
	await page.locator('#levels').getByText('2', { exact: true }).click();
	const before = await settled(page);
	await page.evaluate(() => {
		const { view } = history.state;
		history.replaceState({ ...history.state, view: { ...view, zoom: view.zoom + 1.5 } }, '');
	});
	await reload(page);
	await ready(page);
	const after = await settled(page);
	expect(after.zoom).toBeCloseTo(before.zoom + 1.5, 5);
	expect(after.center[0]).toBeCloseTo(before.center[0], 6);
	await expect(floor(page)).toHaveText('2');
});

test('broken links open the normal map', async ({ page }) => {
	for (const hash of ['99999999', 'route=1/2', `route=${BOOTH.id}/99999999`, 'pin=x', 'pin=2:a:b', '%']) {
		await page.goto('about:blank');
		await open(page, hash);
		await expect(card(page), hash).toBeHidden();
	}
});
