/** The tests in a real browser, see e2e/fixtures.ts. Run them with "npm run test:browser". */
import { defineConfig, devices } from '@playwright/test';

const PORT = 4185;

export default defineConfig({
	testDir: 'e2e',
	fullyParallel: true,
	// GitHub's computers have four processor cores, and draw the map without a graphics card.
	workers: 4,
	forbidOnly: Boolean(process.env.CI),
	retries: process.env.CI ? 1 : 0,
	reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never' }]] : 'list',
	// Three times what the slowest test needs on GitHub. This only has to end tests that hang.
	timeout: 60_000,
	expect: { timeout: 10_000 },
	use: {
		baseURL: `http://localhost:${PORT}/`,
		locale: 'en-GB',
		timezoneId: 'Europe/Berlin',
		trace: 'retain-on-failure',
		// Playwright can only answer the requests of service workers in Chromium. In Safari's engine, they ask the real servers.
		serviceWorkers: 'block',
	},
	projects: [
		{ name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1300, height: 800 } } },
		{ name: 'iphone', use: devices['iPhone 15'] },
	],
	// It has its own port, so somebody can look at the page with another preview server meanwhile.
	webServer: { command: `npx vite preview --port ${PORT} --strictPort --bypass-lock`, port: PORT, reuseExistingServer: false },
});
