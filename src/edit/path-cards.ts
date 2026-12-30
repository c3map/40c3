/** The contents of the panel while somebody works on the paths. path-mode.ts does everything else. */
import type { Route } from '../routing/route.ts';
import { metres, minutes } from '../ui/directions.ts';
import { element } from '../ui/dom.ts';
import { WAYS, type Way } from '../venue/format.ts';
import { actions, button, closeButton, link } from './cards.ts';
import type { PathObject } from './paths.ts';
import { REPOSITORY } from './proposal.ts';

/** They have to be visible on light and dark maps. */
export const COLORS: Record<Way, string> = { walk: '#e0007f', stairs: '#e07b00', escalator: '#1684ff', elevator: '#12a150' };
const NAMES: Record<Way, string> = { walk: 'Walkway', stairs: 'Stairs', escalator: 'Escalator', elevator: 'Elevator' };
export const TOOLS: Record<Way, string> = { walk: 'a walkway', stairs: 'stairs', escalator: 'an escalator', elevator: 'an elevator' };

/** What the cards need to describe a path. */
export interface Names {
	labelOf(floor: number): string;
	roomName(room?: number): string | undefined;
}
export function nameOf({ kind, points }: PathObject, { labelOf }: Names): string {
	const [from, to] = [points[0], points.at(-1)!].map((p) => labelOf(p.floor));
	return from === to ? `${NAMES[kind]} on floor ${from}` : `${NAMES[kind]} ${kind === 'escalator' ? 'from' : 'between'} floor ${from} ${kind === 'escalator' ? 'to' : 'and'} ${to}`;
}
function roomsOf({ kind, points }: PathObject, { roomName }: Names): string {
	const [from, to] = [points[0], points.at(-1)!].map((p) => roomName(p.room) ?? 'a room without a name');
	return from === to ? from : `${from} ${kind === 'escalator' ? '→' : '–'} ${to}`;
}
const STATES = { closed: 'closed', changed: 'changed', new: 'new' };

function swatch(kind: Way): HTMLElement {
	const result = element('span', '', { className: 'swatch' });
	result.style.background = COLORS[kind];
	return result;
}
const list = (items: Node[]) => element('ul', '', { className: 'places' }, ...items.map((item) => element('li', '', {}, item)));
function choice(path: PathObject, names: Names, open: (id: string) => void, problems: string[] = []): HTMLElement {
	const result = button('', 'choice', () => open(path.id));
	result.append(swatch(path.kind), `${problems.length ? '⚠ ' : ''}${nameOf(path, names)}${path.state ? `, ${STATES[path.state]}` : ''}`);
	return result;
}
const warnings = (problems: string[]) => problems.map((text) => element('p', `⚠ ${text}`, { className: 'error' }));

export interface PathList {
	names: Names;
	changed: PathObject[];
	problems: Map<string, string[]>;
	lost: string[];
	isSent: boolean;
	canUndo: boolean;
	open(id: string): void;
	draw(kind: Way): void;
	try(): void;
	undo(): void;
	send(): void;
	close(): void;
}
export function listCard({ names, changed, problems, lost, isSent, canUndo, open, draw, try: tryRoute, undo, send, close }: PathList): Node[] {
	return [
		closeButton(close),
		element('h2', 'Paths for the directions'),
		// On phones, the changes would not be visible below it.
		...(changed.length ? [] : [element('p', 'They lead through doors and between floors. In open halls, the directions also find their own way between the tables. Tap a path or a point to change it.')]),
		element('h3', 'Draw'),
		element('p', '', { className: 'tools' }, ...WAYS.map((kind) => {
			const result = button('', 'tool', () => draw(kind));
			result.append(swatch(kind), NAMES[kind]);
			return result;
		})),
		...(changed.length ? [element('h3', isSent ? 'Sent, but not on the map yet' : 'Only on this device'), list(changed.map((path) => choice(path, names, open, problems.get(path.id))))] : []),
		...(lost.length ? warnings([`With these changes, no way leads to ${lost.slice(0, 5).join(', ')}${lost.length > 5 ? ` and ${lost.length - 5} more rooms` : ''}.`]) : []),
		actions(
			button('Try a route', changed.length ? 'secondary' : 'primary', tryRoute),
			...(changed.length && !isSent ? [button('Send', 'primary', send)] : []),
			...(canUndo ? [button('Undo', 'link', undo)] : []),
		),
	];
}

