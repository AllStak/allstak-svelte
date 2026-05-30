import { AllStak } from '@allstak/js';

/**
 * Report a component-tree error to AllStak with consistent Svelte context.
 * Used by the navigation/error-boundary helpers and safe to call directly
 * from any `try/catch` in a component.
 *
 *   import { captureComponentError } from '@allstak/svelte';
 *   try { risky(); } catch (e) { captureComponentError(e, { source: 'MyWidget' }); throw e; }
 */
export function captureComponentError(
  error: unknown,
  context?: Record<string, unknown>,
): void {
  try {
    AllStak.captureException(error instanceof Error ? error : new Error(String(error)), {
      framework: 'svelte',
      source: 'component',
      ...context,
    });
  } catch {
    // Never let our handler break the host's error path.
  }
}

/**
 * Build the `onerror` handler for a Svelte 5 `<svelte:boundary>`. The boundary
 * element is runtime-only (Svelte 5.3+), so we don't ship a `.svelte`
 * component — instead we hand you the handler to wire up inline, which keeps
 * this package free of a Svelte compiler dependency:
 *
 *   <script>
 *     import { createErrorBoundaryHandler } from '@allstak/svelte';
 *     const onerror = createErrorBoundaryHandler({ source: 'Dashboard' });
 *   </script>
 *
 *   <svelte:boundary {onerror}>
 *     <RiskyWidget />
 *     {#snippet failed(error, reset)}
 *       <button onclick={reset}>Try again</button>
 *     {/snippet}
 *   </svelte:boundary>
 *
 * The handler reports and then returns (Svelte's boundary swallows the error
 * once the `failed` snippet renders); it never re-throws, matching the
 * `<svelte:boundary>` contract.
 */
export function createErrorBoundaryHandler(
  context?: Record<string, unknown>,
): (error: unknown, reset?: () => void) => void {
  return (error: unknown) => {
    captureComponentError(error, { source: 'svelte:boundary', ...context });
  };
}
