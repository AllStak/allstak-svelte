import { AllStak } from '@allstak/js';
import type { Span } from '@allstak/js';

/**
 * Minimal view of SvelteKit's `beforeNavigate` / `afterNavigate` argument.
 * Declared loosely so we never hard-depend on a specific `@sveltejs/kit`
 * version's `Navigation` type, which has shifted between SvelteKit 1 and 2.
 */
export interface NavigationLike {
  from?: { url?: { pathname?: string; href?: string }; route?: { id?: string | null } } | null;
  to?: { url?: { pathname?: string; href?: string }; route?: { id?: string | null } } | null;
  type?: string;
}

/** Loose shape of the `{ beforeNavigate, afterNavigate }` `$app/navigation` module. */
export interface NavigationApi {
  beforeNavigate: (cb: (nav: NavigationLike) => void) => void;
  afterNavigate: (cb: (nav: NavigationLike) => void) => void;
}

function pathOf(target?: NavigationLike['to']): string {
  return String(target?.url?.pathname ?? target?.url?.href ?? '');
}

/**
 * Wire SvelteKit client navigation into AllStak: every navigation drops a
 * `navigation` breadcrumb and opens a `navigation` span finished when the next
 * page settles. Call from a top-level `+layout.svelte` (or `+layout.ts` `load`
 * via the helper in `hooks/client`):
 *
 *   import { beforeNavigate, afterNavigate } from '$app/navigation';
 *   import { instrumentNavigation } from '@allstak/svelte';
 *   instrumentNavigation({ beforeNavigate, afterNavigate });
 *
 * Guarded by the tree-shakeable `__ALLSTAK_TRACING__` flag: a bundler that
 * defines it to `false` can drop navigation spans while keeping breadcrumbs.
 */
export function instrumentNavigation(api: NavigationApi): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tracingFlag = (globalThis as any).__ALLSTAK_TRACING__;
  const tracingEnabled = tracingFlag !== false;

  let activeNavSpan: Span | null = null;

  api.beforeNavigate((nav) => {
    const fromPath = pathOf(nav.from);
    const toPath = pathOf(nav.to);
    try {
      AllStak.addBreadcrumb({
        type: 'navigation',
        message: fromPath ? `${fromPath} → ${toPath}` : `→ ${toPath}`,
        level: 'info',
        data: {
          from: fromPath,
          to: toPath,
          routeId: String(nav.to?.route?.id ?? ''),
          navigationType: String(nav.type ?? ''),
        },
      });
      if (tracingEnabled) {
        activeNavSpan = AllStak.startSpan('navigation', {
          description: toPath,
          attributes: {
            'allstak.origin': 'auto.navigation.svelte',
            'route.id': String(nav.to?.route?.id ?? ''),
            'route.path': toPath,
            'navigation.type': String(nav.type ?? ''),
          },
        });
      }
    } catch {
      // never block navigation on observability errors
    }
  });

  api.afterNavigate(() => {
    try {
      activeNavSpan?.finish('ok');
    } catch {
      // ignore — span may already be finished
    } finally {
      activeNavSpan = null;
    }
  });
}
