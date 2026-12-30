import { defineConfig } from 'vite';
import { c3navTiles } from './tools/compare/cache.ts';
import { saveEdits } from './tools/compare/server.ts';
import { mapFiles } from './tools/editor/server.ts';

export default defineConfig({
	// Relative paths, so that the site works in every folder.
	base: './',
	// The first ones are for the comparison page, only while developing.
	plugins: [saveEdits(), c3navTiles(), mapFiles()],
	worker: { format: 'es' },
	build: { target: 'es2023', chunkSizeWarningLimit: 1500, rolldownOptions: { input: ['index.html', 'edit/index.html'] } },
});
