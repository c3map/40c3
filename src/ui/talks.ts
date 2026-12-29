/** The current and the next talks and sessions, for the cards of the places. */
import type { Talk, Venue } from '../venue/format.ts';
import { element } from './dom.ts';

const FAHRPLAN = 'https://fahrplan.events.ccc.de/congress/2026/fahrplan/';
const HUB = 'https://events.ccc.de/congress/2026/hub/en/';
/** Number of upcoming talks. There are more if several start at the same time. */
const UPCOMING = 2;

/** Always the time at the venue, wherever the visitor is. */
const inHamburg = (options: Intl.DateTimeFormatOptions) => {
	const format = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', ...options });
	return (minutes: number) => format.format(minutes * 60_000);
};
const clock = inHamburg({ hour: '2-digit', minute: '2-digit' });
const weekday = inHamburg({ weekday: 'short' });

/** `now` is in minutes, like the start of a talk. */
export function talksAt(talks: Talk[], place: number, now: number): { current: Talk[]; next: Talk[] } {
	const here = talks.filter((t) => t.place === place);
	const later = here.filter((t) => t.start > now);
	const last = later[UPCOMING - 1]?.start ?? Infinity;
	return {
		current: here.filter((t) => t.start <= now && now < t.start + t.minutes),
		next: later.filter((t) => t.start <= last),
	};
}

/** The time of day, with the weekday if it is not today. */
export const timeOf = (minutes: number, now: number): string =>
	weekday(minutes) === weekday(now) ? clock(minutes) : `${weekday(minutes)} ${clock(minutes)}`;

const link = (text: string, href: string) => element('a', text, { href, target: '_blank', rel: 'noopener' });

const endOf = (talk: Talk) => talk.start + talk.minutes;

function row({ start, title, language, slug, hub }: Talk, now: number, until?: number): HTMLElement {
	const name = link(title, `${hub ? HUB : FAHRPLAN}event/${encodeURIComponent(slug)}/`);
	const text = element('span', '', {}, name);
	if (language) {
		// Some sessions are in several languages, like "de, en". Then the one of the title is unknown.
		if (!language.includes(',')) name.lang = language;
		text.append(' ', element('small', language));
	}
	if (until !== undefined) text.append(' ', element('small', `· until ${timeOf(until, now)}`));
	return element('li', '', {}, element('time', timeOf(start, now)), text);
}

/** Returns nothing for places without any talks. */
export function talkSection({ talks: { list, fetchedAt } }: Venue, place: number, now = Date.now() / 60_000): HTMLElement | undefined {
	const any = list.find((t) => t.place === place);
	if (!any) return undefined;
	const { current, next } = talksAt(list, place, now);
	const section = element('section', '', { className: 'talks' });
	if (current.length) {
		const end = endOf(current[0]);
		const together = current.every((t) => endOf(t) === end);
		section.append(
			element('h3', together ? `Now, until ${timeOf(end, now)}` : 'Now'),
			element('ul', '', {}, ...current.map((t) => row(t, now, together ? undefined : endOf(t)))),
		);
	}
	if (next.length) section.append(element('h3', 'Next'), element('ul', '', {}, ...next.map((t) => row(t, now))));
	if (!current.length && !next.length) section.append(element('p', 'Nothing more is planned here.'));
	const updated = Date.parse(fetchedAt) / 60_000;
	section.append(element('p', '', {}, link('Full schedule', any.hub ? `${HUB}schedule/` : FAHRPLAN), element('small', ` · from ${weekday(updated)} ${clock(updated)}`)));
	return section;
}
