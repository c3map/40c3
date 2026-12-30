/** The contents of the panel while somebody works on the paths. path-mode.ts does everything else. */
import type { Route } from '../routing/route.ts';
import { metres, minutes } from '../ui/directions.ts';
import { element } from '../ui/dom.ts';
import { WAYS, type Way } from '../venue/format.ts';
import { actions, button, closeButton, link } from './cards.ts';
import type { Hint, Joint, PathObject } from './paths.ts';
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

/** What the colours mean. */
const legend = () => element('p', '', { className: 'legend' }, ...WAYS.map((kind) => element('span', '', {}, swatch(kind), document.createTextNode(NAMES[kind]))));
const kindButtons = (current: Way, choose: (kind: Way) => void) => element('p', '', { className: 'tools' }, ...WAYS.map((kind) => {
	const result = button('', 'tool', () => choose(kind));
	result.append(swatch(kind), NAMES[kind]);
	result.setAttribute('aria-pressed', String(kind === current));
	return result;
}));

const HINTS: Record<Hint['kind'], string> = { close: 'Almost joined', touch: 'On a path, but not joined', crossing: 'Paths cross without a point', apart: 'Not connected with the rest' };
/** More are not helpful in a list. */
const MAX_HINTS = 8;

export interface PathList {
	names: Names;
	changed: PathObject[];
	problems: Map<string, string[]>;
	lost: string[];
	hints: Hint[];
	isSent: boolean;
	open(id: string): void;
	show(hint: Hint): void;
	send(): void;
	close(): void;
}
export function listCard({ names, changed, problems, lost, hints, isSent, open, show, send, close }: PathList): Node[] {
	return [
		closeButton(close),
		element('h2', 'Paths for the directions'),
		// On phones, the changes would not be visible below it.
		...(changed.length ? [] : [element('p', 'They lead through doors and between floors. In open halls, the directions also find their own way between the tables. Tap a path or a point to change it.'), legend()]),
		...(changed.length ? [element('h3', isSent ? 'Sent, but not on the map yet' : 'Only on this device'), list(changed.map((path) => choice(path, names, open, problems.get(path.id))))] : []),
		...(lost.length ? warnings([`With these changes, no way leads to ${lost.slice(0, 5).join(', ')}${lost.length > 5 ? ` and ${lost.length - 5} more rooms` : ''}.`]) : []),
		...(changed.length && !isSent ? [actions(button('Send', 'primary', send))] : []),
		...(hints.length ? [element('h3', 'Check'), list(hints.slice(0, MAX_HINTS).map((hint) => {
			const result = button('', 'choice', () => show(hint));
			result.append(element('span', '', { className: `spot ${hint.kind === 'apart' ? 'apart' : ''}` }), `${HINTS[hint.kind]}, floor ${names.labelOf(hint.floor)}`);
			return result;
		})), ...(hints.length > MAX_HINTS ? [element('p', `And ${hints.length - MAX_HINTS} more.`, { className: 'subtitle' })] : [])] : []),
	];
}

export interface OnePath {
	names: Names;
	path: PathObject;
	problems: string[];
	setKind(kind: Way): void;
	setNote(note: string): void;
	/** Closes or opens it, or deletes a new one. */
	toggle(): void;
	turn(): void;
	close(): void;
}
export function pathCard({ names, path, problems, setKind, setNote, toggle, turn, close }: OnePath): Node[] {
	const { file, row, corrected, state, kind, isFixed } = path;
	const place = (name: string, at: number) => element('p', '', {}, link(`map/${name}, line ${at}`, `${REPOSITORY}/blob/main/map/${name}#L${at}`));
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
		...(isFixed ? [element('p', '', {}, link('Change it on GitHub', `${REPOSITORY}/edit/main/map/${isClosed ? 'corrections.geojsonl' : file}`))] : [
			...(isClosed ? [] : [kindButtons(kind, setKind), element('p', 'Drag a small circle in the middle of the path to add a point.', { className: 'subtitle' })]),
			...(state ? [element('label', 'Note for other editors', {}, note)] : []),
			actions(
				button('Done', 'primary', close),
				...(kind === 'escalator' && !isClosed ? [button('Turn around', 'secondary', turn)] : []),
				button(state === 'new' ? 'Delete' : isClosed ? 'Open again' : 'Close this path', 'secondary', toggle),
			),
		]),
	];
}

export interface OnePoint {
	names: Names;
	joint: Joint;
	paths: PathObject[];
	hints: Hint[];
	canMove: boolean;
	open(id: string): void;
	join(hint: Hint): void;
	remove(): void;
	separate(): void;
	close(): void;
}
export function pointCard({ names, joint, paths, hints, canMove, open, join, remove, separate, close }: OnePoint): Node[] {
	const { arms, room, floor } = joint;
	return [
		closeButton(close),
		element('h2', arms > 1 ? (paths.length > 1 ? `${paths.length} paths meet here` : 'A point of a path') : 'The end of a path'),
		element('span', [names.roomName(room), `Level ${names.labelOf(floor)}`].filter(Boolean).join(', '), { className: 'subtitle' }),
		...hints.flatMap((hint) => [...warnings([hint.text]), ...(hint.join ? [actions(button('Join', 'primary', () => join(hint)))] : [])]),
		...(canMove ? [
			element('p', 'Drag it to move it. If you drop it on another point or on a path, both are joined.'),
			actions(button('Remove', 'secondary', remove), ...(paths.length > 1 ? [button('Separate', 'secondary', separate)] : [])),
		] : [element('p', 'It cannot be moved here, because one of these paths can only be changed in its file. Tap it to see where.')]),
		list(paths.map((path) => choice(path, names, open))),
	];
}

export const separateCard = (names: Names, paths: PathObject[], choose: (id: string) => void, cancel: () => void): Node[] => [
	closeButton(cancel),
	element('h2', 'Which path should end earlier?'),
	element('p', 'Then it is no longer connected here.'),
	list(paths.map((path) => choice(path, names, choose))),
];

export const hintCard = ({ text, join }: Hint, fix: () => void, close: () => void): Node[] => [
	closeButton(close),
	element('h2', 'Not connected'),
	...warnings([text]),
	element('p', join ? 'If one can walk from one to the other here, join them.' : 'It has to be changed in its file.'),
	...(join ? [actions(button('Join', 'primary', fix), button('Leave it', 'secondary', close))] : []),
];

export const removeCard = (close: () => void): Node[] => [
	closeButton(close),
	element('h2', 'Remove'),
	element('p', 'Tap a point: it goes away, and the path stays. Tap a path to remove all of it.'),
];

export interface Drawing {
	kind: Way;
	count: number;
	setKind(kind: Way): void;
	finish(): void;
	cancel(): void;
}
export const drawCard = ({ kind, count, setKind, finish, cancel }: Drawing): Node[] => [
	closeButton(cancel),
	element('h2', `Draw ${TOOLS[kind]}`),
	...(count ? [] : [kindButtons(kind, setKind)]),
	element('p', kind === 'walk'
		? 'Tap from room to room, through the doors. A green ring shows that a point joins what is there already. A second tap on the last point finishes it.'
		: count ? 'Now choose the floor of the other end, and tap it.' : `Tap the start${kind === 'escalator' ? ', where people step on' : ''}. After that, choose the other floor and tap the end.`),
	...(kind === 'walk' && count > 1 ? [actions(button('Done', 'primary', finish))] : []),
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
