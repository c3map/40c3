import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createPaths, NO_EDITS, type DrawnPath, type Joint, type PathEdits, type Position } from '../src/edit/paths.ts';
import { CORRECTIONS, DRAWN_PATHS } from '../src/edit/proposal.ts';
import { encodePath, unproject, type Point, type Shape, type Venue } from '../src/venue/format.ts';
import { readFiles } from '../tools/editor/server.ts';

const venue: Venue = JSON.parse(readFileSync(new URL('../public/venue.json', import.meta.url), 'utf8'));
/** Without the lines of other people, because the tests have to work with everything that they send. */
const files = { ...readFiles(), [CORRECTIONS]: '', [DRAWN_PATHS]: '' };
const paths = createPaths(files, venue);
const all = paths.objects(NO_EDITS);
const joints = [...paths.joints(NO_EDITS).values()];
const { paths: before } = paths.analyse(NO_EDITS);
/** The files after somebody has accepted the changes. */
function publish(edits: PathEdits) {
	const lines = (file: string) => paths.changes(edits).filter((c) => c.file === file).map((c) => `${JSON.stringify(c.line)}\n`).join('');
	return createPaths({ ...files, [CORRECTIONS]: lines(CORRECTIONS), [DRAWN_PATHS]: lines(DRAWN_PATHS) }, venue);
}
/** Without the altitudes and the rooms, which can be missing or different for drawn paths. */
const linksOf = ({ paths: { points, links } }: ReturnType<typeof paths.analyse>) =>
	links.map(([a, b, way]) => JSON.stringify([points[a].slice(1, 3), points[b].slice(1, 3), way])).sort();
const rounded = (v: number) => Math.round(v * 1e7) / 1e7;
const beside = ([lng, lat, ...z]: Position, metres: number): Position => [rounded(lng + metres / 66_100), rounded(lat), ...z];
/** Nothing is left to do in the browser once the changes are in map/, and then the network is the same. */
function checkPublished(edits: PathEdits): void {
	const published = publish(edits);
	assert.deepEqual(published.restore(JSON.stringify(edits)), NO_EDITS);
	assert.deepEqual(linksOf(published.analyse(NO_EDITS)), linksOf(paths.analyse(edits)));
	assert.deepEqual(paths.restore(JSON.stringify(edits)), edits);
}
function done(result: PathEdits | string): PathEdits {
	assert.ok(typeof result !== 'string', result as string);
	return result;
}
const at = (edits: PathEdits, { at, floor }: Pick<Joint, 'at' | 'floor'>) => paths.jointNear(edits, at, floor);
const sizeOf = (edits: PathEdits) => {
	const { points, links } = paths.analyse(edits).paths;
	return [points.length - before.points.length, links.length - before.links.length];
};
const drawn = (points: Position[], more: Partial<DrawnPath> = {}): PathEdits => ({ ...NO_EDITS, drawn: [{ id: 'path-test01', kind: 'walk', level: paths.labelOf(from.floor), points: points.map((p) => beside(p, 0)), ...more }] });

const isWalk = (j: Joint) => j.ends.every((e) => e.path.kind === 'walk') && !j.to.length;
/** A junction, whose neighbours are far enough away for everything below. */
const from = joints.find((j) => isWalk(j) && j.arms > 2 && joints.every((k) => k === j || k.floor !== j.floor || Math.hypot((k.at[0] - j.at[0]) * 66_100, (k.at[1] - j.at[1]) * 111_300) > 4))!;
const walk = from.ends[0].path;

test('without changes, the network of the editor is exactly that of the map', () => {
	const current = createPaths(readFiles(), venue);
	const { paths: packed, problems, lost } = current.analyse(NO_EDITS);
	assert.deepEqual(packed, venue.paths, 'After changes in map/, "npm run pack" has to come first.');
	assert.equal(problems.size + lost.length, 0);
	assert.deepEqual(current.changes(NO_EDITS), []);
});

