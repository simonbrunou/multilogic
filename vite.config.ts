import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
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
					'script-src': ['self', 'wasm-unsafe-eval'],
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
