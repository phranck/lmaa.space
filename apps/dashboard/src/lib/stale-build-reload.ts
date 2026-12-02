/**
 * Recovery for a tab that outlived a deployment.
 *
 * Every build gives its chunks new hashed names, and a deployment removes the
 * previous ones. A tab loaded before the deployment still asks for the old
 * names the first time it opens a lazy route, gets a 404, and cannot render the
 * page. Reloading fetches the current `index.html`, which names the current
 * chunks.
 */

/** Name of the window event Vite dispatches when a dynamic import or one of its preloads fails. */
export const VITE_PRELOAD_ERROR_EVENT = "vite:preloadError";

/** `sessionStorage` key holding the time, in epoch milliseconds, of the last reload this module started. */
export const STALE_BUILD_RELOAD_KEY = "lmaa:stale-build-reload-at";

/**
 * Time after one automatic reload during which a second failure is left to
 * the error boundary. A chunk that is still missing after a reload is not a
 * stale tab, and reloading again would loop.
 */
export const STALE_BUILD_RELOAD_COOLDOWN_MS = 10_000;

/** The parts of `window` this module uses, so a test can pass its own. */
export interface StaleBuildReloadHost {
  /** Registers the listener for {@link VITE_PRELOAD_ERROR_EVENT}. */
  addEventListener(type: string, listener: () => void): void;
  /** Per-tab storage that survives the reload and remembers when it happened. */
  sessionStorage: Pick<Storage, "getItem" | "setItem">;
  /** Location whose `reload` loads the current build. */
  location: Pick<Location, "reload">;
}

/**
 * Reloads the page after a failed chunk load, at most once per cooldown.
 *
 * @param host - Window or test double that receives the reload.
 * @param now - Current time in epoch milliseconds.
 * @returns `true` when a reload was started, `false` when the failure is left to the error boundary.
 */
export function reloadForStaleBuild(host: StaleBuildReloadHost, now: number): boolean {
  const lastReloadAt = Number(host.sessionStorage.getItem(STALE_BUILD_RELOAD_KEY));
  if (Number.isFinite(lastReloadAt) && now - lastReloadAt < STALE_BUILD_RELOAD_COOLDOWN_MS) {
    return false;
  }
  host.sessionStorage.setItem(STALE_BUILD_RELOAD_KEY, String(now));
  host.location.reload();
  return true;
}

/**
 * Starts listening for failed chunk loads and answers each with {@link reloadForStaleBuild}.
 *
 * @param host - Window or test double to listen on.
 * @param clock - Source of the current time in epoch milliseconds.
 */
export function installStaleBuildReload(
  host: StaleBuildReloadHost = window,
  clock: () => number = Date.now,
): void {
  host.addEventListener(VITE_PRELOAD_ERROR_EVENT, () => {
    reloadForStaleBuild(host, clock());
  });
}
