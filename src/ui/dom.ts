/** Titles are written by many people, so text only ever enters the page through here. */
export function element<K extends keyof HTMLElementTagNameMap>(
	tag: K, text = '', props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: Node[]
): HTMLElementTagNameMap[K] {
	const result = Object.assign(document.createElement(tag), { textContent: text }, props);
	result.append(...children);
	return result;
}
