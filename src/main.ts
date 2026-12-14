import {
  app,
  BrowserWindow,
  Menu,
  clipboard,
  components,
  desktopCapturer,
  dialog,
  webContents as allWebContents,
  WebContentsView,
  ipcMain,
  nativeTheme,
  screen,
  session,
  shell,
  systemPreferences,
  type Input,
  type NativeImage,
  type Session,
  type WebContents,
} from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { attachAdblock, initAdblock } from './adblock';
import {
  exportBookmarksHtml,
  getBookmarks,
  importBookmarksHtml,
  initBookmarks,
  isBookmarked,
  removeBookmark,
  createFolder,
  deleteFolder,
  getFolders,
  moveBookmark,
  renameBookmark,
  renameFolder,
  setBookmarkFavicon,
  toggleBookmark,
} from './bookmarks';
import { showEditMenu, showPageMenu } from './context-menu';
import { importFrom, importSources } from './importer';
import {
  canStorePasswords,
  deleteLogin,
  exportPasswordsCsv,
  generatePassword,
  importPasswordsCsv,
  initPasswords,
  isSaved,
  listLogins,
  loginsFor,
  revealPassword,
  saveLogin,
  updateLogin,
} from './passwords';
import { confirmIdentity } from './windows-auth';
import { forgetPrivateDevices, setUpBluetooth, setUpDevices } from './devices';
import {
  addExtensionTab,
  extensionCommandFor,
  extensionMenuItems,
  initExtensions,
  listExtensions,
  loadUnpackedExtension,
  openExtensionOptions,
  removeExtension,
  runExtensionCommand,
  selectExtensionTab,
  setExtensionEnabled,
} from './extensions';
import {
  MAX_SAVED_ENTRIES,
  loadSession,
  saveSession,
  type SavedClosedTab,
  type SavedHistory,
} from './session-store';
import { loadSpaces, saveSpaces, type Space } from './spaces-store';
import {
  adsAllowed,
  forgetDevice,
  getPermission,
  getSites,
  getZoom,
  initSites,
  originOf,
  passwordsNeverSaved,
  resetSite,
  setAdsAllowed,
  setNeverSavePasswords,
  setPermission,
  setZoom,
} from './site-settings';
import { localSuggestions, remoteSuggestions } from './suggest';
import {
  checkForUpdate,
  installUpdate,
  updatesSupported,
  type ReadyUpdate,
} from './updater';
import started from 'electron-squirrel-startup';
import {
  defaultBrowserSupported,
  isDefaultBrowser,
  openDefaultAppsSettings,
  FILE_EXTENSIONS,
  registerAsBrowser,
  unregisterAsBrowser,
} from './default-browser';
import { copyNyaData, removeNyaApp } from './from-nya';
import {
  clearDownloads,
  clearDownloadsSince,
  clearHistory,
  clearHistorySince,
  deleteHistoryEntry,
  deleteHistoryUrl,
  downloadAction,
  forgetPrivateDownloads,
  getDownloads,
  getHistory,
  initDownloads,
  initHistory,
  openDownloadsFolder,
  recordVisit,
  updateVisitTitle,
  watchDownloads,
} from './library';
import {
  DARK_GRAY,
  DEFAULT_SETTINGS,
  AUTO_REFRESH_MS,
  HOLD_TO_REFRESH_MS,
  GLASS_COLORS,
  GLASS_FROSTED_MAX,
  SLEEP_CHOICES,
  SPACE_COLORS,
  SPLIT_GAP,
  SPLIT_MIN_WIDTH,
  type SpaceInfo,
  type SplitInfo,
  type GlassColors,
  SEARCH_ENGINES,
  themeBackground,
  THEMES,
  type BrowserState,
  type PageEdges,
  type SearchEngine,
  type Settings,
  type Theme,
  type TabInfo,
  type TabsState,
  ACTIONS,
  BINDINGS_VERSION,
  MIDDLE_BUTTON,
  MOUSE_BUTTONS,
  defaultBindings,
  shownKey,
  keyCombo,
  type ActionId,
  CLEAR_RANGES,
  type Bindings,
  type ClearOptions,
  type CustomEngine,
  type CustomBinding,
  type DefaultBrowserState,
  type GoogleAccount,
  type DownloadAction,
  type PanelPage,
  type Rect,
  type Notice,
  type PageSecurity,
  type PermissionDecision,
  PANEL_PAGES,
} from './shared';
import {
  destroyOverlay,
  overlaySourceId,
  playWindowAnimation,
  prepareOverlay,
  type Layer,
} from './window-animation';

declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string;
declare const MAIN_WINDOW_VITE_NAME: string;

// Windows installer (Squirrel) launches the app several times during
// install/uninstall to create shortcuts. Quit right away in that case.
if (process.argv.includes('--squirrel-uninstall')) unregisterAsBrowser();
if (started) app.quit();

// Terra used to be called Nya: bring Nya's data over on the first start,
// before anything in Terra's own folder is opened.
const fromNya = started ? null : copyNyaData();

// One running Terra: links opened from other apps start a second copy, which
// hands them to the first (see 'second-instance') and quits. Development
// copies skip this so they can run next to the installed app.
const isFirstInstance =
  started || !app.isPackaged || app.requestSingleInstanceLock();
if (!isFirstInstance) app.quit();

// Electron's default user agent contains "Electron/x.y.z" and the app name.
// Some sites (Google sign-in especially) block that, so present a plain
// Chrome user agent instead.
app.userAgentFallback = app.userAgentFallback
  .replace(/\sElectron\/\S+/, '')
  .replace(new RegExp(`\\s${app.getName()}\\/\\S+`, 'i'), '');

// FedCM is off: Electron has no browser UI for it, so "Sign in with Google"
// prompts would wait forever; sites fall back to their normal sign-in window.
app.commandLine.appendSwitch('disable-features', 'FedCm');

// "Block third-party cookies" (Settings, Privacy): Chromium's switch for it
// is read once at start, so the saved setting is checked here, before the
// app is ready, and a change applies the next time Terra starts.
try {
  const early = JSON.parse(
    fs
      .readFileSync(
        path.join(app.getPath('userData'), 'settings.json'),
        'utf-8',
      )
      .replace(/^\uFEFF/, ''),
  );
  if (early?.blockThirdPartyCookies === true) {
    app.commandLine.appendSwitch('test-third-party-cookie-phaseout');
  }
} catch {
  // No settings yet: cookies work as usual.
}

// Must match --control-lg, --sidebar-width and --sidebar-collapsed in
// index.css (see the design rules in CLAUDE.md).
const TOOLBAR_HEIGHT = 48;
const SIDEBAR_WIDTH = 240;
const SIDEBAR_COLLAPSED_WIDTH = 48;
/** Rounded corners of the web page (= --radius-page in index.css). */
const PAGE_RADIUS = 35;

const APP_NAME = 'Terra';
const MAX_CLOSED_TABS = 25;

// Permissions websites get without asking. Others are asked about in the
// bar under the toolbar (see setUpSession), and the rest are denied.
const AUTO_ALLOWED = new Set([
  'fullscreen',
  'clipboard-sanitized-write',
  'pointerLock',
  'keyboardLock',
  'speaker-selection',
  // Protected video and music (Netflix, Spotify...) through Widevine.
  'mediaKeySystem',
  // Quiet ones Chrome allows without asking: keep the screen awake while
  // video plays, motion sensors, background sync, and storage that stays.
  'screen-wake-lock',
  'sensors',
  'background-sync',
  'persistent-storage',
]);

/** Height of the question bar under the toolbar (= --control-lg). */
const NOTICE_HEIGHT = 48;
const PRIVATE_PARTITION = 'terra-private';

interface Tab {
  id: number;
  view: WebContentsView;
  title: string;
  favicon: string | null;
  /** URL of a page that failed to load (we show an error page instead). */
  failedUrl: string | null;
  /** The URL that keeps failing, and how often in a row (for retryDelay). */
  retryUrl: string | null;
  failures: number;
  /** True until the first website loads: we show our search page instead. */
  isNewTab: boolean;
  /** Give focus back to the address bar once the first page has loaded. */
  focusAddressOnLoad: boolean;
  /** History entry of the page shown now (to add its title later). */
  historyId: string | null;
  pinned: boolean;
  audible: boolean;
  /** Reloading every AUTO_REFRESH_MS after each load (hold F5). */
  autoRefresh: boolean;
  autoRefreshTimer: ReturnType<typeof setTimeout> | null;
  /** Private tab: separate in-memory session, nothing is remembered. */
  isPrivate: boolean;
  /** Not loaded (restored, or asleep): loads only when shown. */
  lazyUrl: string | null;
  /** Back/forward history kept while asleep, restored when it wakes. */
  sleptHistory: {
    entries: Electron.NavigationEntry[];
    index: number;
  } | null;
  /** When it was last on screen (Date.now()), for sleeping unused tabs. */
  lastShown: number;
  /** When the user last clicked or pressed a key in the page (pop-up blocker). */
  lastInput: number;
  /** Pop-ups the page tried to open without a click, waiting for an answer. */
  blockedPopups: string[];
  /** Muted by the site's "Play sound" setting (not by the user). */
  mutedBySite: boolean;
  /** Camera, microphone and screen the page is using right now. */
  capturing: ('camera' | 'microphone' | 'screen')[];
  /** When its last download started, and the ones waiting for an answer. */
  lastDownload: number;
  burstWaiting: ((allowed: boolean) => void)[];
  /** An https address typed without "https://": tried as http if it fails. */
  httpFallback: string | null;
  /** The page shown is the "connection isn't private" page. */
  certError: boolean;
  /** alert / confirm / prompt boxes this page showed, and whether to stop. */
  dialogCount: number;
  dialogsBlocked: boolean;
  /** The space it belongs to. */
  spaceId: string;
}

let window: BrowserWindow | null = null;
/** Every tab of every space; their order within one space is what shows. */
let tabs: Tab[] = [];
let activeTabId: number | null = null;
/** The tab that was active before the current one (split view shortcut). */
let previousTabId: number | null = null;

const savedSpaces = loadSpaces();
let spaces: Space[] = savedSpaces.spaces;
let activeSpaceId = savedSpaces.active;
/** The tab each space had open, to come back to it. */
const spaceActiveTab = new Map<string, number>();

/** Two tabs side by side (one split view at a time). */
let split: SplitInfo | null = null;
let nextTabId = 1;
/** Closed tabs, newest last, with their history; kept across restarts. */
let closedTabs: SavedClosedTab[] = [];
let htmlFullScreen = false;
let settingsOpen = false;
/** Web pages are hidden while the window zooms in or out (see animations). */
let windowAnimating = false;
/** The address bar dropdown covers the page (a picture is shown instead). */
let suggestOpen = false;
/** The next download asks where to save ("Save image as..."). */
let askNextDownload = false;
/** Stop saving the session once the window is closing. */
let sessionFrozen = false;
/** Decisions made in private tabs, forgotten when the last one closes. */
const privateDecisions = new Map<string, PermissionDecision>();
let readyUpdate: ReadyUpdate | null = null;

// ---------------------------------------------------------------- settings

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
let settings: Settings = { ...DEFAULT_SETTINGS };

/**
 * Settings from before the app had a name lived in the old app folder.
 * Copy them over once so nobody loses their setup.
 */
function migrateOldSettings() {
  const target = settingsFile();
  if (fs.existsSync(target)) return;
  for (const oldName of ['browser', 'Browser']) {
    const old = path.join(app.getPath('appData'), oldName, 'settings.json');
    if (path.resolve(old) === path.resolve(target) || !fs.existsSync(old)) {
      continue;
    }
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(old, target);
      return;
    } catch {
      // Not important enough to stop the app from starting.
    }
  }
}

function loadSettings() {
  migrateOldSettings();
  try {
    // Strip a byte-order mark some editors add, or JSON.parse fails.
    const text = fs.readFileSync(settingsFile(), 'utf-8').replace(/^﻿/, '');
    const saved = JSON.parse(text);
    settings = sanitizeSettings({ ...DEFAULT_SETTINGS, ...saved });
    if (!(Number(saved.bindingsVersion) >= BINDINGS_VERSION)) {
      addNewDefaultBindings(Number(saved.bindingsVersion) || 1);
      saveSettings();
    }
  } catch {
    settings = { ...DEFAULT_SETTINGS };
  }
}

/**
 * Settings saved by an older Terra: give actions the user never changed
 * their new default shortcuts, unless that key is already used for
 * something. An action still on its one old default key gets the extra
 * ones; an action with no key gets its defaults only when the settings are
 * older than version 2 (after that, empty means the user cleared it).
 */
function addNewDefaultBindings(savedVersion: number) {
  const used = new Set<string>([
    ...Object.values(settings.bindings).flat(),
    ...settings.customBindings.map((custom) => custom.binding),
  ]);
  for (const action of ACTIONS) {
    const own = settings.bindings[action.id];
    const untouched =
      own.length === 0
        ? savedVersion < 2
        : own.length === 1 && own[0] === action.keys[0];
    if (!untouched) continue;
    for (const key of action.keys) {
      if (own.includes(key) || used.has(key)) continue;
      own.push(key);
      used.add(key);
    }
  }
  settings.bindingsVersion = BINDINGS_VERSION;
}

function saveSettings() {
  try {
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  } catch (error) {
    console.error('Could not save settings', error);
  }
}

/** Up to 20 added search engines: a name, a one-word keyword, an address with %s. */
function sanitizeEngines(value: unknown): CustomEngine[] {
  if (!Array.isArray(value)) return [];
  const result: CustomEngine[] = [];
  const used = new Set<string>();
  for (const item of value.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const { id, name, keyword, url } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !/^[a-z0-9]{1,16}$/.test(id)) continue;
    // Half-filled rows are kept while the user is still typing them.
    const clean =
      typeof keyword === 'string'
        ? keyword.trim().toLowerCase().replace(/\s+/g, '').slice(0, 20)
        : '';
    if (clean && used.has(clean)) continue;
    if (clean) used.add(clean);
    result.push({
      id,
      name: typeof name === 'string' ? name.trim().slice(0, 40) : '',
      keyword: clean,
      url: typeof url === 'string' ? url.trim().slice(0, 2048) : '',
    });
  }
  return result;
}

/** The address for a search with an added engine, or null if it is not usable. */
function engineUrl(engine: CustomEngine, text: string) {
  if (!engine.keyword || !engine.url.includes('%s')) return null;
  try {
    const parsed = new URL(engine.url.replace('%s', encodeURIComponent(text)));
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

/** "en-US, pl": language codes only, at most eight; "" = follow Windows. */
function cleanLanguages(value: unknown) {
  if (typeof value !== 'string') return '';
  return value
    .split(/[,\s]+/)
    .filter((code) => /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/.test(code))
    .slice(0, 8)
    .join(', ');
}

/** Never trust values coming from the UI or from disk. */
function sanitizeSettings(value: Partial<Settings>): Settings {
  const engine = value.searchEngine;
  const homePageText =
    typeof value.homePage === 'string' ? value.homePage.trim() : '';
  // Empty means "use the clean search page".
  const homePage = homePageText ? toUrl(homePageText, false) : '';
  return {
    searchEngine:
      typeof engine === 'string' && engine in SEARCH_ENGINES
        ? (engine as SearchEngine)
        : DEFAULT_SETTINGS.searchEngine,
    homePage: homePage ?? DEFAULT_SETTINGS.homePage,
    sidebarCollapsed: value.sidebarCollapsed === true,
    autoCompactSidebar: value.autoCompactSidebar === true,
    showDividers: value.showDividers !== false,
    smoothDividers: value.smoothDividers === true,
    roundedCorners: value.roundedCorners !== false,
    forceDark: value.forceDark === true,
    scrollTabs: value.scrollTabs === true,
    holdToAutoRefresh: value.holdToAutoRefresh === true,
    showShortcuts: value.showShortcuts === true,
    sleepTabsAfter: SLEEP_CHOICES.includes(Number(value.sleepTabsAfter))
      ? Number(value.sleepTabsAfter)
      : DEFAULT_SETTINGS.sleepTabsAfter,
    askDownloadLocation: value.askDownloadLocation === true,
    bindings: sanitizeBindings(value.bindings),
    customBindings: sanitizeCustomBindings(value.customBindings),
    theme: THEMES.includes(value.theme as Theme)
      ? (value.theme as Theme)
      : DEFAULT_SETTINGS.theme,
    accentColor:
      typeof value.accentColor === 'string' &&
      /^#[0-9a-f]{6}$/i.test(value.accentColor)
        ? value.accentColor.toLowerCase()
        : DEFAULT_SETTINGS.accentColor,
    liquidGlass: value.liquidGlass === true,
    // "Background tint" became "Behind the window".
    glassColors:
      (value.glassColors as string | undefined) === 'tint'
        ? 'behind'
        : GLASS_COLORS.includes(value.glassColors as GlassColors)
          ? (value.glassColors as GlassColors)
          : DEFAULT_SETTINGS.glassColors,
    glassTransparency:
      typeof value.glassTransparency === 'number' &&
      Number.isFinite(value.glassTransparency)
        ? Math.round(Math.min(100, Math.max(0, value.glassTransparency)))
        : null,
    backgroundTint:
      value.backgroundTint === 'accent' ||
      (typeof value.backgroundTint === 'string' &&
        /^#[0-9a-f]{6}$/i.test(value.backgroundTint))
        ? (value.backgroundTint as string).toLowerCase()
        : '',
    windowAnimations: value.windowAnimations !== false,
    bindingsVersion: Number.isInteger(value.bindingsVersion)
      ? Number(value.bindingsVersion)
      : 1,
    startup: value.startup === 'newTab' ? 'newTab' : 'restore',
    searchSuggestions: value.searchSuggestions === true,
    blockAds: value.blockAds !== false,
    customEngines: sanitizeEngines(value.customEngines),
    blockThirdPartyCookies: value.blockThirdPartyCookies === true,
    sendGpc: value.sendGpc === true,
    secureDns: value.secureDns !== false,
    languages: cleanLanguages(value.languages),
    offerPasswords: value.offerPasswords !== false,
    autofillPasswords: value.autofillPasswords !== false,
    askWindowsForPasswords: value.askWindowsForPasswords !== false,
    clearOnExit: value.clearOnExit === true,
    autoUpdate: value.autoUpdate !== false,
  };
}

/**
 * Liquid glass showing what's behind the window: Windows' acrylic material,
 * which blurs the desktop and apps behind Terra live (the system compositor
 * does it, so moving the window or anything changing behind it updates by
 * itself, at no cost to Terra). Not in OLED dark, and not when Windows'
 * transparency effects are off.
 */
function glassBehind() {
  return (
    settings.liquidGlass &&
    settings.glassColors === 'behind' &&
    settings.theme !== 'oled' &&
    process.platform === 'win32' &&
    !nativeTheme.prefersReducedTransparency
  );
}

/** See-through with Windows' blur off (the clear part of the slider). */
function glassClear() {
  return glassBehind() && (settings.glassTransparency ?? 0) > GLASS_FROSTED_MAX;
}

/** Everything the window's own background depends on. */
const windowBackgroundKey = () =>
  `${themeBackground(settings)} ${glassBehind()} ${glassClear()}`;

/**
 * The window's own background: acrylic for "behind" glass, nothing at all
 * when it's clear, else solid.
 */
function applyWindowMaterial(win: BrowserWindow) {
  if (win.isDestroyed()) return;
  const behind = glassBehind();
  // Clear: acrylic makes the window see-through, then goes away itself.
  win.setBackgroundMaterial(behind ? 'acrylic' : 'none');
  if (glassClear()) win.setBackgroundMaterial('none');
  win.setBackgroundColor(behind ? '#00000000' : themeBackground(settings));
}

/** Applies the color mode to the window and tells websites about it. */
function applyTheme() {
  // Websites that support dark mode (prefers-color-scheme) follow our theme.
  nativeTheme.themeSource = settings.theme === 'light' ? 'light' : 'dark';
  if (window && !window.isDestroyed()) applyWindowMaterial(window);
  for (const tab of tabs) {
    if (pageOf(tab)) {
      tab.view.setBackgroundColor(tabBackground());
    }
  }
}

/**
 * Known actions only, short strings only (several per action), and one
 * action per key. An action missing from the saved settings (an old
 * version, a new action) gets its default keys, minus keys taken already.
 * Old settings held one string per action.
 */
function sanitizeBindings(value: unknown): Bindings {
  const saved =
    value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : {};
  const result = {} as Bindings;
  const used = new Set<string>();
  const missing: (typeof ACTIONS)[number][] = [];
  for (const action of ACTIONS) {
    const raw = saved[action.id];
    if (raw === undefined) {
      missing.push(action);
      continue;
    }
    const list = Array.isArray(raw) ? raw : [raw];
    result[action.id] = [];
    for (const key of list.slice(0, 8)) {
      if (typeof key !== 'string' || !key || key.length > 40) continue;
      if (used.has(key)) continue;
      used.add(key);
      result[action.id].push(key);
    }
  }
  for (const action of missing) {
    result[action.id] = action.keys.filter((key) => !used.has(key));
    for (const key of result[action.id]) used.add(key);
  }
  return result;
}

/** Up to 50 custom shortcuts, each with a web link or nothing yet. */
function sanitizeCustomBindings(value: unknown): CustomBinding[] {
  if (!Array.isArray(value)) return [];
  const result: CustomBinding[] = [];
  for (const item of value.slice(0, 50)) {
    if (!item || typeof item !== 'object') continue;
    const { id, url, binding } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !/^[a-z0-9]{1,16}$/.test(id)) continue;
    const text = typeof url === 'string' ? url.trim() : '';
    result.push({
      id,
      // Keep what was typed while it isn't a full address yet.
      url: text.length <= 2048 ? text : '',
      binding:
        typeof binding === 'string' && binding.length <= 40 ? binding : '',
    });
  }
  return result;
}

function sendSettings() {
  sendToUi('browser:settings', settings);
}

// ---------------------------------------------------------------- helpers

/** Pages that come back from a saved session (not error pages). */
const isSavableUrl = (url: string) => /^(https?|file):/i.test(url);

function isWebUrl(url: string) {
  return /^https?:\/\//i.test(url);
}

/**
 * Turns whatever the user typed into a URL to load. Text that isn't a URL
 * becomes a search, unless allowSearch is false.
 */
/**
 * chrome:// pages that open in Electron (tested one by one: version, flags,
 * net-internals, inspect, crashes and others fail, so they stay searches).
 */
const INTERNAL_PAGES = new Set([
  'gpu',
  'media-internals',
  'webrtc-internals',
  'accessibility',
  'process-internals',
  'histograms',
  'serviceworker-internals',
  'indexeddb-internals',
  'blob-internals',
  'network-errors',
  'quota-internals',
  'tracing',
  'ukm',
]);

function toUrl(input: string, allowSearch = true): string | null {
  const value = input.trim();
  if (!value) return null;

  // Local files: "C:\folder\page.html" or "file:///C:/...".
  if (/^[a-z]:[\\/]/i.test(value)) return pathToFileURL(value).href;
  if (/^file:\/\//i.test(value)) {
    try {
      return new URL(value).href;
    } catch {
      return null;
    }
  }
  if (/^view-source:https?:\/\//i.test(value)) return value;

  // Pages of the browser engine itself (chrome://gpu, chrome://version).
  const internal = /^chrome:\/\/([a-z-]+)\/?$/i.exec(value);
  if (internal && INTERNAL_PAGES.has(internal[1].toLowerCase())) {
    return `chrome://${internal[1].toLowerCase()}/`;
  }

  // "yt cats": an added search engine's keyword, a space, the words.
  if (allowSearch) {
    const [word, ...rest] = value.split(/\s+/);
    const engine = settings.customEngines.find(
      (e) => e.keyword === word.toLowerCase(),
    );
    const found =
      engine && rest.length ? engineUrl(engine, rest.join(' ')) : null;
    if (found) return found;
  }

  let candidate: string;
  if (isWebUrl(value)) {
    candidate = value;
  } else if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/.*)?$/i.test(value)) {
    candidate = `http://${value}`;
  } else if (
    // Addresses inside a home or office network (a router, a NAS, a
    // printer) have no https: private IP numbers, and plain names with a
    // port or a path ("nas:5000", "router/").
    PRIVATE_ADDRESS.test(value) ||
    /^[^\s.:/]+:\d+(\/\S*)?$/.test(value) ||
    /^[^\s.:/]+\/\S*$/.test(value)
  ) {
    candidate = `http://${value}`;
  } else if (/^[^\s.]+\.[^\s]+$/.test(value)) {
    candidate = `https://${value}`;
  } else {
    return allowSearch ? searchUrl(value) : null;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch {
    // Not a valid URL (e.g. "https://"), search for it instead.
  }
  return allowSearch ? searchUrl(value) : null;
}

/** 10.x, 127.x, 192.168.x and 172.16-31.x addresses, with port and path. */
const PRIVATE_ADDRESS =
  /^(?:(?:10|127)(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})(?::\d+)?(?:\/\S*)?$/;

function searchUrl(text: string) {
  return SEARCH_ENGINES[settings.searchEngine].url + encodeURIComponent(text);
}

/**
 * Network errors that may go away by themselves (no internet, a name that
 * didn't resolve, a timeout...): their error page tries again on its own.
 */
/** Errors that mean "no https here", not "no internet" or a bad certificate. */
const HTTP_FALLBACK_ERRORS = new Set([
  -100, -101, -102, -107, -113, -118, -324,
]);

const RETRY_ERRORS = new Set([
  -7, -21, -100, -101, -102, -104, -105, -106, -109, -118, -130, -137, -324,
]);
/** Waits between tries: 2 s, 4 s, 8 s... at most a minute. */
const retryDelay = (failures: number) => Math.min(2000 * 2 ** failures, 60_000);

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c]!,
  );

