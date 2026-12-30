/**
 * Changes on their way to GitHub: an issue that is filled in already. scripts/propose.ts reads it there again, and
 * .github/workflows/proposal.yml makes a pull request out of it.
 */
import { formatLines, type Line } from '../../scripts/lines.ts';

export const REPOSITORY = 'https://github.com/c3map/40c3';
export const CORRECTIONS = 'corrections.geojsonl';
export const DRAWN_PATHS = 'routes/drawn.geojsonl';

/** A new line for a file in map/. */
export interface Change {
	file: string;
	line: Line;
}

export interface Addition {
	/** In map/, like "places/sticker-boxes.geojsonl". */
	file: string;
	/** For the end of this file. */
	lines: string;
}

const EXPLANATION = 'You can write something here, but please do not change the lines below. A program puts them on the map.';

export const bodyOf = (additions: Addition[]): string =>
	[EXPLANATION, ...additions.map(({ file, lines }) => `\`map/${file}\`\n\`\`\`geojsonl\n${lines.trim()}\n\`\`\``)].join('\n\n');

/** The reverse of bodyOf(). Everything around the lines is ignored. */
export const readBody = (body: string): Addition[] =>
	[...body.replaceAll('\r', '').matchAll(/`map\/([^`\n]+)`\s*\n```geojsonl\n([^]*?)\n```/g)].map(([, file, lines]) => ({ file, lines }));

export const additionsOf = (changes: Change[]): Addition[] => [...new Set(changes.map((c) => c.file))].map((file) => ({
	file, lines: formatLines(changes.filter((c) => c.file === file).map((c) => c.line)),
}));

/**
 * GitHub answers longer links with an error. For people who are not signed in, 4493 characters worked and 5345 did not,
 * because the whole link becomes a part of the link to the login.
 */
export const MAX_LINK = 4500;

/** The first changes that fit into a link to a new issue, but always at least one. Longer lists need more than one issue. */
export function issueFor<C extends Change>(changes: C[], titleOf: (some: C[]) => string): { changes: C[]; link: string } {
	let last = { changes: changes.slice(0, 1), link: '' };
	for (let count = 1; count <= changes.length; count++) {
		const some = changes.slice(0, count);
		const link = linkTo(titleOf(some), additionsOf(some));
		if (count > 1 && link.length > MAX_LINK) break;
		last = { changes: some, link };
	}
	return last;
}

/** Opens GitHub with an issue that only has to be confirmed. */
const linkTo = (title: string, additions: Addition[]): string =>
	`${REPOSITORY}/issues/new?${new URLSearchParams({ title, body: bodyOf(additions) })}`;
