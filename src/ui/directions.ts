/** Shows a route: the contents of the card, the lines on the map and the buttons where it changes floors. */
import type { Feature } from 'geojson';
import { Marker, type Map as MapLibre } from 'maplibre-gl';
import type { Route, Stop } from '../routing/route.ts';
import { project, type Level, type Point, type Projection } from '../venue/format.ts';
import { element } from './dom.ts';
import { routeHash, shareButton } from './share.ts';

export interface Trip {
	to: Stop;
	/** Missing while the visitor still has to choose it. */
	from?: Stop;
	/** Missing if no path is known. */
	route?: Route;
}

export const minutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`;
/** Rounded, because the last metres are only estimated. */
export const metres = (distance: number) => `${Math.max(5, Math.round(distance / 5) * 5)} m`;

/** The floors in the order of the route, without repetitions. */
const floorsOf = (route: Route) => route.parts.map((p) => p.level).filter((level, i, all) => level !== all[i - 1]);

export function tripCard(trip: Trip, floors: Level[], actions: { close(): void; swap(): void; restart(): void; say(text: string): void; fromPin?(): void }): Node[] {
	const close = element('button', '×', { type: 'button', className: 'close', onclick: actions.close });
	close.setAttribute('aria-label', 'Close directions');
	if (!trip.from) {
		return [
			close,
			element('h2', 'Where are you?'),
			element('span', `Search for a place near you, or tap your position on the map. The route leads to ${trip.to.name}.`, { className: 'subtitle' }),
			...(actions.fromPin ? [element('p', '', {}, element('button', 'Start at my pin', { type: 'button', className: 'secondary', onclick: actions.fromPin }))] : []),
		];
	}

	const { from, to, route } = trip;
	const start = element('button', from.name, { type: 'button', className: 'link', title: 'Choose another start', onclick: actions.restart });
	const swap = element('button', '⇅', { type: 'button', className: 'swap', title: 'Swap start and destination', onclick: actions.swap });
	swap.setAttribute('aria-label', 'Swap start and destination');
	const official = element('a', 'Check in c3nav', {
		href: `https://40c3.c3nav.de/r/${from.official}/${to.official}/`, target: '_blank', rel: 'noopener',
	});
	const ends = element('div', '', { className: 'ends' }, swap, element('p', 'From ', {}, start), element('p', 'To ', {}, element('strong', to.name)));
	if (!route) return [close, element('h2', 'Directions'), ends, element('p', 'No path between these places is known here.'), element('p', '', {}, official)];

	const labels = floorsOf(route).map((id) => floors.find((f) => f.id === id)?.label);
	const summary = `${minutes(route.duration)} · ${metres(route.distance)} · ${labels.length > 1 ? `Level ${labels.join(' → ')}` : `Level ${labels[0]}`}`;
	const steps = element('ol', '', {}, ...route.steps.map((s) => element('li', `${s.text} `, {}, element('small', metres(s.distance)))));
	return [
		close, element('h2', summary), ends,
		...(route.steps.length ? [element('details', '', {}, element('summary', 'Steps'), steps)] : []),
		element('p', '', { className: 'actions' }, shareButton(routeHash(from, to), actions.say), official),
	];
}

/** The route on all floors. The parts on the current floor are marked with "here". */
export function routeFeatures({ parts, joins }: Route, level: number, projection: Projection): Feature[] {
	const line = (kind: string) => (part: { level: number; points: Point[] }): Feature => ({
		type: 'Feature',
		properties: { kind, here: part.level === level },
		geometry: { type: 'LineString', coordinates: part.points.map((p) => project(projection, ...p)) },
	});
	const end = (kind: string, part: { level: number }, point: Point): Feature => ({
		type: 'Feature',
		properties: { kind, here: part.level === level },
		geometry: { type: 'Point', coordinates: project(projection, ...point) },
	});
	const [first, last] = joins;
	return [
		...parts.map(line('path')),
		...joins.map(line('join')),
		end('start', first, first.points[0]),
		end('end', last, last.points[1]),
	];
}

/** Buttons on the current floor that lead to the next or the previous part of the route. */
export function floorButtons(map: MapLibre, { parts }: Route, level: number, floors: Level[], projection: Projection, open: (level: number) => void): Marker[] {
	const order = (id: number) => floors.findIndex((f) => f.id === id);
	return parts.flatMap((part, i): Marker[] => {
		if (part.level !== level) return [];
		const button = (point: Point, target: number, isNext: boolean) => {
			const floor = floors[order(target)];
			const label = `${isNext ? 'Continue on' : 'Back to'} ${floor.title}`;
			const result = element('button', `${order(target) > order(level) ? '↑' : '↓'} ${floor.label}`, {
				type: 'button', className: isNext ? 'floor next' : 'floor', title: label,
				onclick: (event) => {
					event.stopPropagation();
					open(target);
				},
			});
			result.setAttribute('aria-label', label);
			return new Marker({ element: result }).setLngLat(project(projection, ...point)).addTo(map);
		};
		return [
			...(i > 0 ? [button(part.points[0], parts[i - 1].level, false)] : []),
			...(i < parts.length - 1 ? [button(part.points.at(-1)!, parts[i + 1].level, true)] : []),
		];
	});
}
