/** Places that somebody has added in the editor, but that are not on the map yet. They are only in this browser. */
import { checkAddition, checkEdit, looksOf, type OwnCategory } from '../../scripts/edits.ts';
import { formatLines, type Line } from '../../scripts/lines.ts';
import { unproject, type Location, type Point, type Venue } from '../venue/format.ts';
import { surroundings } from '../venue/places.ts';
import { linkTo, type Addition } from './proposal.ts';

export interface Draft {
	/** The id of a line in map/categories.jsonl. */
	category: string;
	/** The short name of the floor. */
	level: string;
	/** Longitude and latitude. */
	position: Point;
	texts: Partial<Record<TextName, string>>;
	/** It is in an issue on GitHub. */
	isSent?: true;
}
export const TEXTS = ['name', 'name_de', 'description', 'note'] as const;
export type TextName = (typeof TEXTS)[number];
/** So that every place fits into a link. */
export const MAX_LENGTH: Record<TextName, number> = { name: 80, name_de: 80, description: 250, note: 200 };

const featureOf = ({ level, position, texts }: Draft) => ({
	type: 'Feature',
	properties: { level, ...Object.fromEntries(TEXTS.flatMap((name) => (texts[name]?.trim() ? [[name, texts[name].trim()]] : []))) },
	geometry: { type: 'Point', coordinates: position },
});

/** New lines for the files in map/places/. */
export const additionsOf = (drafts: Draft[]): Addition[] => [...new Set(drafts.map((d) => d.category))].map((category) => ({
	file: `places/${category}.geojsonl`,
	lines: formatLines(drafts.filter((d) => d.category === category).map((draft) => checkEdit('places', featureOf(draft)))),
}));

/**
 * GitHub answers longer links with an error. For people who are not signed in, 4493 characters worked and 5345 did not,
 * because the whole link becomes a part of the link to the login.
 */
export const MAX_LINK = 4500;

/** The first places that fit into a link to a new issue, but always at least one. */
export function issueFor(drafts: Draft[], categories: Pick<OwnCategory, 'id' | 'name'>[]): { drafts: Draft[]; additions: Addition[]; link: string } {
	let last;
	for (let count = 1; count <= drafts.length; count++) {
		const some = drafts.slice(0, count);
		const names = categories.filter((c) => some.some((d) => d.category === c.id)).map((c) => c.name);
		const additions = additionsOf(some);
		const link = linkTo(`${count > 1 ? `Add ${count} places` : 'Add a place'}: ${names.join(', ')}`, additions);
		if (last && link.length > MAX_LINK) break;
		last = { drafts: some, additions, link };
	}
	return last!;
}

/** The same as in the file, with everything that comes from the category. */
export const additionOf = (draft: Draft, category: OwnCategory): Line => checkAddition('places', featureOf(draft), category);

/** What the map will show, in the same way as scripts/pack.ts. */
export function previewOf(draft: Draft, category: OwnCategory, venue: Venue): Location {
	const { id, properties } = additionOf(draft, category);
	const [x, y] = unproject(venue.projection, ...draft.position);
	const level = venue.levels.find((l) => l.label === draft.level)!;
	const { room } = surroundings(venue, level.id, [x, y]);
	return {
		id: id as number, type: 'poi', level: level.id, en: properties.name, de: properties.name_de, description: properties.description,
		subtitle: [properties.name !== category.name && category.name, room?.en, level.title].filter(Boolean).join(', '),
		point: [Math.round(x * 100), Math.round(y * 100)], room: room?.id, ...looksOf(category),
	};
}

const KEY = '40c3-drafts';

/** Leaves out what no longer works, for example because its category is gone, and what is on the map meanwhile. */
export function restore(text: string | null, categories: OwnCategory[], venue: Pick<Venue, 'levels'>, published: Set<unknown>): Draft[] {
	let stored: unknown;
	try {
		stored = JSON.parse(text ?? '[]');
	} catch {
		return [];
	}
	return (Array.isArray(stored) ? stored as Draft[] : []).filter((draft) => {
		const category = categories.find((c) => c.id === draft?.category);
		if (!category || !venue.levels.some((l) => l.label === draft.level)) return false;
		try {
			return !published.has(additionOf({ ...draft, texts: draft.texts ?? {} }, category).id);
		} catch {
			return false;
		}
	});
}
export function loadDrafts(categories: OwnCategory[], venue: Venue, published: Set<unknown>): Draft[] {
	try {
		return restore(localStorage.getItem(KEY), categories, venue, published);
	} catch {
		return [];
	}
}
/** Returns whether it worked. A browser can refuse to store anything. */
export function storeDrafts(drafts: Draft[]): boolean {
	try {
		localStorage.setItem(KEY, JSON.stringify(drafts));
		return true;
	} catch {
		return false;
	}
}
