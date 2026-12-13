// Chrome extensions, installed from the Chrome Web Store ("Add to Chrome"
// works on chromewebstore.google.com). They live in the user data folder
// (Extensions/) and run in the normal session only, never in private tabs.
//
// electron-chrome-web-store handles installing, loading and updating them
// (the only network use: downloading an extension the user added, and
// checking Google for updates to those extensions). electron-chrome-extensions
// gives them the chrome.* APIs a browser has (tabs, action buttons and
// popups, context menus...), which Electron doesn't provide by itself.
import {
  nativeImage,
  session,
  webContents,
  type BaseWindow,
  type Session,
  type WebContents,
} from 'electron';
import { ElectronChromeExtensions } from 'electron-chrome-extensions';
import {
  installChromeWebStore,
  uninstallExtension,
} from 'electron-chrome-web-store';
import fs from 'node:fs';
import path from 'node:path';
import { isText, readJson, saveSoon } from './library';
import type { ExtensionInfo } from './shared';

export interface ExtensionHooks {
  /** chrome.tabs.create: opens a tab and returns its page and window. */
  createTab: (
    url: string | undefined,
    active: boolean,
  ) => [WebContents, BaseWindow] | null;
  /** chrome.tabs.update({ active: true }) */
  selectTab: (contents: WebContents) => void;
  /** chrome.tabs.remove */
  removeTab: (contents: WebContents) => void;
  /** "Add to Chrome" was clicked: ask before installing. */
  confirmInstall: (
    name: string,
    permissions: string[],
    from: WebContents,
  ) => Promise<boolean>;
  /** An extension was added or removed. */
  changed: () => void;
}

let extensions: ElectronChromeExtensions | null = null;
let ses: Session | null = null;
let hooks: ExtensionHooks | null = null;

/** An extension that is switched off: installed, but not loaded. */
interface OffExtension {
  id: string;
  name: string;
  version: string;
  /** Where to load it from when it is switched on again. */
  path: string;
  icon: string;
  unpacked: boolean;
}

/** What is kept about extensions between runs (extensions.json). */
const saved: { off: OffExtension[]; unpacked: string[] } = {
  off: [],
  unpacked: [],
};

function loadSaved() {
  const data = readJson('extensions.json') as Partial<typeof saved> | null;
  saved.off = Array.isArray(data?.off)
    ? data.off.filter(
        (e): e is OffExtension =>
          !!e &&
          isText(e.id, 64) &&
          isText(e.name, 512) &&
          isText(e.version, 64) &&
          isText(e.path, 1024) &&
          isText(e.icon, 200_000) &&
          typeof e.unpacked === 'boolean',
      )
    : [];
  saved.unpacked = Array.isArray(data?.unpacked)
    ? data.unpacked.filter((p): p is string => isText(p, 1024))
    : [];
}

const persist = () => saveSoon('extensions.json', () => saved);

const isOff = (id: string) => saved.off.some((e) => e.id === id);
/** Set while Terra itself loads an extension that was switched on. */
let enabling = false;
/**
 * Set while Terra itself tells the library about tabs. The library then
 * calls selectTab back on its own (it takes every newly added page for the
 * active tab), and following that would switch to and load tabs nobody
 * opened: every restored tab at start, every tab put to sleep. Only an
 * extension's own request (chrome.tabs.update / create) may switch tabs.
 */
let fromTerra = false;

export async function initExtensions(extensionHooks: ExtensionHooks) {
  hooks = extensionHooks;
  loadSaved();
  ses = session.defaultSession;
  ElectronChromeExtensions.handleCRXProtocol(ses);
  // Before the library, whose own preload script freezes `chrome`.
  for (const type of ['frame', 'service-worker'] as const) {
    ses.registerPreloadScript({
      id: `terra-extension-${type}`,
      type,
      filePath: path.join(__dirname, 'extension-preload.cjs'),
    });
  }
  extensions = new ElectronChromeExtensions({
    session: ses,
    createTab: async (details) => {
      const created = extensionHooks.createTab(
        details.url,
        details.active !== false,
      );
      if (!created) throw new Error('Could not open a tab');
      return created;
    },
    selectTab: (contents) => {
      if (!fromTerra) extensionHooks.selectTab(contents);
    },
    removeTab: (contents) => extensionHooks.removeTab(contents),
  });
  const changed = () => {
    rebuildCommandKeys();
    extensionHooks.changed();
  };
  ses.extensions.on('extension-loaded', (_event, extension) => {
    // A switched-off extension that an update loaded again goes off again.
    if (!enabling && isOff(extension.id)) {
      ses?.extensions.removeExtension(extension.id);
      return;
    }
    changed();
  });
  ses.extensions.on('extension-unloaded', changed);
  provideCommands();
  provideIdentity();
  await installChromeWebStore({
    session: ses,
    beforeInstall: async ({ localizedName, manifest, frame }) => {
      const from = frame && !frame.isDestroyed() ? webContentsOf(frame) : null;
      const permissions = [
        ...((manifest.permissions as string[] | undefined) ?? []),
        ...((manifest.host_permissions as string[] | undefined) ?? []),
      ];
      const ok =
        !!from &&
        (await extensionHooks.confirmInstall(localizedName, permissions, from));
      return { action: ok ? 'allow' : 'deny' };
    },
  });
  // Extensions loaded from folders, then the ones switched off.
  for (const dir of saved.unpacked) {
    try {
      await loadFrom(dir);
    } catch (error) {
      console.error(`Could not load the extension in ${dir}:`, error);
    }
  }
  for (const ext of ses.extensions.getAllExtensions()) {
    if (isOff(ext.id)) ses.extensions.removeExtension(ext.id);
  }
  rebuildCommandKeys();
  extensionHooks.changed();
}