/** Our error pages (can't reach, crashed, not private) share this look. */
const ERROR_PAGE_STYLE = `body{font-family:system-ui,sans-serif;background:#111318;color:#e0e0e0;display:grid;place-items:center;height:100vh;margin:0}
main{max-width:520px;padding:24px}h1{font-size:22px}code{color:#9fb4ff;word-break:break-all}p{color:#a0a4ad}
.actions{display:flex;align-items:center;gap:12px;margin-top:24px}
.button{display:inline-flex;align-items:center;height:32px;padding:0 12px;border-radius:8px;background:#2a2f3a;color:#e0e0e0;font-size:13px;font-weight:600;text-decoration:none;transition:background 150ms;border:0;cursor:pointer;font-family:inherit}
.button:hover{background:#353b48}#note,.unsafe{font-size:12px}.unsafe{color:#a0a4ad}`;

/** Certificate errors Chromium reports (-200...-299), in plain words. */
const CERT_PROBLEMS: Record<number, string> = {
  [-200]: "The certificate is for a different site's name.",
  [-201]: "The certificate has expired, or your computer's date is wrong.",
  [-202]: "The certificate isn't trusted by this computer.",
  [-203]: 'The certificate has errors.',
  [-207]: "The certificate isn't valid for this use.",
  [-208]: 'The certificate is not valid.',
  [-210]: 'The certificate has been revoked.',
  [-212]: 'The certificate uses a weak key.',
};

