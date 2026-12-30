/** The contents of the panel. They only show what they are given, and call functions of main.ts for everything else. */
import type { OwnCategory } from '../../scripts/edits.ts';
import icons from '../map/icons.json';
import { element } from '../ui/dom.ts';
import { linesOf, type Draft, type TextName } from './drafts.ts';
import type { MapObject } from './objects.ts';

const REPOSITORY = 'https://github.com/c3map/40c3';
const GUIDE = `${REPOSITORY}/blob/main/map/README.md`;

const button = (text: string, className: string, onclick: () => void) => element('button', text, { type: 'button', className, onclick });
const link = (text: string, href: string, className = '') => element('a', text, { href, className, target: '_blank', rel: 'noopener' });
const actions = (...children: Node[]) => element('p', '', { className: 'actions' }, ...children);
function closeButton(onclick: () => void): HTMLElement {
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

export const fileOf = (category: OwnCategory) => `map/places/${category.id}.geojsonl`;
const nameOf = (draft: Draft, category: OwnCategory) => draft.texts.name?.trim() || category.name;

export interface Start {
	drafts: { draft: Draft; category: OwnCategory }[];
	add(): void;
	open(draft: Draft): void;
	send(category: OwnCategory): void;
}
export function startCard({ drafts, add, open, send }: Start): Node[] {
	const list = (isSent: boolean) => {
		const shown = drafts.filter(({ draft }) => Boolean(draft.isSent) === isSent);
		return shown.length ? [element('ul', '', { className: 'places' }, ...shown.map(({ draft, category }) => {
			const choice = button('', 'choice', () => open(draft));
			choice.append(symbol(category.icon), `${nameOf(draft, category)}, floor ${draft.level}`);
			return element('li', '', {}, choice);
		}))] : [];
	};
	const [unsent, sent] = [list(false), list(true)];
	const ready = [...new Set(drafts.filter(({ draft }) => !draft.isSent).map(({ category }) => category))];
	return [
		element('h2', 'Edit the map'),
		element('p', 'Tap something on the map to see its data, or add a place that is missing.'),
		actions(button('Add a place', ready.length ? 'secondary' : 'primary', add), link('How the data works', GUIDE)),
		...(unsent.length ? [
			element('h3', 'Only on this device'), ...unsent,
			...ready.map((category) => actions(button(ready.length > 1 ? `Send to “${category.name}”` : 'Send', 'primary', () => send(category)))),
		] : []),
		...(sent.length ? [element('h3', 'Proposed, but not on the map yet'), ...sent] : []),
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
			value: draft.texts[name] ?? '', placeholder,
			oninput: () => {
				draft.texts[name] = input.value;
				// After a change, it is no longer what was proposed.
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

/**
 * Returns whether it worked. This is the old way to copy, because the new one takes a moment, and by then another tab with
 * GitHub is in front, which makes browsers refuse it.
 */
function copy(text: string): boolean {
	const area = element('textarea', '', { value: text, readOnly: true });
	area.style.position = 'fixed';
	area.style.opacity = '0';
	document.body.append(area);
	area.select();
	area.setSelectionRange(0, text.length);
	const isCopied = document.execCommand('copy');
	area.remove();
	return isCopied;
}

export interface Send {
	category: OwnCategory;
	drafts: Draft[];
	back(): void;
	/** They were proposed on GitHub. */
	sent(): void;
	/** Only while developing: writes them into the file. */
	save?: () => void;
	/** Shows a message that stays. */
	say(text: string): void;
}
export function sendCard({ category, drafts, back, sent, save, say }: Send): Node[] {
	const lines = linesOf(drafts);
	const file = fileOf(category);
	const shown = element('textarea', '', { value: lines, readOnly: true, rows: Math.min(6, drafts.length + 1), className: 'lines' });
	shown.setAttribute('aria-label', `New lines for ${file}`);
	const head = [closeButton(back), element('h2', drafts.length > 1 ? `${drafts.length} new places` : 'One new place'), element('span', `Lines for ${file}`, { className: 'subtitle' }), shown];
	if (save) return [...head, actions(button('Save in the file', 'primary', save))];

	const open = link('Copy and open GitHub', `${REPOSITORY}/edit/main/${file}`, 'primary');
	open.addEventListener('click', () => {
		if (!copy(lines)) say('The lines could not be copied. Please select and copy them by hand.');
	});
	return [
		...head,
		element('ol', '', {},
			element('li', 'Copy the lines and open the file. You need a GitHub account.'),
			element('li', 'Paste them at the very start of the file.'),
			element('li', 'Choose “Commit changes…”, and propose them as a pull request.'),
		),
		actions(open, button('I have proposed them', 'secondary', sent)),
	];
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
