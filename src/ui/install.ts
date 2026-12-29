/** A web page cannot hide the bars of Safari on iPhones. Opened from the home screen, the map has none. */
import { element } from './dom.ts';

const STORAGE_KEY = '40c3nav-install-hint';

/** Other browsers and apps on iPhones add their own name, and have other menus. */
export const isIphoneSafari = (agent: string): boolean =>
	/\((iPhone|iPod)[ ;].* Version\/[\d.]+ Mobile\/\w+ Safari\/[\d.]+$/.test(agent);

const isInstalled = () => matchMedia('(display-mode: standalone)').matches;

function wasClosed(): boolean {
	try {
		return localStorage.getItem(STORAGE_KEY) !== null;
	} catch {
		// Without storage, the hint would come back on every visit.
		return true;
	}
}

/** Explains once how to add the map to the home screen, until the visitor closes the hint. */
export function showInstallHint(panel: HTMLElement): void {
	if (!isIphoneSafari(navigator.userAgent) || isInstalled() || wasClosed()) return;
	const close = element('button', '×', { type: 'button', className: 'close' });
	close.setAttribute('aria-label', 'Close');
	const hint = element('section', '', { id: 'hint' }, close,
		element('strong', 'More map, no browser bar'),
		element('p', 'Tap Share, then “Add to Home Screen”. If there is no Share button, it is behind •••.'));
	close.onclick = () => {
		hint.remove();
		try {
			localStorage.setItem(STORAGE_KEY, 'closed');
		} catch {
			// See above.
		}
	};
	panel.append(hint);
}