function certErrorPage(url: string, errorCode: number) {
  let host = url;
  try {
    host = new URL(url).host;
  } catch {
    // Show the address as it is.
  }
  const problem = CERT_PROBLEMS[errorCode] ?? 'The certificate is not valid.';
  const html = `<!doctype html><meta charset="utf-8"><title>Your connection isn't private</title>
<style>${ERROR_PAGE_STYLE}</style>
<main><h1>Your connection isn't private</h1><p><code>${escapeHtml(host)}</code></p>
<p>${escapeHtml(problem)} Someone could be pretending to be this site, so Terra stopped.</p>
<p class="actions"><button class="button" onclick="history.back()">Go back</button>
<a class="unsafe" href="terra-proceed:${escapeHtml(encodeURIComponent(url))}">Continue to ${escapeHtml(host)} (unsafe)</a></p></main>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function errorPage(
  url: string,
  description: string,
  retryIn: number | null,
  title = "Can't reach this page",
) {
  const escape = escapeHtml;
  // "Try again" goes back to the site; with retryIn the page also tries by
  // itself after that long, and right away when the computer is back online.
  const canRetry = /^(https?|file):/i.test(url);
  const retry = canRetry
    ? `<p class="actions"><a class="button" href="${escape(url)}">Try again</a><span id="note"></span></p>
<script>
const url = ${JSON.stringify(url).replace(/</g, '\\u003c')};
const go = () => location.replace(url);
addEventListener('online', go);
const retryIn = ${retryIn ?? 'null'};
if (retryIn) {
  const at = Date.now() + retryIn;
  const note = document.getElementById('note');
  const tick = () => {
    const left = Math.ceil((at - Date.now()) / 1000);
    if (left <= 0) return go();
    note.textContent = 'Trying again in ' + left + ' s';
    setTimeout(tick, 250);
  };
  tick();
}
</script>`
    : '';
  const html = `<!doctype html><meta charset="utf-8"><title>${escape(title)}</title>
<style>${ERROR_PAGE_STYLE}</style>
<main><h1>${escape(title)}</h1><p><code>${escape(url)}</code></p><p>${escape(description)}</p>${retry}</main>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function uiContents(): WebContents | null {
  if (!window || window.isDestroyed()) return null;
  return window.webContents;
}

function sendToUi(channel: string, payload: unknown) {
  uiContents()?.send(channel, payload);
}

// ---------------------------------------------------------------- tabs

function findTab(id: number) {
  return tabs.find((tab) => tab.id === id);
}

function activeTab(): Tab | null {
  return activeTabId === null ? null : (findTab(activeTabId) ?? null);
}

/**
 * A tab's page, or null once it is gone. When a page is destroyed (e.g.
 * while the app quits) Electron removes it entirely, so never touch
 * tab.view.webContents directly.
 */
function pageOf(tab: Tab | null | undefined): WebContents | null {
  const contents = tab?.view.webContents as WebContents | undefined;
  return contents && !contents.isDestroyed() ? contents : null;
}

/** The tab that opened each pop-up window (questions are asked there). */
const popupOpeners = new WeakMap<WebContents, Tab>();

/** The tab a page belongs to: its own, or the one that opened its pop-up. */
function tabOwning(contents: WebContents | null | undefined): Tab | undefined {
  if (!contents) return undefined;
  return tabs.find((t) => pageOf(t) === contents) ?? popupOpeners.get(contents);
}

function activeContents(): WebContents | null {
  return pageOf(activeTab());
}

/** The URL to show for a tab (the failed URL instead of the error page). */
function shownUrl(tab: Tab) {
  if (tab.isNewTab) return '';
  if (tab.lazyUrl) return tab.lazyUrl;
  const current = pageOf(tab)?.getURL() ?? '';
  return current.startsWith('data:') && tab.failedUrl ? tab.failedUrl : current;
}

function tabTitle(tab: Tab) {
  if (tab.isNewTab) return tab.isPrivate ? 'Private tab' : 'New tab';
  if (tab.title) return tab.title;
  const url = shownUrl(tab);
  try {
    return new URL(url).hostname || 'New tab';
  } catch {
    return 'New tab';
  }
}

// ---------------------------------------------------------------- spaces

/** The open space's tabs, in their order. */
function spaceTabs(spaceId = activeSpaceId) {
  return tabs.filter((tab) => tab.spaceId === spaceId);
}

/** Puts one space's tabs in a new order (other spaces' tabs keep theirs). */
function setSpaceOrder(spaceId: string, order: Tab[]) {
  tabs = [...tabs.filter((tab) => tab.spaceId !== spaceId), ...order];
}

function persistSpaces() {
  saveSpaces({ spaces, active: activeSpaceId });
}

function spaceInfos(): SpaceInfo[] {
  return spaces.map((space) => ({
    ...space,
    tabCount: tabs.filter((tab) => tab.spaceId === space.id && !tab.isNewTab)
      .length,
  }));
}

/** Opens a space: the tab it had open, or a new tab page when it's empty. */
function switchSpace(id: string) {
  if (id === activeSpaceId || !spaces.some((s) => s.id === id)) return;
  if (activeTabId !== null) spaceActiveTab.set(activeSpaceId, activeTabId);
  activeSpaceId = id;
  persistSpaces();
  const list = spaceTabs(id);
  const remembered = spaceActiveTab.get(id);
  const target = list.find((t) => t.id === remembered) ?? list[0];
  if (target) activateTab(target.id);
  else createTab(settings.homePage || null);
}

function cycleSpace(step: number) {
  if (spaces.length < 2) return;
  const index = spaces.findIndex((s) => s.id === activeSpaceId);
  switchSpace(spaces[(index + step + spaces.length) % spaces.length].id);
}

/** Makes a space and opens it (or only makes it, with `open` false). */
function createSpace(name: string, open = true) {
  const used = new Set(spaces.map((s) => s.color));
  const color =
    SPACE_COLORS.find((c) => !used.has(c.color))?.color ??
    SPACE_COLORS[spaces.length % SPACE_COLORS.length].color;
  const space: Space = {
    id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim().slice(0, 64) || `Space ${spaces.length + 1}`,
    color,
  };
  spaces.push(space);
  persistSpaces();
  if (open) switchSpace(space.id);
  else sendTabs();
  return space.id;
}

function updateSpace(id: string, changes: { name?: string; color?: string }) {
  const space = spaces.find((s) => s.id === id);
  if (!space) return;
  if (typeof changes.name === 'string' && changes.name.trim()) {
    space.name = changes.name.trim().slice(0, 64);
  }
  if (SPACE_COLORS.some((c) => c.color === changes.color)) {
    space.color = changes.color!;
  }
  persistSpaces();
  sendTabs();
}

/** Deletes a space and closes its tabs (never the last space). */
function deleteSpace(id: string) {
  if (spaces.length < 2 || !spaces.some((s) => s.id === id)) return;
  if (id === activeSpaceId) {
    const index = spaces.findIndex((s) => s.id === id);
    switchSpace(spaces[index === 0 ? 1 : index - 1].id);
  }
  spaces = spaces.filter((s) => s.id !== id);
  spaceActiveTab.delete(id);
  for (const tab of spaceTabs(id)) closeTab(tab.id);
  persistSpaces();
  sendTabs();
}

/** Moves a tab to another space; its old space shows its next tab. */
function moveTabToSpace(id: number, spaceId: string) {
  const tab = findTab(id);
  if (!tab || tab.spaceId === spaceId) return;
  if (!spaces.some((s) => s.id === spaceId)) return;
  if (split && (split.left === id || split.right === id)) split = null;
  const wasActive = activeTabId === id;
  const from = tab.spaceId;
  const fromList = spaceTabs(from);
  const index = fromList.indexOf(tab);
  tabs.splice(tabs.indexOf(tab), 1);
  tab.spaceId = spaceId;
  tabs.push(tab);
  spaceActiveTab.set(spaceId, tab.id);
  if (wasActive) {
    const rest = spaceTabs(from);
    if (rest.length) activateTab(rest[Math.min(index, rest.length - 1)].id);
    else createTab(settings.homePage || null);
  } else {
    sendTabs();
  }
}

function sendTabs() {
  const shown = spaceTabs();
  const shownIds = new Set(shown.map((t) => t.id));
  const payload: TabsState = {
    spaces: spaceInfos(),
    activeSpaceId,
    split:
      split && shownIds.has(split.left) && shownIds.has(split.right)
        ? { ...split }
        : null,
    tabs: shown.map(
      (tab): TabInfo => ({
        id: tab.id,
        title: tabTitle(tab),
        url: shownUrl(tab),
        favicon: tab.favicon,
        loading: pageOf(tab)?.isLoading() ?? false,
        isNewTab: tab.isNewTab,
        pinned: tab.pinned,
        audible: tab.audible,
        capturing: tab.capturing,
        muted: pageOf(tab)?.isAudioMuted() ?? false,
        autoRefresh: tab.autoRefresh,
        isPrivate: tab.isPrivate,
        asleep: !!tab.lazyUrl,
      }),
    ),
    activeTabId,
    sidebarCollapsed: settings.sidebarCollapsed,
    fullScreen: htmlFullScreen,
    settingsOpen,
  };
  sendToUi('browser:tabs', payload);
  persistSession();
}

/**
 * A tab's back/forward history for saving: web pages only (an error page
 * would come back as itself), at most MAX_SAVED_ENTRIES around the page it
 * is on. Null when it has none worth keeping.
 */
function historyOf(tab: Tab, url: string): SavedHistory | null {
  let entries: Electron.NavigationEntry[];
  let index: number;
  if (tab.sleptHistory) {
    ({ entries, index } = tab.sleptHistory);
  } else {
    const contents = pageOf(tab);
    if (!contents || contents.isDestroyed()) return null;
    entries = contents.navigationHistory.getAllEntries();
    index = contents.navigationHistory.getActiveIndex();
  }
  // An error page would come back as itself: leave those entries out.
  if (!entries[index] || !isSavableUrl(entries[index].url)) return null;
  const kept = entries.filter((e) => isSavableUrl(e.url));
  const at = entries.slice(0, index).filter((e) => isSavableUrl(e.url)).length;
  if (kept.length < 2) return null;
  const start = Math.max(
    0,
    Math.min(at - MAX_SAVED_ENTRIES / 2, kept.length - MAX_SAVED_ENTRIES),
  );
  return {
    entries: kept
      .slice(start, start + MAX_SAVED_ENTRIES)
      .map((e) => ({ url: e.url, title: e.title.slice(0, 200) })),
    index: at - start,
  };
}

/** The page's camera, microphone and screen use changed: mark the tab. */
function setCapturing(tab: Tab, now: Tab['capturing']) {
  const sharedScreen = tab.capturing.includes('screen');
  tab.capturing = now;
  sendTabs();
  const sharing = now.includes('screen');
  if (sharing && !sharedScreen) {
    const origin = originOf(shownUrl(tab));
    void ask({
      kind: 'screen-sharing',
      tabId: tab.id,
      text: `${origin ? hostLabel(origin) : 'This page'} is sharing your screen`,
      actions: [{ id: 'stop', label: 'Stop sharing' }],
    }).then((response) => {
      if (response.action === 'stop') {
        pageOf(tab)?.send('terra:stop-capture');
      }
    });
  } else if (!sharing && sharedScreen) {
    for (const notice of notices.filter(
      (n) => n.kind === 'screen-sharing' && n.tabId === tab.id,
    )) {
      answerNotice(notice.id, NO_ANSWER);
    }
  }
}

/** Remembers the open tabs (not private ones) for the next start. */
function persistSession() {
  if (sessionFrozen) return;
  const saved = tabs.filter((tab) => !tab.isPrivate && !tab.isNewTab);
  const active = saved.findIndex((tab) => tab.id === activeTabId);
  saveSession({
    tabs: saved
      .map((tab) => ({
        url: shownUrl(tab),
        title: tabTitle(tab),
        pinned: tab.pinned,
        space: tab.spaceId,
        history: historyOf(tab, shownUrl(tab)),
      }))
      .filter((tab) => /^(https?|file):/i.test(tab.url)),
    active: Math.max(0, active),
    closed: closedTabs,
  });
}

function securityOf(url: string, tab?: Tab | null): PageSecurity {
  if (tab?.certError) return 'insecure';
  if (/^https:/i.test(url)) {
    // A certificate the user chose to trust anyway is not a safe lock.
    try {
      if (certHosts.has(new URL(url).host)) return 'insecure';
    } catch {
      // Not a valid address: fall through.
    }
    return 'secure';
  }
  if (/^http:/i.test(url)) return 'insecure';
  if (/^file:/i.test(url)) return 'local';
  return 'none';
}

function sendState() {
  const tab = activeTab();
  const contents = pageOf(tab);
  if (!tab || !contents) return;
  const state: BrowserState = {
    url: shownUrl(tab),
    canGoBack: contents.navigationHistory.canGoBack(),
    canGoForward: contents.navigationHistory.canGoForward(),
    loading: contents.isLoading(),
    zoom: Math.round(contents.getZoomFactor() * 100),
    security: securityOf(shownUrl(tab), tab),
    bookmarked: isBookmarked(shownUrl(tab)),
    isPrivate: tab.isPrivate,
    autoRefresh: tab.autoRefresh,
  };
  sendToUi('browser:state', state);
}

function updateWindowTitle() {
  const tab = activeTab();
  if (!window || window.isDestroyed()) return;
  if (settingsOpen) window.setTitle(`Settings - ${APP_NAME}`);
  else window.setTitle(tab ? `${tabTitle(tab)} - ${APP_NAME}` : APP_NAME);
}

/** Where web pages go: next to the sidebar and under the toolbar. */
function pageBounds(win: BrowserWindow): Rect {
  const [width, height] = win.getContentSize();
  const left = htmlFullScreen
    ? 0
    : settings.sidebarCollapsed
      ? SIDEBAR_COLLAPSED_WIDTH
      : SIDEBAR_WIDTH;
  const notice =
    !htmlFullScreen && !settingsOpen && visibleNotice() ? NOTICE_HEIGHT : 0;
  const top = htmlFullScreen ? 0 : TOOLBAR_HEIGHT + notice;
  return {
    x: left,
    y: top,
    width: Math.max(0, width - left),
    height: Math.max(0, height - top),
  };
}

/** Places the active tab's page next to the sidebar and under the toolbar. */
/**
 * Whether this tab's web page is on screen. The settings page covers the
 * whole window and the new-tab search page is drawn by our UI, so the web
 * page is hidden in both cases, and during animations that use a picture.
 */
function pageShouldShow(tab: Tab) {
  const onScreen =
    tab.id === activeTabId || tab.id === splitPartnerOf(activeTabId);
  return (
    onScreen &&
    !settingsOpen &&
    !tab.isNewTab &&
    !tab.lazyUrl &&
    !windowAnimating &&
    !suggestOpen
  );
}

// ---------------------------------------------------------------- split view

/** The tab shown next to `id` in the split view, if it's showing. */
function splitPartnerOf(id: number | null) {
  if (!split || id === null || htmlFullScreen) return null;
  if (split.left === id) return split.right;
  if (split.right === id) return split.left;
  return null;
}

/** Where each page of a split view goes inside the page area. */
function splitRects(area: Rect): [Rect, Rect] {
  const ratio = split?.ratio ?? 0.5;
  const room = Math.max(0, area.width - SPLIT_GAP);
  const leftWidth = Math.round(room * ratio);
  return [
    { ...area, width: leftWidth },
    {
      ...area,
      x: area.x + leftWidth + SPLIT_GAP,
      width: room - leftWidth,
    },
  ];
}

/** Puts two web tabs side by side and shows them. */
function startSplit(leftId: number, rightId: number) {
  const left = findTab(leftId);
  const right = findTab(rightId);
  if (!left || !right || leftId === rightId) return;
  if (left.isNewTab || right.isNewTab) return;
  if (right.spaceId !== left.spaceId) moveTabToSpace(rightId, left.spaceId);
  split = { left: leftId, right: rightId, ratio: 0.5 };
  activateTab(activeTabId === rightId ? rightId : leftId);
}

function endSplit() {
  if (!split) return;
  split = null;
  layout();
  sendTabs();
}

/** The split view shortcut: on with the last tab used, or off again. */
function toggleSplitView() {
  if (splitPartnerOf(activeTabId) !== null) return endSplit();
  const current = activeTab();
  const other = findTab(previousTabId ?? -1);
  const partner =
    other && other.spaceId === activeSpaceId && !other.isNewTab
      ? other
      : spaceTabs().find((t) => t !== current && !t.isNewTab);
  if (current && partner) startSplit(current.id, partner.id);
}

/** Dragging the divider: follows the mouse until the button is let go. */
let splitDrag: ReturnType<typeof setInterval> | null = null;

function startSplitDrag() {
  if (!window || !split || splitDrag) return;
  const win = window;
  splitDrag = setInterval(() => {
    if (!split || win.isDestroyed()) return endSplitDrag();
    const area = pageBounds(win);
    const content = win.getContentBounds();
    const x = screen.getCursorScreenPoint().x - content.x - area.x;
    const room = area.width - SPLIT_GAP;
    if (room <= SPLIT_MIN_WIDTH * 2) return;
    const left = Math.min(
      room - SPLIT_MIN_WIDTH,
      Math.max(SPLIT_MIN_WIDTH, x - SPLIT_GAP / 2),
    );
    const ratio = left / room;
    if (Math.abs(ratio - split.ratio) < 0.0005) return;
    split.ratio = ratio;
    layout();
  }, 16);
}

function endSplitDrag() {
  if (!splitDrag) return;
  clearInterval(splitDrag);
  splitDrag = null;
  sendTabs();
}

/**
 * Puts the visible page (or both pages of a split view) in `area`, and
 * returns the split view's two places when it's showing.
 */
function placePages(area: Rect): [Rect, Rect] | null {
  const rects =
    splitPartnerOf(activeTabId) !== null && split && !settingsOpen
      ? splitRects(area)
      : null;
  for (const tab of tabs) {
    if (!pageShouldShow(tab) || sidebarSliding) continue;
    if (rects && split) {
      tab.view.setBounds(tab.id === split.left ? rects[0] : rects[1]);
    } else {
      tab.view.setBounds(area);
    }
  }
  return rects;
}

function layout() {
  if (!window || window.isDestroyed()) return;
  for (const tab of tabs) {
    const visible = pageShouldShow(tab) && !sidebarSliding;
    // A rounded card next to the sidebar and toolbar; edge to edge in
    // video fullscreen.
    // "Rounded corners" off in Appearance: square.
    tab.view.setBorderRadius(
      htmlFullScreen || !settings.roundedCorners ? 0 : PAGE_RADIUS,
    );
    tab.view.setVisible(visible);
    if (visible) tab.lastShown = Date.now();
  }
  // While the page moves with the sidebar (slidePageLive), liveBounds is
  // where the animation has it.
  sendSplitHandle(placePages(liveBounds ?? pageBounds(window)));
  samplePageEdgesSoon();
}

/** Where the UI draws the divider between the two pages (or null). */
let lastSplitHandle = '';
function sendSplitHandle(rects: [Rect, Rect] | null) {
  const handle =
    rects && !sidebarSliding && !windowAnimating
      ? {
          x: rects[0].x + rects[0].width,
          y: rects[0].y,
          width: SPLIT_GAP,
          height: rects[0].height,
        }
      : null;
  const key = JSON.stringify(handle);
  if (key === lastSplitHandle) return;
  lastSplitHandle = key;
  sendToUi('terra:split-handle', handle);
}

// ---------------------------------------------------------------- page edges

/**
 * Most common color in a captured strip of the page. Backgrounds are usually
 * one flat color, so this ignores text and images that cross the strip.
 */
function dominantColor(image: NativeImage): string | null {
  const bitmap = image.toBitmap(); // BGRA, 4 bytes per pixel
  const counts = new Map<number, number>();
  let best = -1;
  let bestCount = 0;
  for (let i = 0; i + 3 < bitmap.length; i += 4) {
    const rgb = (bitmap[i + 2] << 16) | (bitmap[i + 1] << 8) | bitmap[i];
    const count = (counts.get(rgb) ?? 0) + 1;
    counts.set(rgb, count);
    if (count > bestCount) {
      best = rgb;
      bestCount = count;
    }
  }
  return best < 0 ? null : `#${best.toString(16).padStart(6, '0')}`;
}

let lastPageEdges = '';

/**
 * Smooth dividers fade the sidebar and toolbar into the page. Sample the
 * website's real edge colors so the gradient ends exactly on them.
 */
async function samplePageEdges() {
  const tab = activeTab();
  const visible =
    tab &&
    !tab.isNewTab &&
    !settingsOpen &&
    !htmlFullScreen &&
    settings.showDividers &&
    settings.smoothDividers;
  if (!tab || !visible || !pageOf(tab)) return;

  const { width, height } = tab.view.getBounds();
  if (width < 8 || height < 8) return;
  try {
    const [left, top] = await Promise.all([
      pageOf(tab)!.capturePage({ x: 0, y: 0, width: 2, height }),
      pageOf(tab)!.capturePage({ x: 0, y: 0, width, height: 2 }),
    ]);
    const edges: PageEdges = {
      left: dominantColor(left),
      top: dominantColor(top),
    };
    const key = JSON.stringify(edges);
    if (key === lastPageEdges || tab.id !== activeTabId) return;
    lastPageEdges = key;
    sendToUi('browser:page-edges', edges);
  } catch {
    // The page was closed or is not painted yet; try again next time.
  }
}

/** Sample now and again shortly after, once late content has painted. */
function samplePageEdgesSoon() {
  void samplePageEdges();
  setTimeout(() => void samplePageEdges(), 600);
  samplePageColorsSoon();
}

// ------------------------------------------------- liquid glass page colors

/** Hue in degrees (0-360) of an RGB color. */
function hueOf(r: number, g: number, b: number) {
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (!delta) return 0;
  const h =
    max === r
      ? ((g - b) / delta) % 6
      : max === g
        ? (b - r) / delta + 2
        : (r - g) / delta + 4;
  return (h * 60 + 360) % 360;
}

/**
 * The page's main colors for the liquid glass light: the vivid colors that
 * cover the most of it, up to three with clearly different hues. A page
 * with none (plain white or black) gives just its main color.
 */
function pagePalette(image: NativeImage): string[] {
  const bitmap = image.resize({ width: 48, quality: 'good' }).toBitmap(); // BGRA
  const buckets = new Map<
    number,
    { n: number; r: number; g: number; b: number }
  >();
  let total = 0;
  for (let i = 0; i + 3 < bitmap.length; i += 4) {
    const b = bitmap[i];
    const g = bitmap[i + 1];
    const r = bitmap[i + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bucket = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bucket.n++;
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    buckets.set(key, bucket);
    total++;
  }
  const colors = [...buckets.values()].map((bucket) => {
    const r = bucket.r / bucket.n;
    const g = bucket.g / bucket.n;
    const b = bucket.b / bucket.n;
    const max = Math.max(r, g, b);
    return {
      r,
      g,
      b,
      n: bucket.n,
      saturation: max ? (max - Math.min(r, g, b)) / max : 0,
      value: max / 255,
      hue: hueOf(r, g, b),
    };
  });
  const hex = (c: { r: number; g: number; b: number }) =>
    `#${[c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
  const vivid = colors
    .filter((c) => c.saturation > 0.25 && c.value > 0.2 && c.n >= total * 0.002)
    .sort((a, b) => b.n * b.saturation - a.n * a.saturation);
  const picked: typeof colors = [];
  for (const color of vivid) {
    const apart = picked.every((p) => {
      const distance = Math.abs(p.hue - color.hue);
      return Math.min(distance, 360 - distance) > 30;
    });
    if (apart) picked.push(color);
    if (picked.length === 3) break;
  }
  if (picked.length) return picked.map(hex);
  const main = colors.sort((a, b) => b.n - a.n)[0];
  return main ? [hex(main)] : [];
}

let lastPageColors = '';
/** While the page's colors keep changing: a sample every 250 ms. */
const PAGE_COLORS_FAST_MS = 250;
/** While they stay the same: every 750 ms, so a still page costs little. */
const PAGE_COLORS_SLOW_MS = 750;
/** How long after a change the fast rate is kept. */
const PAGE_COLORS_FAST_FOR_MS = 3000;
let pageColorsLoop: ReturnType<typeof setTimeout> | null = null;
let pageColorsChangedAt = 0;
let samplingPageColors = false;

/** Glass is on with "Open website" colors, so page colors are needed. */
function pageColorsWanted() {
  return (
    settings.liquidGlass &&
    settings.glassColors === 'page' &&
    settings.theme !== 'oled'
  );
}

/** A palette's identity, ignoring tiny changes (noise, video grain). */
function paletteKey(colors: string[] | null) {
  if (!colors) return 'none';
  return colors
    .map((hex) =>
      [1, 3, 5]
        .map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) / 12))
        .join(','),
    )
    .join('|');
}

/**
 * Sends the open website's main colors to the UI, or null when no website
 * is showing (new tab page, settings): the glass then uses the accent.
 * One small picture of the visible page; nothing leaves this computer.
 */
async function samplePageColors() {
  if (!pageColorsWanted() || samplingPageColors) return;
  if (!window || window.isDestroyed() || window.isMinimized()) return;
  if (!window.isVisible()) return;
  samplingPageColors = true;
  try {
    const tab = activeTab();
    const contents = tab ? pageOf(tab) : null;
    let colors: string[] | null = null;
    if (tab && contents && pageShouldShow(tab) && !htmlFullScreen) {
      // Covered by other windows, Chromium stops drawing the page and a
      // picture would be a blank gray: keep the last real colors instead.
      // A busy page may answer late: never let it hold up the loop.
      const shown = await Promise.race([
        contents
          .executeJavaScript('document.visibilityState', false)
          .catch(() => 'hidden'),
        wait(250).then(() => 'busy'),
      ]);
      if (shown !== 'visible') return;
      // Times out (null) if no picture comes: keep the last colors too.
      const picture = await capture(contents);
      if (!picture || tab.id !== activeTabId) return;
      colors = pagePalette(picture);
    }
    const key = paletteKey(colors);
    if (key === lastPageColors) return;
    lastPageColors = key;
    pageColorsChangedAt = Date.now();
    sendToUi('terra:page-colors', colors);
  } finally {
    samplingPageColors = false;
  }
}

/**
 * Real time: keeps sampling while "Open website" glass is in use, fast
 * while the colors are changing (scrolling, video, loading) and slower
 * once they settle. Stops by itself when the option is off.
 */
function runPageColorsLoop() {
  if (pageColorsLoop) clearTimeout(pageColorsLoop);
  pageColorsLoop = null;
  if (!pageColorsWanted() || !window || window.isDestroyed()) return;
  const changing = Date.now() - pageColorsChangedAt < PAGE_COLORS_FAST_FOR_MS;
  pageColorsLoop = setTimeout(
    () => {
      void samplePageColors().finally(runPageColorsLoop);
    },
    changing ? PAGE_COLORS_FAST_MS : PAGE_COLORS_SLOW_MS,
  );
}

/**
 * Something changed (a page loaded, another tab, a resize): sample almost
 * right away and keep the fast rate for a while.
 */
function samplePageColorsSoon() {
  if (!pageColorsWanted()) {
    runPageColorsLoop(); // stops it
    return;
  }
  pageColorsChangedAt = Date.now();
  if (pageColorsLoop) clearTimeout(pageColorsLoop);
  pageColorsLoop = setTimeout(() => {
    void samplePageColors().finally(runPageColorsLoop);
  }, 80);
}

function activateTab(id: number) {
  const tab = findTab(id);
  if (!tab) return;
  if (activeTabId !== id) sendToUi('terra:find-close', null);
  if (activeTabId !== id && activeTabId !== null) {
    previousTabId = activeTabId;
    const old = findTab(activeTabId);
    if (old) old.lastShown = Date.now();
  }
  activeTabId = id;
  // A tab from another space (a link, a bookmark): that space opens.
  if (tab.spaceId !== activeSpaceId) {
    activeSpaceId = tab.spaceId;
    persistSpaces();
  }
  spaceActiveTab.set(tab.spaceId, id);
  settingsOpen = false;
  wakeTab(tab);
  const partner = findTab(splitPartnerOf(id) ?? -1);
  if (partner) wakeTab(partner);
  sendNotice();
  layout();
  sendTabs();
  sendState();
  updateWindowTitle();
  if (tab.isNewTab) focusAddressBar();
  else pageOf(tab)?.focus();
  const page = pageOf(tab);
  if (page) selectExtensionTab(page);
}

/** Opens the full-window panel on one page (e.g. History). */
function showPanelPage(page: PanelPage) {
  setSettingsOpen(true);
  sendToUi('browser:show-page', page);
}

function setSettingsOpen(open: boolean) {
  if (settingsOpen === open) return;
  settingsOpen = open;
  layout();
  sendTabs();
  sendSettings();
  updateWindowTitle();
  if (open) uiContents()?.focus();
  else if (activeTab()?.isNewTab) focusAddressBar();
  else activeContents()?.focus();
}

// ---- Google account (Settings → Navigation). Signing in is just Google's
// own sign-in page in a tab: its cookies stay in Terra's session, so Google
// keeps your searches in your account (Web & App Activity). Terra itself
// sends nothing; it only asks Google which account is signed in, and only
// once a Google sign-in cookie exists.
const GOOGLE_SIGN_IN =
  'https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fwww.google.com%2F';
const GOOGLE_SIGN_OUT =
  'https://accounts.google.com/Logout?continue=https%3A%2F%2Fwww.google.com%2F';

// Google's sign-in refuses browsers it doesn't know ("This browser or app
// may not be secure"). Terra's engine is Chrome's, but its brand list
// ("client hints") says only "Chromium". Every request also names "Google
// Chrome", like Chrome itself; tab-preload.ts does the same for the page's
// scripts and fills in window.chrome.
const CHROME_VERSION = process.versions.chrome;

/** Adds "Google Chrome" to a sec-ch-ua brand list (major or full versions). */
function withChromeBrand(list: string, full: boolean) {
  if (/"Google Chrome"/.test(list)) return list;
  const version = full ? CHROME_VERSION : CHROME_VERSION.split('.')[0];
  return `${list}, "Google Chrome";v="${version}"`;
}

/**
 * Changes to every request's headers (the only listener this session can
 * have): the brand list says "Google Chrome" like Chrome's own (sites
 * refuse browsers they don't know), and "Sec-GPC" when asked for.
 */
function signInHeaders(ses: Session, isPrivate: boolean) {
  ses.webRequest.onBeforeSendHeaders(
    { urls: ['http://*/*', 'https://*/*'] },
    (details, callback) => {
      const headers = details.requestHeaders;
      let changed = false;
      for (const name of Object.keys(headers)) {
        const lower = name.toLowerCase();
        if (lower === 'sec-ch-ua') {
          headers[name] = withChromeBrand(headers[name], false);
          changed = true;
        } else if (lower === 'sec-ch-ua-full-version-list') {
          headers[name] = withChromeBrand(headers[name], true);
          changed = true;
        }
      }
      if (settings.sendGpc) {
        headers['Sec-GPC'] = '1';
        changed = true;
      }
      // Private tabs never send cookies to a site embedded in another one.
      if (isPrivate && isThirdParty(details)) {
        for (const name of Object.keys(headers)) {
          if (name.toLowerCase() === 'cookie') delete headers[name];
        }
        changed = true;
      }
      callback(changed ? { requestHeaders: headers } : {});
    },
  );
}

/**
 * The site of a host: its last two labels, or three under a two-letter
 * country domain with a short second level (example.co.uk).
 */
function siteOf(host: string) {
  if (/^[\d.]+$|:/.test(host)) return host;
  const labels = host.split('.');
  const take =
    labels.length > 2 &&
    labels[labels.length - 1].length === 2 &&
    labels[labels.length - 2].length <= 3
      ? 3
      : 2;
  return labels.slice(-take).join('.');
}

/** Whether a request belongs to a site other than the page it is part of. */
function isThirdParty(details: {
  url: string;
  resourceType: string;
  webContents?: WebContents;
}) {
  if (details.resourceType === 'mainFrame') return false;
  try {
    const top = details.webContents?.getURL();
    if (!top || !/^https?:/i.test(top)) return false;
    return (
      siteOf(new URL(details.url).hostname) !== siteOf(new URL(top).hostname)
    );
  } catch {
    return false;
  }
}

/** Adds a Content-Security-Policy to a response (next to any it has). */
function addPolicy(headers: Record<string, string[]>, policy: string) {
  const name =
    Object.keys(headers).find(
      (n) => n.toLowerCase() === 'content-security-policy',
    ) ?? 'Content-Security-Policy';
  headers[name] = [...(headers[name] ?? []), policy];
}

/**
 * What the sessions do to every response: a site the user blocked
 * JavaScript or images for gets a policy that forbids them (it applies from
 * the next load), and private tabs drop cookies a site embedded in another
 * one tries to set.
 */
function setUpResponseHeaders(ses: Session, isPrivate: boolean) {
  ses.webRequest.onHeadersReceived(
    { urls: ['http://*/*', 'https://*/*'] },
    (details, callback) => {
      const headers = details.responseHeaders;
      if (!headers) return callback({});
      let changed = false;
      if (isPrivate && isThirdParty(details)) {
        for (const name of Object.keys(headers)) {
          if (name.toLowerCase() === 'set-cookie') {
            delete headers[name];
            changed = true;
          }
        }
      }
      if (
        details.resourceType === 'mainFrame' ||
        details.resourceType === 'subFrame'
      ) {
        const origin = originOf(details.url);
        const blocks = (name: string) =>
          decisionFor(isPrivate, origin, name) === 'block';
        if (blocks('javascript')) {
          addPolicy(headers, "script-src 'none'");
          changed = true;
        }
        if (blocks('images')) {
          addPolicy(headers, "img-src 'none'");
          changed = true;
        }
      }
      callback(changed ? { responseHeaders: headers } : {});
    },
  );
}

/** Languages for sites and spell check: the setting, or Windows' own. */
function currentLanguages() {
  const chosen = settings.languages
    ? settings.languages.split(', ')
    : app.getPreferredSystemLanguages();
  return chosen.length ? chosen : ['en-US'];
}

function applyLanguages() {
  const languages = currentLanguages();
  const sessions = [session.defaultSession];
  if (privateSessionReady) {
    sessions.push(session.fromPartition(PRIVATE_PARTITION));
  }
  for (const ses of sessions) {
    ses.setUserAgent(ses.getUserAgent(), languages.join(','));
    const available = new Set(ses.availableSpellCheckerLanguages);
    const spelling = languages.filter((code) => available.has(code));
    if (spelling.length) ses.setSpellCheckerLanguages(spelling);
  }
}

/** DNS over HTTPS where the system's DNS provider supports it. */
function applySecureDns() {
  app.configureHostResolver({
    secureDnsMode: settings.secureDns ? 'automatic' : 'off',
  });
}

function openGooglePage(url: string) {
  setSettingsOpen(false);
  createTab(url);
}

async function googleAccount(): Promise<GoogleAccount | null> {
  try {
    const ses = session.defaultSession;
    const cookies = await ses.cookies.get({
      domain: 'google.com',
      name: 'SID',
    });
    if (!cookies.length) return null;
    const response = await ses.fetch(
      'https://accounts.google.com/ListAccounts?gpsia=1&source=ChromiumBrowser&json=standard',
      { method: 'POST', credentials: 'include' },
    );
    if (!response.ok) return null;
    // ["gaia.l.a.r", [["gaia.l.a", 1, name, email, photo, 1, 1, 0, 0,
    //   valid, id, ..., signedOut], ...]]
    const [, accounts] = (await response.json()) as [string, unknown[][]];
    const account = accounts?.find(
      (entry) =>
        typeof entry[3] === 'string' && entry[9] === 1 && entry[14] !== 1,
    );
    if (!account) return null;
    return {
      email: account[3] as string,
      name: typeof account[2] === 'string' ? account[2] : '',
    };
  } catch {
    return null;
  }
}

/** Tells the UI when Google's sign-in cookie comes or goes. */
function watchGoogleSignIn() {
  let timer: ReturnType<typeof setTimeout> | null = null;
  session.defaultSession.cookies.on('changed', (_event, cookie) => {
    if (
      cookie.name !== 'SID' ||
      !/(^|\.)google\.com$/.test(cookie.domain ?? '')
    ) {
      return;
    }
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => sendToUi('terra:google-changed', null), 1000);
  });
}

async function clearBrowsingData(options: ClearOptions) {
  const since =
    options.range === 'all' ? 0 : Date.now() - CLEAR_RANGES[options.range];
  if (options.cookies) await session.defaultSession.clearStorageData();
  if (options.cache) await session.defaultSession.clearCache();
  if (options.history) {
    if (since === 0) clearHistory();
    else clearHistorySince(since);
    closedTabs = [];
    persistSession();
  }
  if (options.downloads) {
    if (since === 0) clearDownloads();
    else clearDownloadsSince(since);
  }
}

/** A tab's web page, not placed or shown yet. */
function makeTabView(isPrivate: boolean) {
  const view = new WebContentsView({
    webPreferences: {
      // Hosts the dark mode forcer and the password helper; exposes
      // nothing to websites.
      preload: path.join(__dirname, 'tab-preload.cjs'),
      // The password helper also runs inside frames (sign-ins in iframes).
      // The preload keeps everything else to the top page.
      nodeIntegrationInSubFrames: true,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      // Built-in PDF viewer.
      plugins: true,
      spellcheck: true,
      // Like Chrome: sound waits until the user has clicked or pressed a key
      // in the page (Electron's own default lets everything play at once).
      autoplayPolicy: 'document-user-activation-required',
      // Private tabs live in a session that is only kept in memory.
      ...(isPrivate ? { partition: PRIVATE_PARTITION } : {}),
    },
  });
  view.setBackgroundColor(tabBackground());
  view.setVisible(false);
  return view;
}

// ---------------------------------------------------------------- sleeping tabs

/** Loads a tab that isn't loaded (restored, or asleep). */
function wakeTab(tab: Tab) {
  const url = tab.lazyUrl;
  if (!url) return;
  tab.lazyUrl = null;
  const contents = pageOf(tab);
  if (!contents) return;
  const history = tab.sleptHistory;
  tab.sleptHistory = null;
  if (history?.entries.length) {
    // Back and forward work as before it slept.
    contents.navigationHistory
      .restore({ entries: history.entries, index: history.index })
      .catch(() => contents.loadURL(url).catch(() => {}));
  } else {
    contents.loadURL(url).catch(() => {});
  }
}

/** Whether a tab may go to sleep now (it isn't seen, heard or busy). */
function canSleep(tab: Tab) {
  const contents = pageOf(tab);
  return (
    !!contents &&
    !tab.lazyUrl &&
    !tab.isNewTab &&
    !pageShouldShow(tab) &&
    tab.id !== activeTabId &&
    tab.id !== splitPartnerOf(activeTabId) &&
    !tab.audible &&
    !contents.isCurrentlyAudible() &&
    !tab.autoRefresh &&
    !contents.isDevToolsOpened() &&
    /^(https?|file):/i.test(shownUrl(tab))
  );
}

/**
 * Frees a tab's memory: its page is closed and replaced by an empty one,
 * keeping the title, icon and back/forward history. It loads again when
 * it's opened.
 */
function sleepTab(tab: Tab) {
  const win = window;
  const contents = pageOf(tab);
  if (!win || win.isDestroyed() || !contents || !canSleep(tab)) return;
  const url = shownUrl(tab);
  const history = contents.navigationHistory;
  const entries = history.getAllEntries();
  // An error page in the history would come back as itself: skip it.
  tab.sleptHistory = entries.some((e) => e.url.startsWith('data:'))
    ? null
    : { entries, index: history.getActiveIndex() };
  tab.lazyUrl = url;
  tab.failedUrl = null;
  dropNotices(tab.id);

  const old = tab.view;
  const index = win.contentView.children.indexOf(old);
  tab.view = makeTabView(tab.isPrivate);
  win.contentView.addChildView(tab.view, index === -1 ? undefined : index);
  win.contentView.removeChildView(old);
  wireTab(tab);
  if (!contents.isDestroyed()) contents.close();
  sendTabs();
}

/** Every half minute: tabs unused for "Sleep unused tabs" go to sleep. */
function sleepUnusedTabs() {
  const minutes = settings.sleepTabsAfter;
  if (!minutes) return;
  const cutoff = Date.now() - minutes * 60_000;
  for (const tab of tabs) {
    if (tab.lastShown < cutoff && canSleep(tab)) sleepTab(tab);
  }
}

/** Puts every tab but the ones on screen to sleep right away. */
function sleepOtherTabs() {
  for (const tab of tabs) if (canSleep(tab)) sleepTab(tab);
}

/** The sidebar's trash button: closes the open space's asleep tabs (not pinned ones). */
function closeAsleepTabs() {
  const asleep = spaceTabs(activeSpaceId).filter(
    (tab) => tab.lazyUrl && !tab.pinned && tab.id !== activeTabId,
  );
  for (const tab of asleep) closeTab(tab.id);
}

/** Opens a tab. With no URL it shows the clean search page. */
function createTab(
  url: string | null,
  options: {
    activate?: boolean;
    nextToActive?: boolean;
    /** First of the unpinned tabs (scrolling past the top). */
    atTop?: boolean;
    isPrivate?: boolean;
    pinned?: boolean;
    /** Restored tab: show it, but load only when it's opened. */
    lazyTitle?: string;
    /** The space it goes in (default: the open one). */
    spaceId?: string;
    /** Its back/forward history (reopened or restored tab). */
    history?: SavedHistory;
  } = {},
) {
  const win = window;
  if (!win || win.isDestroyed()) return null;
  const { activate = true, nextToActive = false } = options;
  const isPrivate = options.isPrivate === true;
  if (isPrivate) setUpPrivateSession();

  const view = makeTabView(isPrivate);
  const spaceId =
    options.spaceId && spaces.some((s) => s.id === options.spaceId)
      ? options.spaceId
      : activeSpaceId;

  const tab: Tab = {
    id: nextTabId++,
    view,
    title: '',
    favicon: null,
    failedUrl: null,
    retryUrl: null,
    failures: 0,
    isNewTab: !url,
    focusAddressOnLoad: false,
    historyId: null,
    pinned: options.pinned === true,
    audible: false,
    autoRefresh: false,
    autoRefreshTimer: null,
    isPrivate,
    lazyUrl: options.lazyTitle !== undefined ? url : null,
    sleptHistory: options.history ?? null,
    lastShown: Date.now(),
    lastInput: 0,
    blockedPopups: [],
    mutedBySite: false,
    capturing: [],
    lastDownload: 0,
    burstWaiting: [],
    httpFallback: null,
    certError: false,
    dialogCount: 0,
    dialogsBlocked: false,
    spaceId,
  };
  if (options.lazyTitle) tab.title = options.lazyTitle;

  const list = spaceTabs(spaceId);
  const activeIndex = list.findIndex((t) => t.id === activeTabId);
  const pinnedCount = list.filter((t) => t.pinned).length;
  if (tab.pinned || options.atTop) {
    list.splice(pinnedCount, 0, tab);
  } else if (nextToActive && activeIndex !== -1) {
    // Like Chrome: links open right below the tab they came from.
    list.splice(Math.max(pinnedCount, activeIndex + 1), 0, tab);
  } else {
    list.push(tab);
  }
  setSpaceOrder(spaceId, list);

  win.contentView.addChildView(view);
  wireTab(tab);

  if (url && !tab.lazyUrl) {
    const contents = view.webContents;
    const history = tab.sleptHistory;
    tab.sleptHistory = null;
    // A reopened tab gets its Back and Forward pages back.
    (history
      ? contents.navigationHistory
          .restore({ entries: history.entries, index: history.index })
          .catch(() => contents.loadURL(url))
      : contents.loadURL(url)
    ).catch(() => {
      // Load errors are shown by the did-fail-load handler.
    });
  }

  if (activate) activateTab(tab.id);
  else sendTabs();
  return tab;
}

function closeTab(id: number) {
  const found = findTab(id);
  if (!found) return;
  // Where it was among its space's tabs: the next one there takes over.
  const index = spaceTabs(found.spaceId).indexOf(found);
  const [tab] = tabs.splice(tabs.indexOf(found), 1);
  if (tab.autoRefreshTimer) clearTimeout(tab.autoRefreshTimer);
  if (split && (split.left === id || split.right === id)) split = null;
  if (previousTabId === id) previousTabId = null;
  dropNotices(tab.id);

  const url = shownUrl(tab);
  if (isWebUrl(url) && !tab.isPrivate) {
    closedTabs.push({
      url,
      title: tabTitle(tab),
      history: historyOf(tab, url),
    });
    closedTabs = closedTabs.slice(-MAX_CLOSED_TABS);
  }

  if (window && !window.isDestroyed()) {
    window.contentView.removeChildView(tab.view);
  }
  pageOf(tab)?.close();
  if (tab.isPrivate && !tabs.some((t) => t.isPrivate)) clearPrivateSession();

  if (tabs.length === 0) {
    // Closing the last tab closes the window, like other browsers.
    activeTabId = null;
    window?.close();
    return;
  }

  if (activeTabId === id) {
    // Prefer the tab below the closed one, otherwise the one above. The
    // space's last tab gone: it gets a new tab page (other spaces have tabs).
    const rest = spaceTabs(tab.spaceId);
    if (rest.length) activateTab(rest[Math.min(index, rest.length - 1)].id);
    else createTab(settings.homePage || null, { spaceId: tab.spaceId });
  } else {
    layout();
    sendTabs();
  }
}

/** Drag and drop in the sidebar: `toIndex` counts the open space's tabs. */
function moveTab(id: number, toIndex: number) {
  const moved = findTab(id);
  if (!moved) return;
  const list = spaceTabs(moved.spaceId);
  const from = list.indexOf(moved);
  const [tab] = list.splice(from, 1);
  // toIndex counts the moved tab in its old place, so adjust when moving down.
  const pinnedCount = list.filter((t) => t.pinned).length;
  // Pinned tabs stay above the others.
  const [min, max] = tab.pinned ? [0, pinnedCount] : [pinnedCount, list.length];
  const target = Math.max(
    min,
    Math.min(max, from < toIndex ? toIndex - 1 : toIndex),
  );
  list.splice(target, 0, tab);
  setSpaceOrder(tab.spaceId, list);
  sendTabs();
}

function togglePin(id: number) {
  const tab = findTab(id);
  if (!tab) return;
  const list = spaceTabs(tab.spaceId);
  list.splice(list.indexOf(tab), 1);
  tab.pinned = !tab.pinned;
  // Pinning puts it last among pinned tabs; unpinning, first of the rest.
  const pinnedCount = list.filter((t) => t.pinned).length;
  list.splice(pinnedCount, 0, tab);
  setSpaceOrder(tab.spaceId, list);
  sendTabs();
}

/** "Play sound: Block" for a site mutes its tab; changing it undoes that. */
function applySiteSound(tab: Tab) {
  const contents = pageOf(tab);
  if (!contents || contents.isDestroyed()) return;
  const blocked =
    decisionFor(tab.isPrivate, originOf(contents.getURL()), 'sound') ===
    'block';
  if (blocked && !contents.isAudioMuted()) {
    contents.setAudioMuted(true);
    tab.mutedBySite = true;
    sendTabs();
  } else if (!blocked && tab.mutedBySite) {
    contents.setAudioMuted(false);
    tab.mutedBySite = false;
    sendTabs();
  }
}

/** Sets (or, with null, clears) what a site may do; some need a reload. */
function setSiteDecision(
  tab: Tab,
  origin: string,
  name: string,
  decision: PermissionDecision | null,
) {
  if (decision) {
    rememberDecision(tab.isPrivate, origin, name, decision);
  } else if (tab.isPrivate) {
    privateDecisions.delete(`${origin} ${name}`);
  } else {
    resetSite(origin, name);
  }
  if (name === 'sound') applySiteSound(tab);
  if (name === 'javascript' || name === 'images') pageOf(tab)?.reload();
}

function toggleMute(id: number) {
  const contents = pageOf(findTab(id));
  if (!contents) return;
  contents.setAudioMuted(!contents.isAudioMuted());
  sendTabs();
}

function duplicateTab(id: number) {
  const tab = findTab(id);
  const url = tab ? shownUrl(tab) : '';
  if (!tab || !url) return;
  createTab(url, { nextToActive: true, isPrivate: tab.isPrivate });
}

function newPrivateTab() {
  createTab(null, { isPrivate: true });
  focusAddressBar();
}

function cycleTab(step: number) {
  const list = spaceTabs();
  if (list.length < 2) return;
  const index = list.findIndex((tab) => tab.id === activeTabId);
  activateTab(list[(index + step + list.length) % list.length].id);
}

/** Ctrl+1..8: that tab of the open space; -1 is the last one. */
function goToTab(index: number) {
  const list = spaceTabs();
  const tab = index < 0 ? list[list.length - 1] : list[index];
  if (tab) activateTab(tab.id);
}

function newTab() {
  const tab = createTab(settings.homePage || null);
  // A loading website can grab keyboard focus; keep it in the address bar.
  if (tab && !tab.isNewTab) tab.focusAddressOnLoad = true;
  focusAddressBar();
}

/** The empty new tab page "Scroll through tabs" opened past the top. */
let scrolledNewTabId: number | null = null;

/**
 * "Scroll through tabs": one wheel step over the sidebar (-1 up, 1 down).
 * Scrolling up past the first tab opens a fresh new tab page (search) at
 * the top; scrolling on without using it tidies it away again, so no
 * empty tabs pile up.
 */
function scrollTabs(step: number) {
  const list = spaceTabs();
  const index = list.findIndex((t) => t.id === activeTabId);
  const current = list[index];
  if (!current) return;
  if (step < 0 && index === 0) {
    if (current.isNewTab) return; // already on a fresh new tab page
    const tab = createTab(null, { atTop: true });
    scrolledNewTabId = tab?.id ?? null;
    focusAddressBar();
    return;
  }
  const next = list[index + step];
  if (!next) return;
  activateTab(next.id);
  if (current.id === scrolledNewTabId) {
    scrolledNewTabId = null;
    if (current.isNewTab) closeTab(current.id);
  }
}

function reopenClosedTab() {
  const closed = closedTabs.pop();
  if (!closed) return;
  createTab(closed.url, { history: closed.history ?? undefined });
  persistSession();
}

/** Same as --duration in index.css: the sidebar slide's length. */
const SLIDE_MS = 150;
/** The web page is swapped for a picture while the sidebar slides. */
let sidebarSliding = false;
/** The picture is being taken: clicks meanwhile wait for it, then flip. */
let slidePreparing: Promise<void> | null = null;
let slideEndTimer: ReturnType<typeof setTimeout> | null = null;
let slideShotShown: (() => void) | null = null;
/** Where the page is right now while it moves with the sidebar. */
let liveBounds: Rect | null = null;
let liveTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Compact <-> normal sidebar. The UI slides the width; the web page is a
 * separate layer that can't follow frame by frame, so for the slide it's
 * replaced by a picture of itself in the UI, then put back at its new size.
 *
 * Every click flips right away, even mid-slide: the slide just turns around
 * from where it is (it's a CSS transition), and the page comes back once
 * the clicking stops. So it can be clicked as fast as anyone likes.
 */
async function toggleSidebar() {
  if (slidePreparing) await slidePreparing;
  // Someone is typing in the web page (it has the keyboard focus): don't
  // swap it for a picture, which would take the focus and drop keys. Move
  // the real page along with the sidebar instead.
  const tab = activeTab();
  const contents = pageOf(tab);
  const typingInPage =
    !sidebarSliding &&
    !!window &&
    !!tab &&
    !!contents &&
    pageShouldShow(tab) &&
    // A split view is two pages: they move live too (the picture is one).
    (contents.isFocused() ||
      liveTimer !== null ||
      splitPartnerOf(activeTabId) !== null) &&
    !systemPreferences.getAnimationSettings().prefersReducedMotion;
  if (typingInPage && window) {
    const from = liveBounds ?? pageBounds(window);
    settings.sidebarCollapsed = !settings.sidebarCollapsed;
    saveSettings();
    sendTabs();
    sendSettings();
    slidePageLive(from, pageBounds(window));
    return;
  }
  if (!sidebarSliding && window) {
    slidePreparing = coverPageForSlide();
    await slidePreparing;
    slidePreparing = null;
  }
  settings.sidebarCollapsed = !settings.sidebarCollapsed;
  saveSettings();
  sendTabs();
  sendSettings();
  if (!sidebarSliding) {
    layout();
    return;
  }
  if (slideEndTimer) clearTimeout(slideEndTimer);
  slideEndTimer = setTimeout(() => void endSlide(), SLIDE_MS + 32);
}

/** CSS's "ease" curve, cubic-bezier(0.25, 0.1, 0.25, 1): the UI's slide. */
function cssEase(t: number) {
  const curve = (a: number, b: number, u: number) =>
    3 * a * u * (1 - u) ** 2 + 3 * b * u * u * (1 - u) + u ** 3;
  let low = 0;
  let high = 1;
  let u = t;
  for (let i = 0; i < 20; i++) {
    u = (low + high) / 2;
    if (curve(0.25, 0.25, u) < t) low = u;
    else high = u;
  }
  return curve(0.1, 1, u);
}

/**
 * Moves the visible web page from one place to another on the same curve
 * and in the same time as the sidebar's CSS slide, keeping it visible and
 * focused. A new toggle mid-way starts again from where the page is.
 */
function slidePageLive(from: Rect, to: Rect) {
  if (liveTimer) clearInterval(liveTimer);
  // Starts right away: the UI's slide starts as soon as it hears about it,
  // and the page has the longer way to go (a native move per step).
  const start = Date.now();
  const step = () => {
    const progress = Math.min(1, Math.max(0, (Date.now() - start) / SLIDE_MS));
    const eased = cssEase(progress);
    const mix = (a: number, b: number) => Math.round(a + (b - a) * eased);
    liveBounds = {
      x: mix(from.x, to.x),
      y: mix(from.y, to.y),
      width: mix(from.width, to.width),
      height: mix(from.height, to.height),
    };
    placePages(liveBounds);
    if (progress >= 1) {
      if (liveTimer) clearInterval(liveTimer);
      liveTimer = null;
      liveBounds = null;
      layout();
    }
  };
  liveBounds = from;
  liveTimer = setInterval(step, 8);
}

/** Shows a picture of the web page in its place and hides the real one. */
async function coverPageForSlide() {
  const tab = activeTab();
  const contents = pageOf(tab);
  if (
    !window ||
    !tab ||
    !contents ||
    !pageShouldShow(tab) ||
    systemPreferences.getAnimationSettings().prefersReducedMotion
  ) {
    return;
  }
  const picture = await capture(contents);
  if (!picture || !window || window.isDestroyed()) return;
  const shown = new Promise<void>((resolve) => {
    slideShotShown = resolve;
    setTimeout(resolve, 200);
  });
  sendToUi('terra:slide-shot', {
    image: `data:image/jpeg;base64,${picture.toJPEG(90).toString('base64')}`,
    bounds: pageBounds(window),
  });
  await shown;
  slideShotShown = null;
  sidebarSliding = true;
  layout();
}

/** The clicking stopped: the real page comes back at its new size. */
async function endSlide() {
  slideEndTimer = null;
  sidebarSliding = false;
  layout();
  // Let the page paint at its new size before the picture goes, unless a
  // new slide started meanwhile and needs it.
  await wait(48);
  if (!sidebarSliding && !slidePreparing) {
    sendToUi('terra:slide-shot-clear', null);
  }
}

// ---------------------------------------------------------------- dark mode

/** Tab background before a page paints: dark while the forcer is on. */
function tabBackground() {
  // Shown for a moment before a page paints. Match the color mode so new
  // pages never flash white in dark / OLED mode.
  if (settings.forceDark) return DARK_GRAY;
  return themeBackground(settings);
}

/**
 * The forcer itself lives in tab-preload.ts, inside each page, so it can
 * decide before the first paint. Here we only tell open pages when the
 * setting changes.
 */
function updateForcedDarkAll() {
  for (const tab of tabs) {
    if (!pageOf(tab)) continue;
    tab.view.setBackgroundColor(tabBackground());
    pageOf(tab)?.send('browser:force-dark', settings.forceDark);
  }
}

/** Hooks up all events for one tab's web page. */
function wireTab(tab: Tab) {
  const view = tab.view;
  const contents = view.webContents;
  if (window && !tab.isPrivate) {
    addExtensionTab(contents, window, activeContents());
  }
  const isActive = () => tab.id === activeTabId;

  // Split view: clicking into one of the two pages (or tabbing into it)
  // makes it the active tab (address bar, shortcuts), without moving
  // anything.
  const takeOverInSplit = () => {
    if (tab.view !== view || activeTabId === tab.id) return;
    if (splitPartnerOf(activeTabId) !== tab.id) return;
    previousTabId = activeTabId;
    activeTabId = tab.id;
    spaceActiveTab.set(tab.spaceId, tab.id);
    sendToUi('terra:find-close', null);
    sendNotice();
    sendTabs();
    sendState();
    updateWindowTitle();
  };
  contents.on('focus', takeOverInSplit);
  contents.on('input-event', (_event, input) => {
    if (
      input.type === 'mouseDown' ||
      input.type === 'keyDown' ||
      input.type === 'rawKeyDown' ||
      input.type === 'touchStart'
    ) {
      tab.lastInput = Date.now();
    }
    if (input.type === 'mouseDown') takeOverInSplit();
    // The divider is let go over a page.
    if (input.type === 'mouseUp') endSplitDrag();
  });

  const changed = () => {
    sendTabs();
    if (isActive()) {
      sendState();
      updateWindowTitle();
    }
  };

  contents.on('did-navigate', changed);
  contents.on('did-navigate-in-page', changed);

  // Speaker icon on tabs that play sound.
  contents.on('audio-state-changed', (event) => {
    tab.audible = event.audible;
    sendTabs();
  });

  contents.on('found-in-page', (_event, result) => {
    if (!isActive()) return;
    sendToUi('terra:find-result', {
      active: result.activeMatchOrdinal,
      total: result.matches,
    });
  });

  contents.on('context-menu', (_event, params) => {
    if (!window || window.isDestroyed()) return;
    const url = shownUrl(tab);
    showPageMenu(window, contents, params, {
      extensionItems: extensionMenuItems(contents, params),
      openTab: (link, options = {}) =>
        createTab(link, {
          nextToActive: true,
          activate: !options.background,
          isPrivate: options.private || tab.isPrivate,
        }),
      saveAs: (link) => {
        askNextDownload = true;
        contents.downloadURL(link);
      },
      search: (text) =>
        createTab(searchUrl(text), {
          nextToActive: true,
          isPrivate: tab.isPrivate,
        }),
      searchEngineName: SEARCH_ENGINES[settings.searchEngine].name,
      print: () => printPage(contents),
      savePage: () => void savePageAs(contents),
      viewSource: () => viewSource(tab),
      toggleBookmark: () => toggleBookmarkFor(tab),
      isBookmarked: isBookmarked(url),
      isPrivate: tab.isPrivate,
      shortcut: (action) =>
        settings.showShortcuts ? shownKey(settings.bindings[action]) : '',
    });
  });

  // Ctrl + mouse wheel.
  contents.on('zoom-changed', (_event, direction) =>
    changeZoomFor(tab, direction === 'in' ? 0.5 : -0.5),
  );

  // Each site opens at the zoom it had last time.
  contents.on('did-navigate', (_event, url) => applySiteZoom(tab, url));
  contents.on('did-navigate', () => applySiteSound(tab));

  // History: every page you go to, including in-page navigation on sites
  // like YouTube that change the address without reloading.
  const remember = (url: string) => {
    if (!isWebUrl(url) || tab.isPrivate) return;
    tab.historyId = recordVisit(url, contents.getTitle());
  };
  contents.on('did-navigate', (_event, url) => remember(url));
  contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (isMainFrame) remember(url);
  });
  contents.on('did-start-loading', changed);
  contents.on('did-stop-loading', changed);
  contents.on('did-stop-loading', () => {
    if (isActive()) samplePageEdgesSoon();
    if (tab.autoRefresh) scheduleAutoRefresh(tab);
  });

  contents.on('did-finish-load', () => {
    // A real page loaded: the next failure starts the waits over.
    if (!contents.getURL().startsWith('data:')) {
      tab.retryUrl = null;
      tab.failures = 0;
    }
    if (!tab.focusAddressOnLoad) return;
    tab.focusAddressOnLoad = false;
    if (isActive()) focusAddressBar();
  });

  contents.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || details.isSameDocument) return;
    dropNotices(tab.id, true);
    if (isWebUrl(details.url)) tab.certError = false;
    tab.blockedPopups = [];
    if (tab.capturing.length) setCapturing(tab, []);
    tab.dialogCount = 0;
    tab.dialogsBlocked = false;
    if (!details.url.startsWith('data:')) tab.failedUrl = null;
    if (tab.isNewTab) {
      // First website in this tab: swap the search page for the web page.
      tab.isNewTab = false;
      if (isActive()) {
        layout();
        contents.focus();
      }
    }
  });

  // A new page really loaded: forget the old title and icon. (Not on
  // did-start-navigation: a link that turns out to be a download never
  // leaves the page, and the tab would lose its title.)
  contents.on('did-navigate', () => {
    tab.favicon = null;
    tab.title =
      contents.getTitle() === contents.getURL() ? '' : contents.getTitle();
  });

  contents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      // -3 = ERR_ABORTED: the load was replaced by another one, not an error.
      if (!isMainFrame || errorCode === -3) return;
      // An address typed without "https://" for a site that has no https:
      // try plain http once instead of an error.
      if (
        tab.httpFallback === validatedURL &&
        HTTP_FALLBACK_ERRORS.has(errorCode)
      ) {
        tab.httpFallback = null;
        contents
          .loadURL(`http://${validatedURL.slice('https://'.length)}`)
          .catch(() => {});
        return;
      }
      tab.failedUrl = validatedURL;
      // A certificate that can't be trusted: say so, with a way through.
      if (
        errorCode <= -200 &&
        errorCode >= -299 &&
        /^https:/i.test(validatedURL)
      ) {
        tab.certError = true;
        contents
          .loadURL(certErrorPage(validatedURL, errorCode))
          .catch(() => {});
        return;
      }
      tab.failures = tab.retryUrl === validatedURL ? tab.failures + 1 : 0;
      tab.retryUrl = validatedURL;
      const retryIn = RETRY_ERRORS.has(errorCode)
        ? retryDelay(tab.failures)
        : null;
      contents
        .loadURL(errorPage(validatedURL, errorDescription, retryIn))
        .catch(() => {});
    },
  );

  contents.on('page-title-updated', (_event, title) => {
    tab.title = title;
    if (tab.historyId) updateVisitTitle(tab.historyId, title);
    changed();
  });

  contents.on('page-favicon-updated', (_event, favicons) => {
    tab.favicon =
      favicons.find((icon) => /^(https?:|data:image\/)/i.test(icon)) ?? null;
    // Bookmarks show the site's icon in the sidebar. Not from private tabs.
    if (tab.favicon && !tab.isPrivate) {
      setBookmarkFavicon(shownUrl(tab), tab.favicon);
    }
    sendTabs();
  });

  contents.on('before-input-event', (event, input) => {
    if (handleShortcut(input)) event.preventDefault();
  });

  contents.setWindowOpenHandler(({ url, disposition, features }) => {
    if (!isWebUrl(url)) {
      openOutsideLink(tab, url);
      return { action: 'deny' };
    }

    // Pop-up blocker: a page may open a tab or window only just after the
    // user clicked or pressed a key in it (a Ctrl+click or middle click is
    // the user's own doing). Others wait for "Always allow" for the site.
    if (
      decisionFor(tab.isPrivate, originOf(contents.getURL()), 'popups') ===
      'block'
    ) {
      return { action: 'deny' };
    }
    if (
      disposition !== 'background-tab' &&
      Date.now() - tab.lastInput > POPUP_GRACE_MS &&
      decisionFor(tab.isPrivate, originOf(contents.getURL()), 'popups') !==
        'allow'
    ) {
      blockPopup(tab, url);
      return { action: 'deny' };
    }

    // Real popups (window.open with a size), e.g. OAuth sign-in windows,
    // need to stay connected to the page that opened them.
    if (disposition === 'new-window' && window) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          ...popupBounds(features),
          parent: window,
          autoHideMenuBar: true,
          backgroundColor: '#ffffff',
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            autoplayPolicy: 'document-user-activation-required',
          },
        },
      };
    }

    // target="_blank" links, Ctrl+click, middle click: open as a new tab.
    createTab(url, {
      activate: disposition !== 'background-tab',
      nextToActive: true,
      isPrivate: tab.isPrivate,
    });
    return { action: 'deny' };
  });
  contents.on('did-create-window', (popup) => setUpPopup(popup, tab));
  setUpBluetooth(contents, tab.id);

  // A page asking "Leave site?" (unsaved changes): Electron shows nothing
  // by itself and keeps the page, so ask here. Closing the tab is not asked.
  contents.on('will-prevent-unload', (event) => {
    const options = {
      type: 'question' as const,
      buttons: ['Leave', 'Stay'],
      defaultId: 1,
      cancelId: 1,
      title: 'Leave site?',
      message: 'Leave site?',
      detail: 'Changes you made may not be saved.',
    };
    const choice =
      window && !window.isDestroyed()
        ? dialog.showMessageBoxSync(window, options)
        : dialog.showMessageBoxSync(options);
    if (choice === 0) event.preventDefault();
  });

  // A crashed page shows a page of its own (instead of staying blank); a
  // frozen page asks whether to wait.
  contents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || tab.view !== view) return;
    const url = contents.getURL();
    if (url.startsWith('data:')) return;
    tab.failedUrl = url;
    contents
      .loadURL(
        errorPage(
          url,
          'Something went wrong while showing this page.',
          null,
          'This page crashed',
        ),
      )
      .catch(() => {});
  });
  contents.on('unresponsive', () => {
    if (tab.view !== view) return;
    const site = hostLabel(originOf(contents.getURL())) || 'This page';
    void ask({
      kind: 'unresponsive',
      tabId: tab.id,
      text: `${site} isn't responding`,
      actions: [
        { id: 'wait', label: 'Wait' },
        { id: 'close', label: 'Close tab' },
      ],
    }).then((response) => {
      if (response.action === 'close') closeTab(tab.id);
    });
  });
  contents.on('responsive', () => {
    for (const n of notices.filter(
      (n) => n.tabId === tab.id && n.kind === 'unresponsive',
    )) {
      answerNotice(n.id, NO_ANSWER);
    }
  });

  contents.on('will-navigate', (event, url) => {
    if (isWebUrl(url)) return;
    // "Continue (unsafe)" on our own certificate page, and only there.
    if (
      url.startsWith('terra-proceed:') &&
      tab.certError &&
      contents.getURL().startsWith('data:text/html')
    ) {
      event.preventDefault();
      proceedAnyway(
        tab,
        decodeURIComponent(url.slice('terra-proceed:'.length)),
      );
      return;
    }
    // Local pages may link to other local files.
    if (/^file:/i.test(url) && /^file:/i.test(contents.getURL())) return;
    event.preventDefault();
    openOutsideLink(tab, url);
  });

  // Video/YouTube fullscreen: hide the sidebar and toolbar.
  contents.on('enter-html-full-screen', () => {
    htmlFullScreen = true;
    window?.setFullScreen(true);
    layout();
    sendTabs();
  });
  contents.on('leave-html-full-screen', () => {
    htmlFullScreen = false;
    window?.setFullScreen(false);
    layout();
    sendTabs();
  });

  // A page can close itself with window.close(). (Not a page put to sleep:
  // the tab has a new one by then.)
  contents.on('destroyed', () => {
    if (findTab(tab.id) && tab.view === view) closeTab(tab.id);
  });
}

