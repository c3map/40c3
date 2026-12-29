import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodePath, encodePath, project } from '../src/venue/format.ts';
import { exactInverse, exactProjection, fitProjection } from '../scripts/projection.ts';

// Copied from /api/v2/map/projection/
const source = {
	proj4: '+proj=utm +zone=33 +ellps=GRS80 +units=m +no_defs',
	zero_point: [166910, 5946510] as [number, number],
	rotation: -40.94,
	rotation_matrix: [0.7553961896900085, -0.6552683393860996, 0, 0, 0.6552683393860996, 0.7553961896900085, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
};

test('rings and lines survive encoding', () => {
	const ring = [[273.16, 155.72], [187.72, 261.22], [249.18, 311], [273.16, 155.72]];
	assert.deepEqual(decodePath(encodePath(ring, true), true), ring);
	const line = [[-1.5, 2.25], [3, -4.01]];
	assert.deepEqual(decodePath(encodePath(line, false), false), line);
});

test('the browser projection stays within 2 cm of the exact one', () => {
	const exact = exactProjection(source);
	const fitted = fitProjection(source, [432, 273]);
	let worst = 0;
	for (let x = -160; x <= 840; x += 50) {
		for (let y = -40; y <= 560; y += 50) {
			const a = exact(x, y);
			const b = project(fitted, x, y);
			worst = Math.max(worst, Math.hypot((a[0] - b[0]) * 66_100, (a[1] - b[1]) * 111_300));
		}
	}
	assert.ok(worst < 0.02, `worst error ${worst} m`);
});

test('the exact projection can be reversed', () => {
	const [x, y] = exactInverse(source)(...exactProjection(source)(700, 150));
	assert.ok(Math.hypot(x - 700, y - 150) < 0.001, `${x}, ${y}`);
});

test('the venue lies at the Hamburg Messe exhibition halls', () => {
	const [lng, lat] = exactProjection(source)(432, 273);
	assert.ok(Math.abs(lng - 9.977) < 0.006 && Math.abs(lat - 53.562) < 0.004, `${lng}, ${lat}`);
});
