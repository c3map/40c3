/** Renders the picture for link previews from the real map. Only necessary after visible changes of the map. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { themes } from '../src/map/themes.ts';

const PUBLIC = new URL('../public/', import.meta.url);
const THEME = 'neon';
const MODE = 'dark';
const { map: colours, ui } = themes.find((t) => t.id === THEME)![MODE];
// In the colours of the buttons.
const icon = readFileSync(new URL('icon.svg', PUBLIC), 'utf8')
	.replace('#5b21d6', ui.accent).replace('#fff', ui.onAccent);

const server = await createServer({ server: { port: 5199, host: 'localhost' }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, colorScheme: MODE });
await page.addInitScript((value) => localStorage.setItem('40c3nav-colours', value), `${THEME} ${MODE}`);
await page.goto('http://localhost:5199/');
await page.locator('#message').waitFor({ state: 'hidden' });
await page.addStyleTag({
	content: `
		#panel, #levels, #colours, #status, .maplibregl-ctrl-group { display: none !important; }
		#preview { position: absolute; z-index: 9; top: 44px; right: 48px; display: flex; align-items: center; gap: 24px; font: 700 76px/1 system-ui; color: ${colours.text}; }
		#preview svg { width: 104px; border-radius: 24px; }`,
});
await page.evaluate(async (svg) => {
	const title = document.createElement('div');
	title.id = 'preview';
	title.innerHTML = `${svg}<span>40C3 Map</span>`;
	document.body.append(title);
	// The page only offers its map during development.
	const { map } = window as unknown as { map: import('maplibre-gl').Map };
	// A variable, because this path only exists in the browser.
	const camera = '/src/map/camera.ts';
	const { viewOf } = (await import(camera)) as typeof import('../src/map/camera.ts');
	const venue: import('../src/venue/format.ts').Venue = await (await fetch('/venue.json')).json();
	const padding = { left: 50, right: 50, top: 110, bottom: 40 };
	map.jumpTo({ ...viewOf(venue.initialBounds, venue.projection, map.getBearing(), { width: 1200, height: 630 }, padding), padding: { top: 0, right: 0, bottom: 0, left: 0 } });
	await map.once('idle');
}, icon);
await page.screenshot({ path: fileURLToPath(new URL('preview.png', PUBLIC)) });
await browser.close();
await server.close();
