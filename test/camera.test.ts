import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepNear, minZoom, viewOf } from '../src/map/camera.ts';
import { project, unproject, type Point } from '../src/venue/format.ts';
import { fitProjection } from '../scripts/projection.ts';

const projection = fitProjection(
	{
		proj4: '+proj=utm +zone=33 +ellps=GRS80 +units=m +no_defs',
		zero_point: [166910, 5946510],
		rotation: -40.94,
		rotation_matrix: [0.7553961896900085, -0.6552683393860996, 0, 0, 0.6552683393860996, 0.7553961896900085, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
	},
	[432, 273],
);
const bounds: [Point, Point] = [[98, 126], [765, 420]];
const near = (a: Point, b: Point, limit: number) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < limit, `${a} is not ${b}`);

test('the browser projection can be reversed, also far outside', () => {
	for (const point of [[432, 273], [98, 420], [5000, -4000]] as Point[]) {
		near(unproject(projection, ...project(projection, ...point)), point, 0.01);
	}
});

test('the view stays near the venue, along its own axes', () => {
	const inside = project(projection, 300, 200);
	assert.equal(keepNear(inside, bounds, projection), inside);
	near(unproject(projection, ...keepNear(project(projection, 3000, 200), bounds, projection)), [825, 200], 0.01);
	near(unproject(projection, ...keepNear(project(projection, -900, -900), bounds, projection)), [38, 66], 0.01);
});

test('the whole venue is always reachable by zooming out', () => {
	for (const size of [{ width: 1300, height: 800 }, { width: 390, height: 800 }, { width: 2560, height: 1300 }]) {
		assert.ok(minZoom(bounds, projection, size) < viewOf(bounds, projection, projection.bearing, size).zoom);
	}
});
