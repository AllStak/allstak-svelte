/**
 * Client-side SvelteKit glue for `@allstak/svelte`.
 *
 * Wire it in `src/hooks.client.ts`:
 *
 *   // src/hooks.client.ts
 *   import { initAllStak, handleErrorWithAllStak } from '@allstak/svelte/hooks/client';
 *
 *   initAllStak({
 *     apiKey: import.meta.env.VITE_ALLSTAK_API_KEY,
 *     environment: import.meta.env.MODE,
 *     release: import.meta.env.VITE_APP_VERSION,
 *   });
 *
 *   export const handleError = handleErrorWithAllStak();
 *
 * `initAllStak` boots the core client, stamps the Svelte identity, and starts
 * Core Web Vitals collection (LCP / CLS / INP / FCP / TTFB) automatically.
 * Navigation breadcrumbs + spans are added separately from a `+layout.svelte`
 * via `instrumentNavigation` (see the README) since `$app/navigation` is only
 * importable inside the component tree.
 */
import { AllStak } from '@allstak/js';
import type { AllStakConfig } from '@allstak/js';
import { init } from '../init';
import type { AllStakClientInstance } from '../init';

export interface AllStakSvelteClientOptions extends AllStakConfig {
  /**
   * Start Core Web Vitals collection after init. Default: `true`. The core
   * client also auto-arms web vitals at init in the browser unless
   * `enableWebVitals: false` is set; calling `startWebVitals` here is
   * idempotent and re-arms after an opt-out.
   */
  enableWebVitals?: boolean;
}

/**
 * Initialize AllStak in the browser. Returns the core client instance.
 * Safe to call once at module top-level in `hooks.client.ts`.
 */
export function initAllStak(
  options: AllStakSvelteClientOptions,
): AllStakClientInstance {
  const { enableWebVitals = true, ...config } = options;
  const client = init(config);

  if (enableWebVitals) {
    try {
      AllStak.startWebVitals();
    } catch {
      // Web vitals is browser-only and best-effort; never block boot.
    }
  }

  return client;
}

/**
 * The error shape SvelteKit's `handleError` hook receives. Declared loosely to
 * stay compatible across SvelteKit 1 and 2 (the `status`/`message`/`event`
 * fields were added/renamed over versions).
 */
interface HandleErrorInput {
  error: unknown;
  event?: {
    url?: { pathname?: string; href?: string };
    route?: { id?: string | null };
    request?: { method?: string };
  };
  status?: number;
  message?: string;
}

/** A SvelteKit `handleError` hook return value (`App.Error` or `void`). */
type HandleErrorReturn = void | { message: string } | Promise<void | { message: string }>;

/** A SvelteKit `handleError` hook. */
export type HandleError = (input: HandleErrorInput) => HandleErrorReturn;

/** 4xx are expected client navigation outcomes, not Issues. */
function isExpectedStatus(status?: number): boolean {
  return typeof status === 'number' && status >= 400 && status < 500;
}

/**
 * Build a SvelteKit client `handleError` hook that reports the error to
 * AllStak (with route/URL context) before delegating to your own handler.
 *
 *   export const handleError = handleErrorWithAllStak(({ error }) => {
 *     return { message: 'Something went wrong' };
 *   });
 *
 * The wrapper never swallows your handler's return value, so the user-facing
 * `App.Error` message is whatever you return (or `undefined`).
 */
export function handleErrorWithAllStak(next?: HandleError): HandleError {
  return (input) => {
    const { error, event, status, message } = input;
    if (!isExpectedStatus(status)) {
      try {
        AllStak.captureException(error instanceof Error ? error : new Error(String(error)), {
          framework: 'svelte',
          source: 'hooks.client.handleError',
          method: event?.request?.method,
          path: event?.url?.pathname,
          routeId: event?.route?.id ?? undefined,
          status,
          handled: false,
        });
      } catch {
        // never mask the original error with an observability error
      }
    }
    if (next) return next(input);
    return message ? { message } : undefined;
  };
}
