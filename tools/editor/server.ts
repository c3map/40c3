/**
 * Gives the editor in edit/ the files of map/ as one JSON file, because GitHub Pages only compresses types that it knows.
 * While the development server runs, the editor can also save new places directly into the files.
 */
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Plugin } from 'vite';
import { checkAddition } from '../../scripts/edits.ts';
import { formatLines, parseLines } from '../../scripts/lines.ts';
import { MAP, readCategories } from '../../scripts/map.ts';
import type { Files } from '../../src/edit/objects.ts';
import { bodyOf, isAllowed } from '../compare/server.ts';

const FOLDERS = ['c3nav', 'places', 'areas', 'walls', 'furniture'];
const PACK = fileURLToPath(new URL('../../scripts/pack.ts', import.meta.url));

export function readFiles(): Files {
	const inFolders = FOLDERS.flatMap((folder) => readdirSync(new URL(`${folder}/`, MAP)).filter((name) => name.endsWith('.geojsonl')).map((name) => `${folder}/${name}`));
	const names = ['categories.jsonl', 'corrections.geojsonl', 'c3nav/groups.jsonl', ...inFolders];
	return Object.fromEntries(names.map((name) => [name, readFileSync(new URL(name, MAP), 'utf8')]));
}

/** Adds lines at the end of the text of a file, if they are valid and not there yet. */
export function append(text: string, lines: string, check: (data: unknown) => { id?: unknown }): string {
	const known = new Set(parseLines(text, 'the file', check).map((line) => line.id));
	const added = parseLines(lines, 'the new places', (data) => {
		if (known.has(check(data).id)) throw new Error('it is already in the file.');
		return data;
	});
	return `${text}${text && !text.endsWith('\n') ? '\n' : ''}${formatLines(added)}`;
}

async function save(request: string): Promise<void> {
	const { category: id, lines } = JSON.parse(request) as Record<'category' | 'lines', string>;
	const category = readCategories().find((c) => c.id === id);
	if (!category) throw new Error(`There is no category "${id}".`);
	const file = new URL(`places/${category.id}.geojsonl`, MAP);
	writeFileSync(file, append(readFileSync(file, 'utf8'), lines, (data) => checkAddition('places', data, category)));
	// So that the normal map shows them as well.
	await promisify(execFile)(process.execPath, [PACK]);
}

export function mapFiles(): Plugin {
	let last: Promise<void> = Promise.resolve();
	return {
		name: 'map-files',
		generateBundle() {
			this.emitFile({ type: 'asset', fileName: 'edit/map.json', source: JSON.stringify(readFiles()) });
		},
		configureServer(server) {
			server.middlewares.use('/edit/map.json', (request, response) => {
				const answer = (status: number, text: string) => {
					response.statusCode = status;
					response.end(text);
				};
				if (request.method !== 'PUT') {
					response.setHeader('Content-Type', 'application/json');
					return answer(200, JSON.stringify(readFiles()));
				}
				if (!isAllowed(request.headers.host, request.headers.origin)) return answer(403, 'Not allowed.');
				const body = bodyOf(request);
				// One after the other.
				last = last.then(async () => save(await body)).then(() => answer(200, 'Saved.'), (error) => answer(409, error.message));
			});
		},
	};
}
