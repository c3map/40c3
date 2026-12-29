import { defineConfig } from 'vite';
import { c3navTiles } from './tools/compare/cache.ts';
import { saveEdits } from './tools/compare/server.ts';

export default defineConfig({
	// Relative paths, so that the site works in every folder.
	base: './',
	// For the comparison page, only while developing.
	plugins: [saveEdits(), c3navTiles()],
	worker: { format: 'es' },
	build: { target: 'es2023', chunkSizeWarningLimit: 1500 },
});
