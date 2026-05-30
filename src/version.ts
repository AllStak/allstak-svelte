/**
 * SDK identity. The version is injected at build time from `package.json` via
 * the tsup `define` (`__ALLSTAK_SVELTE_VERSION__`) in `tsup.config.ts` — never
 * hand-write it, so it can't drift from the published version. The fallback
 * string only applies when a tool evaluates this module without the build-time
 * define (e.g. a raw `tsc` typecheck or a test runner without the define), and
 * is clearly marked so it never looks like a real release.
 */
declare const __ALLSTAK_SVELTE_VERSION__: string;

export const SDK_NAME = 'allstak-svelte';

export const SDK_VERSION: string =
  typeof __ALLSTAK_SVELTE_VERSION__ === 'string'
    ? __ALLSTAK_SVELTE_VERSION__
    : '0.0.0-dev';

/** Platform tag stamped on every event so the dashboard can group by runtime. */
export const SDK_PLATFORM = 'javascript';
