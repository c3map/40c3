import { button, card, expect, floor, hashOf, open, pixelOf, ready, reload, settled, tapAt, test, title } from './fixtures.ts';
import { BOOTH, CAFE } from './venue.ts';

const marker = '.maplibregl-marker';

test('the button sets a pin', async ({ page }) => {
	await open(page, CAFE.id);
	const position = await pixelOf(page, CAFE);
	await button(page, 'Set a pin').click();
	await expect(page.locator('#message')).toHaveText('Tap where you are');
	await tapAt(page, { x: position.x + 30, y: position.y + 60 });
	await expect(title(page)).toHaveText('Your pin');
	await expect(page.locator('#message')).toBeHidden();
	await expect(page.locator(marker)).toHaveCount(1);
	const first = hashOf(page);
	expect(first).toMatch(/^#pin=2:\d+\.\d:\d+\.\d$/);

	await button(page, 'Set a pin').click();
	await tapAt(page, { x: position.x - 20, y: position.y + 90 });
	await expect.poll(() => hashOf(page)).not.toBe(first);
	await expect(page.locator(marker), 'there is only one').toHaveCount(1);

	await button(page, 'Remove').click();
	await expect(page.locator(marker)).toHaveCount(0);
	await expect(card(page)).toBeHidden();
});

test('setting a pin can be cancelled', async ({ page }) => {
	await open(page, CAFE.id);
	const position = await pixelOf(page, CAFE);
	await button(page, 'Set a pin').click();
	await button(page, 'Set a pin').click();
	await expect(page.locator('#message')).toBeHidden();
	await button(page, 'Set a pin').click();
	await page.keyboard.press('Escape');
	await expect(page.locator('#message')).toBeHidden();
	await tapAt(page, position);
	await expect(page.locator(marker)).toHaveCount(0);
	await expect(title(page)).toHaveText(CAFE.name);
});

test('a shared pin opens at the same position and survives a reload', async ({ page }) => {
	const pin = `pin=${BOOTH.level}:${BOOTH.at.map((v) => v.toFixed(1)).join(':')}`;
	await open(page, pin);
	await expect(title(page)).toHaveText('Shared position');
	await expect(card(page)).toContainText(`Near ${BOOTH.name}`);
	const { x, y } = await pixelOf(page, BOOTH);
	const box = (await page.locator(marker).boundingBox())!;
	expect(Math.hypot(box.x + box.width / 2 - x, box.y + box.height - y), 'the tip is at the position').toBeLessThan(4);
	await reload(page);
	await ready(page);
	await expect(page.locator(marker)).toHaveCount(1);
	expect(hashOf(page)).toBe(`#${pin}`);
});

test('a pin works on other floors, and as the start of a route', async ({ page }) => {
	await open(page, CAFE.id);
	const position = await pixelOf(page, CAFE);
	const besides = { x: position.x + 20, y: position.y + 60 };
	await button(page, 'Directions').click();
	await button(page, 'Set a pin').click();
	await tapAt(page, besides);
	await expect.poll(() => hashOf(page)).toMatch(/^#route=/);
	await button(page, 'Set a pin').click();
	await page.locator('#levels').getByText('1', { exact: true }).click();
	await expect(floor(page)).toHaveText('1');
	await settled(page);
	await tapAt(page, besides);
	await expect(title(page)).toHaveText('Your pin');
	await expect(card(page)).toContainText('Level 1');
	expect(hashOf(page)).toMatch(/^#pin=214:/);
});

test('a long press sets a pin', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Playwright cannot press long with a finger');
	await open(page, CAFE.id);
	const { x, y } = await pixelOf(page, CAFE);
	await page.mouse.click(x + 30, y + 60, { button: 'right' });
	await expect(title(page)).toHaveText('Your pin');
});
