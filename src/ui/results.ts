/** The list below the search. */
import type { Location } from '../venue/format.ts';
import { element } from './dom.ts';
import type { Result } from './search.ts';

export function drawResults(root: HTMLElement, found: Result[], describe: (result: Result) => string, choose: (location: Location) => void): void {
	root.replaceChildren(
		...found.map((result) => {
			const button = element('button', result.location.en, { type: 'button', onclick: () => choose(result.location) });
			button.append(element('small', describe(result)));
			return element('li', '', {}, button);
		}),
	);
	if (!found.length) root.append(element('li', 'Nothing found.', { className: 'empty' }));
}
