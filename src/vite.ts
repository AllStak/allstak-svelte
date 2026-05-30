/**
 * The `@allstak/svelte` Vite plugin.
 *
 * Wire it in `vite.config.ts` (one line, after the SvelteKit plugin):
 *
 *   // vite.config.ts
 *   import { sveltekit } from '@sveltejs/kit/vite';
 *   import { allstakSvelteKit } from '@allstak/svelte/vite';
 *
 *   export default defineConfig({
 *     plugins: [
 *       sveltekit(),
 *       allstakSvelteKit({
 *         sourceMaps: {
 *           enabled: true,
 *           release: process.env.APP_VERSION,
 *           token: process.env.ALLSTAK_UPLOAD_TOKEN,
 *         },
 *       }),
 *     ],
 *   });
 *
 * It does three things, all build-time and all optional:
 *   1. Exposes a tree-shakeable `__ALLSTAK_TRACING__` flag (defaults `true`) so
 *      navigation-span code can be dropped by setting `tracing: false`.
 *   2. Injects `<meta name="allstak-trace">` / `<meta name="baggage">` markers
 *      into the SSR document head via `transformIndexHtml`, so the browser SDK
 *      can continue the server's trace. The server `handle` sets the active
 *      trace id; the markers carry it across the SSR/CSR boundary.
 *   3. Wires AllStak source-map processing (debug-id injection + optional
 *      upload) by delegating to `@allstak/js`'s own Vite plugin. The upload is
 *      performed by the AllStak source-map tooling against the AllStak ingest
 *      endpoint — this plugin only schedules it.
 */

/** Minimal Vite plugin shape — duck-typed so we don't peer-depend on `vite`. */
interface MinimalVitePlugin {
  name: string;
  apply?: 'build' | 'serve';
  enforce?: 'pre' | 'post';
  config?: (config: unknown) => unknown;
  configResolved?: (config: { build?: { outDir?: string }; root?: string }) => void;
  transformIndexHtml?: unknown;
  closeBundle?: () => void | Promise<void>;
}

/** Source-map upload options threaded into `@allstak/js`'s Vite plugin. */
export interface AllStakSourceMapsOptions {
  /** Enable debug-id injection + source-map upload during the production build. Default: `false`. */
  enabled?: boolean;
  /** Release name the maps are associated with. */
  release?: string;
  /** Upload auth token. Prefer an env var over committing this. */
  token?: string;
  /** Distribution tag (e.g. `web`). */
  dist?: string;
  /** Override the upload endpoint (defaults to the configured AllStak host). */
  url?: string;
  /** Build output directory; defaults to Vite's resolved `build.outDir`. */
  dir?: string;
  /** Suppress upload logging. Default: `false`. */
  silent?: boolean;
}

export interface AllStakSvelteKitVitePluginOptions {
  /**
   * Source-map debug-id injection + upload. Pass `false`/omit to disable, or an
   * options object to enable. Delegates to `@allstak/js/vite` when available.
   */
  sourceMaps?: boolean | AllStakSourceMapsOptions;
  /**
   * Inject `<meta name="allstak-trace">` / `<meta name="baggage">` into the SSR
   * `<head>` so the client continues the server's trace. Default: `true`.
   */
  injectTraceMetaTags?: boolean;
  /**
   * Define the tree-shakeable `__ALLSTAK_TRACING__` flag. Set `false` to drop
   * navigation-span code from the client bundle. Default: `true`.
   */
  tracing?: boolean;
}

/** SSR placeholder the meta-tag injection looks for in the document head. */
const TRACE_META_PLACEHOLDER =
  '<meta name="allstak-trace" content="%allstak.trace%">\n<meta name="baggage" content="%allstak.baggage%">';

/**
 * Lazily resolve `@allstak/js/vite` (the underlying source-map plugin). Kept
 * out of the static import graph so the plugin file doesn't fail to load when
 * source maps are disabled or the subpath isn't present.
 */
async function loadCoreVitePlugin(): Promise<
  ((opts: Record<string, unknown>) => MinimalVitePlugin) | null
> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mod: any = await import('@allstak/js/vite');
    return (mod.allstakVitePlugin ?? mod.default ?? null) as
      | ((opts: Record<string, unknown>) => MinimalVitePlugin)
      | null;
  } catch {
    return null;
  }
}

/**
 * Returns an array of Vite plugins to spread into `plugins: []`. Returning an
 * array lets a single `allstakSvelteKit()` call contribute both the meta-tag /
 * tracing-flag plugin and (optionally) the source-map plugin.
 */
export function allstakSvelteKit(
  options: AllStakSvelteKitVitePluginOptions = {},
): MinimalVitePlugin[] {
  const { sourceMaps = false, injectTraceMetaTags = true, tracing = true } = options;

  const plugins: MinimalVitePlugin[] = [];

  // 1 + 2. Tracing flag define + SSR trace meta-tag injection.
  const core: MinimalVitePlugin = {
    name: '@allstak/svelte:kit',
    enforce: 'pre',
    config() {
      // Define the tree-shakeable tracing flag. `config` merges into the host's
      // Vite config rather than overwriting it.
      return {
        define: {
          __ALLSTAK_TRACING__: JSON.stringify(tracing !== false),
        },
      };
    },
    // `transformIndexHtml` runs for the SSR template too. We inject inert
    // placeholders into the <head>; the live trace id is stamped at request
    // time by the server `handle` (which sets the active trace) and read back
    // by the browser SDK. The placeholders give the markers a stable slot.
    transformIndexHtml: injectTraceMetaTags
      ? {
          order: 'pre' as const,
          handler(html: string): string {
            if (html.includes('name="allstak-trace"')) return html;
            if (html.includes('</head>')) {
              return html.replace('</head>', `${TRACE_META_PLACEHOLDER}\n</head>`);
            }
            return html;
          },
        }
      : undefined,
  };
  plugins.push(core);

  // 3. Source-map debug-id injection + upload (delegated to @allstak/js/vite).
  const smOptions: AllStakSourceMapsOptions | null =
    sourceMaps === true ? { enabled: true } : sourceMaps === false ? null : sourceMaps;

  if (smOptions?.enabled) {
    // A deferred wrapper so we can lazily resolve the core plugin without
    // making this module's import fail when the subpath is absent. The wrapper
    // forwards `configResolved`/`closeBundle` (the only hooks the core plugin
    // uses) once it's loaded.
    let resolved: MinimalVitePlugin | null = null;
    const pending = loadCoreVitePlugin().then((factory) => {
      if (!factory) return;
      resolved = factory({
        release: smOptions.release,
        token: smOptions.token,
        dist: smOptions.dist,
        url: smOptions.url,
        dir: smOptions.dir,
        silent: smOptions.silent,
      });
    });

    plugins.push({
      name: '@allstak/svelte:sourcemaps',
      apply: 'build',
      enforce: 'post',
      async configResolved(config) {
        await pending;
        resolved?.configResolved?.(config);
      },
      async closeBundle() {
        await pending;
        await resolved?.closeBundle?.();
      },
    });
  }

  return plugins;
}

export default allstakSvelteKit;
