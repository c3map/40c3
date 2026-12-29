/** Reads the schedule format of the CCC, see https://github.com/voc/schedule. */
import type { Talk } from '../src/venue/format.ts';

export interface Session extends Omit<Talk, 'place'> {
	/** Name of the room in the schedule. */
	room: string;
}

/** The part of the schedule that is used here. */
export interface Schedule {
	schedule: {
		conference: {
			rooms: { name: string; type: string }[];
			days: { rooms: Record<string, { date: string; duration: string; title: string; language: string | null; slug: string }[]> }[];
		};
	};
}

/** Everything in the schedule, in the order of time. Only the talks in the lecture halls are in the Fahrplan. */
export function sessions({ schedule: { conference } }: Schedule): Session[] {
	const halls = new Set(conference.rooms.filter((room) => room.type === 'lecturehall').map((room) => room.name));
	return conference.days
		.flatMap((day) => Object.entries(day.rooms))
		.flatMap(([room, events]) => events.map(({ date, duration, title, language, slug }): Session => {
			const [hours, minutes] = duration.split(':').map(Number);
			return { room, start: Date.parse(date) / 60_000, minutes: hours * 60 + minutes, title, language: language ?? undefined, slug, hub: halls.has(room) ? undefined : true };
		}))
		.sort((a, b) => a.start - b.start || a.room.localeCompare(b.room) || a.slug.localeCompare(b.slug));
}