/**
 * Links for other apps: email and phone links open right away; anything
 * else (spotify:, zoommtg:, ...) asks first.
 */
function openOutsideLink(tab: Tab, url: string) {
  if (/^(mailto|tel):/i.test(url)) {
    shell.openExternal(url).catch(() => {});
    return;
  }
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase();
  const ignored = [
    'javascript',
    'data',
    'about',
    'blob',
    'file',
    'chrome',
    'devtools',
    'view-source',
  ];
  if (!scheme || ignored.includes(scheme)) return;
  const site = hostLabel(originOf(shownUrl(tab))) || 'This page';
  void ask({
    kind: 'external',
    tabId: tab.id,
    text: `${site} wants to open a “${scheme}” link in another app`,
    actions: [
      { id: 'open', label: 'Open app' },
      { id: 'cancel', label: 'Cancel' },
    ],
  }).then((response) => {
    if (response.action === 'open') shell.openExternal(url).catch(() => {});
  });
}

/** "example.com" for "https://www.example.com". */
function hostLabel(origin: string) {
  try {
    return new URL(origin).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

// ---- Certificates the user chose to trust anyway. Kept until Terra closes,
// only for that host and that exact certificate (never saved).
const certExceptions = new Set<string>();
/** Hosts with an exception: their lock shows "not secure". */
const certHosts = new Set<string>();
/** The newest certificate that failed, per host. */
const lastBadCert = new Map<string, string>();

function proceedAnyway(tab: Tab, target: string) {
  let host = '';
  try {
    host = new URL(target).host;
  } catch {
    return;
  }
  const fingerprint = lastBadCert.get(host);
  if (!fingerprint) return;
  certExceptions.add(`${host} ${fingerprint}`);
  certHosts.add(host);
  tab.certError = false;
  pageOf(tab)
    ?.loadURL(target)
    .catch(() => {});
}

/** A page may open pop-ups this long after the user's last click or key. */
const POPUP_GRACE_MS = 5000;

/** Asks about pop-ups a page opened by itself (and keeps them meanwhile). */
function blockPopup(tab: Tab, url: string) {
  if (tab.blockedPopups.length < 20) tab.blockedPopups.push(url);
  const contents = pageOf(tab);
  const origin = originOf(contents?.getURL() ?? '');
  const site = hostLabel(origin) || 'This page';
  const count = tab.blockedPopups.length;
  void ask({
    kind: 'popup-blocked',
    tabId: tab.id,
    text:
      count === 1
        ? `${site} tried to open a pop-up`
        : `${site} tried to open ${count} pop-ups`,
    actions: [
      { id: 'allow', label: 'Always allow' },
      { id: 'close', label: 'Close' },
    ],
  }).then((response) => {
    // No answer: replaced by a newer question, or the page went elsewhere.
    if (response.action !== 'allow' && response.action !== 'close') return;
    const urls = tab.blockedPopups;
    tab.blockedPopups = [];
    if (response.action !== 'allow' || !origin) return;
    rememberDecision(tab.isPrivate, origin, 'popups', 'allow');
    for (const link of urls) {
      createTab(link, { nextToActive: true, isPrivate: tab.isPrivate });
    }
  });
}

/**
 * Size and place of a pop-up: what the site asked for in window.open's
 * features ("width=400,height=300,left=100"), kept inside the screen. The
 * default is 520x680 in the middle of Terra's window, below the question
 * bar so its questions stay visible.
 */
function popupBounds(features: string) {
  const asked = (name: string) => {
    const match = new RegExp(`(?:^|,)\\s*${name}\\s*=\\s*(-?\\d+)`, 'i').exec(
      features,
    );
    return match ? Number(match[1]) : null;
  };
  const parent = window && !window.isDestroyed() ? window.getBounds() : null;
  const area = screen.getDisplayMatching(
    parent ?? screen.getPrimaryDisplay().bounds,
  ).workArea;
  const clamp = (value: number, min: number, max: number) =>
    Math.max(min, Math.min(max, value));
  const width = clamp(asked('width') ?? 520, 240, area.width);
  const height = clamp(asked('height') ?? 680, 240, area.height);
  const left = asked('left');
  const top = asked('top');
  const around = parent ?? area;
  const x = left ?? Math.round(around.x + (around.width - width) / 2);
  const y =
    top ??
    Math.max(
      around.y + (parent ? 120 : 0),
      Math.round(around.y + (around.height - height) / 2),
    );
  return {
    width,
    height,
    x: clamp(x, area.x, area.x + area.width - width),
    y: clamp(y, area.y, area.y + area.height - height),
  };
}

/** Popup windows (e.g. "Sign in with Google") opened by websites. */
function setUpPopup(popup: BrowserWindow, opener: Tab) {
  popup.setMenuBarVisibility(false);
  const contents = popup.webContents;
  popupOpeners.set(contents, opener);
  contents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url)) createTab(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (!isWebUrl(url)) event.preventDefault();
  });
  // The pop-up has no address bar: its title says which site it is.
  const retitle = (title: string) => {
    if (popup.isDestroyed()) return;
    const host = hostLabel(originOf(contents.getURL()));
    popup.setTitle(host && title ? `${host} - ${title}` : host || title);
  };
  contents.on('page-title-updated', (event, title) => {
    event.preventDefault();
    retitle(title);
  });
  contents.on('did-navigate', () => retitle(contents.getTitle()));
  // A page that doesn't load shows the same page a tab does.
  contents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return;
      contents
        .loadURL(errorPage(validatedURL, errorDescription, null))
        .catch(() => {});
    },
  );
}