test('a moved point takes all its paths with it', () => {
	const moved = paths.move(NO_EDITS, from, beside(from.at, 1).slice(0, 2) as Position);
	assert.equal(paths.changes(moved).length, from.ends.length);
	assert.deepEqual(sizeOf(moved), [0, 0]);
	assert.deepEqual(paths.analyse(moved).lost, []);
	const joint = at(moved, { ...from, at: beside(from.at, 1) })!;
	assert.equal(joint.arms, from.arms);
	assert.equal(joint.at[2], from.at[2]);
	checkPublished(moved);
	// Back at its old position, nothing has changed.
	assert.deepEqual(paths.move(moved, joint, from.at), NO_EDITS);
});

test('a point that is dropped on another one joins it', () => {
	const next = [...paths.joints(NO_EDITS).values()].find((j) => isWalk(j) && j.floor === from.floor && j !== from && !j.ends.some((e) => from.ends.some((f) => f.path.id === e.path.id)))!;
	const joined = paths.move(NO_EDITS, next, from.at);
	assert.equal(at(joined, from)!.arms, from.arms + next.arms);
	assert.deepEqual(sizeOf(joined), [-1, 0]);
	checkPublished(joined);
	// Together with a neighbour, the path between them is gone.
	const other = walk.points.find((p) => p.joint !== from.id)!;
	const merged = paths.move(NO_EDITS, paths.joints(NO_EDITS).get(other.joint!)!, from.at);
	assert.deepEqual(sizeOf(merged), [-1, -1]);
	assert.equal(paths.objects(merged).find((o) => o.id === walk.id)!.state, 'closed');
});

test('a path can get more points, and lose them again', () => {
	const [a, b] = walk.points.map((p) => p.at);
	const middle: Position = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
	const inserted = paths.insert(NO_EDITS, walk.id, middle);
	assert.deepEqual(sizeOf(inserted), [1, 1]);
	const joint = at(inserted, { at: middle, floor: from.floor })!;
	assert.equal(joint.arms, 2);
	checkPublished(inserted);
	assert.deepEqual(paths.remove(inserted, joint), NO_EDITS);
	const bent = paths.move(inserted, joint, beside(middle, 1));
	assert.equal(paths.changes(bent).length, 1);
});

test('without a point between two paths, both become one', () => {
	const between = joints.filter((j) => j.arms === 2 && j.ends.length === 2);
	const results = between.map((j) => [j, paths.remove(NO_EDITS, j)] as const);
	const possible = results.filter((r): r is [Joint, PathEdits] => typeof r[1] !== 'string');
	assert.ok(possible.length > 100);
	for (const [joint, edits] of possible.filter((_, i) => i % 20 === 0)) {
		assert.deepEqual(sizeOf(edits), [-1, -1]);
		assert.equal(paths.changes(edits).length, 2);
		assert.equal(at(edits, joint), undefined);
	}
	checkPublished(possible[0][1]);
	// Also if somebody has drawn one of them, and then no second line is necessary.
	const end = beside(from.at, 1.5), last = beside(from.at, 3);
	const two: PathEdits = { ...NO_EDITS, drawn: [...drawn([from.at, end]).drawn, { ...drawn([last, end]).drawn[0], id: 'path-test02' }] };
	const one = done(paths.remove(two, at(two, { at: end, floor: from.floor })!));
	assert.equal(one.drawn.length, 1);
	assert.deepEqual(sizeOf(one), [1, 1]);
});

test('points that have to stay say why', () => {
	assert.match(paths.remove(NO_EDITS, from) as string, /^\d ways meet here/);
	const foot = joints.find((j) => j.arms === 2 && j.ends.length === 2 && j.ends[0].path.kind !== j.ends[1].path.kind)!;
	assert.match(paths.remove(NO_EDITS, foot) as string, /Two kinds of paths/);
});

