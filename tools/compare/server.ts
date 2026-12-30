/**
 * Saves the shapes that were drawn on the comparison page. This only exists while the development server runs, and only
 * for pages that this server itself has sent to a browser on the same computer.
 */
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Plugin } from 'vite';
import { checkWall } from '../../scripts/edits.ts';
import { formatLines, parseLines } from '../../scripts/lines.ts';

const NAME = 'map/walls/drawn.geojsonl';
const FILE = new URL(`../../${NAME}`, import.meta.url);
const PACK = fileURLToPath(new URL('../../scripts/pack.ts', import.meta.url));
const MAX_SIZE = 5e6;

export function isAllowed(host = '', origin = ''): boolean {
	return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) && origin === `http://${host}`;
}

export async function bodyOf(request: IncomingMessage): Promise<string> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of request) {
		size += chunk.length;
		if (size > MAX_SIZE) throw new Error('Too much data.');
		chunks.push(chunk);
	}
	return Buffer.concat(chunks).toString('utf8');
}

/** `before` is what the page has loaded, so that it does not overwrite changes made elsewhere. */
async function save(text: string): Promise<void> {
	const { before, after } = JSON.parse(text) as Record<'before' | 'after', unknown[]>;
	const current = parseLines(await readFile(FILE, 'utf8'), NAME, checkWall);
	if (formatLines(current) !== formatLines(before.map(checkWall))) throw new Error('The file has been changed elsewhere. Reload the page.');
	await writeFile(FILE, formatLines(after.map(checkWall)));
	// So that the normal map shows the shapes as well.
	await promisify(execFile)(process.execPath, [PACK]);
}

export function saveEdits(): Plugin {
	let last: Promise<void> = Promise.resolve();
	return {
		name: 'save-edits',
		apply: 'serve',
		configureServer(server) {
			server.middlewares.use(`/${NAME}`, (request, response, next) => {
				if (request.method !== 'PUT') return next();
				const answer = (status: number, text: string) => {
					response.statusCode = status;
					response.end(text);
				};
				if (!isAllowed(request.headers.host, request.headers.origin)) return answer(403, 'Not allowed.');
				const body = bodyOf(request);
				// One after the other.
				last = last.then(async () => save(await body)).then(() => answer(200, 'Saved.'), (error) => answer(409, error.message));
			});
		},
	};
}
