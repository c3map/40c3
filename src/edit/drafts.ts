/** Places that somebody has added in the editor, but that are not on the map yet. They are only in this browser. */
import { checkAddition, checkEdit, looksOf, type OwnCategory } from '../../scripts/edits.ts';
import type { Line } from '../../scripts/lines.ts';
import { unproject, type Location, type Point, type Venue } from '../venue/format.ts';
import { surroundings } from '../venue/places.ts';
import type { Change } from './proposal.ts';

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

/** The new line for a file in map/places/. */
export const changeOf = (draft: Draft): Change => ({ file: `places/${draft.category}.geojsonl`, line: checkEdit('places', featureOf(draft)) });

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