/** Loads an extension and starts its service worker, like a normal start. */
async function loadFrom(dir: string) {
  if (!ses) throw new Error('Extensions are not ready');
  const extension = await ses.extensions.loadExtension(dir);
  const manifest = extension.manifest as {
    manifest_version?: number;
    background?: { service_worker?: string };
  };
  if (manifest.manifest_version === 3 && manifest.background?.service_worker) {
    await ses.serviceWorkers
      .startWorkerForScope(`chrome-extension://${extension.id}`)
      .catch(() => {});
  }
  return extension;
}

const webContentsOf = (frame: Electron.WebFrameMain) =>
  webContents.fromFrame(frame) ?? null;

/**
 * A tab's page: extensions see it in chrome.tabs. `shown` is the page on
 * screen, which stays the active tab for extensions.
 */
export function addExtensionTab(
  contents: WebContents,
  window: BaseWindow,
  shown: WebContents | null,
) {
  if (!extensions || contents.session !== ses) return;
  fromTerra = true;
  try {
    extensions.addTab(contents, window);
    if (shown && shown !== contents && shown.session === ses) {
      extensions.selectTab(shown);
    }
  } finally {
    fromTerra = false;
  }
}

/** The tab on screen changed. */
export function selectExtensionTab(contents: WebContents) {
  if (!extensions || contents.session !== ses) return;
  fromTerra = true;
  try {
    extensions.selectTab(contents);
  } finally {
    fromTerra = false;
  }
}

/** Extension items for a page's right-click menu. */
export function extensionMenuItems(
  contents: WebContents,
  params: Electron.ContextMenuParams,
) {
  if (!extensions || contents.session !== ses) return [];
  return extensions.getContextMenuItems(contents, params);
}

// ---------------------------------------------------------------- shortcuts

interface Command {
  name: string;
  description: string;
  /** As the extension wrote it, for chrome.commands.getAll. */
  shortcut: string;
  /** In Terra's key format (Ctrl+Alt+Shift+Key), '' when it has none. */
  combo: string;
}

const KEY_NAMES: Record<string, string> = {
  Comma: ',',
  Period: '.',
  Space: 'Space',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Home: 'Home',
  End: 'End',
  Insert: 'Insert',
  Delete: 'Delete',
  Tab: 'Tab',
};

/** "Ctrl+Shift+Y" (an extension's suggested key) as Terra writes keys. */
function comboOf(shortcut: string): string {
  const parts = shortcut.split('+').map((p) => p.trim());
  const key = parts.pop() ?? '';
  const has = (name: string) => parts.includes(name);
  const known =
    /^[A-Z0-9]$/i.test(key) ||
    /^F([1-9]|1[0-2])$/.test(key) ||
    key in KEY_NAMES;
  if (!known) return '';
  return [
    (has('Ctrl') || has('Command')) && 'Ctrl',
    has('Alt') && 'Alt',
    has('Shift') && 'Shift',
    KEY_NAMES[key] ?? key.toUpperCase(),
  ]
    .filter(Boolean)
    .join('+');
}

function commandsOf(manifest: Record<string, unknown>): Command[] {
  const raw = manifest.commands;
  if (!raw || typeof raw !== 'object') return [];
  return Object.entries(raw as Record<string, unknown>).flatMap(
    ([name, details]) => {
      const d = (details ?? {}) as {
        description?: unknown;
        suggested_key?: { default?: unknown; windows?: unknown };
      };
      const key = d.suggested_key;
      const raw = key?.windows ?? key?.default;
      const shortcut = typeof raw === 'string' ? raw : '';
      return [
        {
          name,
          description: typeof d.description === 'string' ? d.description : '',
          shortcut,
          combo: shortcut ? comboOf(shortcut) : '',
        },
      ];
    },
  );
}