export interface OnePath {
	names: Names;
	path: PathObject;
	problems: string[];
	setKind(kind: Way): void;
	setNote(note: string): void;
	/** Missing if it cannot be changed here. */
	toggle?(): void;
	turn?(): void;
	remove?(): void;
	close(): void;
}
export function pathCard({ names, path, problems, setKind, setNote, toggle, turn, remove, close }: OnePath): Node[] {
	const { file, row, corrected, state, kind } = path;
	const place = (name: string, at: number) => element('p', '', {}, link(`map/${name}, line ${at}`, `${REPOSITORY}/blob/main/map/${name}#L${at}`));
	const isOurs = Boolean(toggle ?? remove);
	const isClosed = state === 'closed';
	const note = element('input', '', { type: 'text', value: path.note ?? '', maxLength: 200, placeholder: 'How do you know it?', oninput: () => setNote(note.value) });
	return [
		closeButton(close),
		element('h2', nameOf(path, names)),
		element('span', roomsOf(path, names), { className: 'subtitle' }),
		...(file ? [place(file, row!)] : []),
		...(corrected ? [place('corrections.geojsonl', corrected)] : []),
		...(isClosed ? [element('p', 'Closed: no route uses it.')] : []),
		...warnings(problems),
		...(isOurs && !isClosed ? [element('p', '', { className: 'tools' }, ...WAYS.map((way) => {
			const result = button('', 'tool', () => setKind(way));
			result.append(swatch(way), NAMES[way]);
			result.setAttribute('aria-pressed', String(way === kind));
			return result;
		}))] : []),
		...(isOurs && state ? [element('label', 'Note for other editors', {}, note)] : []),
		...(isOurs ? [actions(
			button('Done', 'primary', close),
			...(toggle ? [button(isClosed ? 'Open again' : 'Close this path', 'secondary', toggle)] : []),
			...(turn && !isClosed ? [button('Turn around', 'secondary', turn)] : []),
			...(remove ? [button('Delete', 'link', remove)] : []),
		)] : [element('p', '', {}, link('Change it on GitHub', `${REPOSITORY}/edit/main/map/${isClosed ? 'corrections.geojsonl' : file}`))]),
	];
}

export interface OnePoint {
	names: Names;
	paths: PathObject[];
	room?: number;
	floor: number;
	open(id: string): void;
	/** Missing if it cannot be changed here. */
	move?(): void;
	/** Missing if it has not been moved. */
	reset?(): void;
	close(): void;
}
export const pointCard = ({ names, paths, room, floor, open, move, reset, close }: OnePoint): Node[] => [
	closeButton(close),
	element('h2', paths.length > 1 ? `A point of ${paths.length} paths` : 'The end of a path'),
	element('span', [names.roomName(room), `Level ${names.labelOf(floor)}`].filter(Boolean).join(', '), { className: 'subtitle' }),
	...(move ? [actions(button('Move', 'primary', move), ...(reset ? [button('Put it back', 'secondary', reset)] : []))]
		: [element('p', 'It cannot be moved here, because one of these paths is in a file for our own paths. Tap it to see where.')]),
	list(paths.map((path) => choice(path, names, open))),
];

export const moveCard = (cancel: () => void): Node[] => [
	closeButton(cancel),
	element('h2', 'Where is it instead?'),
	element('p', 'Tap the new position. All paths that end here move with it.'),
];

export interface Drawing {
	kind: Way;
	count: number;
	finish(): void;
	back(): void;
	cancel(): void;
}
export const drawCard = ({ kind, count, finish, back, cancel }: Drawing): Node[] => [
	closeButton(cancel),
	element('h2', `Draw ${TOOLS[kind]}`),
	element('p', kind === 'walk'
		? 'Tap from room to room, through the doors. Start and end at a point that is there already, if you can. A second tap on the last point finishes it.'
		: count ? 'Now choose the floor of the other end, and tap it.' : `Tap the start${kind === 'escalator' ? ', where people step on' : ''}. After that, choose the other floor and tap the end.`),
	...(count ? [actions(...(kind === 'walk' && count > 1 ? [button('Done', 'primary', finish)] : []), button('Remove the last point', 'secondary', back))] : []),
];

export interface Attempt {
	count: number;
	route?: Route;
	/** Without the changes. */
	before?: Route;
	hasChanges: boolean;
	restart(): void;
	close(): void;
}
export function tryCard({ count, route, before, hasChanges, restart, close }: Attempt): Node[] {
	const head = closeButton(close);
	if (count < 2) return [head, element('h2', 'Try a route'), element('p', count ? 'Now tap the destination. You can change the floor before.' : 'Tap the start.')];
	const summary = (r?: Route) => (r ? `${minutes(r.duration)} · ${metres(r.distance)}` : 'no route');
	return [
		head,
		element('h2', route ? summary(route) : 'No route'),
		...(hasChanges ? [element('span', `Without your changes: ${summary(before)}`, { className: 'subtitle' })] : []),
		...(route?.steps.length ? [element('ol', '', {}, ...route.steps.map((s) => element('li', `${s.text} `, {}, element('small', metres(s.distance)))))] : []),
		element('p', 'Elevators are only used if there is no other way.', { className: 'subtitle' }),
		actions(button('Try another', 'primary', restart), button('Back to the paths', 'secondary', close)),
	];
}
