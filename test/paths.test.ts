import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { change, changeDraft, createPaths, draftId, NO_EDITS, turned, type DrawnPath, type PathEdits } from '../src/edit/paths.ts';
import { CORRECTIONS, DRAWN_PATHS } from '../src/edit/proposal.ts';
import { encodePath, unproject, type Point, type Shape, type Venue } from '../src/venue/format.ts';
import { readFiles } from '../tools/editor/server.ts';

const venue: Venue = JSON.parse(readFileSync(new URL('../public/venue.json', import.meta.url), 'utf8'));
/** Without the lines of other people, because the tests have to work with everything that they send. */
const files = { ...readFiles(), [CORRECTIONS]: '', [DRAWN_PATHS]: '' };
const paths = createPaths(files, venue);
const all = paths.objects(NO_EDITS);
const { paths: before } = paths.analyse(NO_EDITS);
/** The files after somebody has accepted the changes. */
function publish(edits: PathEdits) {
	const lines = (file: string) => paths.changes(edits).filter((c) => c.file === file).map((c) => `${JSON.stringify(c.line)}\n`).join('');
	return createPaths({ ...files, [CORRECTIONS]: files[CORRECTIONS] + lines(CORRECTIONS), [DRAWN_PATHS]: files[DRAWN_PATHS] + lines(DRAWN_PATHS) }, venue);
}
const linksOf = ({ paths: { points, links } }: ReturnType<typeof paths.analyse>) =>
	links.map(([a, b, way]) => JSON.stringify([points[a], points[b], way])).sort();
const beside = ([lng, lat]: Point, metres: number): Point => [lng + metres / 66_000, lat];

/** A walkway whose ends have more paths. */
const counts = new Map<string, number>();
for (const { points } of all) for (const { key } of points) counts.set(key, (counts.get(key) ?? 0) + 1);
const walk = all.find((o) => o.kind === 'walk' && !o.state && o.points.every((p) => counts.get(p.key)! > 2))!;
const [from] = walk.points;

test('without changes, the network of the editor is exactly that of the map', () => {
	const current = createPaths(readFiles(), venue);
	const { paths: packed, problems, lost } = current.analyse(NO_EDITS);
	assert.deepEqual(packed, venue.paths, 'After changes in map/, "npm run pack" has to come first.');
	assert.equal(problems.size + lost.length, 0);
	assert.deepEqual(current.changes(NO_EDITS), []);
});

test('a moved point takes all its paths with it, and the result is the same once it is published', () => {
	const moved = paths.move(NO_EDITS, from.key, beside(from.at, 1));
	assert.equal(paths.changes(moved).length, counts.get(from.key));
	const after = paths.analyse(moved);
	assert.equal(after.paths.links.length, before.links.length);
	assert.equal(after.paths.points.length, before.points.length);
	assert.deepEqual(after.lost, []);
	const published = publish(moved);
	assert.deepEqual(linksOf(published.analyse(NO_EDITS)), linksOf(after));
	// Then there is nothing left to do in the browser.
	assert.deepEqual(published.restore(JSON.stringify(moved)), NO_EDITS);
	assert.deepEqual(paths.restore(JSON.stringify(moved)), moved);
});

test('closed paths are gone from the network, but stay visible', () => {
	const closed = change(NO_EDITS, walk.id, { hidden: true, note: ' locked ' });
	assert.equal(paths.analyse(closed).paths.links.length, before.links.length - 1);
	assert.equal(paths.objects(closed).find((o) => o.id === walk.id)!.state, 'closed');
	assert.deepEqual(paths.changes(closed)[0].line, { type: 'Feature', id: walk.id, properties: { hidden: true, note: 'locked' }, geometry: null });
	const published = publish(closed);
	assert.deepEqual(published.restore(JSON.stringify(closed)), NO_EDITS);
	const object = published.objects(NO_EDITS).find((o) => o.id === walk.id)!;
	assert.equal(object.state, 'closed');
	assert.ok(object.corrected);
	assert.deepEqual(change(closed, walk.id, {}), NO_EDITS);
});

test('it says which rooms a closed path cuts off', () => {
	const exits = all.filter((o) => o.points.some((p) => counts.get(p.key) === 1) && o.points[0].room !== o.points[1].room);
	assert.ok(exits.some((o) => paths.analyse(change(NO_EDITS, o.id, { hidden: true })).lost.length));
});