// ---------------------------------------------------------------- actions

function navigate(input: string) {
  const url = toUrl(input);
  const contents = activeContents();
  if (!url) return;
  if (!contents) {
    createTab(url);
    return;
  }
  // Typed without a scheme: https first, and plain http if the site has no
  // https at all (see did-fail-load).
  const tab = activeTab();
  if (tab) {
    tab.httpFallback =
      /^https:/i.test(url) && !/^[a-z][a-z0-9+.-]*:/i.test(input.trim())
        ? url
        : null;
  }
  contents.loadURL(url).catch(() => {});
  contents.focus();
}

function goBack() {
  const contents = activeContents();
  if (contents?.navigationHistory.canGoBack()) {
    contents.navigationHistory.goBack();
  }
}

function goForward() {
  const contents = activeContents();
  if (contents?.navigationHistory.canGoForward()) {
    contents.navigationHistory.goForward();
  }
}

function reload(ignoreCache = false) {
  const tab = activeTab();
  const contents = pageOf(tab);
  if (!tab || !contents) return;
  // On an error page, reload the site that failed, not the error page.
  if (tab.failedUrl && contents.getURL().startsWith('data:')) {
    contents.loadURL(tab.failedUrl).catch(() => {});
  } else if (ignoreCache) contents.reloadIgnoringCache();
  else contents.reload();
}

function changeZoom(delta: number | null) {
  const tab = activeTab();
  if (tab) changeZoomFor(tab, delta);
}

/** Zooms a tab and remembers the zoom for its site. */
function changeZoomFor(tab: Tab, delta: number | null) {
  const contents = pageOf(tab);
  if (!contents || tab.isNewTab) return;
  const level = Math.max(
    -5,
    Math.min(5, delta === null ? 0 : contents.getZoomLevel() + delta),
  );
  contents.setZoomLevel(level);
  if (!tab.isPrivate) setZoom(originOf(contents.getURL()), level);
  if (tab.id === activeTabId) sendState();
}

function applySiteZoom(tab: Tab, url: string) {
  const contents = pageOf(tab);
  const origin = originOf(url);
  if (!contents || !origin || tab.isPrivate) return;
  const level = getZoom(origin);
  if (contents.getZoomLevel() !== level) contents.setZoomLevel(level);
  if (tab.id === activeTabId) sendState();
}

// ---------------------------------------------------------------- page actions

/** What was last searched for, so F3 / Ctrl+G can go to the next match. */
let lastFindText = '';

function findAgain(forward: boolean) {
  const tab = activeTab();
  const contents = activeContents();
  if (!lastFindText || !tab || tab.isNewTab || !contents || settingsOpen) {
    return openFind();
  }
  // Like Chrome, the find bar has the focus (a focused page moves its own
  // selection and the matches skip around).
  uiContents()?.focus();
  // Electron's findNext is true for a new search, false for the next match.
  contents.findInPage(lastFindText, { forward, findNext: false });
}

function openFind() {
  const tab = activeTab();
  if (!tab || tab.isNewTab || settingsOpen || !pageOf(tab)) return;
  uiContents()?.focus();
  sendToUi('terra:find-open', null);
}

function toggleBookmarkFor(tab: Tab | null) {
  const url = tab ? shownUrl(tab) : '';
  if (!tab || !/^(https?|file):/i.test(url)) return;
  toggleBookmark(url, tabTitle(tab), tab.isPrivate ? null : tab.favicon);
  sendState();
}

/**
 * A bookmark in the sidebar was clicked: go to its tab if it's open,
 * otherwise open it in the new tab page you're on, or in a new tab.
 */
function openBookmark(id: string, inNewTab: boolean) {
  const bookmark = getBookmarks().find((b) => b.id === id);
  if (!bookmark) return;
  if (!inNewTab) {
    const open = tabs.find((t) => !t.isPrivate && shownUrl(t) === bookmark.url);
    if (open) {
      activateTab(open.id);
      return;
    }
    const active = activeTab();
    if (active?.isNewTab && !active.isPrivate) {
      setSettingsOpen(false);
      navigate(bookmark.url);
      return;
    }
  }
  createTab(bookmark.url, { activate: !inNewTab, nextToActive: inNewTab });
}

function showBookmarkMenu(id: string) {
  const bookmark = getBookmarks().find((b) => b.id === id);
  if (!bookmark || !window) return;
  Menu.buildFromTemplate([
    { label: 'Open', click: () => openBookmark(id, false) },
    { label: 'Open in new tab', click: () => openBookmark(id, true) },
    {
      label: 'Open in private tab',
      click: () => createTab(bookmark.url, { isPrivate: true }),
    },
    { type: 'separator' },
    {
      label: 'Move to folder',
      enabled: getFolders().length > 0,
      submenu: [
        {
          label: 'No folder',
          type: 'radio',
          checked: !bookmark.folderId,
          click: () => moveBookmark(id, null),
        },
        { type: 'separator' },
        ...getFolders().map((folder) => ({
          label: folder.title.replace(/&/g, '&&'),
          type: 'radio' as const,
          checked: bookmark.folderId === folder.id,
          click: () => moveBookmark(id, folder.id),
        })),
      ],
    },
    { label: 'Remove bookmark', click: () => removeBookmark(id) },
    { type: 'separator' },
    { label: 'All bookmarks', click: () => showPanelPage('bookmarks') },
  ]).popup({ window });
}

function printPage(contents: WebContents | null) {
  contents?.print({}, () => {});
}

