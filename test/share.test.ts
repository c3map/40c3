import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkTo, pinHash, placeHash, routeHash } from '../src/ui/share.ts';

test('shared links lead to the place or route, and contain nothing else', () => {
	const site = 'https://example.org/40c3nav/';
	for (const page of [site, `${site}?utm_source=x#1440`, `${site}index.html#route=1/2`]) {
		assert.equal(linkTo(placeHash(868), page), `${site}#868`);
		assert.equal(linkTo(routeHash({ key: '2:224.9:224.1' }, { key: '868' }), page), `${site}#route=2:224.9:224.1/868`);
		assert.equal(linkTo(pinHash({ key: '2:224.9:224.1' }), page), `${site}#pin=2:224.9:224.1`);
	}
});
