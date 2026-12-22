import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// On deep links the dev server sends CSP as a header, before the template runs.
// SvelteKit hashes its own bootstrap. Include the early theme and language script too.
const template = readFileSync('src/app.html', 'utf8').replaceAll('\r\n', '\n');
const preferences = template.match(/<script id="preferences">([\s\S]*?)<\/script>/)?.[1];
if (!preferences) throw new Error('Missing preferences script in src/app.html');
const preferencesHash = createHash('sha256').update(preferences).digest('base64');

export default defineConfig({
	server: { fs: { allow: ['target/game.wasm'] } },
	worker: { format: 'es' },
	plugins: [
		sveltekit({
			preprocess: vitePreprocess(),
			adapter: adapter({ fallback: 'index.html', precompress: true }),
			// Content-Security-Policy. `hash` mode lets SvelteKit fingerprint its inline bootstrap
			// script at build time, so `script-src 'self'` works without `'unsafe-inline'`. Emitted
			// as a <meta> tag into every prerendered page (incl. the SPA fallback). `frame-ancestors`
			// is not enforceable via <meta>, so clickjacking is covered by headers in serve.js.
			csp: {
				mode: 'hash',
				directives: {
					'default-src': ['self'],
					'script-src': ['self', 'wasm-unsafe-eval', `sha256-${preferencesHash}`],
					'style-src': ['self', 'unsafe-inline'],
					'img-src': ['self', 'data:'],
					'font-src': ['self'],
					'connect-src': ['self'],
					'worker-src': ['self'],
					'manifest-src': ['self'],
					'object-src': ['none'],
					'base-uri': ['self']
				}
			}
		}),
		{
			name: 'multilogic-shared-assets',
			enforce: 'post',
			config(config) {
				// Give the worker and the page the same content-addressed Wasm URL.
				const output = config.build?.rolldownOptions?.output;
				if (output && !Array.isArray(output) && output.assetFileNames) {
					return { worker: { rolldownOptions: { output: { assetFileNames: output.assetFileNames } } } };
				}
			}
		}
	]
});