async function savePageAs(contents: WebContents | null) {
  if (!contents || !window) return;
  const name =
    (contents.getTitle() || 'page').replace(/[\\/:*?"<>|]+/g, ' ').trim() ||
    'page';
  const result = await dialog.showSaveDialog(window, {
    defaultPath: path.join(app.getPath('downloads'), `${name}.html`),
    filters: [{ name: 'Web page, complete', extensions: ['html', 'htm'] }],
  });
  if (result.canceled || !result.filePath) return;
  contents.savePage(result.filePath, 'HTMLComplete').catch(() => {});
}

function viewSource(tab: Tab | null) {
  const url = tab ? shownUrl(tab) : '';
  if (!tab || !isWebUrl(url)) return;
  createTab(`view-source:${url}`, {
    nextToActive: true,
    isPrivate: tab.isPrivate,
  });
}

async function openFileDialog() {
  if (!window) return;
  const result = await dialog.showOpenDialog(window, {
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: 'Pages, PDFs and images',
        extensions: [
          'html',
          'htm',
          'pdf',
          'svg',
          'png',
          'jpg',
          'jpeg',
          'gif',
          'webp',
          'txt',
        ],
      },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  if (!result.canceled) openPaths(result.filePaths);
}

function openPaths(paths: string[]) {
  for (const file of paths.slice(0, 20)) {
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      createTab(pathToFileURL(file).href);
    }
  }
}

function toggleFullScreen() {
  if (!window || window.isDestroyed()) return;
  window.setFullScreen(!window.isFullScreen());
}

function focusAddressBar() {
  const ui = uiContents();
  if (!ui) return;
  ui.focus();
  ui.send('browser:focus-address');
}

/** Runs one bindable action. */
function runAction(action: ActionId) {
  switch (action) {
    case 'reload':
      return reload();
    case 'hardReload':
      return reload(true);
    case 'back':
      return goBack();
    case 'forward':
      return goForward();
    case 'newTab':
      return newTab();
    case 'privateTab':
      return newPrivateTab();
    case 'duplicateTab':
      if (activeTabId !== null) duplicateTab(activeTabId);
      return;
    case 'pinTab':
      if (activeTabId !== null) togglePin(activeTabId);
      return;
    case 'muteTab':
      if (activeTabId !== null) toggleMute(activeTabId);
      return;
    case 'find':
      return openFind();
    case 'bookmarkPage':
      return toggleBookmarkFor(activeTab());
    case 'print':
      return printPage(activeContents());
    case 'savePage':
      return void savePageAs(activeContents());
    case 'openFile':
      return void openFileDialog();
    case 'viewSource':
      return viewSource(activeTab());
    case 'fullScreen':
      return toggleFullScreen();
    case 'openBookmarks':
      return showPanelPage('bookmarks');
    case 'openPasswords':
      return showPanelPage('passwords');
    case 'closeTab':
      if (activeTabId !== null) closeTab(activeTabId);
      return;
    case 'reopenTab':
      return reopenClosedTab();
    case 'goTab1':
    case 'goTab2':
    case 'goTab3':
    case 'goTab4':
    case 'goTab5':
    case 'goTab6':
    case 'goTab7':
    case 'goTab8':
      return goToTab(Number(action.slice('goTab'.length)) - 1);
    case 'goLastTab':
      return goToTab(-1);
    case 'findNext':
      return findAgain(true);
    case 'findPrevious':
      return findAgain(false);
    case 'nextTab':
      return cycleTab(1);
    case 'previousTab':
      return cycleTab(-1);
    case 'nextSpace':
      return cycleSpace(1);
    case 'previousSpace':
      return cycleSpace(-1);
    case 'splitView':
      return toggleSplitView();
    case 'sleepTab':
      return sleepOtherTabs();
    case 'focusAddress':
      return focusAddressBar();
    case 'toggleSidebar':
      return toggleSidebar();
    case 'openHistory':
      return showPanelPage('history');
    case 'openDownloads':
      return showPanelPage('downloads');
    case 'openSettings':
      return setSettingsOpen(!settingsOpen);
    case 'zoomIn':
      return changeZoom(0.5);
    case 'zoomOut':
      return changeZoom(-0.5);
    case 'zoomReset':
      return changeZoom(null);
    case 'devTools':
      return activeContents()?.toggleDevTools();
  }
}

/** What a key combo or mouse button does, if anything. */
function actionFor(binding: string): (() => void) | null {
  if (!binding) return null;
  const action = ACTIONS.find((a) => settings.bindings[a.id].includes(binding));
  if (action) return () => runAction(action.id);
  const custom = settings.customBindings.find((c) => c.binding === binding);
  const url = custom ? toUrl(custom.url, false) : null;
  if (url) return () => createTab(url);
  return null;
}

/** While the UI is recording a new binding, presses must not run actions. */
let recordingBinding = false;

/**
 * Keyboard handling for the UI and every tab. Only user-set bindings run
 * (by default just F5). Escape leaving settings / video fullscreen is
 * built-in behavior, not a binding.
 */
// ------------------------------------------------------------ auto-refresh

/**
 * Auto-refresh: the next reload AUTO_REFRESH_MS after the page finished
 * loading (so even a slow page gets to show), until it's turned off.
 */
function scheduleAutoRefresh(tab: Tab) {
  if (tab.autoRefreshTimer) clearTimeout(tab.autoRefreshTimer);
  tab.autoRefreshTimer = null;
  if (!tab.autoRefresh) return;
  tab.autoRefreshTimer = setTimeout(() => {
    tab.autoRefreshTimer = null;
    const contents = pageOf(tab);
    if (!tab.autoRefresh || !contents || tab.isNewTab) return;
    // Still loading: did-stop-loading schedules the next one.
    if (!contents.isLoading()) contents.reload();
  }, AUTO_REFRESH_MS);
}

function setAutoRefresh(tab: Tab, on: boolean) {
  tab.autoRefresh = on && !tab.isNewTab && !!pageOf(tab);
  scheduleAutoRefresh(tab);
  sendTabs();
  sendState();
}

/**
 * Longest wait for the held key's next repeat before the hold counts as let
 * go. Windows' slowest repeat delay is 1 s; after that repeats come ~30 a
 * second.
 */
const HOLD_GAP_MS = 1200;

/** A hold of the reload key: which key, for which tab, since when. */
let reloadHold: {
  key: string;
  tabId: number;
  turnOn: boolean;
  startedAt: number;
  /** Ends the hold when the key stops repeating. */
  gap: ReturnType<typeof setTimeout>;
} | null = null;

function endReloadHold() {
  if (!reloadHold) return;
  clearTimeout(reloadHold.gap);
  reloadHold = null;
  sendToUi('terra:refresh-hold', null);
}

const waitForRepeat = () => setTimeout(endReloadHold, HOLD_GAP_MS);

/**
 * "Auto-refresh by holding F5": the first press reloads as usual; if the
 * key is still held (it keeps repeating) after HOLD_TO_REFRESH_MS,
 * auto-refresh turns on (or off) for the tab. The key's repeats while held
 * don't reload again.
 *
 * Only the repeats prove the key is held: a key-up can get lost (the page
 * reloading, another window taking the focus), and waiting for it alone
 * turned auto-refresh on after a quick press. No repeat for HOLD_GAP_MS,
 * or a key-up, and the hold is over.
 *
 * The key events are left to go through: Chromium drops the key-up of a
 * key press that was blocked. Returns 'reload' for the first press
 * (reload, don't block), 'quiet' for the rest of a hold (do nothing, don't
 * block), or null when it's not a hold.
 */
function handleReloadHold(input: Input): 'reload' | 'quiet' | null {
  if (input.type === 'keyUp') {
    if (reloadHold && input.key === reloadHold.key) {
      endReloadHold();
      return 'quiet';
    }
    return null;
  }
  if (input.type !== 'keyDown' || !settings.holdToAutoRefresh) return null;
  const combo = keyCombo({
    key: input.key,
    ctrl: input.control,
    alt: input.alt,
    shift: input.shift,
    meta: input.meta,
  });
  if (!combo || !settings.bindings.reload.includes(combo)) return null;
  if (input.isAutoRepeat) {
    const hold = reloadHold;
    if (!hold || hold.key !== input.key) return 'quiet';
    clearTimeout(hold.gap);
    if (Date.now() - hold.startedAt < HOLD_TO_REFRESH_MS) {
      hold.gap = waitForRepeat();
      return 'quiet';
    }
    // Held long enough. Later repeats of this hold do nothing.
    reloadHold = null;
    sendToUi('terra:refresh-hold', null);
    const tab = findTab(hold.tabId);
    if (tab && tab.id === activeTabId) setAutoRefresh(tab, hold.turnOn);
    return 'quiet';
  }
  const tab = activeTab();
  if (!tab || tab.isNewTab || settingsOpen || !pageOf(tab)) return null;
  endReloadHold();
  const turnOn = !tab.autoRefresh;
  reloadHold = {
    key: input.key,
    tabId: tab.id,
    turnOn,
    startedAt: Date.now(),
    gap: waitForRepeat(),
  };
  // The UI shows the hold filling up, and what letting go now would do.
  sendToUi('terra:refresh-hold', turnOn ? 'on' : 'off');
  return 'reload';
}

function handleShortcut(input: Input): boolean {
  const hold = handleReloadHold(input);
  if (hold === 'reload') reload();
  if (hold) return false; // not blocked: its key-up must still come
  if (input.type !== 'keyDown') return false;

  if (input.key === 'Escape' && settingsOpen && !recordingBinding) {
    setSettingsOpen(false);
    return true;
  }
  if (input.key === 'Escape' && htmlFullScreen) {
    activeContents()?.executeJavaScript('document.exitFullscreen()', true);
    return true;
  }
  if (recordingBinding) return false;

  const combo = keyCombo({
    key: input.key,
    ctrl: input.control,
    alt: input.alt,
    shift: input.shift,
    meta: input.meta,
  });
  const action = actionFor(combo);
  if (!action) {
    // A key no Terra action uses may belong to an extension's command.
    const command = extensionCommandFor(combo);
    if (!command) return false;
    runExtensionCommand(command.id, command.name);
    return true;
  }
  action();
  return true;
}

// ---------------------------------------------------------------- questions

interface NoticeResponse {
  action: string | null;
  fields: Record<string, string>;
  choice: string;
}

interface PendingNotice extends Notice {
  /** What it is about, so a newer question of the same kind replaces it. */
  kind: string;
  /** Stays when its tab goes to another page (password saving). */
  keepOnNavigate: boolean;
  resolve: (response: NoticeResponse) => void;
}

const NO_ANSWER: NoticeResponse = { action: null, fields: {}, choice: '' };
let notices: PendingNotice[] = [];
let nextNoticeId = 1;

/** Shows a question in the bar under the toolbar and waits for the answer. */
function ask(
  notice: Omit<Notice, 'id'> & { kind: string },
  keepOnNavigate = false,
): Promise<NoticeResponse> {
  // A newer question of the same kind for the same tab replaces the old one.
  for (const old of notices.filter(
    (n) => n.kind === notice.kind && n.tabId === notice.tabId,
  )) {
    answerNotice(old.id, NO_ANSWER);
  }
  return new Promise((resolve) => {
    changeNotices(() =>
      notices.push({ ...notice, id: nextNoticeId++, keepOnNavigate, resolve }),
    );
  });
}

/**
 * Changes the waiting questions. When the bar appears or goes away, the web
 * page moves along with it, on the same curve (#notice-bar in index.css).
 */
function changeNotices(change: () => void) {
  const from = window && (liveBounds ?? pageBounds(window));
  change();
  sendNotice();
  if (!window || !from) return;
  const to = pageBounds(window);
  const tab = activeTab();
  if (
    from.y === to.y ||
    !tab ||
    !pageShouldShow(tab) ||
    sidebarSliding ||
    htmlFullScreen ||
    systemPreferences.getAnimationSettings().prefersReducedMotion
  ) {
    layout();
    return;
  }
  // Only moved, not resized at every step (which lays the page out again):
  // it keeps the taller size, reaching past the window, until it's there.
  const height = Math.max(from.height, to.height);
  slidePageLive({ ...from, height }, { ...to, height });
}

function visibleNotice(): PendingNotice | null {
  return (
    notices.find((n) => n.tabId === null || n.tabId === activeTabId) ?? null
  );
}

function sendNotice() {
  const notice = visibleNotice();
  sendToUi(
    'terra:notice',
    notice
      ? {
          id: notice.id,
          tabId: notice.tabId,
          text: notice.text,
          fields: notice.fields,
          choices: notice.choices,
          actions: notice.actions,
        }
      : null,
  );
}

function answerNotice(id: number, response: NoticeResponse) {
  const index = notices.findIndex((n) => n.id === id);
  if (index === -1) return;
  changeNotices(() => {
    const [notice] = notices.splice(index, 1);
    notice.resolve(response);
  });
}

/** Changes a question that's still waiting (a device was plugged in). */
function updateNotice(
  kind: string,
  tabId: number,
  changes: Pick<Notice, 'text' | 'choices' | 'actions'>,
) {
  const notice = notices.find((n) => n.kind === kind && n.tabId === tabId);
  if (!notice) return;
  Object.assign(notice, changes);
  sendNotice();
}

/** A tab closed or went to another page: its questions get no answer. */
function dropNotices(tabId: number, navigation = false) {
  for (const notice of notices.filter(
    (n) => n.tabId === tabId && !(navigation && n.keepOnNavigate),
  )) {
    answerNotice(notice.id, NO_ANSWER);
  }
}

// ---------------------------------------------------------------- sessions

/** How each permission is described: "example.com wants to ...". */
const PERMISSION_PHRASES: Record<string, string> = {
  camera: 'use your camera',
  microphone: 'use your microphone',
  geolocation: 'know your location',
  notifications: 'send you notifications',
  midi: 'use your MIDI devices',
  'clipboard-read': 'see what you copied',
  'idle-detection': 'know when you are away',
  'window-management': 'manage windows on your screens',
  'display-capture': 'see your screen',
};

/** Our permission names for an Electron permission request. */
function permissionNames(
  permission: string,
  details: { mediaTypes?: string[]; mediaType?: string },
): string[] {
  switch (permission) {
    case 'media': {
      const types =
        details.mediaTypes ??
        (details.mediaType && details.mediaType !== 'unknown'
          ? [details.mediaType]
          : ['video', 'audio']);
      return [
        ...(types.includes('video') ? ['camera'] : []),
        ...(types.includes('audio') ? ['microphone'] : []),
      ];
    }
    case 'midi':
    case 'midiSysex':
      return ['midi'];
    case 'geolocation':
    case 'notifications':
    case 'clipboard-read':
    case 'idle-detection':
    case 'window-management':
    case 'display-capture':
      return [permission];
    default:
      return [];
  }
}

function decisionFor(isPrivate: boolean, origin: string, name: string) {
  return (
    (isPrivate ? privateDecisions.get(`${origin} ${name}`) : undefined) ??
    getPermission(origin, name)
  );
}

function rememberDecision(
  isPrivate: boolean,
  origin: string,
  name: string,
  decision: PermissionDecision,
) {
  if (isPrivate) privateDecisions.set(`${origin} ${name}`, decision);
  else setPermission(origin, name, decision);
}

/** Sites allowed to write to files until Terra closes ("private origin"). */
const fileSites = new Set<string>();

/** Permissions, screen sharing and ad blocking for a session. */
/** The certificate each host showed last, for the site menu's Certificate. */
const siteCertificates = new Map<string, crypto.X509Certificate>();

function rememberCertificate(host: string, pem: string) {
  try {
    siteCertificates.delete(host);
    siteCertificates.set(host, new crypto.X509Certificate(pem));
    // Keep the newest 300 hosts.
    if (siteCertificates.size > 300) {
      siteCertificates.delete(siteCertificates.keys().next().value as string);
    }
  } catch {
    // A certificate Node can't read: nothing to show for it.
  }
}

/** Who a certificate was issued to or by: its common name or organization. */
function certName(field: string) {
  const parts = Object.fromEntries(
    field.split('\n').map((line) => {
      const at = line.indexOf('=');
      return [line.slice(0, at), line.slice(at + 1)];
    }),
  );
  return parts.CN || parts.O || field.replace(/\n/g, ', ');
}

function showCertificate(host: string) {
  const cert = siteCertificates.get(host);
  if (!window) return;
  void dialog.showMessageBox(window, {
    type: 'none',
    title: 'Certificate',
    message: cert ? `Certificate for ${host}` : `No certificate for ${host}`,
    detail: cert
      ? [
          `Issued to: ${certName(cert.subject)}`,
          `Issued by: ${certName(cert.issuer)}`,
          `Valid from: ${new Date(cert.validFrom).toLocaleString()}`,
          `Valid until: ${new Date(cert.validTo).toLocaleString()}`,
          '',
          'SHA-256 fingerprint:',
          cert.fingerprint256,
        ].join('\n')
      : "Terra has not seen this site's certificate yet. Reload the page.",
    buttons: ['OK'],
  });
}

function setUpSession(ses: Session, isPrivate: boolean) {
  // Normal checking; only keeps a copy of each site's certificate to show.
  ses.setCertificateVerifyProc((request, callback) => {
    rememberCertificate(request.hostname, request.certificate.data);
    callback(-3);
  });
  signInHeaders(ses, isPrivate);
  setUpResponseHeaders(ses, isPrivate);
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (AUTO_ALLOWED.has(permission)) return callback(true);
    const origin = originOf(details.requestingUrl || contents.getURL());
    // Files a page saves to (File System Access, e.g. an online editor):
    // reading what the user just picked is fine; writing asks once per
    // site, until Terra closes.
    if (permission === 'fileSystem') {
      const info = details as {
        fileAccessType?: string;
        filePath?: string;
        isDirectory?: boolean;
      };
      const site = originOf(details.requestingUrl || contents.getURL());
      if (!site) return callback(false);
      if (info.fileAccessType !== 'writable') return callback(true);
      const key = `${isPrivate} ${site}`;
      if (fileSites.has(key)) return callback(true);
      const tab = tabOwning(contents);
      if (!tab) return callback(false);
      const name = info.filePath ? path.basename(info.filePath) : '';
      void ask({
        kind: 'file-system',
        tabId: tab.id,
        text: `${hostLabel(site)} wants to edit ${
          name ? `“${name}”` : info.isDirectory ? 'a folder' : 'a file'
        }`,
        actions: [
          { id: 'allow', label: 'Allow' },
          { id: 'block', label: 'Block' },
        ],
      }).then((response) => {
        if (response.action === 'allow') fileSites.add(key);
        callback(response.action === 'allow');
      });
      return;
    }
    // Screen sharing asks once, in its own picker (setDisplayMediaRequestHandler).
    if (permission === 'display-capture') {
      return callback(
        !!origin &&
          decisionFor(isPrivate, origin, 'display-capture') !== 'block',
      );
    }
    const names = permissionNames(
      permission,
      details as { mediaTypes?: string[] },
    );
    if (!names.length || !origin) return callback(false);
    const decisions = names.map((n) => decisionFor(isPrivate, origin, n));
    if (decisions.every((d) => d === 'allow')) return callback(true);
    if (decisions.some((d) => d === 'block')) return callback(false);
    const tab = tabOwning(contents);
    if (!tab) return callback(false);
    const what = names.map((n) => PERMISSION_PHRASES[n] ?? n).join(' and ');
    const fromPopup = !!contents && contents !== pageOf(tab);
    if (fromPopup && tab.id !== activeTabId) activateTab(tab.id);
    void ask({
      kind: `permission:${names.join('+')}`,
      tabId: tab.id,
      text: `${fromPopup ? 'In a pop-up: ' : ''}${hostLabel(origin)} wants to ${what}`,
      actions: [
        { id: 'allow', label: 'Allow' },
        { id: 'block', label: 'Block' },
      ],
    }).then((response) => {
      if (response.action === 'allow' || response.action === 'block') {
        for (const name of names) {
          rememberDecision(isPrivate, origin, name, response.action);
        }
      }
      callback(response.action === 'allow');
    });
  });
  ses.setPermissionCheckHandler(
    (_contents, permission, requestingOrigin, details) => {
      if (AUTO_ALLOWED.has(permission)) return true;
      const origin = originOf(requestingOrigin);
      if (permission === 'display-capture') {
        return (
          !!origin &&
          decisionFor(isPrivate, origin, 'display-capture') !== 'block'
        );
      }
      // Electron only asks here (not in the request handler) when a page
      // saves to a file: it has one only because the user picked it in the
      // file dialog, so a page that has a handle may write to it, as in
      // Chrome the same visit.
      if (permission === 'fileSystem') return !!origin;
      // Only lets the site ask: each device is checked on its own (devices.ts).
      if (
        permission === 'hid' ||
        permission === 'usb' ||
        permission === 'serial'
      ) {
        return !!origin;
      }
      const names = permissionNames(
        permission,
        details as { mediaType?: string },
      );
      return (
        names.length > 0 &&
        !!origin &&
        names.every((n) => decisionFor(isPrivate, origin, n) === 'allow')
      );
    },
  );
  ses.setDisplayMediaRequestHandler((request, callback) => {
    void (async () => {
      const contents = request.frame
        ? allWebContents.fromFrame(request.frame)
        : null;
      const tab = tabOwning(contents);
      const origin = originOf(request.frame?.url ?? '');
      if (!tab || !origin) return callback({});
      if (contents && contents !== pageOf(tab) && tab.id !== activeTabId) {
        activateTab(tab.id);
      }
      if (decisionFor(isPrivate, origin, 'display-capture') === 'block') {
        return callback({});
      }
      const hidden = overlaySourceId();
      const sources = (
        await desktopCapturer.getSources({ types: ['screen', 'window'] })
      )
        .filter((source) => source.id !== hidden)
        // Whole screens first, then windows.
        .sort(
          (a, b) =>
            Number(b.id.startsWith('screen:')) -
            Number(a.id.startsWith('screen:')),
        );
      const response = await ask({
        kind: 'screen',
        tabId: tab.id,
        text: `${hostLabel(origin)} wants to see your screen. Share:`,
        choices: sources.map((source) => ({
          value: source.id,
          label: source.name,
        })),
        actions: [
          { id: 'share', label: 'Share' },
          { id: 'cancel', label: 'Cancel' },
        ],
      });
      const source = sources.find((s) => s.id === response.choice);
      if (response.action !== 'share' || !source) return callback({});
      callback({
        video: source,
        // A whole screen can share its sound too.
        ...(source.id.startsWith('screen:') ? { audio: 'loopback' } : {}),
      });
    })();
  });
  setUpDevices(ses, isPrivate, {
    tabOf: (frame) => {
      const contents = allWebContents.fromFrame(frame);
      return tabOwning(contents)?.id ?? null;
    },
    tabOfContents: (contents) => tabOwning(contents)?.id ?? null,
    ask,
    update: updateNotice,
  });
  attachAdblock(
    ses,
    (pageUrl) => settings.blockAds && !adsAllowed(originOf(pageUrl)),
  );
}

/** Files one page starts one after another, with no click in between. */
const DOWNLOAD_BURST_MS = 5000;

/**
 * The first download of a page goes through; one that follows within a few
 * seconds without the user doing anything waits for an answer (once per
 * site, like Chrome's "download multiple files").
 */
function burstGate(contents: WebContents): Promise<boolean> | null {
  const tab = tabOwning(contents);
  if (!tab) return null;
  const now = Date.now();
  const previous = tab.lastDownload;
  tab.lastDownload = now;
  const burst =
    previous > 0 &&
    now - previous < DOWNLOAD_BURST_MS &&
    tab.lastInput <= previous;
  const origin = originOf(contents.getURL());
  if (!burst || !origin) return null;
  const decision = decisionFor(tab.isPrivate, origin, 'automatic-downloads');
  if (decision === 'allow') return null;
  if (decision === 'block') return Promise.resolve(false);
  const waiting = tab.burstWaiting;
  const held = new Promise<boolean>((resolve) => waiting.push(resolve));
  if (waiting.length === 1) {
    void ask({
      kind: 'download-burst',
      tabId: tab.id,
      text: `${hostLabel(origin)} wants to download several files`,
      actions: [
        { id: 'allow', label: 'Allow' },
        { id: 'block', label: 'Block' },
      ],
    }).then((response) => {
      if (response.action === 'allow' || response.action === 'block') {
        rememberDecision(
          tab.isPrivate,
          origin,
          'automatic-downloads',
          response.action,
        );
      }
      const allowed = response.action === 'allow';
      for (const resolve of waiting.splice(0)) resolve(allowed);
    });
  }
  return held;
}

const downloadOptions = {
  askWhere: () => {
    const ask = settings.askDownloadLocation || askNextDownload;
    askNextDownload = false;
    return ask;
  },
  onChange: () => sendToUi('browser:downloads', getDownloads()),
  gate: burstGate,
};

let privateSessionReady = false;

function setUpPrivateSession() {
  if (privateSessionReady) return;
  privateSessionReady = true;
  const ses = session.fromPartition(PRIVATE_PARTITION);
  setUpSession(ses, true);
  applyLanguages();
  watchDownloads(ses, true, downloadOptions);
}

/** The last private tab closed: forget everything it did. */
function clearPrivateSession() {
  const ses = session.fromPartition(PRIVATE_PARTITION);
  void ses.clearStorageData();
  void ses.clearCache();
  ses.clearAuthCache().catch(() => {});
  privateDecisions.clear();
  forgetPrivateDevices();
  forgetPrivateDownloads();
}

// ---------------------------------------------------------------- passwords

/** A page sent a sign-in form: offer to save (or update) the password. */
function offerToSave(
  tab: Tab,
  origin: string,
  username: string,
  password: string,
) {
  if (isSaved(origin, username, password)) return;
  const update = loginsFor(origin).some((l) => l.username === username);
  const site = hostLabel(origin);
  void ask(
    {
      kind: 'save-password',
      tabId: tab.id,
      text: update
        ? `Update the saved password for ${username || 'this login'} on ${site}?`
        : `Save your password for ${site}? It stays encrypted on this computer.`,
      actions: [
        { id: 'save', label: update ? 'Update' : 'Save' },
        { id: 'never', label: 'Never for this site' },
        { id: 'later', label: 'Not now' },
      ],
    },
    true,
  ).then((response) => {
    if (response.action === 'save') saveLogin(origin, username, password);
    else if (response.action === 'never') setNeverSavePasswords(origin, true);
  });
}

// ---------------------------------------------------------------- extensions

const tabOfContents = (contents: WebContents) =>
  tabs.find((t) => pageOf(t) === contents) ?? null;

function startExtensions() {
  initExtensions({
    createTab: (url, active) => {
      const tab = createTab(url ?? null, {
        activate: active,
        nextToActive: true,
      });
      const page = tab && pageOf(tab);
      return tab && page && window ? [page, window] : null;
    },
    selectTab: (contents) => {
      const tab = tabOfContents(contents);
      if (tab) activateTab(tab.id);
    },
    removeTab: (contents) => {
      const tab = tabOfContents(contents);
      if (tab) closeTab(tab.id);
    },
    confirmInstall: async (name, permissions, from) => {
      const tab = tabOfContents(from);
      if (!tab) return false;
      const reads = permissions.some((p) =>
        /^(<all_urls>|\*:\/\/\*\/\*|https?:\/\/\*\/\*)$/.test(p),
      );
      const response = await ask({
        kind: 'extension-install',
        tabId: tab.id,
        text: reads
          ? `Add "${name}"? It can read and change every website you visit.`
          : `Add "${name}" to Terra?`,
        actions: [
          { id: 'add', label: 'Add extension' },
          { id: 'cancel', label: 'Cancel' },
        ],
      });
      return response.action === 'add';
    },
    changed: () => sendToUi('terra:extensions-changed', null),
  }).catch((error: unknown) =>
    console.error('Extensions are unavailable:', error),
  );
}

/** Sends a saved login to the page's sign-in form. */
function fillLogin(
  target: Electron.WebFrameMain,
  login: { id: string; username: string },
  auto: boolean,
) {
  const password = revealPassword(login.id);
  if (password === null) return;
  target.send('terra:login-fill', login.username, password, {
    auto,
    accent: settings.accentColor,
  });
}

/** Only over a connection nobody can read: https, or this computer. */
function safeToAutofill(origin: string) {
  return (
    origin.startsWith('https://') ||
    /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)
  );
}

/**
 * A page with a sign-in form: fill in the saved login by itself when there
 * is just one (and the setting is on), otherwise offer the choice.
 */
function offerToFill(tab: Tab, origin: string, frame: Electron.WebFrameMain) {
  const saved = loginsFor(origin);
  if (!saved.length) return;
  if (
    saved.length === 1 &&
    settings.autofillPasswords &&
    safeToAutofill(origin)
  ) {
    if (frameStillAt(frame, origin)) fillLogin(frame, saved[0], true);
    return;
  }
  const site = hostLabel(origin);
  void ask({
    kind: 'fill-password',
    tabId: tab.id,
    text:
      saved.length === 1
        ? `Sign in to ${site} as ${saved[0].username || 'your saved login'}?`
        : `Sign in to ${site} as`,
    choices:
      saved.length > 1
        ? saved.map((l) => ({ value: l.id, label: l.username || '(no name)' }))
        : undefined,
    actions: [
      { id: 'fill', label: 'Fill in' },
      { id: 'later', label: 'Not now' },
    ],
  }).then((response) => {
    if (response.action !== 'fill') return;
    const login =
      saved.length === 1
        ? saved[0]
        : saved.find((l) => l.id === response.choice);
    if (!login || !frameStillAt(frame, origin)) return;
    fillLogin(frame, login, false);
  });
}

/** The strong password Terra made for a tab's sign-up form, until it's sent. */
const generatedPasswords = new WeakMap<
  Tab,
  { origin: string; password: string }
>();

/** A sign-up form wants a new password: offer a strong one. */
function offerToGenerate(
  tab: Tab,
  origin: string,
  frame: Electron.WebFrameMain,
) {
  const site = hostLabel(origin);
  void ask(
    {
      kind: 'generate-password',
      tabId: tab.id,
      text: `Use a strong password for ${site}? Terra fills it in and saves it, encrypted on this computer, when you send the form.`,
      actions: [
        { id: 'use', label: 'Use a strong password' },
        { id: 'later', label: 'Not now' },
      ],
    },
    true,
  ).then((response) => {
    if (response.action !== 'use' || !frameStillAt(frame, origin)) return;
    const password = generatePassword();
    generatedPasswords.set(tab, { origin, password });
    frame.send('terra:login-generated', password, settings.accentColor);
  });
}

