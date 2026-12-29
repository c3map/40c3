/** Finds the places on the map that belong to the rooms of the schedule. */
import type { Location } from '../src/venue/format.ts';

/**
 * Rooms that have another name on the map, like { 'Name in the schedule': 868 }. The number is the one after the "#" in
 * the address of the map while the place is selected. The build lists all rooms that are still without a place.
 */
export const BY_HAND: Record<string, number> = {};

/** Capitals, spaces and punctuation make no difference. */
const plain = (name: string) => name.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Never guesses: without exactly one place of that name there is no result, because a wrong room is worse than none. */
export function placeFinder(locations: Pick<Location, 'id' | 'en' | 'de'>[], byHand = BY_HAND): (room: string) => number | undefined {
	const ids = new Set(locations.map((l) => l.id));
	const named = new Map<string, Set<number>>();
	for (const { id, en, de } of locations) {
		for (const name of [en, de]) {
			const key = plain(name ?? '');
			if (key) named.set(key, (named.get(key) ?? new Set()).add(id));
		}
	}
	return (room) => {
		if (Object.hasOwn(byHand, room)) return ids.has(byHand[room]) ? byHand[room] : undefined;
		const found = [...(named.get(plain(room)) ?? [])];
		return found.length === 1 ? found[0] : undefined;
	};
}
