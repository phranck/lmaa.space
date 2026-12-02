import { describe, expect, it, vi } from "vitest";

import {
  STALE_BUILD_RELOAD_COOLDOWN_MS,
  STALE_BUILD_RELOAD_KEY,
  VITE_PRELOAD_ERROR_EVENT,
  installStaleBuildReload,
} from "./stale-build-reload";

/** Epoch milliseconds the first simulated failure happens at. */
const FIRST_FAILURE_AT = 1_000_000;

/**
 * Builds a window double that records listeners, storage and reloads.
 *
 * @returns The double and a function that dispatches the Vite preload error.
 */
function createHost() {
  const listeners = new Map<string, () => void>();
  const storage = new Map<string, string>();
  const host = {
    addEventListener: vi.fn((type: string, listener: () => void) => {
      listeners.set(type, listener);
    }),
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
    },
    location: { reload: vi.fn() },
  };
  const failChunkLoad = () => listeners.get(VITE_PRELOAD_ERROR_EVENT)?.();
  return { host, storage, failChunkLoad };
}

describe("stale build reload", () => {
  it("reloads the page when a chunk of an earlier build fails to load", () => {
    const { host, storage, failChunkLoad } = createHost();
    installStaleBuildReload(host, () => FIRST_FAILURE_AT);

    failChunkLoad();

    expect(host.location.reload).toHaveBeenCalledOnce();
    expect(storage.get(STALE_BUILD_RELOAD_KEY)).toBe(String(FIRST_FAILURE_AT));
  });

  it("leaves a failure right after its own reload to the error boundary", () => {
    const { host, failChunkLoad } = createHost();
    let now = FIRST_FAILURE_AT;
    installStaleBuildReload(host, () => now);

    failChunkLoad();
    now += STALE_BUILD_RELOAD_COOLDOWN_MS - 1;
    failChunkLoad();

    expect(host.location.reload).toHaveBeenCalledOnce();
  });

  it("reloads again once the cooldown has passed", () => {
    const { host, failChunkLoad } = createHost();
    let now = FIRST_FAILURE_AT;
    installStaleBuildReload(host, () => now);

    failChunkLoad();
    now += STALE_BUILD_RELOAD_COOLDOWN_MS;
    failChunkLoad();

    expect(host.location.reload).toHaveBeenCalledTimes(2);
  });
});
