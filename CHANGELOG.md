# Changelog

All notable changes to `@allstak/svelte` are documented here. This project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## 0.1.0

Initial release. A thin, high-quality wrapper over `@allstak/js` for Svelte and
SvelteKit (client and server / SSR).

### Added

- **Client hooks** (`@allstak/svelte/hooks/client`):
  - `initAllStak(options)` — one call to boot the SDK, stamp the Svelte
    identity, and start Core Web Vitals collection.
  - `handleErrorWithAllStak(next?)` — a SvelteKit `handleError` wrapper that
    reports unhandled client errors with route/URL context (ignoring expected
    4xx).
- **Server hooks** (`@allstak/svelte/hooks/server`):
  - `allstakHandle(options?)` — a `sequence`-compatible `handle` that inits the
    server SDK once (reading `ALLSTAK_API_KEY` from the environment), wraps each
    request in an `http.server` span, records an inbound HTTP request row,
    continues the caller's distributed trace, and sets a response trace header.
  - `handleErrorWithAllStak(next?)` — a SvelteKit server `handleError` wrapper.
  - `createServerInit(options?)` — an init-once helper for eager top-level init.
- **Navigation** (`instrumentNavigation`) — navigation breadcrumbs + spans wired
  through `$app/navigation`'s `beforeNavigate` / `afterNavigate`.
- **Error boundary helpers** (`captureComponentError`,
  `createErrorBoundaryHandler`) — Svelte 5 `<svelte:boundary>` and Svelte 4
  `try/catch` reporting.
- **Vite plugin** (`@allstak/svelte/vite`, `allstakSvelteKit`) — SSR trace
  meta-tag injection, a tree-shakeable `__ALLSTAK_TRACING__` flag, and
  source-map debug-id injection + upload wiring.
- Full re-export of the `@allstak/js` public surface plus `setUser` / `setTag`
  convenience passthroughs.