test('the last point of a path closes or shortens it', () => {
	const loose = joints.find((j) => j.arms === 1 && isWalk(j))!;
	const closed = done(paths.remove(NO_EDITS, loose));
	assert.equal(closed.changed[loose.ends[0].path.id].hidden, true);
	const long = drawn([from.at, beside(from.at, 1.5), beside(from.at, 3)]);
	assert.equal(done(paths.remove(long, at(long, { at: beside(from.at, 3), floor: from.floor })!)).drawn[0].points.length, 2);
	const short = drawn([from.at, beside(from.at, 3)]);
	assert.deepEqual(paths.remove(short, at(short, { at: beside(from.at, 3), floor: from.floor })!), NO_EDITS);
});

test('a path can be separated from a point where others are', () => {
	const { path } = from.ends.find((e) => typeof paths.separate(NO_EDITS, from, e.path.id) !== 'string')!;
	const edits = done(paths.separate(NO_EDITS, from, path.id));
	assert.equal(at(edits, from)!.arms, from.arms - 1);
	assert.deepEqual(sizeOf(edits), [1, 0]);
	// It is far enough away not to look like a mistake.
	assert.equal(paths.hints(edits).filter((h) => h.kind === 'close').length, paths.hints(NO_EDITS).filter((h) => h.kind === 'close').length);
});

test('closed paths are gone from the network, but stay visible', () => {
	const closed = paths.change(NO_EDITS, walk.id, { hidden: true, note: ' locked ' });
	assert.equal(sizeOf(closed)[1], -1);
	assert.equal(paths.objects(closed).find((o) => o.id === walk.id)!.state, 'closed');
	assert.deepEqual(paths.changes(closed)[0].line, { type: 'Feature', id: walk.id, properties: { hidden: true, note: 'locked' }, geometry: null });
	assert.deepEqual(paths.reopen(closed, walk.id), NO_EDITS);
	const object = publish(closed).objects(NO_EDITS).find((o) => o.id === walk.id)!;
	assert.equal(object.state, 'closed');
	assert.ok(object.corrected && object.isFixed);
	checkPublished(closed);
});

test('it says which rooms a closed path cuts off', () => {
	const exits = joints.filter((j) => j.arms === 1).map((j) => j.ends[0].path).filter((o) => o.points[0].room !== o.points[1].room);
	assert.ok(exits.some((o) => paths.analyse(paths.close(NO_EDITS, o.id)).lost.length));
});

test('drawn paths join the others at every point, and can be changed after they are published', () => {
	const edits = drawn([beside(from.at, -2), from.at, beside(from.at, 2)]);
	assert.deepEqual(sizeOf(edits), [2, 2]);
	checkPublished(edits);
	const published = publish(edits);
	const joint = published.jointNear(NO_EDITS, from.at, from.floor)!;
	assert.equal(joint.arms, from.arms + 2);
	assert.ok(published.canMove(joint));
	const moved = published.move(NO_EDITS, joint, beside(from.at, 1));
	assert.equal(published.jointNear(moved, beside(from.at, 1), from.floor)!.arms, from.arms + 2);
	assert.deepEqual(published.changes(moved).map((c) => c.file), Array(from.ends.length + 1).fill(CORRECTIONS));
	assert.deepEqual(published.changes(published.close(NO_EDITS, 'path-test01'))[0].line, { type: 'Feature', id: 'path-test01', properties: { hidden: true }, geometry: null });
});

test('points above each other are not joined', () => {
	const z = from.at[2]!;
	const [below, above] = [z, z + 3].map((altitude) => drawn([[from.at[0], from.at[1], altitude], beside(from.at, 2)]));
	assert.deepEqual(sizeOf(below), [1, 1]);
	assert.deepEqual(sizeOf(above), [2, 1]);
});