/** The parts of electron-chrome-extensions that Terra reaches into. */
interface Internals {
  router: {
    sendEvent: (id: string, event: string, ...args: unknown[]) => void;
    handle: (
      name: string,
      callback: (
        event: { extension: Electron.Extension },
        ...args: unknown[]
      ) => unknown,
      options?: { permission?: string },
    ) => void;
    getHandler: (name: string) => {
      callback: (event: unknown, ...args: unknown[]) => unknown;
    };
  };
  store: {
    tabDetailsCache: Map<number, unknown>;
    getActiveTabOfCurrentWindow: () => WebContents | undefined;
  };
}
const internals = () =>
  (extensions as unknown as { ctx?: Internals } | null)?.ctx ?? null;

/** chrome.commands.getAll: the library leaves the keys empty. */
function provideCommands() {
  internals()?.router.handle('commands.getAll', ({ extension }) =>
    commandsOf(extension.manifest as Record<string, unknown>).map((c) => ({
      name: c.name,
      description: c.description,
      shortcut: c.shortcut,
    })),
  );
}

/**
 * chrome.identity.launchWebAuthFlow (the rest of chrome.identity is in
 * extension-preload.ts): an extension's "Sign in with ...". The sign-in page
 * opens in a normal tab, so its address is in plain sight, and closes when
 * the site sends the answer to the extension's own redirect address.
 */
function provideIdentity() {
  internals()?.router.handle(
    'identity.launchWebAuthFlow',
    ({ extension }, details) => webAuthFlow(extension.id, details),
    { permission: 'identity' },
  );
}

function webAuthFlow(
  id: string,
  details: unknown,
): Promise<{ url?: string; error?: string }> {
  const { url, interactive } = (details ?? {}) as {
    url?: unknown;
    interactive?: unknown;
  };
  if (!isText(url, 16_384) || !/^https?:\/\//i.test(url)) {
    return Promise.resolve({
      error: 'Authorization page could not be loaded.',
    });
  }
  if (interactive !== true) {
    return Promise.resolve({ error: 'User interaction required.' });
  }
  const contents = hooks?.createTab(url, true)?.[0];
  if (!contents) {
    return Promise.resolve({
      error: 'Authorization page could not be loaded.',
    });
  }
  return new Promise((resolve) => {
    const prefix = `https://${id}.chromiumapp.org/`;
    const check = (event: {
      url: string;
      isMainFrame: boolean;
      preventDefault: () => void;
    }) => {
      if (!event.isMainFrame || !event.url.startsWith(prefix)) return;
      event.preventDefault();
      resolve({ url: event.url });
      setImmediate(() => {
        if (!contents.isDestroyed()) hooks?.removeTab(contents);
      });
    };
    contents.on('will-redirect', check);
    contents.on('will-navigate', check);
    // The tab was closed instead.
    contents.once('destroyed', () =>
      resolve({ error: 'The user did not approve access.' }),
    );
  });
}

/** Which key runs which command of which extension. */
let commandKeys = new Map<string, { id: string; name: string }>();

function rebuildCommandKeys() {
  const keys = new Map<string, { id: string; name: string }>();
  for (const ext of ses?.extensions.getAllExtensions() ?? []) {
    for (const c of commandsOf(ext.manifest as Record<string, unknown>)) {
      if (c.combo && !keys.has(c.combo))
        keys.set(c.combo, { id: ext.id, name: c.name });
    }
  }
  commandKeys = keys;
}

/** The extension command a key press belongs to, if any. */
export const extensionCommandFor = (combo: string) =>
  commandKeys.get(combo) ?? null;

/** Runs an extension's command: its onCommand event, or its button. */
export function runExtensionCommand(id: string, name: string) {
  const inner = internals();
  const ext = ses?.extensions.getExtension(id);
  if (!inner || !ext) return;
  if (/^_execute_(action|browser_action|page_action)$/.test(name)) {
    try {
      void inner.router
        .getHandler('browserAction.openPopup')
        .callback({ type: 'frame', sender: null, extension: ext }, {});
    } catch {
      // The extension has no button.
    }
    return;
  }
  const tab = inner.store.getActiveTabOfCurrentWindow();
  const details = tab ? inner.store.tabDetailsCache.get(tab.id) : undefined;
  inner.router.sendEvent(id, 'commands.onCommand', name, details);
}

// ---------------------------------------------------------------- list

