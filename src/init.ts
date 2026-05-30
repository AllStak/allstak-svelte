import { AllStak } from '@allstak/js';
import type { AllStakConfig } from '@allstak/js';
import { SDK_NAME, SDK_VERSION, SDK_PLATFORM } from './version';

/**
 * The core client instance returned by `AllStak.init`. `@allstak/js` does not
 * export the `AllStakClient` class by name, so we derive the type from the
 * value. This keeps the emitted declaration referential (no inlining of the
 * core class's private members, which would trip TS4094).
 */
export type AllStakClientInstance = ReturnType<typeof AllStak.init>;

/**
 * Initialize the AllStak SDK for a Svelte / SvelteKit application.
 *
 * This is a thin shim over `AllStak.init` from `@allstak/js` that stamps the
 * wrapper identity (`sdkName`, `sdkVersion`, `platform`) via both the init
 * config and a follow-up `setIdentity` call so the backend can tell Svelte
 * traffic apart from plain JS traffic — and so a host that re-inits keeps the
 * identity. Everything else — buffering, sampling, session health, offline
 * queue, PII scrubbing — is delegated to the underlying core client.
 *
 * Shared by both `hooks/client` and `hooks/server`; the caller is free to
 * override `sdkName`/`sdkVersion`/`platform` if they really need to.
 */
export function init(config: AllStakConfig): AllStakClientInstance {
  const sdkName = config.sdkName ?? SDK_NAME;
  const sdkVersion = config.sdkVersion ?? SDK_VERSION;
  const platform = config.platform ?? SDK_PLATFORM;

  const client = AllStak.init({
    ...config,
    sdkName,
    sdkVersion,
    platform,
  });

  // Stamp identity explicitly too: if a host calls init() more than once or
  // mixes in another SDK, this keeps the Svelte identity authoritative.
  try {
    AllStak.setIdentity({ sdkName, sdkVersion, platform, dist: config.dist });
  } catch {
    // setIdentity throws only if init somehow failed; never block boot.
  }

  return client;
}
