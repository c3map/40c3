import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeFinder } from '../scripts/rooms.ts';
import { sessions, type Schedule } from '../scripts/schedule.ts';
import type { Talk } from '../src/venue/format.ts';
import { talksAt, timeOf } from '../src/ui/talks.ts';

const minutes = (date: string) => Date.parse(date) / 60_000;
const talk = (place: number, start: string, length: number, title: string): Talk => ({ place, start: minutes(start), minutes: length, title, slug: title });
const talks = [
	talk(1, '2026-12-27T18:05+01:00', 40, 'WiFi'),
	talk(2, '2026-12-27T19:00+01:00', 40, 'Other hall'),
	talk(1, '2026-12-27T19:55+01:00', 40, 'Starlink'),
	talk(1, '2026-12-27T20:50+01:00', 60, 'Sanctions'),
	talk(1, '2026-12-28T11:00+01:00', 60, 'Tomorrow'),
];
const at = (date: string) => {
	const { current, next } = talksAt(talks, 1, minutes(date));
	return [current.map((t) => t.title), next.map((t) => t.title)];
};

test('a card shows what is on now and what comes next in this hall', () => {
	assert.deepEqual(at('2026-12-27T18:04+01:00'), [[], ['WiFi', 'Starlink']]);
	assert.deepEqual(at('2026-12-27T18:05+01:00'), [['WiFi'], ['Starlink', 'Sanctions']]);
	assert.deepEqual(at('2026-12-27T18:45+01:00'), [[], ['Starlink', 'Sanctions']], 'a talk ends on time');
	assert.deepEqual(at('2026-12-28T12:00+01:00'), [[], []]);
});

test('times are those in Hamburg, with the weekday if it is not today', () => {
	const now = minutes('2026-12-27T22:00:00Z');
	assert.equal(timeOf(minutes('2026-12-27T18:05:00Z'), now), '19:05');
	// Half past midnight in Hamburg is already the next day.
	assert.equal(timeOf(minutes('2026-12-27T23:30:00Z'), now), 'Mon 00:30');
});

test('sessions that start at the same time stay together', () => {
	const tours = ['10:00', '12:00', '14:00', '14:00', '14:00', '15:00'].map((time, i) => talk(1, `2026-12-28T${time}+01:00`, 180, `Tour ${i}`));
	const { current, next } = talksAt(tours, 1, minutes('2026-12-28T11:00+01:00'));
	assert.deepEqual(current.map((t) => t.title), ['Tour 0']);
	assert.deepEqual(next.map((t) => t.title), ['Tour 1', 'Tour 2', 'Tour 3', 'Tour 4']);
});

test('rooms of the schedule are only matched with exactly one place', () => {
	const placeOf = placeFinder([
		{ id: 1, en: 'Sendezentrum Stage', de: 'Sendezentrum Bühne' },
		{ id: 2, en: 'B&B Speakers’ Corner' },
		{ id: 3, en: 'Workshop' }, { id: 4, en: 'workshop' },
		{ id: 5, en: 'SoS Workshop A1.a' },
		{ id: 6, en: '⚡' },
	], { komonin: 5, Closed: 99 });
	assert.deepEqual(['Sendezentrum Bühne', 'Sendezentrum Stage', "b&b speakers' corner", 'SoS Workshop A1.a'].map(placeOf), [1, 1, 2, 5]);
	assert.deepEqual(['Workshop', 'SoS Workshop', 'Sendezentrum Buhne', '???'].map(placeOf), [undefined, undefined, undefined, undefined], 'nothing is guessed');
	assert.deepEqual(['komonin', 'Closed'].map(placeOf), [5, undefined], 'by hand, but only if the place still exists');
});

test('all rooms are taken from the schedule, in the order of time', () => {
	const event = (date: string, title: string, language: string | null = 'en') => ({ date, duration: '01:30', title, language, slug: `slug-${title}` });
	const schedule: Schedule = {
		schedule: {
			conference: {
				rooms: [{ name: 'fork', type: 'lecturehall' }, { name: 'access', type: 'lecturehall' }, { name: 'Maus', type: 'workshop' }],
				days: [
					{ rooms: { fork: [event('2026-12-27T12:00:00+01:00', 'b', null)], Maus: [event('2026-12-27T10:00:00+01:00', 'x')], access: [event('2026-12-27T11:00:00+01:00', 'a')] } },
					{ rooms: { fork: [event('2026-12-28T11:00:00+01:00', 'c')] } },
				],
			},
		},
	};
	const found = sessions(schedule);
	assert.deepEqual(found.map((s) => [s.room, s.title, s.language, s.hub]), [
		['Maus', 'x', 'en', true], ['access', 'a', 'en', undefined], ['fork', 'b', undefined, undefined], ['fork', 'c', 'en', undefined],
	]);
	assert.deepEqual([found[1].start, found[1].minutes], [minutes('2026-12-27T10:00:00Z'), 90]);
});
