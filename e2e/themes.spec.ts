import { themes } from '../src/map/themes.ts';
import { button, expect, open, ready, reload, test } from './fixtures.ts';
import type { Page } from '@playwright/test';

const colours = (page: Page) => page.locator('#colours-button');
const chosen = (page: Page) => page.locator('#colours-menu button[aria-pressed="true"]');

test('all colours work, and look different', async ({ page, isMobile }) => {
	test.skip(isMobile, 'the same on every device');
	await open(page);
	const pictures = new Set<string>();
	for (const { name } of themes) {
		for (const mode of ['light', 'dark']) {
			await colours(page).click();
			await button(page, `${name}, ${mode}`).click();
			await expect(chosen(page)).toHaveAttribute('aria-label', `${name}, ${mode}`);
			await page.keyboard.press('Escape');
			await expect(page.locator('#colours-menu')).toBeHidden();
			await page.waitForTimeout(400);
			pictures.add((await page.screenshot({ clip: { x: 500, y: 200, width: 500, height: 400 } })).toString('base64'));
		}
	}
	expect(pictures.size).toBe(themes.length * 2);
});

test('the choice is remembered, or follows the system', async ({ page }) => {
	await page.emulateMedia({ colorScheme: 'light' });
	await open(page);
	const [theme] = themes.slice(-1);
	await colours(page).click();
	await button(page, `${theme.name}, dark`).click();
	await reload(page);
	await ready(page);
	await colours(page).click();
	await expect(chosen(page)).toHaveAttribute('aria-label', `${theme.name}, dark`);
	await page.getByLabel('Light or dark like my system').check();
	await expect(chosen(page)).toHaveAttribute('aria-label', `${theme.name}, light`);
	await page.emulateMedia({ colorScheme: 'dark' });
	await expect(chosen(page)).toHaveAttribute('aria-label', `${theme.name}, dark`);
});
