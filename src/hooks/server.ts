/**
 * Server-side SvelteKit glue for `@allstak/svelte`.
 *
 * Wire it in `src/hooks.server.ts`:
 *
 *   // src/hooks.server.ts
 *   import { allstakHandle, handleErrorWithAllStak } from '@allstak/svelte/hooks/server';
 *   // optionally compose with your own handles:
 *   // import { sequence } from '@sveltejs/kit/hooks';
 *
 *   export const handle = allstakHandle();
 *   export const handleError = handleErrorWithAllStak();
 *
 * `allstakHandle` initializes the server SDK once (reading `ALLSTAK_API_KEY`
 * from the environment), then for every request:
 *   - continues the caller's distributed trace from `traceparent` / AllStak
 *     trace headers (or starts a fresh trace),
 *   - opens an `http.server` span named by the matched route id,
 *   - records an inbound HTTP request row with the final status + duration,
 *   - sets the response `x-allstak-trace-id` header so the browser/next hop
 *     can continue the trace,
 *   - resets the trace context afterwards so requests never bleed into each
 *     other.
 *
 * It is fully fail-open: a missing key or a capture error never breaks a
 * request, and the handler is `sequence`-compatible.
 */
import { AllStak } from '@allstak/js';
import type { AllStakConfig, Span } from '@allstak/js';
import { init } from '../init';

// ---------------------------------------------------------------------------
// Loose SvelteKit types. Declared locally so this module typechecks and builds
// standalone without a hard `@sveltejs/kit` dependency and stays compatible
// across SvelteKit 1 and 2.
// ---------------------------------------------------------------------------
interface RequestEventLike {
  request: { method?: string; headers?: { get(name: string): string | null } };
  url: { pathname?: string; host?: string; href?: string };
  route?: { id?: string | null };
  getClientAddress?: () => string;
  locals?: Record<string, unknown>;
  setHeaders?: (headers: Record<string, string>) => void;
}

interface ResolveResult {
  status?: number;
  headers?: { get?(name: string): string | null };
}

type Resolve = (event: RequestEventLike) => Promise<ResolveResult> | ResolveResult;

/** A SvelteKit `handle` hook. */
export type Handle = (input: {
  event: RequestEventLike;
  resolve: Resolve;
}) => Promise<ResolveResult> | ResolveResult;

interface HandleErrorInput {
  error: unknown;
  event?: RequestEventLike;
  status?: number;
  message?: string;
}
type HandleErrorReturn = void | { message: string } | Promise<void | { message: string }>;
/** A SvelteKit `handleError` hook. */
export type HandleError = (input: HandleErrorInput) => HandleErrorReturn;

// ---------------------------------------------------------------------------
// Server init — reads ALLSTAK_API_KEY from the environment.
// ---------------------------------------------------------------------------

export interface AllStakSvelteServerOptions extends Partial<AllStakConfig> {
  /**
   * Service name recorded on request rows / spans. Defaults to whatever was
   * configured at init (or the core default).
   */
  serviceName?: string;
}

/**
 * Resolve the server config, layering explicit options over environment
 * variables. Reads from `process.env` directly so it works on the Node adapter
 * without a `$env/dynamic/private` import (which is only available inside the
 * SvelteKit module graph). A host may pass `apiKey`/`host`/etc explicitly to
 * override the env.
 */
function resolveServerConfig(options: AllStakSvelteServerOptions): AllStakConfig {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const env: Record<string, string | undefined> =
    (typeof process !== 'undefined' && (process as any).env) || {};
  return {
    ...(options as AllStakConfig),
    apiKey: options.apiKey ?? env.ALLSTAK_API_KEY ?? '',
    host: options.host ?? env.ALLSTAK_HOST,
    environment: options.environment ?? env.ALLSTAK_ENVIRONMENT ?? env.NODE_ENV,
    release: options.release ?? env.ALLSTAK_RELEASE ?? env.APP_VERSION,
    dist: options.dist ?? env.ALLSTAK_DIST,
  };
}

/**
 * Init-once guard, parked on `globalThis` so it survives across the (possibly
 * re-imported) hooks module within a single process and can be reset by tests.
 */
const INIT_FLAG = '__allstakSvelteServerInitialised__';

/**
 * Build a server-init function that runs `AllStak.init` exactly once. Exposed
 * for hosts that want to init eagerly at module top-level (before the first
 * request) rather than lazily inside the handle:
 *
 *   import { createServerInit } from '@allstak/svelte/hooks/server';
 *   createServerInit({ serviceName: 'web' })();
 */
export function createServerInit(
  options: AllStakSvelteServerOptions = {},
): () => void {
  return function ensureInit(): void {
    const g = globalThis as Record<string, unknown>;
    if (g[INIT_FLAG]) return;
    g[INIT_FLAG] = true;
    try {
      init(resolveServerConfig(options));
    } catch {
      // A misconfigured key must not crash server boot; capture calls become
      // safe no-ops if init never succeeded.
    }
  };
}

// ---------------------------------------------------------------------------
// Trace propagation helpers.
// ---------------------------------------------------------------------------

