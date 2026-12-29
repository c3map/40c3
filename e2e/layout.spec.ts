import { button, expect, open, reload, test } from './fixtures.ts';

const SIZES: [name: string, width: number, height: number][] = [
	['a small phone', 320, 498], ['a phone', 390, 664], ['a phone from the home screen', 393, 852], ['a phone in landscape', 740, 340],
	['a small phone in landscape', 568, 270], ['a tablet', 768, 1024], ['a low window', 1000, 500], ['a laptop', 1280, 700],
];
const CONTROLS = { search: '#search', pin: '#set-pin', levels: '#levels', colours: '#colours-button', status: '#status', credits: '.maplibregl-ctrl-attrib' };

for (const [name, width, height] of SIZES) {
	test(`nothing overlaps on ${name}`, async ({ page }) => {
		await page.setViewportSize({ width, height });
		await open(page);
		const boxes = await Promise.all(Object.entries(CONTROLS).map(async ([name, selector]) => ({ name, ...(await page.locator(selector).boundingBox())! })));
		const found = boxes.flatMap((a, i) => [
			...(a.x < 0 || a.y < 0 || a.x + a.width > width || a.y + a.height > height ? [`${a.name} is outside`] : []),
			...boxes.slice(i + 1)
				.filter((b) => a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1)
				.map((b) => `${a.name} overlaps ${b.name}`),
		]);
		expect(found).toEqual([]);
	});
}

test('iPhones get a hint for the home screen, once', async ({ page, isMobile }) => {
	await open(page);
	const hint = page.locator('#hint');
	if (!isMobile) return expect(hint).toHaveCount(0);
	await expect(hint).toContainText('Add to Home Screen');
	await hint.getByRole('button', { name: 'Close' }).click();
	await expect(hint).toHaveCount(0);
	await reload(page);
	await expect(page.locator('#status')).toContainText('Map updated');
	await expect(hint).toHaveCount(0);
	await expect(button(page, 'Set a pin')).toBeVisible();
});