test('drawn paths join the others, and move with them', () => {
	const to = all.find((o) => o.points[0].floor !== from.floor && o.points[0].floor === o.points[1].floor)!.points[0];
	const drawn: DrawnPath = { kind: 'escalator', level: paths.labelOf(from.floor), to_level: paths.labelOf(to.floor), points: [from.at, to.at] };
	const edits: PathEdits = { ...NO_EDITS, drawn: [drawn] };
	const { paths: packed, problems } = paths.analyse(edits);
	assert.equal(packed.points.length, before.points.length);
	assert.equal(packed.links.length, before.links.length + 1);
	assert.equal(problems.size, 0);
	assert.equal(paths.objects(edits).at(-1)!.id, draftId(0));
	assert.ok(paths.canMove(from.key, paths.pathsAt(edits, from.key)));
	assert.ok(paths.pathsAt(edits, from.key).some((o) => o.id === draftId(0)));

	const moved = paths.move(edits, from.key, beside(from.at, 1));
	assert.equal(paths.analyse(moved).paths.points.length, before.points.length);
	assert.notDeepEqual(moved.drawn[0].points[0], from.at);
	assert.deepEqual(moved.drawn[0].points[1], to.at);

	assert.deepEqual(turned(drawn), { kind: 'escalator', level: drawn.to_level, to_level: drawn.level, points: [to.at, from.at] });
	assert.deepEqual(turned(turned(drawn)), drawn);
	const published = publish(edits);
	assert.deepEqual(published.restore(JSON.stringify(edits)), NO_EDITS);
	// Then it does not move with the others any more.
	assert.equal(published.canMove(from.key, published.pathsAt(NO_EDITS, from.key)), false);
	assert.deepEqual(changeDraft(edits, 0), NO_EDITS);
});

test('drawn paths also join the others in the middle', () => {
	const drawn: DrawnPath[] = [{ kind: 'walk', level: paths.labelOf(from.floor), points: [beside(from.at, -2), from.at, beside(from.at, 2)] }];
	const { points, links } = paths.analyse({ ...NO_EDITS, drawn }).paths;
	assert.equal(points.length, before.points.length + 2);
	assert.equal(links.length, before.links.length + 2);
});

test('escalators can be turned around', () => {
	const escalators = all.filter((o) => o.kind === 'escalator');
	assert.ok(escalators.length);
	for (const { id } of escalators) {
		const edits = paths.turn(NO_EDITS, id);
		assert.equal(paths.changes(edits).length, 2);
		const { problems, paths: packed } = paths.analyse(edits);
		assert.deepEqual([...problems], []);
		// Everything is the same, except for the direction of this one.
		const [old, now] = [NO_EDITS, edits].map((e) => linksOf(paths.analyse(e)));
		const gone = old.filter((link) => !now.includes(link)), added = now.filter((link) => !old.includes(link));
		assert.equal(packed.links.length, before.links.length, id);
		const [[a, b, way]] = gone.map((link) => JSON.parse(link));
		assert.deepEqual(added, [JSON.stringify([b, a, way])]);
		assert.equal(gone.length, 1);
	}
});

test('mistakes in drawn paths are explained', () => {
	// In the largest hall, which is full of tables.
	const from = all.flatMap((o) => o.points).find((p) => p.room === 3)!;
	const problemsOf = (path: Partial<DrawnPath>) =>
		paths.analyse({ ...NO_EDITS, drawn: [{ kind: 'walk', level: paths.labelOf(from.floor), points: [from.at, beside(from.at, 2)], ...path }] }).problems.get(draftId(0))?.join(' ') ?? '';
	assert.match(problemsOf({}), /In open halls/);
	assert.match(problemsOf({ points: [from.at, from.at] }), /too short/);
	assert.match(problemsOf({ points: [from.at, beside(from.at, 1300)] }), /Point 2 is not in a room/);
	const to = beside(from.at, 3);
	const [[x, y], [u, v]] = [from.at, to].map((p) => unproject(venue.projection, ...p));
	const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [(x + u) / 2 + a / 4, (y + v) / 2 + b / 4]);
	const table: Shape = [from.floor, [encodePath(corners, true)], 0];
	const withTable = createPaths(files, { ...venue, obstacles: [table] });
	const drawn: DrawnPath[] = [{ kind: 'walk', level: paths.labelOf(from.floor), points: [from.at, to] }];
	assert.match(withTable.analyse({ ...NO_EDITS, drawn }).problems.get(draftId(0))!.join(' '), /It goes 0\.\d m through furniture/);
});

test('what the browser has stored can contain anything', () => {
	for (const text of [null, '', 'null', '[', '5', '{"drawn":{}}', '{"changed":{"x":1},"moved":{"1":"a"},"drawn":[null,{"points":[1]}],"sent":5}']) {
		assert.deepEqual(paths.restore(text), NO_EDITS);
	}
	const sent = JSON.stringify(paths.changes(change(NO_EDITS, walk.id, { hidden: true }))[0].line);
	const stored = { ...change(NO_EDITS, walk.id, { hidden: true }), sent: [sent, 'something else'] };
	assert.deepEqual(paths.restore(JSON.stringify(stored)).sent, [sent]);
});
