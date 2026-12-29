/** Renders public/icon.svg in the sizes that home screens need. Only necessary after a change of the icon. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const PUBLIC = new URL('../public/', import.meta.url);
const svg = readFileSync(new URL('icon.svg', PUBLIC), 'utf8');
const browser = await chromium.launch({ channel: 'chrome' });
// iPhones use 180 pixels, the others are in the manifest.
for (const size of [180, 192, 512]) {
	const page = await browser.newPage({ viewport: { width: size, height: size } });
	await page.setContent(`<style>body { margin: 0 } svg { display: block }</style>${svg}`);
	await page.screenshot({ path: fileURLToPath(new URL(`icon-${size}.png`, PUBLIC)) });
}
await browser.close();