/** Is this frame (not closed, not navigated away) still on that site? */
function frameStillAt(frame: Electron.WebFrameMain, origin: string) {
  try {
    return !frame.detached && originOf(frame.url) === origin;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- menus

function showTabMenu(id: number) {
  const tab = findTab(id);
  if (!tab || !window) return;
  const contents = pageOf(tab);
  const list = spaceTabs(tab.spaceId);
  const index = list.indexOf(tab);
  const url = shownUrl(tab);
  const closeAll = (ids: number[]) => ids.forEach((tabId) => closeTab(tabId));
  const inSplit = !!split && (split.left === id || split.right === id);
  const current = activeTab();
  // Web tabs this one can be shown next to.
  const partners = list.filter((t) => t !== tab && !t.isNewTab).slice(0, 20);
  const splitItem: Electron.MenuItemConstructorOptions = inSplit
    ? { label: 'Close split view', click: () => endSplit() }
    : tab.id !== activeTabId && current && !current.isNewTab && !tab.isNewTab
      ? {
          label: 'Show next to current tab',
          click: () => startSplit(current.id, tab.id),
        }
      : {
          label: 'Split view with',
          enabled: !tab.isNewTab && partners.length > 0,
          submenu: partners.map((t) => ({
            label: tabTitle(t).slice(0, 60),
            click: () => startSplit(tab.id, t.id),
          })),
        };
  const spaceItem: Electron.MenuItemConstructorOptions = {
    label: 'Move to space',
    submenu: [
      ...spaces
        .filter((s) => s.id !== tab.spaceId)
        .map((s) => ({
          label: s.name,
          click: () => moveTabToSpace(id, s.id),
        })),
      ...(spaces.length > 1 ? [{ type: 'separator' as const }] : []),
      {
        label: 'New space',
        click: () => {
          const spaceId = createSpace('', false);
          moveTabToSpace(id, spaceId);
          activateTab(id);
        },
      },
    ],
  };
  Menu.buildFromTemplate([
    { label: 'New tab', click: () => newTab() },
    {
      label: 'Reload',
      enabled: !tab.isNewTab,
      click: () => contents?.reload(),
    },
    { label: 'Duplicate', enabled: !!url, click: () => duplicateTab(id) },
    { label: tab.pinned ? 'Unpin' : 'Pin', click: () => togglePin(id) },
    {
      label: contents?.isAudioMuted() ? 'Unmute tab' : 'Mute tab',
      click: () => toggleMute(id),
    },
    {
      label: isBookmarked(url) ? 'Remove bookmark' : 'Bookmark',
      enabled: /^(https?|file):/i.test(url),
      click: () => toggleBookmarkFor(tab),
    },
    { type: 'separator' },
    splitItem,
    spaceItem,
    {
      label: 'Put to sleep',
      enabled: canSleep(tab),
      click: () => sleepTab(tab),
    },
    { type: 'separator' },
    { label: 'Close', click: () => closeTab(id) },
    {
      label: 'Close other tabs',
      enabled: list.some((t) => t.id !== id && !t.pinned),
      click: () =>
        closeAll(list.filter((t) => t.id !== id && !t.pinned).map((t) => t.id)),
    },
    {
      label: 'Close tabs below',
      enabled: index < list.length - 1,
      click: () => closeAll(list.slice(index + 1).map((t) => t.id)),
    },
    { type: 'separator' },
    {
      label: 'Reopen closed tab',
      enabled: closedTabs.length > 0,
      click: () => reopenClosedTab(),
    },
  ]).popup({ window });
}

/** The lock icon in the address bar: about this site. */
/** The per-site switches in the address bar's site menu. */
const SITE_SWITCHES: [string, string][] = [
  ['javascript', 'JavaScript'],
  ['images', 'Images'],
  ['popups', 'Pop-ups'],
  ['sound', 'Sound'],
  ['automatic-downloads', 'Automatic downloads'],
];

function showSiteMenu(x: number, y: number) {
  const tab = activeTab();
  const contents = pageOf(tab);
  if (!tab || !contents || !window) return;
  const url = shownUrl(tab);
  const origin = originOf(url);
  const security = securityOf(url, tab);
  const items: Electron.MenuItemConstructorOptions[] = [
    {
      label:
        security === 'secure'
          ? 'Connection is secure'
          : security === 'insecure'
            ? 'Connection is not secure'
            : security === 'local'
              ? 'File on this computer'
              : 'Terra page',
      enabled: false,
    },
  ];
  if (origin) {
    items.push(
      { type: 'separator' },
      {
        label: 'Block ads and trackers here',
        type: 'checkbox',
        enabled: settings.blockAds,
        checked: settings.blockAds && !adsAllowed(origin),
        click: () => {
          setAdsAllowed(origin, !adsAllowed(origin));
          contents.reload();
        },
      },
      {
        label: 'Delete cookies and data for this site',
        click: async () => {
          await contents.session.clearStorageData({ origin });
          contents.reload();
        },
      },
      {
        label: 'Site settings',
        submenu: SITE_SWITCHES.map(([name, label]) => {
          const decision = decisionFor(tab.isPrivate, origin, name) ?? null;
          const choice = (
            text: string,
            value: PermissionDecision | null,
          ): Electron.MenuItemConstructorOptions => ({
            label: text,
            type: 'radio',
            checked: decision === value,
            click: () => setSiteDecision(tab, origin, name, value),
          });
          return {
            label,
            submenu: [
              choice('Default', null),
              choice('Allow', 'allow'),
              choice('Block', 'block'),
            ],
          };
        }),
      },
      { label: 'Site permissions…', click: () => showPanelPage('privacy') },
    );
    if (/^https:/i.test(url)) {
      items.splice(1, 0, {
        label: 'Certificate…',
        click: () => showCertificate(new URL(url).hostname),
      });
    }
  }
  Menu.buildFromTemplate(items).popup({
    window,
    x: Math.round(x),
    y: Math.round(y),
  });
}

// ---------------------------------------------------------------- updates

async function lookForUpdate(announce: boolean) {
  const update = await checkForUpdate();
  if (!update) return null;
  readyUpdate = update;
  sendToUi('terra:update-ready', update.version);
  if (announce) {
    void ask({
      kind: 'update',
      tabId: null,
      text: `Terra ${update.version} is ready to install.`,
      actions: [
        { id: 'restart', label: 'Restart to update' },
        { id: 'later', label: 'Later' },
      ],
    }).then((response) => {
      if (response.action === 'restart') installUpdate(update);
    });
  }
  return update.version;
}

// ---------------------------------------------------------------- window

/**
 * Web links and files in a command line (Windows passes clicked links and
 * "Open with" files this way).
 */
function linksFromArgs(argv: string[]): string[] {
  return argv
    .slice(1)
    .filter((arg) => isWebUrl(arg) || isOpenableFile(arg))
    .map((arg) => toUrl(arg, false))
    .filter((url): url is string => url !== null)
    .slice(0, 20);
}

function isOpenableFile(arg: string) {
  if (!/^[a-z]:[\\/]/i.test(arg)) return false;
  if (!FILE_EXTENSIONS.includes(path.extname(arg).toLowerCase())) return false;
  try {
    return fs.statSync(arg).isFile();
  } catch {
    return false;
  }
}

/** Opens links from another app in new tabs and brings Terra to the front. */
function openLinks(urls: string[]) {
  const win = window;
  if (!win || win.isDestroyed()) {
    createWindow(urls);
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  for (const url of urls) createTab(url);
}

// ------------------------------------------------------ window animations
//
// The animation itself lives in window-animation.ts: a stand-in picture of
// the window flies on a transparent overlay and hands over to the real
// window. Here we take the pictures and do the hand-over.

function animationsOn() {
  return (
    settings.windowAnimations &&
    !systemPreferences.getAnimationSettings().prefersReducedMotion
  );
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A picture of a page, or null if it takes too long or fails. */
async function capture(contents: WebContents): Promise<NativeImage | null> {
  const image = await Promise.race([
    contents.capturePage().catch(() => null),
    wait(250).then(() => null),
  ]);
  return image && !image.isEmpty() ? image : null;
}

function animationLook() {
  return {
    background: themeBackground(settings),
    accent: settings.accentColor,
  };
}

let showingWindow = false;

async function showWindowAnimated(win: BrowserWindow) {
  if (win.isDestroyed() || win.isVisible() || showingWindow) return;
  showingWindow = true;
  if (!animationsOn()) {
    win.show();
    return;
  }
  // Web pages wait until the window is in place.
  windowAnimating = true;
  layout();
  // Shown fully transparent: it paints (so it can be pictured) and Windows'
  // own opening animation plays invisibly. Ours makes it opaque at the end.
  win.setOpacity(0);
  win.show();
  // The headline uses a web font: picture the page once it's loaded.
  await Promise.race([
    win.webContents
      .executeJavaScript('document.fonts.ready.then(() => true)')
      .catch(() => false),
    wait(600),
  ]);
  await wait(32);
  const [width, height] = win.getContentSize();
  const image = await capture(win.webContents);
  const reveal = () => {
    if (!win.isDestroyed()) win.setOpacity(1);
  };
  const played =
    image !== null &&
    (await playWindowAnimation(
      'open',
      {
        win,
        layers: [{ image, bounds: { x: 0, y: 0, width, height } }],
        ...animationLook(),
      },
      reveal,
    ));
  if (!played) reveal();
  windowAnimating = false;
  layout();
}

async function closeWindowAnimated(win: BrowserWindow) {
  const tab = activeTab();
  const page =
    !settingsOpen && tab && !tab.isNewTab && !windowAnimating
      ? pageOf(tab)
      : null;
  const [ui, pageImage] = await Promise.all([
    capture(win.webContents),
    page ? capture(page) : Promise.resolve(null),
  ]);
  if (!ui || win.isDestroyed()) return;
  const [width, height] = win.getContentSize();
  const layers: Layer[] = [
    { image: ui, bounds: { x: 0, y: 0, width, height } },
  ];
  if (pageImage) layers.push({ image: pageImage, bounds: pageBounds(win) });
  await playWindowAnimation(
    'close',
    { win, layers, ...animationLook() },
    () => {
      // The stand-in covers the window now: hide the real one instantly.
      if (!win.isDestroyed()) win.setOpacity(0);
    },
  );
}

function createWindow(urls: string[] = []) {
  htmlFullScreen = false;
  settingsOpen = false;
  tabs = [];
  activeTabId = null;

  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 700,
    minHeight: 400,
    title: APP_NAME,
    // Window/taskbar icon while developing. The installed app uses the icon
    // built into Terra.exe instead (assets/ isn't packaged).
    ...(fs.existsSync(path.join(app.getAppPath(), 'assets', 'icon.png'))
      ? { icon: path.join(app.getAppPath(), 'assets', 'icon.png') }
      : {}),
    backgroundColor: glassBehind() ? '#00000000' : themeBackground(settings),
    backgroundMaterial: glassBehind() ? 'acrylic' : 'none',
    // Shown once the UI has painted, with the opening animation.
    show: false,
    autoHideMenuBar: true,
    // No system title bar: our own bars go to the top edge and draw their
    // own window buttons. macOS keeps its native traffic lights instead.
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const }
      : { frame: false }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  window = win;
  if (glassClear()) applyWindowMaterial(win);

  if (animationsOn()) prepareOverlay();
  // Shown when the UI says it has painted the user's colors, tabs and
  // bookmarks ("terra:ui-ready"), not at its first paint, which still has
  // the default colors. Never stay invisible if that takes too long.
  setTimeout(() => void showWindowAnimated(win), 3000);

  let closeAnimated = false;
  let closing = false;
  win.on('close', (event) => {
    // Remember the tabs as they are now, before they close one by one.
    if (!sessionFrozen) {
      persistSession();
      sessionFrozen = true;
    }
    if (closeAnimated || !animationsOn()) return;
    if (!win.isVisible() || win.isMinimized()) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    void closeWindowAnimated(win).finally(() => {
      closeAnimated = true;
      if (!win.isDestroyed()) win.close();
    });
  });

  win.on('resize', layout);
  // The UI page loses focus whenever you click into a website, so tell it
  // about the real window focus (to refresh the default browser status).
  win.on('focus', () => sendToUi('browser:window-focus', true));
  win.on('blur', () => sendToUi('browser:window-focus', false));
  win.on('maximize', layout);
  win.on('unmaximize', layout);
  win.on('enter-full-screen', layout);
  win.on('leave-full-screen', layout);

  // Our own UI must never navigate away or open windows.
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  // The window title shows the active tab, not the UI page's own <title>.
  win.on('page-title-updated', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('context-menu', (_event, params) =>
    showEditMenu(win, params),
  );
  win.webContents.on('before-input-event', (event, input) => {
    if (handleShortcut(input)) event.preventDefault();
  });
  // The split view's divider is let go over our UI.
  win.webContents.on('input-event', (_event, input) => {
    if (input.type === 'mouseUp') endSplitDrag();
  });

  // Send everything again when the UI (re)loads.
  win.webContents.on('did-finish-load', () => {
    sendToUi('browser:downloads', getDownloads());
    sendSettings();
    sendTabs();
    sendState();
    sendNotice();
    lastPageColors = '';
    samplePageColorsSoon();
  });

  win.on('closed', () => {
    const closing = tabs;
    tabs = [];
    activeTabId = null;
    if (window === win) window = null;
    for (const tab of closing) {
      pageOf(tab)?.close();
    }
    // The animation overlay is a window too; without this Terra never quits.
    destroyOverlay();
  });

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    win.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    win.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
    );
  }

  // "Reopen closed tab" works after a restart too.
  if (!sessionRestored) closedTabs = loadSession().closed;
  let restored = false;
  if (!sessionRestored && settings.startup === 'restore') {
    const saved = loadSession();
    const created: Tab[] = [];
    for (const tab of saved.tabs) {
      const made = createTab(tab.url, {
        lazyTitle: tab.title,
        pinned: tab.pinned,
        history: tab.history ?? undefined,
        activate: false,
        // Tabs saved before Spaces (or of a deleted space) go in the first.
        spaceId: spaces.some((s) => s.id === tab.space)
          ? tab.space
          : spaces[0].id,
      });
      if (made) created.push(made);
    }
    restored = created.length > 0;
    if (restored && urls.length === 0) {
      const active = created[Math.min(saved.active, created.length - 1)];
      // Opens the space of the tab that was open.
      if (active.spaceId === activeSpaceId || !spaceTabs().length) {
        activateTab(active.id);
      } else {
        activateTab(spaceTabs()[0].id);
      }
    }
  }
  sessionRestored = true;
  if (urls.length === 0 && !restored) createTab(settings.homePage || null);
  // Restored, but the open space has no tabs: give it a new tab page.
  else if (urls.length === 0 && !spaceTabs().length) {
    createTab(settings.homePage || null);
  }
  for (const url of urls) createTab(url);
}

let sessionRestored = false;

function setUpMenu() {
  if (process.platform === 'darwin') {
    // macOS needs an app + Edit menu or copy/paste shortcuts stop working.
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]),
    );
  } else {
    // On Windows/Linux the default menu's "Reload" would reload the UI
    // instead of the page. Our shortcuts are handled in handleShortcut().
    Menu.setApplicationMenu(null);
  }
}

