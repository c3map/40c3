import type { Page } from '@playwright/test';
import { expect, open, ready, reload, settled, test as base, title } from './fixtures.ts';
import { BOOTH, LATER, NOW, RENAMED, STATUS } from './venue.ts';

const HOUR = 3_600_000;

/** With a stored profile, because Safari's engine forgets the map without one. */
const test = base.extend({
	context: async ({ playwright, browserName, contextOptions, viewport, userAgent, isMobile, hasTouch, deviceScaleFactor, baseURL, locale, timezoneId }, use, info) => {
		const context = await playwright[browserName].launchPersistentContext(info.outputPath('profile'), {
			...contextOptions, viewport, userAgent, isMobile, hasTouch, deviceScaleFactor, baseURL, locale, timezoneId, serviceWorkers: 'block',
		});
		await use(context);
		await context.close();
	},
});

/** The data files that the page asks for from now on. */
function watch(page: Page): string[] {
	const asked: string[] = [];
	page.on('request', (request) => {
		const [, name] = /\/(venue|status)\.json$/.exec(request.url()) ?? [];
		if (name) asked.push(name);
	});
	return asked;
}

/** Until the page knows how old the map is, it does not start another check. */
const firstCheck = (page: Page) => expect(page.locator('#status')).toContainText('Mon 11:50');

test('the map is only loaded again if it has changed', async ({ page, context }) => {
	const asked = watch(page);
	await open(page);
	await firstCheck(page);
	expect(asked.toSorted()).toEqual(['status', 'venue']);

	asked.length = 0;
	await page.clock.setFixedTime(NOW + HOUR / 2);
	await reload(page);
	await ready(page);
	await page.waitForTimeout(500);
	expect(asked, 'nothing within the hour').toEqual([]);
	await expect(page.locator('#status')).toContainText('Mon 11:50');

	await context.route('**/status.json', (route) => route.fulfill({ json: { ...STATUS, checkedAt: new Date(NOW + HOUR).toISOString() } }));
	await page.clock.setFixedTime(NOW + 2 * HOUR);
	await reload(page);
	await expect(page.locator('#status')).toContainText('Mon 13:00');
	expect(asked, 'then only the small file').toEqual(['status']);

	asked.length = 0;
	await context.route('**/status.json', (route) => route.fulfill({ json: { version: 'later', checkedAt: new Date(NOW + 3 * HOUR).toISOString() } }));
	await context.route('**/venue.json', (route) => route.fulfill({ contentType: 'application/json', body: LATER }));
	await page.clock.setFixedTime(NOW + 4 * HOUR);
	await reload(page);
	await expect(page.locator('#status')).toContainText('Mon 15:00');
	expect(asked, 'and the map if there is a new one').toEqual(['status', 'venue']);
	await page.locator('#query').fill('booth');
	await expect(page.locator('#results button').first()).toContainText(RENAMED);
});

test('an open page gets the new map without moving', async ({ page, context }) => {
	await open(page, BOOTH.id);
	await firstCheck(page);
	const before = await settled(page);
	await context.route('**/status.json', (route) => route.fulfill({ json: { version: 'later', checkedAt: new Date(NOW + HOUR).toISOString() } }));
	await context.route('**/venue.json', (route) => route.fulfill({ contentType: 'application/json', body: LATER }));
	await page.clock.setFixedTime(NOW + 2 * HOUR);
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await expect(title(page)).toHaveText(RENAMED);
	expect(await settled(page)).toEqual(before);
});

test('the map does not wait for the small file', async ({ page, context }) => {
	await context.route('**/status.json', () => { /* never answers */ });
	await open(page);
	await expect(page.locator('#levels button').first()).toBeVisible();
});
