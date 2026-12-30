/** The buttons for the floors. */
import type { Level } from '../venue/format.ts';
import { element } from './dom.ts';

export function drawLevels(root: HTMLElement, floors: Level[], level: number, choose: (id: number) => void): void {
	root.replaceChildren(
		...floors.map((floor) => {
			const button = element('button', floor.label, { type: 'button', title: floor.title });
			button.setAttribute('aria-label', floor.title);
			button.setAttribute('aria-pressed', String(floor.id === level));
			button.dataset.level = String(floor.id);
			button.onclick = () => {
				choose(floor.id);
				// They have been drawn again.
				root.querySelector<HTMLElement>(`[data-level="${floor.id}"]`)?.focus();
			};
			return button;
		}),
	);
}
