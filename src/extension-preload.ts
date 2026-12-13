// Runs in Chrome extensions (their service worker, popup and other pages)
// before the extension's own scripts, and before the preload script of
// electron-chrome-extensions. It supplies chrome.* APIs that neither
// Electron nor that library has: an extension that uses a missing one while
// it starts crashes there, and its popup stays empty (Phantom did, on
// chrome.identity.getRedirectURL). It also makes `browser` the same as
// `chrome`, so extensions see the added APIs under both names.
//
// The main process side is in extensions.ts.
import { contextBridge, ipcRenderer } from 'electron';

type Answer = { url?: string; error?: string };

// Runs in the extension's own world, so it can't use anything outside it.
function provideIdentity(launch: (id: string, details: unknown) => unknown) {
  const chrome = (globalThis as unknown as { chrome?: Record<string, unknown> })
    .chrome;
  const runtime = chrome?.runtime as
    | {
        id?: string;
        getManifest?: () => {
          permissions?: string[];
          optional_permissions?: string[];
        };
      }
    | undefined;
  const id = runtime?.id;
  const manifest = runtime?.getManifest?.();
  if (!chrome || !id || chrome.identity) return;
  // Like Chrome: only for extensions that ask for it.
  if (
    !manifest?.permissions?.includes('identity') &&
    !manifest?.optional_permissions?.includes('identity')
  ) {
    return;
  }

  type Callback = (value?: unknown) => void;
  /** Chrome's functions answer a callback when there is one, else a promise. */
  const answer = (work: Promise<unknown>, callback: unknown) => {
    if (typeof callback !== 'function') return work;
    work.then(
      (value) => (callback as Callback)(value),
      () => (callback as Callback)(),
    );
    return undefined;
  };
  const noAccount = () =>
    Promise.reject(new Error('The user is not signed in.'));

  const identity = {
    getRedirectURL: (path = '') =>
      `https://${id}.chromiumapp.org/${String(path).replace(/^\//, '')}`,
    launchWebAuthFlow: (details: unknown, callback?: unknown) =>
      answer(
        Promise.resolve(launch(id, details)).then((result) => {
          const { url, error } = (result ?? {}) as Answer;
          if (!url) throw new Error(error ?? 'Authorization failed.');
          return url;
        }),
        callback,
      ),
    // There is no Google account in Terra itself to hand out tokens for.
    getAuthToken: (details?: unknown, callback?: unknown) =>
      answer(noAccount(), callback ?? details),
    getProfileUserInfo: (details?: unknown, callback?: unknown) =>
      answer(Promise.resolve({ email: '', id: '' }), callback ?? details),
    removeCachedAuthToken: (_details?: unknown, callback?: unknown) =>
      answer(Promise.resolve(), callback),
    clearAllCachedAuthTokens: (callback?: unknown) =>
      answer(Promise.resolve(), callback),
    // Never happens here, but extensions may listen for it.
    onSignInChanged: {
      addListener: () => {},
      removeListener: () => {},
      hasListener: () => false,
    },
  };
  Object.defineProperty(chrome, 'identity', {
    value: identity,
    enumerable: true,
    configurable: true,
  });
}

/**
 * Chromium has its own `browser` object next to `chrome`. The library only
 * completes `chrome`, so an extension that uses `browser` (everything built
 * with webextension-polyfill, which picks it when it's there) would miss
 * windows, contextMenus, cookies and most of tabs. One object for both
 * names. Manifest V2 extensions lose `browser` instead: their `chrome`
 * answers with callbacks, and the polyfill then wraps that as it used to.
 */
function unifyBrowser() {
  const world = globalThis as unknown as {
    browser?: unknown;
    chrome?: {
      runtime?: { getManifest?: () => { manifest_version?: number } };
    };
  };
  if (!world.chrome || !world.browser) return;
  if (world.chrome.runtime?.getManifest?.().manifest_version === 3) {
    world.browser = world.chrome;
  } else {
    delete world.browser;
  }
}

if (
  process.type === 'service-worker' ||
  location.protocol === 'chrome-extension:'
) {
  try {
    contextBridge.executeInMainWorld({ func: unifyBrowser });
    contextBridge.executeInMainWorld({
      func: provideIdentity,
      args: [
        (id: string, details: unknown) =>
          ipcRenderer.invoke(
            'crx-msg',
            id,
            'identity.launchWebAuthFlow',
            details,
          ),
      ],
    });
  } catch (error) {
    console.error('Could not complete the extension APIs:', error);
  }
}
