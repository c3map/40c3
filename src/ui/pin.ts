/** A position that a visitor marks on the map and can send to others as a link. */
import { Marker, type Map as MapLibre, type MapMouseEvent, type MapTouchEvent } from 'maplibre-gl';
import type { Stop } from '../routing/route.ts';
import { project, type Projection } from '../venue/format.ts';
import { element } from './dom.ts';
import { pinHash, shareButton } from './share.ts';

export interface Pin {
	stop: Stop;
	/** Like "Near c-base, Hall A1, Level 0" */
	where: string;
	/** False if it came in a link, because then it is the position of someone else. */
	own: boolean;
}

export function pinCard({ stop, where, own }: Pin, actions: { close(): void; directions(): void; remove(): void; say(text: string): void }): Node[] {
	const close = element('button', '×', { type: 'button', className: 'close', onclick: actions.close });
	close.setAttribute('aria-label', 'Close');
	return [
		close,
		element('h2', own ? 'Your pin' : 'Shared position'),
		element('span', where, { className: 'subtitle' }),
		element('p', '', { className: 'actions' },
			element('button', 'Directions', { type: 'button', className: 'primary', onclick: actions.directions }),
			shareButton(pinHash(stop), actions.say),
			element('button', 'Remove', { type: 'button', className: 'link', onclick: actions.remove }),
		),
	];
}

/** Contains no text from outside. */
const SYMBOL = '<svg viewBox="0 0 28 38" width="28" height="38" aria-hidden="true"><path d="M14 1.5a12.5 12.5 0 0 0-12.5 12.5c0 9 12.5 22.5 12.5 22.5s12.5-13.5 12.5-22.5a12.5 12.5 0 0 0-12.5-12.5z"/><circle cx="14" cy="14" r="4.5"/></svg>';

export function pinMarker(map: MapLibre, { stop, own }: Pin, projection: Projection, open: () => void): Marker {
	const button = element('button', '', {
		type: 'button', className: 'pin', title: own ? 'Your pin' : 'Shared position',
		onclick: (event) => {
			event.stopPropagation();
			open();
		},
	});
	button.innerHTML = SYMBOL;
	button.setAttribute('aria-label', button.title);
	return new Marker({ element: button, anchor: 'bottom' }).setLngLat(project(projection, ...stop.shapes[0][0])).addTo(map);
}

/** Nothing on the map tells that one can press long, hence a button. */
export function pinButton(onclick: () => void): HTMLButtonElement {
	const button = element('button', '', { type: 'button', id: 'set-pin', title: 'Set a pin', onclick });
	button.innerHTML = SYMBOL;
	button.setAttribute('aria-label', button.title);
	return button;
}

const PRESS_TIME = 500;
/** Pixels that a finger or the mouse may move meanwhile. */
const TOLERANCE = 8;

/** A long press with one finger, or a click with the right mouse button. iPhones have no event of their own for this. */
export function onLongPress(map: MapLibre, run: (event: MapMouseEvent | MapTouchEvent) => void): void {
	let timer = 0;
	let start: MapMouseEvent['point'] | undefined;
	let pressed = false;
	const cancel = () => clearTimeout(timer);
	const press = (event: MapMouseEvent | MapTouchEvent) => {
		cancel();
		// Android reports a long press as a right click as well.
		if (pressed) return;
		pressed = true;
		run(event);
	};
	map.on('touchstart', (event) => {
		cancel();
		pressed = false;
		if (event.points.length > 1) return;
		start = event.point;
		timer = window.setTimeout(press, PRESS_TIME, event);
	});
	map.on('touchmove', (event) => {
		if (event.points.length > 1 || !start || event.point.dist(start) > TOLERANCE) cancel();
	});
	map.on('touchcancel', cancel);
	map.on('touchend', (event) => {
		cancel();
		// Otherwise the browser turns the end of the press into a click.
		if (pressed && event.originalEvent.cancelable) event.originalEvent.preventDefault();
	});
	map.on('mousedown', (event) => {
		start = event.point;
		pressed = false;
	});
	map.on('contextmenu', (event) => {
		// Dragging with the right mouse button turns the map.
		if (!start || event.point.dist(start) <= TOLERANCE) press(event);
	});
}
