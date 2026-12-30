/** A small bar with buttons for the tools. They also have keys. */
import { element } from '../ui/dom.ts';

export interface Tool {
	id: string;
	name: string;
	/** For the tooltip. */
	key: string;
	/** Lines in a square of 24 × 24. */
	icon: string;
}
export interface ToolState {
	/** The tool that is in use. */
	active: string;
	disabled: string[];
}

export function createToolbar(container: HTMLElement, groups: Tool[][], choose: (id: string) => void) {
	const buttons = new Map<string, HTMLButtonElement>();
	container.replaceChildren(...groups.map((tools) => element('div', '', {}, ...tools.map(({ id, name, key, icon }) => {
		const button = element('button', '', { type: 'button', title: `${name} (${key})`, onclick: () => choose(id) });
		button.setAttribute('aria-label', name);
		button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icon}"/></svg>`;
		buttons.set(id, button);
		return button;
	}))));
	return {
		show(isVisible: boolean): void {
			container.hidden = !isVisible;
			document.body.classList.toggle('with-tools', isVisible);
		},
		update({ active, disabled }: ToolState): void {
			for (const [id, button] of buttons) {
				button.disabled = disabled.includes(id);
				if (groups[0].some((tool) => tool.id === id)) button.setAttribute('aria-pressed', String(id === active));
			}
		},
	};
}
