/**
 * AllStak for Svelte and SvelteKit.
 *
 * A thin, high-quality wrapper over `@allstak/js` that gives a SvelteKit app
 * automatic observability after a two-file setup (`hooks.client.ts` +
 * `hooks.server.ts`) and one Vite plugin line. Errors, unhandled rejections,
 * inbound + outbound HTTP, server spans, logs, breadcrumbs, sessions and web
 * vitals are all wired automatically; the manual API below is a bonus.
 *
 * Public surface:
 *   - `init`                      — bootstrap (delegates to @allstak/js with Svelte tagging)
 *   - `initAllStak`               — client init helper (init + web-vitals) for hooks.client
 *   - `handleErrorWithAllStak`    — SvelteKit `handleError` wrapper (client & server)
 *   - `allstakHandle`             — SvelteKit `sequence`-compatible server `handle`
 *   - `instrumentNavigation`      — navigation breadcrumbs + spans (client)
 *   - `captureComponentError`     — report a component-tree error with Svelte context
 *   - `createErrorBoundaryHandler`— `onerror` handler for Svelte 5 `<svelte:boundary>`
 *   - `allstakSvelteKit`          — the Vite plugin (also at `@allstak/svelte/vite`)
 *   - `setUser` / `setTag`        — convenience passthroughs to the core client
 *   - re-exports                  — every top-level @allstak/js export
 */

export { init } from './init';
export type { AllStakClientInstance } from './init';

export { initAllStak } from './hooks/client';
export type { AllStakSvelteClientOptions } from './hooks/client';

export {
  allstakHandle,
  handleErrorWithAllStak,
  createServerInit,
} from './hooks/server';
export type {
  AllStakSvelteServerOptions,
  AllStakHandleOptions,
} from './hooks/server';

export { instrumentNavigation } from './navigation';
export type { NavigationApi, NavigationLike } from './navigation';

export { captureComponentError, createErrorBoundaryHandler } from './error-boundary';

export { allstakSvelteKit } from './vite';
export type { AllStakSvelteKitVitePluginOptions } from './vite';

import { AllStak } from '@allstak/js';

/**
 * Set the active user for subsequent events. The core client identifies users
 * by `id` and/or `email` only — there is no username/ip. Clear with
 * `setUser({})`.
 */
export function setUser(user: { id?: string; email?: string }): void {
  AllStak.setUser(user);
}

/** Set a single string tag on subsequent events. */
export function setTag(key: string, value: string): void {
  AllStak.setTag(key, value);
}

// Mirror the @allstak/js public surface so consumers can pull the entire
// observability API from a single namespaced import in components, load
// functions, and endpoints.
export {
  AllStak,
  Scope,
  Session,
  SessionTracker,
  Span,
  WebVitalsModule,
  isWebVitalsSupported,
  defineIntegration,
  dedupeIntegration,
  consoleIntegration,
  httpClientIntegration,
  databaseIntegration,
  eventFiltersIntegration,
  inboundFiltersIntegration,
} from '@allstak/js';

export type {
  AllStakConfig,
  AllStakIntegration,
  Breadcrumb,
  ErrorEvent,
  ErrorEventProcessor,
  LogEvent,
  LogLevel,
  HttpRequestItem,
  HeartbeatOptions,
  SpanData,
  SpanOptions,
  SpanProcessor,
  TracesSampler,
  SamplingContext,
  WebVitalsContext,
  DbQueryItem,
  SessionStatus,
} from '@allstak/js';

export { SDK_NAME, SDK_VERSION } from './version';
