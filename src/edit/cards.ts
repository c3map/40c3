/** The contents of the panel. They only show what they are given, and call functions of main.ts for everything else. */
import type { OwnCategory } from '../../scripts/edits.ts';
import icons from '../map/icons.json';
import { element } from '../ui/dom.ts';
import { MAX_LENGTH, type Draft, type TextName } from './drafts.ts';
import type { MapObject } from './objects.ts';
import { additionsOf, REPOSITORY, type Change } from './proposal.ts';

const GUIDE = `${REPOSITORY}/blob/main/map/README.md`;

export const button = (text: string, className: string, onclick: () => void) => element('button', text, { type: 'button', className, onclick });
export const link = (text: string, href: string, className = '') => element('a', text, { href, className, target: '_blank', rel: 'noopener' });
export const actions = (...children: Node[]) => element('p', '', { className: 'actions' }, ...children);
export function closeButton(onclick: () => void): HTMLElement {
	const close = button('×', 'close', onclick);
	close.setAttribute('aria-label', 'Close');
	return close;
}
function symbol(icon: string): SVGElement {
	const namespace = 'http://www.w3.org/2000/svg';
	const svg = document.createElementNS(namespace, 'svg');
	for (const [name, value] of Object.entries({ viewBox: '0 -960 960 960', width: '22', height: '22', 'aria-hidden': 'true' })) svg.setAttribute(name, value);
	const path = document.createElementNS(namespace, 'path');
	path.setAttribute('d', (icons as Record<string, string>)[icon] ?? '');
	svg.append(path);
	return svg;
}

const nameOf = (draft: Draft, category: OwnCategory) => draft.texts.name?.trim() || category.name;

export interface Start {
	drafts: { draft: Draft; category: OwnCategory }[];
	/** How many paths are different, and how many of them are not sent yet. */
	paths: { changed: number; unsent: number };
	add(): void;
	showPaths(): void;
	open(draft: Draft): void;
	send(): void;
}
export function startCard({ drafts, paths, add, showPaths, open, send }: Start): Node[] {
	const list = (isSent: boolean) => {
		const shown = drafts.filter(({ draft }) => Boolean(draft.isSent) === isSent).map(({ draft, category }) => {
			const choice = button('', 'choice', () => open(draft));
			choice.append(symbol(category.icon), `${nameOf(draft, category)}, floor ${draft.level}`);
			return choice;
		});
		const count = isSent ? paths.changed - paths.unsent : paths.unsent;
		if (count) {
			const choice = button('', 'choice', showPaths);
			choice.append(element('span', '', { className: 'swatch' }), `${count} ${count > 1 ? 'changes' : 'change'} of the paths`);
			shown.push(choice);
		}
		return shown.length ? [element('ul', '', { className: 'places' }, ...shown.map((choice) => element('li', '', {}, choice)))] : [];
	};
	const [unsent, sent] = [list(false), list(true)];
	return [
		element('h2', 'Edit the map'),
		element('p', 'Tap something on the map to see its data, or add a place that is missing. “Paths” are what the directions use.'),
		actions(button('Add a place', unsent.length ? 'secondary' : 'primary', add), button('Paths', 'secondary', showPaths), link('How the data works', GUIDE)),
		...(unsent.length ? [
			element('h3', 'Only on this device'), ...unsent, actions(button('Send', 'primary', send)),
		] : []),
		...(sent.length ? [element('h3', 'Sent, but not on the map yet'), ...sent] : []),
	];
}

export function categoryCard(categories: OwnCategory[], choose: (category: OwnCategory) => void, cancel: () => void): Node[] {
	return [
		closeButton(cancel),
		element('h2', 'What do you want to add?'),
		element('ul', '', { className: 'places' }, ...categories.map((category) => {
			const choice = button('', 'choice', () => choose(category));
			choice.append(symbol(category.icon), category.name);
			return element('li', '', {}, choice);
		})),
		element('p', 'Something else? ', {}, link('Add a category', `${GUIDE}#add-a-category`)),
	];
}

export function positionCard(category: OwnCategory, isMove: boolean, cancel: () => void): Node[] {
	return [
		closeButton(cancel),
		element('h2', isMove ? 'Where is it instead?' : `${category.name}: where is it?`),
		element('p', 'Choose the floor and tap the position on the map. Zoom in to hit it exactly.'),
	];
}

export interface Form {
	draft: Draft;
	category: OwnCategory;
	/** Where it is, in words. */
	where: string;
	/** Called after every change of a text. */
	changed(): void;
	move(): void;
	remove(): void;
	done(): void;
}
export function draftCard({ draft, category, where, changed, move, remove, done }: Form): Node[] {
	const field = (name: TextName, label: string, placeholder = '', rows = 0) => {
		const props = {
			value: draft.texts[name] ?? '', placeholder, maxLength: MAX_LENGTH[name],
			oninput: () => {
				draft.texts[name] = input.value;
				// After a change, it is no longer what was sent.
				delete draft.isSent;
				changed();
			},
		};
		const input: HTMLInputElement | HTMLTextAreaElement = rows ? element('textarea', '', { ...props, rows }) : element('input', '', { ...props, type: 'text' });
		return element('label', label, {}, input);
	};
	const more = element('details', '', { open: Boolean(draft.texts.name_de || draft.texts.note) },
		element('summary', 'More'),
		field('name_de', 'German name'),
		field('note', 'Note for other editors', 'How do you know it?'),
	);
	return [
		closeButton(done),
		element('h2', category.name),
		element('span', where, { className: 'subtitle' }),
		field('name', 'Name, if it has one', category.name),
		field('description', 'Description, if it helps', 'Next to the stairs', 2),
		more,
		actions(button('Done', 'primary', done), button('Move', 'secondary', move), button('Delete', 'link', remove)),
	];
}

