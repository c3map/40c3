/**
 * Gives the editor in edit/ the files of map/ as one JSON file, because GitHub Pages only compresses types that it knows.
 * While the development server runs, the editor can also save changes directly into the files.
 */
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Plugin } from 'vite';
import { addLines } from '../../scripts/additions.ts';
import { MAP } from '../../scripts/map.ts';
import type { Files } from '../../src/edit/objects.ts';
import { bodyOf, isAllowed } from '../compare/server.ts';

const FOLDERS = ['c3nav', 'places', 'areas', 'walls', 'furniture', 'routes'];
const PACK = fileURLToPath(new URL('../../scripts/pack.ts', import.meta.url));

export function readFiles(): Files {
	const inFolders = FOLDERS.flatMap((folder) => readdirSync(new URL(`${folder}/`, MAP)).filter((name) => name.endsWith('.geojsonl')).map((name) => `${folder}/${name}`));
	const names = ['categories.jsonl', 'corrections.geojsonl', 'c3nav/groups.jsonl', 'c3nav/levels.jsonl', ...inFolders];
	return Object.fromEntries(names.map((name) => [name, readFileSync(new URL(name, MAP), 'utf8')]));
}

async function save(request: string): Promise<void> {
	addLines(JSON.parse(request));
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