function setUpIpc() {
  // Only accept messages from our own UI, never from web pages.
  const fromUi = (sender: WebContents) => sender === uiContents();
  const isId = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value);

  ipcMain.on('browser:navigate', (event, url: unknown) => {
    if (fromUi(event.sender) && typeof url === 'string') navigate(url);
  });
  ipcMain.on('browser:back', (event) => fromUi(event.sender) && goBack());
  ipcMain.on('browser:forward', (event) => fromUi(event.sender) && goForward());
  ipcMain.on('browser:reload', (event) => fromUi(event.sender) && reload());
  ipcMain.on(
    'browser:stop',
    (event) => fromUi(event.sender) && activeContents()?.stop(),
  );
  ipcMain.on('browser:new-tab', (event) => fromUi(event.sender) && newTab());
  ipcMain.on('browser:close-tab', (event, id: unknown) => {
    if (fromUi(event.sender) && isId(id)) closeTab(id);
  });
  ipcMain.on('browser:activate-tab', (event, id: unknown) => {
    if (fromUi(event.sender) && isId(id)) activateTab(id);
  });
  ipcMain.on('browser:move-tab', (event, id: unknown, toIndex: unknown) => {
    if (fromUi(event.sender) && isId(id) && isId(toIndex)) moveTab(id, toIndex);
  });
  ipcMain.on(
    'browser:toggle-sidebar',
    (event) => fromUi(event.sender) && toggleSidebar(),
  );
  // The middle button went down in a page (tab-preload.ts), which waits to
  // hear whether an action is bound to it.
  ipcMain.on('browser:middle-press', (event) => {
    const action =
      !recordingBinding && tabs.some((tab) => pageOf(tab) === event.sender)
        ? actionFor(MOUSE_BUTTONS[MIDDLE_BUTTON])
        : null;
    event.returnValue = action !== null;
    // After the answer: the action may close the page that waits for it.
    if (action) setImmediate(action);
  });
  // Mouse buttons, reported by the UI and (side buttons) by pages.
  ipcMain.on('browser:mouse-button', (event, button: unknown) => {
    const fromTab = tabs.some((tab) => pageOf(tab) === event.sender);
    if (!fromUi(event.sender) && !fromTab) return;
    if (recordingBinding || typeof button !== 'number') return;
    const action = actionFor(MOUSE_BUTTONS[button] ?? '');
    action?.();
  });
  ipcMain.on('browser:recording-binding', (event, on: unknown) => {
    if (fromUi(event.sender)) recordingBinding = on === true;
  });
  // History and Downloads pages.
  ipcMain.handle('browser:history-get', (event) =>
    fromUi(event.sender) ? getHistory() : [],
  );
  ipcMain.on('browser:history-delete', (event, id: unknown) => {
    if (fromUi(event.sender) && typeof id === 'string') deleteHistoryEntry(id);
  });
  ipcMain.on('browser:history-clear', (event) => {
    if (fromUi(event.sender)) clearHistory();
  });
  ipcMain.on('browser:open-url', (event, url: unknown) => {
    if (!fromUi(event.sender) || typeof url !== 'string' || !isWebUrl(url)) {
      return;
    }
    createTab(url);
  });
  ipcMain.on(
    'browser:download-action',
    (event, id: unknown, action: unknown) => {
      const actions: DownloadAction[] = [
        'pause',
        'resume',
        'cancel',
        'open',
        'show',
        'retry',
        'remove',
      ];
      if (
        fromUi(event.sender) &&
        typeof id === 'string' &&
        actions.includes(action as DownloadAction)
      ) {
        downloadAction(id, action as DownloadAction);
      }
    },
  );
  ipcMain.on('browser:downloads-clear', (event) => {
    if (fromUi(event.sender)) clearDownloads();
  });
  ipcMain.on('browser:downloads-folder', (event) => {
    if (fromUi(event.sender)) openDownloadsFolder();
  });
  ipcMain.on('browser:show-page', (event, page: unknown) => {
    if (fromUi(event.sender) && PANEL_PAGES.includes(page as PanelPage)) {
      showPanelPage(page as PanelPage);
    }
  });
  // Our own window buttons (the window has no system title bar).
  ipcMain.on('browser:window', (event, action: unknown) => {
    if (!fromUi(event.sender) || !window || window.isDestroyed()) return;
    if (action === 'close') window.close();
    else if (action === 'minimize') window.minimize();
    else if (action === 'maximize') {
      if (window.isMaximized()) window.unmaximize();
      else window.maximize();
    }
  });
  ipcMain.on('browser:set-settings-open', (event, open: unknown) => {
    if (fromUi(event.sender) && typeof open === 'boolean') {
      setSettingsOpen(open);
    }
  });
  ipcMain.on('browser:update-settings', (event, changes: unknown) => {
    if (!fromUi(event.sender) || typeof changes !== 'object' || !changes) {
      return;
    }
    const before = settings.sidebarCollapsed;
    const beforeRounded = settings.roundedCorners;
    const beforeBackground = windowBackgroundKey();
    const beforeDark = settings.forceDark;
    const beforeLanguages = settings.languages;
    const beforeDns = settings.secureDns;
    settings = sanitizeSettings({ ...settings, ...changes });
    if (settings.languages !== beforeLanguages) applyLanguages();
    if (settings.secureDns !== beforeDns) applySecureDns();
    saveSettings();
    sendSettings();
    if (windowBackgroundKey() !== beforeBackground) {
      applyTheme();
    }
    // Switched to "Open website" glass colors: pick them up right away.
    lastPageColors = '';
    samplePageColorsSoon();
    if (settings.forceDark !== beforeDark) updateForcedDarkAll();
    if (animationsOn()) prepareOverlay();
    else destroyOverlay();
    if (settings.sidebarCollapsed !== before) {
      layout();
      sendTabs();
    } else if (settings.roundedCorners !== beforeRounded) {
      layout();
    }
  });
  // Read-only, used by tab-preload.ts in every website tab.
  ipcMain.on('browser:force-dark-get', (event) => {
    event.returnValue = settings.forceDark;
  });
  // A page started or stopped using the camera, microphone or screen.
  ipcMain.on('terra:capture', (event, kinds: unknown) => {
    const tab = tabOwning(event.sender);
    if (!tab || typeof kinds !== 'string' || kinds.length > 40) return;
    setCapturing(
      tab,
      kinds
        .split(',')
        .filter(
          (k): k is Tab['capturing'][number] =>
            k === 'camera' || k === 'microphone' || k === 'screen',
        ),
    );
  });
  // What a new page is told about the browser (tab-preload.ts).
  ipcMain.on('terra:page-flags', (event) => {
    event.returnValue = {
      gpc: settings.sendGpc,
      languages: currentLanguages(),
    };
  });
  // alert(), confirm() and prompt() of a page (tab-preload.ts), shown in the
  // question bar. The page waits for the answer, like it does in Chrome.
  ipcMain.on(
    'terra:dialog',
    (event, kind: unknown, message: unknown, initial: unknown) => {
      const none = kind === 'confirm' ? false : null;
      const reply = (value: unknown) => {
        try {
          event.returnValue = value;
        } catch {
          // The page is gone.
        }
      };
      const tab = tabs.find((t) => pageOf(t) === event.sender);
      if (
        !tab ||
        (kind !== 'alert' && kind !== 'confirm' && kind !== 'prompt') ||
        tab.dialogsBlocked
      ) {
        return reply(none);
      }
      tab.dialogCount++;
      const text = String(message ?? '').slice(0, 300);
      const site = hostLabel(originOf(event.sender.getURL())) || 'This page';
      if (tab.id !== activeTabId) activateTab(tab.id);
      void ask({
        kind: 'js-dialog',
        tabId: tab.id,
        text: `${site} says: ${text}`,
        fields:
          kind === 'prompt'
            ? [
                {
                  name: 'value',
                  label: 'Answer',
                  type: 'text',
                  value: String(initial ?? '').slice(0, 1000),
                },
              ]
            : undefined,
        actions: [
          { id: 'ok', label: 'OK' },
          ...(kind === 'alert' ? [] : [{ id: 'cancel', label: 'Cancel' }]),
          ...(tab.dialogCount >= 2
            ? [{ id: 'block', label: 'Block dialogs' }]
            : []),
        ],
      }).then((response) => {
        if (response.action === 'block') tab.dialogsBlocked = true;
        if (response.action !== 'ok') return reply(none);
        reply(
          kind === 'prompt'
            ? (response.fields.value ?? '')
            : kind === 'confirm'
              ? true
              : null,
        );
      });
    },
  );
  // What the page may be told about its permissions: Electron can only
  // answer "allowed" or "denied", but a site nobody asked yet is "prompt"
  // in Chrome. Asked again at every query, so a new answer shows at once.
  ipcMain.on('terra:permission-states', (event) => {
    const states: Record<string, string> = {};
    const tab = tabs.find((t) => pageOf(t) === event.sender);
    const origin = originOf(event.sender.getURL());
    if (tab && origin) {
      for (const name of Object.keys(PERMISSION_PHRASES)) {
        const decision = decisionFor(tab.isPrivate, origin, name);
        states[name] =
          decision === 'allow'
            ? 'granted'
            : decision === 'block'
              ? 'denied'
              : 'prompt';
      }
    }
    event.returnValue = states;
  });
  ipcMain.handle(
    'browser:default-browser-get',
    async (event): Promise<DefaultBrowserState> => ({
      supported: fromUi(event.sender) && defaultBrowserSupported(),
      isDefault: fromUi(event.sender) && (await isDefaultBrowser()),
    }),
  );
  ipcMain.on('browser:default-browser-set', (event) => {
    if (fromUi(event.sender)) void openDefaultAppsSettings();
  });
  // ---- everything below uses "terra:" messages from our UI only
  const on = (channel: string, handler: (...args: unknown[]) => void) =>
    ipcMain.on(channel, (event, ...args) => {
      if (fromUi(event.sender)) handler(...args);
    });
  const handle = (channel: string, handler: (...args: unknown[]) => unknown) =>
    ipcMain.handle(channel, (event, ...args) =>
      fromUi(event.sender) ? handler(...args) : null,
    );
  const isText = (value: unknown, max = 4096): value is string =>
    typeof value === 'string' && value.length <= max;

  on('terra:slide-shot-ready', () => slideShotShown?.());
  on('terra:auto-refresh-stop', (id) => {
    const tab = isId(id) ? findTab(id) : activeTab();
    if (tab) setAutoRefresh(tab, false);
  });
  handle('terra:google-account', () => googleAccount());
  on('terra:google-connect', () => openGooglePage(GOOGLE_SIGN_IN));
  on('terra:google-disconnect', () => openGooglePage(GOOGLE_SIGN_OUT));
  // Spaces (ui-spaces.ts).
  const isSpace = (id: unknown): id is string =>
    typeof id === 'string' && spaces.some((s) => s.id === id);
  on('terra:space-switch', (id) => {
    if (isSpace(id)) switchSpace(id);
  });
  handle('terra:space-create', (name) =>
    createSpace(isText(name, 64) ? name : ''),
  );
  on('terra:space-update', (id, changes) => {
    if (!isSpace(id) || typeof changes !== 'object' || !changes) return;
    const { name, color } = changes as { name?: unknown; color?: unknown };
    updateSpace(id, {
      name: isText(name, 64) ? name : undefined,
      color: typeof color === 'string' ? color : undefined,
    });
  });
  on('terra:space-delete', (id) => {
    if (isSpace(id)) deleteSpace(id);
  });
  on('terra:space-menu', (id) => {
    const space = spaces.find((s) => s.id === id);
    if (!space || !window) return;
    const count = spaceTabs(space.id).filter((t) => !t.isNewTab).length;
    Menu.buildFromTemplate([
      {
        label: 'Rename',
        click: () => sendToUi('terra:space-rename', space.id),
      },
      {
        label: 'Color',
        submenu: SPACE_COLORS.map((c) => ({
          label: c.name,
          type: 'radio' as const,
          checked: c.color === space.color,
          click: () => updateSpace(space.id, { color: c.color }),
        })),
      },
      { type: 'separator' },
      {
        label:
          count > 0
            ? `Delete space and its ${count} ${count === 1 ? 'tab' : 'tabs'}`
            : 'Delete space',
        enabled: spaces.length > 1,
        click: () => deleteSpace(space.id),
      },
    ]).popup({ window });
  });
  // Split view (renderer.ts): the divider and its button on the tabs.
  on('terra:split-drag', (dragging) => {
    if (dragging === true) startSplitDrag();
    else endSplitDrag();
  });
  on('terra:split-end', () => endSplit());
  on('terra:scroll-tabs', (step) => {
    if (step === 1 || step === -1) scrollTabs(step);
  });
  // Auto-compact sidebar (ui-auto-compact.ts) asks for a state, not a flip.
  on('terra:sidebar-set', (collapsed) => {
    if (typeof collapsed !== 'boolean' || !settings.autoCompactSidebar) return;
    if (settings.sidebarCollapsed !== collapsed) void toggleSidebar();
  });
  on('terra:ui-ready', () => {
    if (window) void showWindowAnimated(window);
  });
  on('terra:notice-answer', (id, action, fields, choice) => {
    if (!isId(id)) return;
    const clean: Record<string, string> = {};
    if (fields && typeof fields === 'object') {
      for (const [key, value] of Object.entries(fields)) {
        if (isText(key, 64) && isText(value, 1024)) clean[key] = value;
      }
    }
    answerNotice(id, {
      action: isText(action, 64) ? action : null,
      fields: clean,
      choice: isText(choice, 512) ? choice : '',
    });
  });

  // Find on page.
  on('terra:find', (text, forward, newSearch) => {
    const contents = activeContents();
    if (!contents || !isText(text, 500)) return;
    if (!text) {
      contents.stopFindInPage('clearSelection');
      sendToUi('terra:find-result', { active: 0, total: 0 });
      return;
    }
    lastFindText = text;
    contents.findInPage(text, {
      forward: forward !== false,
      findNext: newSearch === true,
    });
  });
  on('terra:find-stop', () => {
    lastFindText = '';
    activeContents()?.stopFindInPage('keepSelection');
  });

  // Address bar suggestions.
  const suggestContext = () => ({
    tabs: tabs
      .filter((t) => t.id !== activeTabId && !t.isNewTab)
      .map((t) => ({ id: t.id, title: tabTitle(t), url: shownUrl(t) })),
    bookmarks: getBookmarks(),
    history: getHistory(),
    asAddress: (text: string) => {
      const url = toUrl(text, false);
      return url && !url.startsWith(SEARCH_ENGINES[settings.searchEngine].url)
        ? url
        : null;
    },
    searchUrl,
    engineName: SEARCH_ENGINES[settings.searchEngine].name,
  });
  handle('terra:suggest', (query) =>
    isText(query, 500)
      ? localSuggestions(query, suggestContext())
      : { suggestions: [], complete: '' },
  );
  handle('terra:suggest-remote', async (query) => {
    if (!isText(query, 500) || !settings.searchSuggestions) return [];
    if (activeTab()?.isPrivate) return [];
    const terms = await remoteSuggestions(query, settings.searchEngine);
    return terms.map((term) => ({
      kind: 'search',
      value: searchUrl(term),
      title: term,
      detail: `Search ${SEARCH_ENGINES[settings.searchEngine].name}`,
    }));
  });
  // The dropdown covers the page, which is a separate layer the UI can't
  // draw over: show a picture of the page under it instead.
  handle('terra:suggest-open', async () => {
    const tab = activeTab();
    const contents = pageOf(tab);
    let image: string | null = null;
    if (
      window &&
      tab &&
      contents &&
      !tab.isNewTab &&
      !tab.lazyUrl &&
      !settingsOpen &&
      !suggestOpen
    ) {
      try {
        const picture = await contents.capturePage();
        if (!picture.isEmpty()) {
          image = `data:image/jpeg;base64,${picture.toJPEG(85).toString('base64')}`;
        }
      } catch {
        // No picture: the dropdown shows over the plain background.
      }
    }
    return image && window ? { image, bounds: pageBounds(window) } : null;
  });
  // The UI shows the picture first, then asks for the page to be hidden.
  on('terra:suggest-cover', () => {
    suggestOpen = true;
    layout();
  });
  on('terra:suggest-close', () => {
    suggestOpen = false;
    layout();
  });
  on('terra:switch-tab', (id) => isId(id) && activateTab(id));
  on('terra:history-forget', (url) => isText(url) && deleteHistoryUrl(url));

  // Bookmarks.
  handle('terra:bookmarks', () => getBookmarks());
  handle('terra:bookmark-folders', () => getFolders());
  handle('terra:folder-create', (title) =>
    isText(title, 256) ? createFolder(title) : null,
  );
  on('terra:folder-rename', (id, title) => {
    if (isText(id, 64) && isText(title, 256)) renameFolder(id, title);
  });
  on('terra:folder-delete', (id) => isText(id, 64) && deleteFolder(id));
  on('terra:bookmark-move', (id, folderId) => {
    if (isText(id, 64) && (folderId === null || isText(folderId, 64))) {
      moveBookmark(id, folderId);
    }
  });
  on('terra:bookmark-toggle', () => toggleBookmarkFor(activeTab()));
  on('terra:bookmark-open', (id, inNewTab) => {
    if (isText(id, 64)) openBookmark(id, inNewTab === true);
  });
  on('terra:bookmark-menu', (id) => isText(id, 64) && showBookmarkMenu(id));
  on('terra:open-bookmarks', () => showPanelPage('bookmarks'));
  on('terra:close-asleep-tabs', closeAsleepTabs);

  // Extensions (Settings → Extensions).
  handle('terra:extensions', () => listExtensions());
  on('terra:extension-remove', (id) => {
    if (isText(id, 64)) void removeExtension(id);
  });
  on('terra:extension-enabled', (id, enabled) => {
    if (isText(id, 64)) void setExtensionEnabled(id, enabled === true);
  });
  on('terra:extension-options', (id) => {
    if (isText(id, 64)) openExtensionOptions(id);
  });
  handle('terra:extension-load-unpacked', async () => {
    if (!window) return null;
    const result = await dialog.showOpenDialog(window, {
      title: 'Load unpacked extension',
      message: 'Choose the folder with the extension (it has a manifest.json)',
      properties: ['openDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    try {
      return { name: await loadUnpackedExtension(result.filePaths[0]) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  });
  on('terra:open-web-store', () =>
    createTab('https://chromewebstore.google.com/category/extensions'),
  );
  on('terra:bookmark-remove', (id) => isText(id, 64) && removeBookmark(id));
  on('terra:bookmark-rename', (id, title) => {
    if (isText(id, 64) && isText(title, 1024)) renameBookmark(id, title);
  });

  // Passwords.
  handle('terra:logins', () => ({
    available: canStorePasswords(),
    logins: listLogins(),
  }));
  // Showing, copying, editing and exporting ask Windows first (a few
  // minutes of peace after one check, and a setting to turn it off).
  const passwordsAllowed = async () =>
    !settings.askWindowsForPasswords || (await confirmIdentity(window));
  handle('terra:login-reveal', async (id) =>
    isText(id, 64) && (await passwordsAllowed()) ? revealPassword(id) : null,
  );
  handle('terra:login-update', async (id, username, password) => {
    if (
      !isText(id, 64) ||
      !isText(username, 512) ||
      !isText(password, 1024) ||
      !password ||
      !(await passwordsAllowed())
    ) {
      return false;
    }
    return updateLogin(id, username, password);
  });
  handle('terra:logins-export', async () => {
    if (!window || !canStorePasswords() || !listLogins().length) return null;
    const warning = await dialog.showMessageBox(window, {
      type: 'warning',
      title: 'Export passwords',
      message: 'The file will not be encrypted',
      detail:
        'Anyone who can open the file can read every password in it. Keep it somewhere safe and delete it when you are done.',
      buttons: ['Export', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
    });
    if (warning.response !== 0 || !(await passwordsAllowed())) return null;
    const result = await dialog.showSaveDialog(window, {
      title: 'Export passwords',
      defaultPath: path.join(app.getPath('documents'), 'Terra passwords.csv'),
      filters: [{ name: 'Passwords (CSV)', extensions: ['csv'] }],
    });
    if (result.canceled || !result.filePath) return null;
    try {
      fs.writeFileSync(result.filePath, exportPasswordsCsv(), 'utf-8');
      return listLogins().length;
    } catch {
      return 0;
    }
  });
  on('terra:login-delete', (id) => isText(id, 64) && deleteLogin(id));
  handle('terra:logins-import', async () => {
    if (!window || !canStorePasswords()) return null;
    const result = await dialog.showOpenDialog(window, {
      title: 'Import passwords',
      properties: ['openFile'],
      filters: [{ name: 'Passwords (CSV)', extensions: ['csv'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    try {
      return importPasswordsCsv(fs.readFileSync(result.filePaths[0], 'utf-8'));
    } catch {
      return 0;
    }
  });

  // Site permissions and exceptions.
  handle('terra:sites', () => getSites());
  on('terra:site-reset', (origin, permission) => {
    if (!isText(origin, 512)) return;
    resetSite(origin, isText(permission, 64) ? permission : undefined);
  });
  // A switch chosen on the Privacy page (JavaScript, images, pop-ups, sound,
  // automatic downloads); open tabs of the site follow.
  on('terra:site-permission', (origin, name, decision) => {
    if (!isText(origin, 512) || !SITE_SWITCHES.some(([n]) => n === name))
      return;
    if (decision !== 'allow' && decision !== 'block') return;
    setPermission(origin, name as string, decision);
    for (const tab of tabs) {
      if (tab.isPrivate || originOf(shownUrl(tab)) !== origin) continue;
      if (name === 'sound') applySiteSound(tab);
      if (name === 'javascript' || name === 'images') pageOf(tab)?.reload();
    }
  });
  on('terra:site-forget-device', (origin, key) => {
    if (isText(origin, 512) && isText(key, 512)) forgetDevice(origin, key);
  });
  on('terra:site-set', (origin, key, value) => {
    if (!isText(origin, 512)) return;
    if (key === 'allowAds') setAdsAllowed(origin, value === true);
    if (key === 'neverSavePasswords') {
      setNeverSavePasswords(origin, value === true);
    }
    if (key === 'zoom' && typeof value === 'number') setZoom(origin, value);
  });

  // Import from other browsers.
  // Bookmarks as an HTML file (the format every browser imports and exports).
  handle('terra:bookmarks-import-file', async () => {
    if (!window) return null;
    const result = await dialog.showOpenDialog(window, {
      title: 'Import bookmarks',
      properties: ['openFile'],
      filters: [{ name: 'Bookmarks (HTML)', extensions: ['html', 'htm'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    try {
      const file = result.filePaths[0];
      if (fs.statSync(file).size > 64 * 1024 * 1024) return -1;
      return importBookmarksHtml(fs.readFileSync(file, 'utf-8'));
    } catch {
      return -1;
    }
  });
  handle('terra:bookmarks-export-file', async () => {
    if (!window) return null;
    const result = await dialog.showSaveDialog(window, {
      title: 'Export bookmarks',
      defaultPath: path.join(app.getPath('documents'), 'bookmarks.html'),
      filters: [{ name: 'Bookmarks (HTML)', extensions: ['html'] }],
    });
    if (result.canceled || !result.filePath) return null;
    try {
      fs.writeFileSync(result.filePath, exportBookmarksHtml());
      return getBookmarks().length;
    } catch {
      return -1;
    }
  });
  handle('terra:import-sources', () => importSources());
  handle('terra:import', (id) => (isText(id, 32) ? importFrom(id) : null));

  // Updates.
  handle('terra:update-status', () => ({
    supported: updatesSupported(),
    current: app.getVersion(),
    ready: readyUpdate?.version ?? null,
  }));
  handle('terra:update-check', () =>
    updatesSupported() ? lookForUpdate(false) : null,
  );
  on('terra:update-install', () => readyUpdate && installUpdate(readyUpdate));

  // Tabs, files and the address bar's buttons.
  on('terra:tab-menu', (id) => isId(id) && showTabMenu(id));
  on('terra:tab-mute', (id) => isId(id) && toggleMute(id));
  on('terra:new-private-tab', () => newPrivateTab());
  on('terra:site-menu', (x, y) => {
    if (typeof x === 'number' && typeof y === 'number') showSiteMenu(x, y);
  });
  on('terra:zoom-reset', () => changeZoom(null));
  // Right-click in the address bar: editing commands, plus Paste and go.
  on('terra:address-menu', async (hasSelection) => {
    if (!window) return;
    const text = (await clipboard.readText()).trim();
    Menu.buildFromTemplate([
      { label: 'Cut', role: 'cut', enabled: hasSelection === true },
      { label: 'Copy', role: 'copy', enabled: hasSelection === true },
      { label: 'Paste', role: 'paste', enabled: text !== '' },
      {
        label: 'Paste and go',
        enabled: text !== '' && text.length < 4096,
        click: () => navigate(text.split(/\r?\n/)[0]),
      },
      { type: 'separator' },
      { label: 'Select all', role: 'selectAll' },
    ]).popup({ window });
  });
  on('terra:open-file', () => void openFileDialog());
  on('terra:open-paths', (paths) => {
    if (Array.isArray(paths)) openPaths(paths.filter((p) => isText(p, 1024)));
  });
  on('terra:open-links', (links) => {
    if (!Array.isArray(links)) return;
    for (const link of links.slice(0, 20)) {
      const url = isText(link) ? toUrl(link, false) : null;
      if (url) createTab(url);
    }
  });

  // From the password helper in web pages (tab-preload.ts).
  const tabFor = (sender: WebContents) =>
    tabs.find((t) => pageOf(t) === sender) ?? null;
  /** The address of the page or frame that sent this (its own, not the tab's). */
  const loginOrigin = (event: Electron.IpcMainEvent) => {
    const frame = event.senderFrame;
    return frame ? originOf(frame.url) : '';
  };
  ipcMain.on(
    'terra:login-submitted',
    (event, username: unknown, password: unknown) => {
      const tab = tabFor(event.sender);
      const origin = loginOrigin(event);
      if (!tab || tab.isPrivate || !origin || !settings.offerPasswords) return;
      if (!canStorePasswords() || passwordsNeverSaved(origin)) return;
      if (!isText(username, 512) || !isText(password, 1024) || !password)
        return;
      // The strong password Terra made: it is saved without asking again.
      const generated = generatedPasswords.get(tab);
      if (generated?.origin === origin && generated.password === password) {
        generatedPasswords.delete(tab);
        saveLogin(origin, username, password);
        return;
      }
      offerToSave(tab, origin, username, password);
    },
  );
  ipcMain.on('terra:login-form', (event) => {
    const tab = tabFor(event.sender);
    const origin = loginOrigin(event);
    if (!tab || tab.isPrivate || !origin || !settings.offerPasswords) return;
    if (event.senderFrame) offerToFill(tab, origin, event.senderFrame);
  });
  ipcMain.on('terra:new-password-form', (event) => {
    const tab = tabFor(event.sender);
    const origin = loginOrigin(event);
    if (!tab || tab.isPrivate || !origin || !settings.offerPasswords) return;
    if (!canStorePasswords() || passwordsNeverSaved(origin)) return;
    if (!event.senderFrame || !safeToAutofill(origin)) return;
    offerToGenerate(tab, origin, event.senderFrame);
  });

  ipcMain.handle('browser:clear-data', async (event, options: unknown) => {
    if (!fromUi(event.sender) || !options || typeof options !== 'object') {
      return false;
    }
    const o = options as Partial<ClearOptions>;
    if (!o.range || !(o.range in CLEAR_RANGES)) return false;
    await clearBrowsingData({
      range: o.range,
      history: o.history === true,
      cookies: o.cookies === true,
      cache: o.cache === true,
      downloads: o.downloads === true,
    });
    return true;
  });
}

app.whenReady().then(() => {
  // Started by the Windows installer only to create shortcuts: do nothing
  // else (electron-squirrel-startup already handled it and we are quitting).
  if (started || !isFirstInstance) {
    app.quit();
    return;
  }
  void registerAsBrowser();
  removeNyaApp();
  // Windows' transparency effects switched on or off: "behind" glass follows.
  nativeTheme.on('updated', () => {
    if (window) applyWindowMaterial(window);
  });
  app.on('second-instance', (_event, argv) => openLinks(linksFromArgs(argv)));

  // Widevine (DRM) is downloaded into the user's profile on first launch and
  // kept up to date by Chromium. The window doesn't wait for it: the new tab
  // page needs no DRM and the module is ready within seconds.
  components
    .whenReady()
    .catch((error: unknown) =>
      console.error('Widevine is unavailable:', error),
    );

  loadSettings();
  initHistory(() => sendToUi('browser:history-changed', null));
  initBookmarks(() => {
    sendToUi('terra:bookmarks-changed', null);
    sendState();
  });
  initSites(() => sendToUi('terra:sites-changed', null));
  initPasswords(() => sendToUi('terra:logins-changed', null));
  initAdblock();
  setUpSession(session.defaultSession, false);
  applyLanguages();
  applySecureDns();
  startExtensions();
  watchGoogleSignIn();
  setInterval(sleepUnusedTabs, 30_000);

  // A certificate Chromium doesn't trust: refused, unless the user chose
  // "Continue" for this host and this very certificate.
  app.on(
    'certificate-error',
    (event, _contents, url, _error, certificate, callback) => {
      let host = '';
      try {
        host = new URL(url).host;
      } catch {
        return;
      }
      lastBadCert.set(host, certificate.fingerprint);
      if (certExceptions.has(`${host} ${certificate.fingerprint}`)) {
        event.preventDefault();
        callback(true);
      }
    },
  );

  // Sites that want you to identify yourself with a certificate (some
  // banks, company and school sites): ask which one, like other browsers.
  app.on(
    'select-client-certificate',
    (event, contents, url, list, callback) => {
      event.preventDefault();
      const tab = tabOwning(contents);
      if (!tab || !list.length) return callback();
      let host = url;
      try {
        host = new URL(url).host;
      } catch {
        // Show the address as it is.
      }
      void ask({
        kind: 'client-certificate',
        tabId: tab.id,
        text: `${host} asks for a certificate to sign you in`,
        choices: list.map((certificate, index) => ({
          value: String(index),
          label: `${certificate.subjectName} (${certificate.issuerName})`.slice(
            0,
            120,
          ),
        })),
        actions: [
          { id: 'use', label: 'Use' },
          { id: 'cancel', label: 'Cancel' },
        ],
      }).then((response) => {
        const chosen = list[Number(response.choice)];
        if (response.action === 'use' && chosen) callback(chosen);
        else callback();
      });
    },
  );

  // Sites that ask for a username and password in a browser box.
  app.on('login', (event, contents, _details, authInfo, callback) => {
    event.preventDefault();
    const tab = tabOwning(contents);
    void ask({
      kind: 'http-login',
      tabId: tab?.id ?? null,
      text: authInfo.isProxy
        ? `The proxy ${authInfo.host} needs you to sign in`
        : `${authInfo.host} asks you to sign in${authInfo.realm ? ` (${authInfo.realm})` : ''}`,
      fields: [
        { name: 'username', label: 'Username', type: 'text' },
        { name: 'password', label: 'Password', type: 'password' },
      ],
      actions: [
        { id: 'signin', label: 'Sign in' },
        { id: 'cancel', label: 'Cancel' },
      ],
    }).then((response) => {
      if (response.action === 'signin') {
        callback(
          response.fields.username ?? '',
          response.fields.password ?? '',
        );
      } else {
        callback();
      }
    });
  });

  initDownloads(session.defaultSession, downloadOptions);
  applyTheme();
  setUpIpc();
  // Pages change color as you scroll or switch dark mode: keep checking.
  setInterval(() => void samplePageEdges(), 1500);
  setUpMenu();
  createWindow(linksFromArgs(process.argv));
  if (fromNya) {
    void ask({
      kind: 'renamed',
      tabId: null,
      text: fromNya.wasDefault
        ? 'Nya is now Terra, and everything came along. Make Terra your default browser again?'
        : 'Nya is now Terra. Your tabs, bookmarks, passwords and settings came along.',
      actions: fromNya.wasDefault
        ? [
            { id: 'default', label: 'Make default' },
            { id: 'later', label: 'Later' },
          ]
        : [{ id: 'ok', label: 'OK' }],
    }).then((response) => {
      if (response.action === 'default') void openDefaultAppsSettings();
    });
  }

  // Look for a new version a little after starting, then twice a day.
  if (updatesSupported()) {
    const look = () => settings.autoUpdate && void lookForUpdate(true);
    setTimeout(look, 20_000);
    setInterval(look, 12 * 60 * 60 * 1000);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform === 'darwin') return;
  if (!settings.clearOnExit) {
    app.quit();
    return;
  }
  // "Clear data when Terra closes": cookies, cache and site data.
  const ses = session.defaultSession;
  void Promise.allSettled([ses.clearStorageData(), ses.clearCache()]).then(() =>
    app.quit(),
  );
});
