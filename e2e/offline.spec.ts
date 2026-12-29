import { button, expect, open, ready, test, title } from './fixtures.ts';
import { BOOTH, LOFT } from './venue.ts';

// Playwright's clock hides from the page which files it has loaded, so it would not store them.
test.use({ fixedTime: false, serviceWorkers: 'allow' });

test('everything works without a connection after the first visit', async ({ page, context, problems, isMobile }) => {
	test.skip(isMobile, 'Playwright can only do this in Chromium');
	await open(page);
	// The browser stores all files at the same time in the background: the page, what it has loaded, and the street map.
	await expect.poll(() => page.evaluate(async () => {
		if (!navigator.serviceWorker.controller) return ['the service worker'];
		const loaded = performance.getEntriesByType('resource').map(({ name }) => name).filter((url) => /^https?:/.test(url) && !/\/(venue|status)\.json$/.test(url));
		const stored = await Promise.all([`${location.origin}/`, ...loaded].map(async (url) => ((await caches.match(url, { ignoreVary: true })) ? [] : [url])));
		return loaded.length ? stored.flat() : ['anything'];
	}), { message: 'files that are not stored yet', timeout: 20_000 }).toEqual([]);
	await page.waitForLoadState('networkidle');
	expect(problems).toEqual([]);

	await context.setOffline(true);
	// Rules for requests would answer although there is no connection.
	await context.unrouteAll();
	await page.goto(`/#${LOFT.id}`);
	await page.reload();
	await ready(page);
	await expect(page.locator('#status')).toContainText('offline');
	await expect(title(page)).toHaveText(LOFT.name);
	await button(page, 'Directions').click();
	await page.locator('#query').fill(BOOTH.name);
	await page.keyboard.press('Enter');
	await expect(title(page)).toHaveText(/^\d+ min · \d+ m · Level 0 → 1$/);
	// Renewing the street map fails without a connection, which does no harm.
	const others = problems.filter((text) => !/ERR_INTERNET_DISCONNECTED|ERR_FAILED/.test(text));
	problems.length = 0;
	expect(others).toEqual([]);
});