/** The installed extensions, for Settings. */
export function listExtensions(): ExtensionInfo[] {
  if (!ses) return [];
  const on: ExtensionInfo[] = ses.extensions.getAllExtensions().map((ext) => ({
    id: ext.id,
    name: ext.name,
    version: ext.version,
    icon: iconOf(ext),
    enabled: true,
    options: optionsPage(ext) !== '',
    unpacked: saved.unpacked.some((p) => samePath(p, ext.path)),
    commands: commandsOf(ext.manifest as Record<string, unknown>).map((c) => ({
      name: c.name,
      description: c.description,
      key: c.shortcut,
    })),
  }));
  const off: ExtensionInfo[] = saved.off.map((e) => ({
    id: e.id,
    name: e.name,
    version: e.version,
    icon: e.icon,
    enabled: false,
    options: false,
    unpacked: e.unpacked,
    commands: [],
  }));
  return [...on, ...off].sort((a, b) => a.name.localeCompare(b.name));
}

const samePath = (a: string, b: string) =>
  path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** The page of an extension's options, relative to the extension, or ''. */
function optionsPage(ext: Electron.Extension) {
  const m = ext.manifest as {
    options_ui?: { page?: unknown };
    options_page?: unknown;
  };
  const page = m.options_ui?.page ?? m.options_page;
  return typeof page === 'string' ? page.replace(/^\/+/, '') : '';
}

/** Opens an extension's options page in a tab. */
export function openExtensionOptions(id: string) {
  const ext = ses?.extensions.getExtension(id);
  const page = ext && optionsPage(ext);
  if (ext && page)
    hooks?.createTab(`chrome-extension://${ext.id}/${page}`, true);
}

/** Switches an extension off (unload, keep installed) or on again. */
export async function setExtensionEnabled(id: string, enabled: boolean) {
  if (!ses) return;
  if (!enabled) {
    const ext = ses.extensions.getExtension(id);
    if (!ext || isOff(id)) return;
    saved.off.push({
      id,
      name: ext.name,
      version: ext.version,
      path: ext.path,
      icon: iconOf(ext),
      unpacked: saved.unpacked.some((p) => samePath(p, ext.path)),
    });
    persist();
    ses.extensions.removeExtension(id);
    hooks?.changed();
    return;
  }
  const off = saved.off.find((e) => e.id === id);
  if (!off) return;
  saved.off = saved.off.filter((e) => e.id !== id);
  persist();
  enabling = true;
  try {
    await loadFrom(newestFolder(off));
  } catch (error) {
    console.error(`Could not switch ${off.name} on:`, error);
    saved.off.push(off);
    persist();
  } finally {
    enabling = false;
    hooks?.changed();
  }
}

/** Where an off extension loads from; web store updates change the folder. */
function newestFolder(off: OffExtension) {
  if (fs.existsSync(path.join(off.path, 'manifest.json'))) return off.path;
  const dir = path.dirname(off.path);
  try {
    const latest = fs
      .readdirSync(dir)
      .filter((name) => fs.existsSync(path.join(dir, name, 'manifest.json')))
      .sort()
      .pop();
    if (latest) return path.join(dir, latest);
  } catch {
    // Gone: loading fails and it stays off.
  }
  return off.path;
}

/** "Load unpacked": loads an extension from a folder and keeps it. */
export async function loadUnpackedExtension(dir: string) {
  if (!fs.existsSync(path.join(dir, 'manifest.json'))) {
    throw new Error('That folder has no manifest.json');
  }
  const ext = await loadFrom(dir);
  if (!saved.unpacked.some((p) => samePath(p, dir))) saved.unpacked.push(dir);
  persist();
  return ext.name;
}

function iconOf(ext: Electron.Extension) {
  const icons = (ext.manifest as { icons?: Record<string, string> }).icons;
  if (!icons) return '';
  // The smallest icon at least 32px, else the largest there is.
  const sizes = Object.keys(icons)
    .map(Number)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const size = sizes.find((n) => n >= 32) ?? sizes[sizes.length - 1];
  if (!size) return '';
  const file = path.join(ext.path, icons[String(size)]);
  if (!path.resolve(file).startsWith(path.resolve(ext.path))) return '';
  const image = nativeImage.createFromPath(file);
  return image.isEmpty() ? '' : image.resize({ width: 32 }).toDataURL();
}

export async function removeExtension(id: string) {
  if (!ses) return;
  const off = saved.off.find((e) => e.id === id);
  const ext = ses.extensions.getExtension(id);
  const folder = off?.path ?? ext?.path ?? '';
  const unpacked =
    off?.unpacked ?? saved.unpacked.some((p) => samePath(p, folder));
  if (unpacked) {
    // Only forget it: the folder is the user's own.
    saved.unpacked = saved.unpacked.filter((p) => !samePath(p, folder));
    saved.off = saved.off.filter((e) => e.id !== id);
    persist();
    if (ext) ses.extensions.removeExtension(id);
    hooks?.changed();
    return;
  }
  saved.off = saved.off.filter((e) => e.id !== id);
  persist();
  await uninstallExtension(id, { session: ses });
  hooks?.changed();
}
