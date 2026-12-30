/**
 * New places on their way to GitHub: an issue that is filled in already. scripts/propose.ts reads it there again, and
 * .github/workflows/proposal.yml makes a pull request out of it.
 */
export const REPOSITORY = 'https://github.com/c3map/40c3';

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

/** Opens GitHub with an issue that only has to be confirmed. */
export const linkTo = (title: string, additions: Addition[]): string =>
	`${REPOSITORY}/issues/new?${new URLSearchParams({ title, body: bodyOf(additions) })}`;
