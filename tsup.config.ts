import { defineConfig } from 'tsup';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const pkgPath = resolve(dirname(fileURLToPath(import.meta.url)), 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version: string };
const VERSION = JSON.stringify(pkg.version);

/**
 * Four entry points, because a SvelteKit SDK straddles three runtimes plus a
 * build-time plugin:
 *
 *   - `index`        — the namespaced surface + manual API (client init helper,
 *                      navigation/error-boundary helpers, re-exports). Shared.
 *   - `hooks/client` — the SvelteKit `hooks.client.ts` glue: `handleError`
 *                      wrapper + client `init`. Browser runtime.
 *   - `hooks/server` — the SvelteKit `hooks.server.ts` glue: a `sequence`-
 *                      compatible `handle`, `handleError`, and a server `init`
 *                      that reads `ALLSTAK_API_KEY` from the environment. Server
 *                      runtime.
 *   - `vite`         — the `allstakSvelteKit()` Vite plugin: SSR trace meta
 *                      injection markers + source-map upload hook wiring. Runs
 *                      in Node at build time.
 *
 * `svelte`, `@sveltejs/kit`, `vite`, and `@allstak/js` are externals: the host
 * app's installed versions win and consumers pin `@allstak/js` themselves.
 */
export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'hooks/client': 'src/hooks/client.ts',
    'hooks/server': 'src/hooks/server.ts',
    vite: 'src/vite.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  sourcemap: true,
  platform: 'neutral',
  target: 'es2020',
  external: [
    'svelte',
    '@sveltejs/kit',
    'vite',
    '@allstak/js',
    '@allstak/js/vite',
    '$app/environment',
    '$app/navigation',
    '$app/stores',
    '$env/dynamic/private',
  ],
  define: {
    __ALLSTAK_SVELTE_VERSION__: VERSION,
  },
  treeshake: true,
});