export interface Send {
	/** Everything that fits into the link, which GitHub limits. */
	changes: Change[];
	/** How many have to be sent afterwards. */
	left: number;
	link: string;
	back(): void;
	/** They were confirmed on GitHub. */
	sent(): void;
	/** Only while developing: writes them into the files. */
	save?: () => void;
}
export function sendCard({ changes, left, link: href, back, sent, save }: Send): Node[] {
	const lines = element('textarea', '', { value: additionsOf(changes).map((a) => a.lines).join(''), readOnly: true, rows: 5, className: 'lines' });
	lines.setAttribute('aria-label', 'New lines');
	const title = [closeButton(back), element('h2', changes.length > 1 ? `Send ${changes.length} changes` : 'Send one change')];
	const details = element('details', '', {}, element('summary', 'Show the lines for the map'), lines);
	if (save) return [...title, element('p', 'They go directly into the files in map/.'), actions(button('Save in the files', 'primary', save)), details];

	const before = element('div', '', {},
		element('p', 'GitHub opens with everything filled in, and you only have to confirm it there. You need an account. Its name and the changes will be public.'),
		...(left ? [element('p', `More do not fit at once. Please send the other ${left} afterwards.`)] : []),
	);
	const open = link('Open GitHub', href, 'primary');
	const after = element('div', '', { hidden: true },
		element('p', 'Have you confirmed it on GitHub?'),
		actions(button('Yes, it is sent', 'primary', sent), button('Not yet', 'secondary', back)),
	);
	const first = actions(open);
	open.addEventListener('click', () => {
		before.hidden = first.hidden = true;
		after.hidden = false;
	});
	return [...title, before, first, after, details];
}

const ORIGINS: [RegExp, string][] = [
	[/^c3nav\//, 'From c3nav, renewed every hour.'],
	[/^walls\/traced/, 'Traced from c3nav’s map images by a script.'],
	[/^walls\/halls/, 'From OpenStreetMap, by a script.'],
];
/** Values as people write them, and names instead of the numbers of c3nav's groups. */
function valueOf(name: string, value: unknown, groups: Map<unknown, string>): string {
	if (name === 'groups' && Array.isArray(value)) return value.map((id) => groups.get(id) ?? String(id)).join(', ');
	return typeof value === 'string' ? value : JSON.stringify(value);
}

export interface Shown {
	/** Everything at this position. */
	objects: MapObject[];
	index: number;
	groups: Map<unknown, string>;
	choose(index: number): void;
	close(): void;
}
export function objectCard({ objects, index, groups, choose, close }: Shown): Node[] {
	const { file, row, kind, line, corrected } = objects[index];
	const nameOf = (o: MapObject) => o.corrected?.line.properties.name ?? o.line.properties.name ?? o.kind;
	const table = (properties: Record<string, unknown>) =>
		element('dl', '', {}, ...Object.entries(properties).flatMap(([name, value]) => [element('dt', name), element('dd', valueOf(name, value, groups))]));
	const place = (path: string, at: number) => link(`map/${path}, line ${at}`, `${REPOSITORY}/blob/main/map/${path}#L${at}`);
	const origin = ORIGINS.find(([pattern]) => pattern.test(file))?.[1];
	const position = line.geometry.type === 'Point' ? { position: line.geometry.coordinates } : {};
	const others = objects.flatMap((o, i) => (i === index ? [] : [element('li', '', {}, button(`${nameOf(o)}${nameOf(o) === o.kind ? '' : ` (${o.kind})`}`, 'choice', () => choose(i)))]));
	return [
		closeButton(close),
		element('h2', nameOf(objects[index])),
		element('span', nameOf(objects[index]) === kind ? '' : kind, { className: 'subtitle' }),
		element('p', '', {}, place(file, row)),
		table({ ...(line.id !== undefined && { id: line.id }), ...line.properties, ...position }),
		...(corrected ? [
			element('h3', 'Corrected'), element('p', '', {}, place('corrections.geojsonl', corrected.row)),
			table({ ...corrected.line.properties, ...(corrected.line.geometry && { position: 'changed' }) }),
		] : []),
		element('p', origin ? `${origin} ` : '', {}, origin
			? link('How to correct it', `${GUIDE}#correct-something`)
			: link('Change it on GitHub', `${REPOSITORY}/edit/main/map/${file}`)),
		...(others.length ? [element('h3', 'Also here'), element('ul', '', { className: 'places' }, ...others)] : []),
	];
}