test('escalators can be turned around', () => {
	const escalators = all.filter((o) => o.kind === 'escalator');
	assert.ok(escalators.length);
	for (const { id } of escalators) {
		const edits = paths.turn(NO_EDITS, id);
		assert.equal(paths.changes(edits).length, 1);
		// Everything is the same, except for the direction of this one.
		const [old, now] = [NO_EDITS, edits].map((e) => linksOf(paths.analyse(e)));
		const gone = old.filter((link) => !now.includes(link)), added = now.filter((link) => !old.includes(link));
		assert.deepEqual(sizeOf(edits), [0, 0], id);
		const [[a, b, way]] = gone.map((link) => JSON.parse(link));
		assert.deepEqual([gone.length, ...added], [1, JSON.stringify([b, a, way])]);
		checkPublished(edits);
		assert.deepEqual(paths.turn(edits, id), NO_EDITS);
	}
});

test('what looks connected but is not gets a hint, and can be joined', () => {
	const known = paths.hints(NO_EDITS);
	const newHints = (edits: PathEdits) => paths.hints(edits).filter((h) => !known.some((k) => k.kind === h.kind && String(k.at) === String(h.at)));
	/** The joined point has more ways than without the drawn path. */
	const check = (edits: PathEdits, kind: string, arms: number) => {
		const hint = newHints(edits).find((h) => h.kind === kind)!;
		assert.ok(hint, `${kind}: ${JSON.stringify(newHints(edits))}`);
		const joined = hint.join!();
		assert.ok(!newHints(joined).some((h) => h.kind === kind));
		assert.equal(at(joined, { ...hint, at: hint.goal })!.arms, arms);
	};
	check(drawn([beside(from.at, 0.8), beside(from.at, 3)]), 'close', from.arms + 1);
	const [a, b] = walk.points.map((p) => p.at);
	const middle: Position = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
	check(drawn([middle, beside(middle, 3)]), 'touch', 3);
	// Two drawn ones that cross outside of the open halls, or next to one.
	const outside = known.find((h) => h.kind === 'crossing');
	if (outside) assert.equal(at(outside.join!(), outside)!.arms, 4);
	// Far away from everything else.
	assert.ok(newHints(drawn([beside(from.at, 1300), beside(from.at, 1303)])).length === 0, 'not in a room, so it is no part of the network');
});

test('mistakes in drawn paths are explained', () => {
	// In the largest hall, which is full of tables.
	const { at: start, floor } = joints.find((j) => j.room === 3)!;
	const problemsOf = (points: Position[], some = paths) => some.analyse(drawn(points, { level: paths.labelOf(floor) })).problems.get('path-test01')?.join(' ') ?? '';
	assert.match(problemsOf([start, beside(start, 2)]), /In open halls/);
	assert.match(problemsOf([start, start]), /too short/);
	assert.match(problemsOf([start, beside(start, 1300)]), /Point 2 is not in a room/);
	const [[x, y], [u, v]] = [start, beside(start, 3)].map(([lng, lat]): Point => unproject(venue.projection, lng, lat));
	const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [(x + u) / 2 + a / 4, (y + v) / 2 + b / 4]);
	const table: Shape = [floor, [encodePath(corners, true)], 0];
	assert.match(problemsOf([start, beside(start, 3)], createPaths(files, { ...venue, obstacles: [table] })), /It goes 0\.\d m through furniture/);
});

test('what the browser has stored can contain anything', () => {
	for (const text of [null, '', 'null', '[', '5', '{"drawn":{}}', '{"changed":{"x":1,"path-1234":{"hidden":true}},"drawn":[null,{"points":[1]}],"sent":5}', `{"changed":{"${walk.id}":{"points":[1,2],"kind":"rope"}}}`]) {
		assert.deepEqual(paths.restore(text), NO_EDITS);
	}
	const closed = paths.close(NO_EDITS, walk.id);
	const sent = JSON.stringify(paths.changes(closed)[0].line);
	assert.deepEqual(paths.restore(JSON.stringify({ ...closed, sent: [sent, 'something else'] })).sent, [sent]);
});
