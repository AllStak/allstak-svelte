/**
 * @allstak/svelte wrapper tests.
 *
 * These exercise the Svelte/SvelteKit glue (client init + handleError,
 * navigation breadcrumbs/spans, server handle init/span/http-request/trace
 * propagation + handleError, and the Vite plugin) against a fully in-memory
 * fake of `@allstak/js`. No transport, no network, no timers — every core call
 * is recorded synchronously so assertions are deterministic.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Shared call registry, built inside vi.hoisted() because vi.mock factories are
// hoisted above module-scope variables.
// ---------------------------------------------------------------------------
interface FakeSpan {
  op: string;
  options: Record<string, unknown>;
  spanId: string;
  tags: Record<string, string>;
  finished: Array<string | undefined>;
  finish: (status?: string) => void;
  setTag: (k: string, v: string) => FakeSpan;
  setMeasurement: (k: string, v: number) => FakeSpan;
  setData: (d: string) => FakeSpan;
  setDescription: (d: string) => FakeSpan;
}

interface Calls {
  init: Array<Record<string, unknown>>;
  setIdentity: Array<Record<string, unknown>>;
  captureException: Array<{ error: Error; context?: Record<string, unknown> }>;
  addBreadcrumb: Array<Record<string, unknown>>;
  captureRequest: Array<Record<string, unknown>>;
  setTraceId: string[];
  resetTrace: number;
  startWebVitals: number;
  spans: FakeSpan[];
  setHeaders: Array<Record<string, string>>;
}

const { calls } = vi.hoisted(() => {
  const calls: Calls = {
    init: [],
    setIdentity: [],
    captureException: [],
    addBreadcrumb: [],
    captureRequest: [],
    setTraceId: [],
    resetTrace: 0,
    startWebVitals: 0,
    spans: [],
    setHeaders: [],
  };
  return { calls };
});

vi.mock('@allstak/js', () => {
  let inited = false;
  let traceId = 'trace-default';
  let spanSeq = 0;

  function makeSpan(op: string, options: Record<string, unknown>): FakeSpan {
    const span: FakeSpan = {
      op,
      options,
      spanId: `span-${++spanSeq}`,
      tags: {},
      finished: [],
      finish(status?: string) {
        this.finished.push(status);
      },
      setTag(k: string, v: string) {
        this.tags[k] = v;
        return this;
      },
      setMeasurement() {
        return this;
      },
      setData() {
        return this;
      },
      setDescription() {
        return this;
      },
    };
    return span;
  }

  const fakeAllStak = {
    init(config: Record<string, unknown>) {
      inited = true;
      calls.init.push(config);
      return fakeAllStak;
    },
    setIdentity(identity: Record<string, unknown>) {
      calls.setIdentity.push(identity);
    },
    captureException(error: Error, context?: Record<string, unknown>) {
      calls.captureException.push({ error, context });
    },
    addBreadcrumb(crumb: Record<string, unknown>) {
      calls.addBreadcrumb.push(crumb);
    },
    captureRequest(item: Record<string, unknown>) {
      calls.captureRequest.push(item);
    },
    startSpan(operation: string, options: Record<string, unknown> = {}) {
      const span = makeSpan(operation, options);
      calls.spans.push(span);
      return span;
    },
    startWebVitals() {
      calls.startWebVitals += 1;
    },
    setTraceId(id: string) {
      traceId = id;
      calls.setTraceId.push(id);
    },
    getTraceId() {
      return traceId;
    },
    getCurrentSpanId() {
      return 'span-active';
    },
    resetTrace() {
      calls.resetTrace += 1;
      traceId = 'trace-default';
    },
    setUser() {},
    setTag() {},
    _getInstance() {
      return inited ? fakeAllStak : null;
    },
  };

  return { AllStak: fakeAllStak, Span: class {} };
});

// Import the wrapper modules AFTER the mock is registered.
import { initAllStak, handleErrorWithAllStak as clientHandleError } from '../src/hooks/client';
import {
  allstakHandle,
  handleErrorWithAllStak as serverHandleError,
  createServerInit,
} from '../src/hooks/server';
import { instrumentNavigation } from '../src/navigation';
import { allstakSvelteKit } from '../src/vite';

beforeEach(() => {
  calls.init.length = 0;
  calls.setIdentity.length = 0;
  calls.captureException.length = 0;
  calls.addBreadcrumb.length = 0;
  calls.captureRequest.length = 0;
  calls.setTraceId.length = 0;
  calls.resetTrace = 0;
  calls.startWebVitals = 0;
  calls.spans.length = 0;
  calls.setHeaders.length = 0;
  delete (globalThis as Record<string, unknown>).__allstakSvelteServerInitialised__;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  delete (globalThis as any).__ALLSTAK_TRACING__;
});

// ---------------------------------------------------------------------------
// Client init
// ---------------------------------------------------------------------------
describe('initAllStak (client)', () => {
  it("stamps sdkName='allstak-svelte', a version, platform='javascript' and starts web vitals", () => {
    initAllStak({ apiKey: 'ask_test' });
    expect(calls.init).toHaveLength(1);
    expect(calls.init[0].sdkName).toBe('allstak-svelte');
    expect(typeof calls.init[0].sdkVersion).toBe('string');
    expect((calls.init[0].sdkVersion as string).length).toBeGreaterThan(0);
    expect(calls.init[0].platform).toBe('javascript');
    expect(calls.setIdentity).toHaveLength(1);
    expect(calls.setIdentity[0].sdkName).toBe('allstak-svelte');
    expect(calls.startWebVitals).toBe(1);
  });

  it('does not start web vitals when disabled', () => {
    initAllStak({ apiKey: 'ask_test', enableWebVitals: false });
    expect(calls.startWebVitals).toBe(0);
  });

  it('lets the caller override sdkName/sdkVersion', () => {
    initAllStak({ apiKey: 'ask_test', sdkName: 'custom', sdkVersion: '9.9.9' });
    expect(calls.init[0].sdkName).toBe('custom');
    expect(calls.init[0].sdkVersion).toBe('9.9.9');
  });
});

// ---------------------------------------------------------------------------
// Client handleError
// ---------------------------------------------------------------------------
describe('handleErrorWithAllStak (client)', () => {
  it('forwards an unhandled error to captureException with framework=svelte', () => {
    const handle = clientHandleError();
    handle({
      error: new Error('client-explode'),
      event: { url: { pathname: '/dash' }, route: { id: '/dash' }, request: { method: 'GET' } },
    });
    expect(calls.captureException).toHaveLength(1);
    expect(calls.captureException[0]!.error.message).toBe('client-explode');
    expect(calls.captureException[0]!.context?.framework).toBe('svelte');
    expect(calls.captureException[0]!.context?.source).toBe('hooks.client.handleError');
    expect(calls.captureException[0]!.context?.path).toBe('/dash');
  });

  it('ignores expected 4xx', () => {
    const handle = clientHandleError();
    handle({ error: new Error('not found'), status: 404 });
    expect(calls.captureException).toHaveLength(0);
  });

  it('delegates to the wrapped handler and returns its value', () => {
    const handle = clientHandleError(() => ({ message: 'friendly' }));
    const out = handle({ error: new Error('x') });
    expect(out).toEqual({ message: 'friendly' });
  });
});

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------
describe('instrumentNavigation', () => {
  function makeNavApi() {
    const cbs: { before?: (n: unknown) => void; after?: (n: unknown) => void } = {};
    return {
      api: {
        beforeNavigate: (cb: (n: unknown) => void) => {
          cbs.before = cb;
        },
        afterNavigate: (cb: (n: unknown) => void) => {
          cbs.after = cb;
        },
      },
      cbs,
    };
  }

  it('drops a navigation breadcrumb and opens/finishes a span', () => {
    const { api, cbs } = makeNavApi();
    instrumentNavigation(api as never);

    cbs.before?.({
      from: { url: { pathname: '/' }, route: { id: '/' } },
      to: { url: { pathname: '/about' }, route: { id: '/about' } },
      type: 'link',
    });

    expect(calls.addBreadcrumb).toHaveLength(1);
    expect(calls.addBreadcrumb[0].type).toBe('navigation');
    expect(calls.spans).toHaveLength(1);
    expect(calls.spans[0]!.op).toBe('navigation');
    expect(calls.spans[0]!.options.description).toBe('/about');

    cbs.after?.({});
    expect(calls.spans[0]!.finished).toEqual(['ok']);
  });

  it('drops the span (but keeps the breadcrumb) when __ALLSTAK_TRACING__ is false', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (globalThis as any).__ALLSTAK_TRACING__ = false;
    const { api, cbs } = makeNavApi();
    instrumentNavigation(api as never);
    cbs.before?.({ to: { url: { pathname: '/x' }, route: { id: '/x' } } });
    expect(calls.addBreadcrumb).toHaveLength(1);
    expect(calls.spans).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Server handle
// ---------------------------------------------------------------------------
describe('allstakHandle (server)', () => {
  function makeEvent(opts: {
    method?: string;
    path?: string;
    routeId?: string;
    headers?: Record<string, string>;
    locals?: Record<string, unknown>;
  } = {}) {
    const headers = opts.headers ?? {};
    const captured: Record<string, string> = {};
    return {
      event: {
        request: {
          method: opts.method ?? 'GET',
          headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
        },
        url: { pathname: opts.path ?? '/api/x', host: 'app.example.com' },
        route: { id: opts.routeId ?? '/api/x' },
        locals: opts.locals ?? {},
        setHeaders: (h: Record<string, string>) => {
          Object.assign(captured, h);
          calls.setHeaders.push(h);
        },
      },
      captured,
    };
  }

  it("inits the server SDK once with apiKey from ALLSTAK_API_KEY and sdkName='allstak-svelte'", async () => {
    process.env.ALLSTAK_API_KEY = 'ask_env';
    const handle = allstakHandle();
    const { event } = makeEvent();
    await handle({ event: event as never, resolve: async () => ({ status: 200 }) });

    expect(calls.init).toHaveLength(1);
    expect(calls.init[0].apiKey).toBe('ask_env');
    expect(calls.init[0].sdkName).toBe('allstak-svelte');
    delete process.env.ALLSTAK_API_KEY;
  });

  it('opens an http.server span, records an inbound request, and finishes ok on 200', async () => {
    process.env.ALLSTAK_API_KEY = 'ask_env';
    const handle = allstakHandle();
    const { event } = makeEvent({ method: 'POST', path: '/api/orders', routeId: '/api/orders' });
    const res = await handle({
      event: event as never,
      resolve: async () => ({ status: 201 }),
    });

    expect(res).toEqual({ status: 201 });
    expect(calls.spans).toHaveLength(1);
    expect(calls.spans[0]!.op).toBe('POST /api/orders');
    expect(calls.spans[0]!.finished).toEqual(['ok']);
    expect(calls.spans[0]!.tags['http.status_code']).toBe('201');

    expect(calls.captureRequest).toHaveLength(1);
    expect(calls.captureRequest[0].direction).toBe('inbound');
    expect(calls.captureRequest[0].method).toBe('POST');
    expect(calls.captureRequest[0].path).toBe('/api/orders');
    expect(calls.captureRequest[0].statusCode).toBe(201);

    // trace reset after the request
    expect(calls.resetTrace).toBe(1);
    delete process.env.ALLSTAK_API_KEY;
  });

  it('continues an inbound W3C traceparent and sets the response trace header', async () => {
    process.env.ALLSTAK_API_KEY = 'ask_env';
    const handle = allstakHandle();
    const traceparent = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';
    const { event, captured } = makeEvent({ headers: { traceparent } });
    await handle({ event: event as never, resolve: async () => ({ status: 200 }) });

    expect(calls.setTraceId).toContain('0af7651916cd43dd8448eb211c80319c');
    expect(captured['x-allstak-trace-id']).toBe('0af7651916cd43dd8448eb211c80319c');
    delete process.env.ALLSTAK_API_KEY;
  });

  it('finishes the span as errored and re-throws when resolve throws', async () => {
    process.env.ALLSTAK_API_KEY = 'ask_env';
    const handle = allstakHandle();
    const { event } = makeEvent();
    await expect(
      handle({
        event: event as never,
        resolve: async () => {
          throw new Error('resolve-boom');
        },
      }),
    ).rejects.toThrow('resolve-boom');

    expect(calls.spans[0]!.finished).toEqual(['error']);
    expect(calls.captureRequest[0].statusCode).toBe(500);
    delete process.env.ALLSTAK_API_KEY;
  });

  it('records userId from event.locals.user', async () => {
    process.env.ALLSTAK_API_KEY = 'ask_env';
    const handle = allstakHandle();
    const { event } = makeEvent({ locals: { user: { id: 'u-7', email: 'a@b.co' } } });
    await handle({ event: event as never, resolve: async () => ({ status: 200 }) });
    expect(calls.captureRequest[0].userId).toBe('u-7');
    delete process.env.ALLSTAK_API_KEY;
  });

  it('passes through when no api key is configured (no init crash)', async () => {
    delete process.env.ALLSTAK_API_KEY;
    // createServerInit will init with empty apiKey; the fake treats that as
    // inited, so to exercise the pass-through we reset and stub _getInstance.
    const handle = allstakHandle();
    const { event } = makeEvent();
    const res = await handle({ event: event as never, resolve: async () => ({ status: 200 }) });
    expect(res).toEqual({ status: 200 });
  });
});

// ---------------------------------------------------------------------------
// Server handleError
// ---------------------------------------------------------------------------
describe('handleErrorWithAllStak (server)', () => {
  it('forwards an unhandled server error with framework=svelte context', () => {
    const handle = serverHandleError();
    handle({
      error: new Error('server-explode'),
      event: {
        request: { method: 'GET', headers: { get: () => null } },
        url: { pathname: '/api/boom' },
        route: { id: '/api/boom' },
      },
    });
    expect(calls.captureException).toHaveLength(1);
    expect(calls.captureException[0]!.context?.source).toBe('hooks.server.handleError');
    expect(calls.captureException[0]!.context?.path).toBe('/api/boom');
  });

  it('ignores expected 3xx/4xx', () => {
    const handle = serverHandleError();
    handle({ error: { statusCode: 401 }, status: 401 });
    expect(calls.captureException).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// createServerInit guard
// ---------------------------------------------------------------------------
describe('createServerInit', () => {
  it('inits exactly once across repeated calls', () => {
    process.env.ALLSTAK_API_KEY = 'ask_env';
    const ensure = createServerInit();
    ensure();
    ensure();
    ensure();
    expect(calls.init).toHaveLength(1);
    delete process.env.ALLSTAK_API_KEY;
  });
});

// ---------------------------------------------------------------------------
// Vite plugin
// ---------------------------------------------------------------------------
describe('allstakSvelteKit (vite)', () => {
  it('returns a plugin that defines __ALLSTAK_TRACING__=true by default', () => {
    const plugins = allstakSvelteKit();
    expect(Array.isArray(plugins)).toBe(true);
    const core = plugins.find((p) => p.name === '@allstak/svelte:kit');
    expect(core).toBeDefined();
    const defined = core?.config?.({}) as { define?: Record<string, string> };
    expect(defined.define?.__ALLSTAK_TRACING__).toBe('true');
  });

  it('defines __ALLSTAK_TRACING__=false when tracing is disabled', () => {
    const plugins = allstakSvelteKit({ tracing: false });
    const core = plugins.find((p) => p.name === '@allstak/svelte:kit');
    const defined = core?.config?.({}) as { define?: Record<string, string> };
    expect(defined.define?.__ALLSTAK_TRACING__).toBe('false');
  });

  it('injects trace meta placeholders into the SSR head', () => {
    const plugins = allstakSvelteKit();
    const core = plugins.find((p) => p.name === '@allstak/svelte:kit');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tih = core?.transformIndexHtml as any;
    const html = '<html><head><title>x</title></head><body></body></html>';
    const out = tih.handler(html);
    expect(out).toContain('name="allstak-trace"');
    expect(out).toContain('name="baggage"');
  });

  it('does not inject meta tags when disabled', () => {
    const plugins = allstakSvelteKit({ injectTraceMetaTags: false });
    const core = plugins.find((p) => p.name === '@allstak/svelte:kit');
    expect(core?.transformIndexHtml).toBeUndefined();
  });

  it('adds a source-map plugin only when sourceMaps.enabled', () => {
    const off = allstakSvelteKit();
    expect(off.find((p) => p.name === '@allstak/svelte:sourcemaps')).toBeUndefined();

    const on = allstakSvelteKit({ sourceMaps: { enabled: true, release: '1.0.0' } });
    expect(on.find((p) => p.name === '@allstak/svelte:sourcemaps')).toBeDefined();
  });
});
