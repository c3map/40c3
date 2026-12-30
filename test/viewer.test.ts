import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATEGORIES, type Location } from '../src/venue/format.ts';
import { createSearch } from '../src/ui/search.ts';
import { themes } from '../src/map/themes.ts';

const place = (id: number, en: string, more: Partial<Location> = {}): Location => ({ id, type: 'space', level: 2, tier: 'minor', en, ...more });
const search = createSearch([
	place(1, 'TOTA – T-A11', { subtitle: 'Toilets On The Air' }),
	place(2, 'A1 north west restroom', { icon: 'wc' }),
	place(3, 'Hall A1', { de: 'Halle A1', label: 'A1' }),
	place(4, 'Secret', { hidden: true }),
	place(5, 'Café Größenwahn'),
]);
const ids = (query: string) => search(query).map((r) => r.location.id);

test('search ranks titles and real toilets first', () => {
	assert.deepEqual(ids('toilet'), [2, 1]);
	assert.equal(ids('a1')[0], 3);
	assert.equal(ids('halle')[0], 3);
});

test('search prefers typed accents and starts of words, and lists rooms without a name last', () => {
	const find = createSearch([
		place(1, 'Space 357'), place(2, 'Hackerspace'), place(3, 'spargel overflow'), place(4, 'Komona x Späti Sessions Area'),
		place(5, 'barebox'), place(6, 'DDoS Bar'), place(7, 'Space 405', { icon: 'wc' }), place(8, 'WC'), place(9, 'Embargo'),
	]);
	const names = (query: string) => find(query).map((r) => r.location.id);
	assert.equal(names('spä')[0], 4);
	assert.equal(names('spa\u0308')[0], 4, 'accents can be typed as separate characters');
	assert.deepEqual(names('spa'), [3, 4, 2, 1, 7]);
	assert.deepEqual(names('spati'), [4]);
	assert.deepEqual(names('bar'), [6, 5, 9], 'whole words, then starts of words, then the rest');
	assert.equal(names('space 357')[0], 1, 'but they can be found by their number');
	assert.deepEqual(names('wc').sort(), [7, 8], 'a toilet without a name is still a toilet');
});

test('equally good results are sorted by distance, and another floor is further away', () => {
	const toilet = (id: number, level: number, x: number) => place(id, `Restroom ${'x'.repeat(id)}`, { level, icon: 'wc', point: [x * 100, 0] });
	const levels = [{ id: 1, label: '0', title: '', index: '0' }, { id: 2, label: '0-1', title: '', index: '', parent: 1 }, { id: 3, label: '1', title: '', index: '1' }];
	const find = createSearch([
		toilet(1, 1, 300), toilet(2, 3, 5), toilet(3, 1, 40), toilet(4, 2, 70), place(5, 'Restroom fans', { level: 1, point: [0, 0] }), place(6, 'Restroom', { level: 1 }),
	], levels);
	const names = (near?: Parameters<typeof find>[1]) => find('restroom', near).map((r) => [r.location.id, r.distance]);
	assert.deepEqual(names({ level: 1, point: [0, 0] }), [[3, 40], [2, undefined], [4, 70], [1, 300], [6, undefined], [5, 0]]);
	assert.deepEqual(names({ level: 3, point: [0, 0] }).map(([id]) => id).slice(0, 2), [2, 3]);
	assert.equal(names()[0][0], 6, 'without a position, short names come first');
});

test('all places of a category are found by its name', () => {
	const kind = 'Sticker box, Stickerbox, sticker boxes, Aufkleber';
	const find = createSearch([
		place(1, 'Rainbow box', { kind, icon: 'new_label', level: 1, point: [100, 0] }), place(2, 'Sticker box', { kind, level: 1, point: [900, 0] }),
		place(3, 'Sticker Exchange', { icon: 'new_label', level: 1, point: [0, 0] }), place(4, 'Tent', { description: 'Also has stickers', level: 1, point: [0, 0] }),
	], [{ id: 1, label: '0', title: '', index: '0' }]);
	const names = (query: string) => find(query, { level: 1, point: [0, 0] }).map((r) => r.location.id);
	for (const query of ['sticker box', 'sticker boxes', 'STICKERBOX', 'aufkleber']) assert.deepEqual(names(query), [1, 2], query);
	assert.deepEqual(names('sticker'), [1, 2, 3, 4], 'other places with this word come after them');
});

test('search ignores case and accents, and leaves out hidden places', () => {
	assert.deepEqual(ids('CAFE grossen'), [5]);
	assert.deepEqual(ids('secret'), []);
	assert.deepEqual(ids('  '), []);
});

/** WCAG contrast of two #rrggbb colours. */
function contrast(a: string, b: string): number {
	const luminance = (hex: string) => {
		const [r, g, bl] = [1, 3, 5].map((i) => {
			const v = parseInt(hex.slice(i, i + 2), 16) / 255;
			return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
	};
	const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
	return (x + 0.05) / (y + 0.05);
}

test('labels are readable on every category in every scheme', () => {
	const schemes = themes.flatMap((t) => [
		{ ...t.light, name: `${t.name} light` },
		{ ...t.dark, name: `${t.name} dark` },
	]);
	for (const scheme of schemes) {
		assert.ok(contrast(scheme.map.text, scheme.map.room) >= 7, `${scheme.name}: room`);
		assert.ok(contrast(scheme.ui.ink, scheme.ui.surface) >= 7, `${scheme.name}: panel`);
		assert.ok(contrast(scheme.ui.muted, scheme.ui.surface) >= 4.5, `${scheme.name}: panel subtitle`);
		assert.ok(contrast(scheme.ui.onAccent, scheme.ui.accent) >= 4.5, `${scheme.name}: button`);
		for (const category of CATEGORIES) {
			const { fill, icon } = scheme.map.categories[category];
			assert.ok(contrast(scheme.map.text, fill) >= 4.5, `${scheme.name}: ${category} label`);
			assert.ok(contrast(scheme.map.iconInk, icon) >= 3, `${scheme.name}: ${category} icon`);
		}
	}
});