/** Trace id from an inbound W3C `traceparent`, if well-formed. */
function traceIdFromTraceparent(header: string | null | undefined): string | undefined {
  if (!header) return undefined;
  const match = /^00-([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}$/i.exec(header.trim());
  return match?.[1];
}

/** Read the inbound trace id from AllStak headers first, then W3C traceparent. */
function inboundTraceId(event: RequestEventLike): string | undefined {
  const h = event.request?.headers;
  if (!h?.get) return undefined;
  return (
    h.get('x-allstak-trace-id') ??
    h.get('x-trace-id') ??
    traceIdFromTraceparent(h.get('traceparent')) ??
    undefined
  );
}

/** Read the inbound request id, if the caller propagated one. */
function inboundRequestId(event: RequestEventLike): string | undefined {
  const h = event.request?.headers;
  if (!h?.get) return undefined;
  return h.get('x-request-id') ?? h.get('x-allstak-request-id') ?? undefined;
}

/** 3xx/4xx are expected control flow, not Issues. */
function isExpectedStatus(status?: number): boolean {
  return typeof status === 'number' && status >= 300 && status < 500;
}

// ---------------------------------------------------------------------------
// The handle hook.
// ---------------------------------------------------------------------------

export interface AllStakHandleOptions extends AllStakSvelteServerOptions {
  /**
   * Record an inbound HTTP request row per request (method, route, status,
   * duration). Default: `true`.
   */
  recordHttpRequests?: boolean;
  /**
   * Set the `x-allstak-trace-id` response header so the client/next hop can
   * continue the trace. Default: `true`.
   */
  propagateTraceHeader?: boolean;
}

/**
 * The `sequence`-compatible SvelteKit server `handle`. See module docs.
 */
export function allstakHandle(options: AllStakHandleOptions = {}): Handle {
  const {
    recordHttpRequests = true,
    propagateTraceHeader = true,
    ...initOptions
  } = options;
  const ensureInit = createServerInit(initOptions);

  return async function allstakSvelteKitHandle({ event, resolve }) {
    ensureInit();

    // No usable client → pass straight through.
    if (!AllStak._getInstance?.()) {
      return resolve(event);
    }

    const start = Date.now();
    const method = String(event.request?.method ?? 'GET');
    const host = String(event.url?.host ?? '');
    const path = String(event.url?.pathname ?? '/');
    const routeId = event.route?.id ?? path;

    let span: Span | null = null;
    let traceId = '';
    let requestId: string | undefined;

    try {
      const upstreamTrace = inboundTraceId(event);
      if (upstreamTrace) AllStak.setTraceId(upstreamTrace);
      requestId = inboundRequestId(event);
      traceId = AllStak.getTraceId();

      span = AllStak.startSpan(`${method} ${routeId}`, {
        description: `HTTP ${method} ${routeId}`,
        op: 'http.server',
        platform: 'node',
        tags: {
          'http.method': method,
          'http.host': host,
          ...(requestId ? { 'http.request_id': requestId } : {}),
        },
        attributes: {
          'allstak.origin': 'auto.http.server.svelte',
          'http.method': method,
          'http.host': host,
          'http.target': path,
          'http.route': String(routeId),
        },
      });

      if (propagateTraceHeader && traceId && event.setHeaders) {
        try {
          const headers: Record<string, string> = { 'x-allstak-trace-id': traceId };
          if (requestId) headers['x-allstak-request-id'] = requestId;
          event.setHeaders(headers);
        } catch {
          // best effort — headers may already be locked
        }
      }
    } catch {
      span = null;
    }

    let result: ResolveResult;
    try {
      result = await resolve(event);
    } catch (err) {
      // An error escaping resolve is reported by `handleError`; here we just
      // finish the span as errored, record the request, and re-throw so
      // SvelteKit renders its error page.
      finalize(500);
      throw err;
    }

    const status = typeof result?.status === 'number' ? result.status : 200;
    finalize(status);
    return result;

    function finalize(statusCode: number): void {
      try {
        const durationMs = Date.now() - start;
        const u = userFromLocals(event.locals);
        if (recordHttpRequests) {
          AllStak.captureRequest({
            traceId: traceId || AllStak.getTraceId(),
            requestId,
            spanId: span?.spanId,
            direction: 'inbound',
            method: method as 'GET',
            host,
            path: String(routeId),
            statusCode,
            durationMs,
            userId: u?.id,
            timestamp: new Date(start).toISOString(),
          });
        }
        if (span) {
          span.setTag('http.route', String(routeId));
          span.setTag('http.status_code', String(statusCode));
          span.finish(statusCode >= 500 ? 'error' : 'ok');
        }
      } catch {
        // never break the response
      } finally {
        try {
          AllStak.resetTrace();
        } catch {
          // ignore
        }
      }
    }
  };
}

/** Pull a `{ id?, email? }` user off `event.locals.user` when present. */
function userFromLocals(locals?: Record<string, unknown>): { id?: string; email?: string } | null {
  const u = locals?.user as { id?: unknown; email?: unknown } | undefined;
  if (!u || typeof u !== 'object') return null;
  const id = u.id != null ? String(u.id) : undefined;
  const email = typeof u.email === 'string' ? u.email : undefined;
  if (!id && !email) return null;
  return { id, email };
}

/**
 * Build a SvelteKit server `handleError` hook that reports unhandled render /
 * load errors to AllStak (with route/URL context) before delegating to your
 * own handler. Skips expected 3xx/4xx.
 *
 *   export const handleError = handleErrorWithAllStak();
 */
export function handleErrorWithAllStak(next?: HandleError): HandleError {
  return (input) => {
    const { error, event, status, message } = input;
    if (!isExpectedStatus(status)) {
      try {
        AllStak.captureException(error instanceof Error ? error : new Error(String(error)), {
          framework: 'svelte',
          source: 'hooks.server.handleError',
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
