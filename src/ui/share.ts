/** Sends links to places and routes to other people. The home screen app has no address bar to copy them from. */
import type { Stop } from '../routing/route.ts';
import { element } from './dom.ts';

/** The part of the address after the #, see openHash() in main.ts. */
export const placeHash = (id: number) => `#${id}`;
export const routeHash = (from: Pick<Stop, 'key'>, to: Pick<Stop, 'key'>) => `#route=${from.key}/${to.key}`;
/** The position is only in the link. No server gets to know it, because browsers do not send this part of an address. */
export const pinHash = ({ key }: Pick<Stop, 'key'>) => `#pin=${key}`;

/** Without anything else that is in the address of the page, like the tracking codes of social networks. */
export const linkTo = (hash: string, page: string) => new URL(`./${hash}`, page).href;

/**
 * Opens the share menu of the device, or copies the link if there is none. It only shares the link, without any text.
 * `say` shows a short message.
 */
async function share(url: string, say: (text: string) => void): Promise<void> {
	if (navigator.share) {
		try {
			return await navigator.share({ url });
		} catch (error) {
			// The visitor closed the menu.
			if (error instanceof DOMException && error.name === 'AbortError') return;
		}
	}
	try {
		await navigator.clipboard.writeText(url);
		say('Link copied');
	} catch {
		// Copying can be blocked. Then at least show the link.
		window.prompt('Copy this link:', url);
	}
}

export function shareButton(hash: string, say: (text: string) => void): HTMLButtonElement {
	return element('button', 'Share', {
		type: 'button', className: 'secondary', onclick: () => share(linkTo(hash, document.baseURI), say),
	});
}
