// Types shared by the main process, the preload script and the UI.

export interface BrowserState {
  url: string;
  canGoBack: boolean;
  canGoForward: boolean;
  loading: boolean;
  /** Page zoom in percent (100 = normal). */
  zoom: number;
  security: PageSecurity;
  bookmarked: boolean;
  isPrivate: boolean;
  /** Auto-refresh is on for this tab (hold F5). */
  autoRefresh: boolean;
}

/** Auto-refresh: the next reload this long after the page finished loading. */
export const AUTO_REFRESH_MS = 500;
/** Holding the reload key this long turns auto-refresh on or off. */
export const HOLD_TO_REFRESH_MS = 2000;

export interface TabInfo {
  id: number;
  title: string;
  url: string;
  favicon: string | null;
  loading: boolean;
  /** Showing our clean search page instead of a website. */
  isNewTab: boolean;
  pinned: boolean;
  /** Playing sound right now. */
  audible: boolean;
  muted: boolean;
  /** Private tab: nothing is remembered. */
  isPrivate: boolean;
  /** Reloading every AUTO_REFRESH_MS (hold F5). */
  autoRefresh: boolean;
  /** Not loaded (asleep, or restored and not opened yet): uses no memory. */
  asleep: boolean;
  /** What the page is using right now: camera, microphone, screen. */
  capturing: ('camera' | 'microphone' | 'screen')[];
}

/** A set of tabs of its own (Spaces). Only the open space's tabs show. */
export interface SpaceInfo {
  id: string;
  name: string;
  /** #rrggbb, from SPACE_COLORS. */
  color: string;
  tabCount: number;
}

/** Colors a space can have (its dot in the sidebar). */
export const SPACE_COLORS = [
  { name: 'Blue', color: '#4f7cff' },
  { name: 'Purple', color: '#9b6bff' },
  { name: 'Pink', color: '#f06aa8' },
  { name: 'Red', color: '#f0605a' },
  { name: 'Orange', color: '#f59a3c' },
  { name: 'Yellow', color: '#e8c547' },
  { name: 'Green', color: '#4cc27a' },
  { name: 'Teal', color: '#3cc0c0' },
];

/** Two tabs side by side; `ratio` is the left one's share of the width. */
/** An installed Chrome extension, for Settings → Extensions. */
export interface ExtensionInfo {
  id: string;
  name: string;
  version: string;
  /** data: URL of its icon, or empty. */
  icon: string;
  /** Turned on (loaded). An off extension stays installed. */
  enabled: boolean;
  /** Has an options page. */
  options: boolean;
  /** Loaded from a folder on this computer, not from the Chrome Web Store. */
  unpacked: boolean;
  /** Its keyboard shortcuts (chrome.commands), shown read-only. */
  commands: { name: string; description: string; key: string }[];
}

/**
 * Force dark mode: the gray a white page becomes (dark-mode.ts), also the
 * tab's color before a page paints.
 */
export const DARK_GRAY = '#2b2b2b';

export interface SplitInfo {
  left: number;
  right: number;
  ratio: number;
}

export interface TabsState {
  /** The open space's tabs only. */
  tabs: TabInfo[];
  activeTabId: number | null;
  spaces: SpaceInfo[];
  activeSpaceId: string;
  /** The split view, when both of its tabs are in the open space. */
  split: SplitInfo | null;
  sidebarCollapsed: boolean;
  fullScreen: boolean;
  settingsOpen: boolean;
}

/** Room between the two pages of a split view (their divider). */
export const SPLIT_GAP = 8;
/** Neither page of a split view gets narrower than this. */
export const SPLIT_MIN_WIDTH = 240;

/** Choices for "Sleep unused tabs", in minutes (0 = never). */
export const SLEEP_CHOICES = [0, 5, 15, 30, 60, 180];

/** Background colors at the website's left and top edges (#rrggbb). */
/**
 * Where the liquid glass takes its colors from: the accent color, whatever
 * is behind the window (desktop, other apps; Windows blurs it), or the
 * open website.
 */
export type GlassColors = 'accent' | 'behind' | 'page';

/**
 * The "Behind the window" transparency slider has two parts, because
 * Windows' blur is either fully on or off: up to this percent the background
 * is frosted, above it the blur is off and it gets clearer up to 100.
 */
export const GLASS_FROSTED_MAX = 75;
/** How solid (percent) the layer is where the clear part starts. */
const GLASS_CLEAR_START = 60;

/** How solid the layer over what's behind is, for a slider position. */
export const glassLayer = (transparency: number) =>
  transparency > GLASS_FROSTED_MAX
    ? ((100 - transparency) / (100 - GLASS_FROSTED_MAX)) * GLASS_CLEAR_START
    : 100 - (transparency / GLASS_FROSTED_MAX) * 100;

export const GLASS_COLORS: GlassColors[] = ['accent', 'behind', 'page'];

export interface PageEdges {
  left: string | null;
  top: string | null;
}

// ---------------------------------------------------------------- bindings

/**
 * Everything a key or mouse button can be bound to, with the usual browser
 * shortcuts as defaults. Every one can be changed or cleared in Settings.
 */
export const ACTIONS = [
  { id: 'reload', label: 'Refresh', keys: ['F5', 'Ctrl+R'] },
  { id: 'back', label: 'Back', keys: ['Mouse4', 'Alt+ArrowLeft'] },
  { id: 'forward', label: 'Forward', keys: ['Mouse5', 'Alt+ArrowRight'] },
  {
    id: 'hardReload',
    label: 'Refresh without cache',
    keys: ['Ctrl+F5', 'Ctrl+Shift+R', 'Shift+F5'],
  },
  { id: 'newTab', label: 'New tab', keys: ['Ctrl+T'] },
  { id: 'privateTab', label: 'New private tab', keys: ['Ctrl+Shift+N'] },
  { id: 'closeTab', label: 'Close tab', keys: ['Ctrl+W'] },
  { id: 'reopenTab', label: 'Reopen closed tab', keys: ['Ctrl+Shift+T'] },
  { id: 'duplicateTab', label: 'Duplicate tab', keys: [] },
  { id: 'pinTab', label: 'Pin or unpin tab', keys: [] },
  { id: 'muteTab', label: 'Mute or unmute tab', keys: ['Ctrl+M'] },
  { id: 'nextTab', label: 'Next tab', keys: ['Ctrl+Tab', 'Ctrl+PageDown'] },
  {
    id: 'previousTab',
    label: 'Previous tab',
    keys: ['Ctrl+Shift+Tab', 'Ctrl+PageUp'],
  },
  { id: 'goTab1', label: 'Go to tab 1', keys: ['Ctrl+1'] },
  { id: 'goTab2', label: 'Go to tab 2', keys: ['Ctrl+2'] },
  { id: 'goTab3', label: 'Go to tab 3', keys: ['Ctrl+3'] },
  { id: 'goTab4', label: 'Go to tab 4', keys: ['Ctrl+4'] },
  { id: 'goTab5', label: 'Go to tab 5', keys: ['Ctrl+5'] },
  { id: 'goTab6', label: 'Go to tab 6', keys: ['Ctrl+6'] },
  { id: 'goTab7', label: 'Go to tab 7', keys: ['Ctrl+7'] },
  { id: 'goTab8', label: 'Go to tab 8', keys: ['Ctrl+8'] },
  { id: 'goLastTab', label: 'Go to last tab', keys: ['Ctrl+9'] },
  { id: 'nextSpace', label: 'Next space', keys: [] },
  { id: 'previousSpace', label: 'Previous space', keys: [] },
  { id: 'splitView', label: 'Split view with last tab', keys: [] },
  { id: 'sleepTab', label: 'Put other tabs to sleep', keys: [] },
  { id: 'focusAddress', label: 'Address bar', keys: ['Ctrl+L', 'Alt+D', 'F6'] },
  { id: 'find', label: 'Find on page', keys: ['Ctrl+F'] },
  { id: 'findNext', label: 'Find next', keys: ['Ctrl+G', 'F3'] },
  {
    id: 'findPrevious',
    label: 'Find previous',
    keys: ['Ctrl+Shift+G', 'Shift+F3'],
  },
  { id: 'bookmarkPage', label: 'Bookmark this page', keys: ['Ctrl+D'] },
  { id: 'print', label: 'Print', keys: ['Ctrl+P'] },
  { id: 'savePage', label: 'Save page as', keys: ['Ctrl+S'] },
  { id: 'openFile', label: 'Open file', keys: ['Ctrl+O'] },
  { id: 'viewSource', label: 'View page source', keys: ['Ctrl+U'] },
  { id: 'toggleSidebar', label: 'Compact sidebar', keys: [] },
  { id: 'fullScreen', label: 'Full screen', keys: ['F11'] },
  { id: 'openSettings', label: 'Settings', keys: ['Ctrl+,'] },
  { id: 'openHistory', label: 'History', keys: ['Ctrl+H'] },
  { id: 'openDownloads', label: 'Downloads', keys: ['Ctrl+J'] },
  { id: 'openBookmarks', label: 'Bookmarks', keys: ['Ctrl+Shift+O'] },
  { id: 'openPasswords', label: 'Passwords', keys: [] },
  {
    id: 'zoomIn',
    label: 'Zoom in',
    keys: ['Ctrl+=', 'Ctrl++', 'Ctrl+Shift++'],
  },
  { id: 'zoomOut', label: 'Zoom out', keys: ['Ctrl+-'] },
  { id: 'zoomReset', label: 'Reset zoom', keys: ['Ctrl+0'] },
  { id: 'devTools', label: 'Developer tools', keys: ['F12', 'Ctrl+Shift+I'] },
] as const;

/**
 * Bumped when new default shortcuts are added, so people who saved settings
 * before get the new defaults for actions they never set themselves.
 */
export const BINDINGS_VERSION = 3;

/** A user-made shortcut: press it to open \`url\` in a new tab. */
export interface CustomBinding {
  id: string;
  url: string;
  binding: string;
}

export type ActionId = (typeof ACTIONS)[number]['id'];
/** Every action's keys (an action can have several, or none). */
export type Bindings = Record<ActionId, string[]>;

export function defaultBindings(): Bindings {
  return Object.fromEntries(
    ACTIONS.map((action) => [action.id, [...action.keys]]),
  ) as Bindings;
}

/** The DOM number of the middle button (pressing the wheel). */
export const MIDDLE_BUTTON = 1;

/** Bindable mouse buttons, by DOM number (3 = back, 4 = forward). */
export const MOUSE_BUTTONS: Record<number, string> = {
  [MIDDLE_BUTTON]: 'Mouse3',
  3: 'Mouse4',
  4: 'Mouse5',
};

/**
 * One text form for a key press, used by both the main process and the
 * UI so a binding recorded in settings matches what is pressed later:
 * "F5", "Ctrl+Shift+T", "Alt+ArrowLeft". Returns "" for a lone modifier.
 */
export function keyCombo(press: {
  key: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
}): string {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(press.key)) {
    return '';
  }
  const key =
    press.key === ' '
      ? 'Space'
      : press.key.length === 1
        ? press.key.toUpperCase()
        : press.key;
  return [
    press.ctrl && 'Ctrl',
    press.alt && 'Alt',
    press.shift && 'Shift',
    press.meta && 'Meta',
    key,
  ]
    .filter(Boolean)
    .join('+');
}

/** The key shown in a tooltip or menu: the first one from the keyboard. */
export function shownKey(keys: readonly string[] | undefined) {
  return keys?.find((key) => !key.startsWith('Mouse')) ?? keys?.[0] ?? '';
}

/** How a binding is shown in settings. */
export function bindingLabel(binding: string) {
  if (!binding) return 'Not set';
  if (binding === 'Mouse3') return 'Middle click';
  if (binding === 'Mouse4') return 'Mouse back';
  if (binding === 'Mouse5') return 'Mouse forward';
  return binding
    .replace('ArrowLeft', '←')
    .replace('ArrowRight', '→')
    .replace('ArrowUp', '↑')
    .replace('ArrowDown', '↓');
}

/** What "Clear browsing data" deletes, and how far back (history, downloads). */
export interface ClearOptions {
  range: 'hour' | 'day' | 'week' | 'all';
  history: boolean;
  /** Cookies and site data: always all of it. */
  cookies: boolean;
  /** Cached files: always all of it. */
  cache: boolean;
  downloads: boolean;
}

/** How long ago each range of "Clear browsing data" starts, in ms. */
export const CLEAR_RANGES: Record<ClearOptions['range'], number> = {
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
  all: Infinity,
};

// ---------------------------------------------------------------- library

export interface HistoryEntry {
  id: string;
  url: string;
  title: string;
  /** When it was visited, in ms since 1970. */
  time: number;
}

export type DownloadState =
  | 'progressing'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'interrupted';

export interface DownloadInfo {
  id: string;
  filename: string;
  url: string;
  /** Where the file is saved ("" until chosen in a Save dialog). */
  path: string;
  received: number;
  /** 0 when the server doesn't say how big the file is. */
  total: number;
  state: DownloadState;
  started: number;
  canResume: boolean;
  /** For completed downloads: is the file still on disk? */
  exists: boolean;
}

export type DownloadAction =
  | 'pause'
  | 'resume'
  | 'cancel'
  | 'open'
  | 'show'
  | 'retry'
  | 'remove';

/** Whether Terra can be, and is, the system's default browser. */
export interface DefaultBrowserState {
  supported: boolean;
  isDefault: boolean;
}

/** The Google account signed in inside Terra (Settings → Navigation). */
export interface GoogleAccount {
  email: string;
  name: string;
}

/** Pages that open in the full-window panel next to the settings. */
export type PanelPage =
  | 'appearance'
  | 'navigation'
  | 'features'
  | 'privacy'
  | 'history'
  | 'downloads'
  | 'bookmarks'
  | 'passwords';

export const PANEL_PAGES: PanelPage[] = [
  'appearance',
  'navigation',
  'features',
  'privacy',
  'history',
  'downloads',
  'bookmarks',
  'passwords',
];

// ---------------------------------------------------------------- bookmarks

export interface Bookmark {
  id: string;
  url: string;
  title: string;
  /** When it was added, in ms since 1970. */
  time: number;
  /** The site's icon, picked up when the page is open in a tab. */
  favicon?: string;
  /** The folder it's in (see BookmarkFolder), or none: top level. */
  folderId?: string;
}

/** A folder in the bookmarks pop-out. One level, no folders in folders. */
export interface BookmarkFolder {
  id: string;
  title: string;
  /** When it was made, in ms since 1970. */
  time: number;
}

// ---------------------------------------------------------------- passwords

/** A saved login as the UI sees it (the password stays in the main process). */
export interface SavedLogin {
  id: string;
  origin: string;
  username: string;
  time: number;
}

// ---------------------------------------------------------------- sites

export type PermissionDecision = 'allow' | 'block';

/** A device (keyboard, mouse...) a website was allowed to connect to. */
export interface SiteDevice {
  key: string;
  name: string;
}

/** What one website may do, as shown on the Privacy page. */
export interface SiteInfo {
  origin: string;
  permissions: Record<string, PermissionDecision>;
  /** Zoom level, 0 = 100%. */
  zoom: number;
  /** Ads and trackers are allowed on this site. */
  allowAds: boolean;
  /** Never offer to save passwords here. */
  neverSavePasswords: boolean;
  /** Devices it may connect to. */
  devices?: SiteDevice[];
}

/** Names shown for website permissions. */
export const PERMISSION_LABELS: Record<string, string> = {
  camera: 'Camera',
  microphone: 'Microphone',
  geolocation: 'Location',
  notifications: 'Notifications',
  midi: 'MIDI devices',
  'clipboard-read': 'See what you copied',
  'display-capture': 'Share your screen',
  'idle-detection': 'Know when you are away',
  'window-management': 'Manage windows on your screens',
  openExternal: 'Open other apps',
  popups: 'Open pop-ups',
  'automatic-downloads': 'Download several files',
  javascript: 'Run JavaScript',
  images: 'Show images',
  sound: 'Play sound',
};

// ---------------------------------------------------------------- toolbar

/** One line in the address bar dropdown. */
export interface Suggestion {
  kind: 'search' | 'url' | 'tab' | 'bookmark' | 'history';
  /** What opens (a URL), or the tab id for kind "tab". */
  value: string;
  title: string;
  /** Second line: the address, or "Switch to tab". */
  detail: string;
}

/** Security of the page in the address bar. */
export type PageSecurity = 'secure' | 'insecure' | 'local' | 'none';

export interface FindResult {
  active: number;
  total: number;
}

/**
 * A question or message in the bar under the toolbar: a site asking for a
 * permission, saving a password, a sign-in box, an update...
 */
export interface Notice {
  id: number;
  /** The tab it belongs to (shown only there), or null for every tab. */
  tabId: number | null;
  text: string;
  /** Inputs to fill in (sign-in boxes). */
  fields?: {
    name: string;
    label: string;
    type: 'text' | 'password';
    /** What the box holds when it appears. */
    value?: string;
  }[];
  /** A choice from a list (which screen to share). */
  choices?: { value: string; label: string }[];
  /** Buttons, the first is the main one. */
  actions: { id: string; label: string }[];
}

export type Theme = 'dark' | 'light' | 'oled';

export const THEMES: Theme[] = ['dark', 'light', 'oled'];

/** Window background behind the UI for each theme (matches --bg in CSS). */
export const THEME_BACKGROUNDS: Record<Theme, string> = {
  dark: '#111318',
  light: '#f6f7f9',
  oled: '#000000',
};

/**
 * How much of the background tint goes into each surface. OLED dark stays
 * pure black, so it is never tinted.
 */
export const TINT_AMOUNT: Record<Theme, number> = {
  dark: 0.12,
  light: 0.08,
  oled: 0,
};

/** Blends `color` into `base` (both #rrggbb) by `amount` (0-1). */
export function mixHex(base: string, color: string, amount: number) {
  const parse = (hex: string) => {
    const value = parseInt(hex.slice(1), 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  };
  const a = parse(base);
  const b = parse(color);
  return `#${a
    .map((channel, i) =>
      Math.round(channel + (b[i] - channel) * amount)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/** The tint color in use, or null (none, or OLED dark). */
export function activeTint(
  settings: Pick<Settings, 'theme' | 'backgroundTint' | 'accentColor'>,
) {
  if (TINT_AMOUNT[settings.theme] === 0 || !settings.backgroundTint)
    return null;
  return settings.backgroundTint === 'accent'
    ? settings.accentColor
    : settings.backgroundTint;
}

/** The window background (--bg) for these settings. */
export function themeBackground(
  settings: Pick<Settings, 'theme' | 'backgroundTint' | 'accentColor'>,
) {
  const base = THEME_BACKGROUNDS[settings.theme];
  const tint = activeTint(settings);
  return tint ? mixHex(base, tint, TINT_AMOUNT[settings.theme]) : base;
}

/** Ready-made accent colors shown as swatches in settings. */
export const ACCENT_PRESETS = [
  { name: 'Blue', color: '#4f7cff' },
  { name: 'Purple', color: '#8b5cf6' },
  { name: 'Pink', color: '#ec4899' },
  { name: 'Red', color: '#ef4444' },
  { name: 'Orange', color: '#f97316' },
  { name: 'Yellow', color: '#eab308' },
  { name: 'Green', color: '#22c55e' },
  { name: 'Teal', color: '#14b8a6' },
];

export type SearchEngine = 'google' | 'duckduckgo' | 'bing' | 'brave';

/** Auto-compact sidebar: unused this long, the sidebar compacts. */
export const AUTO_COMPACT_MS = 1000;
/** Auto-compact sidebar: the mouse rests this long to open it again. */
export const HOVER_EXPAND_MS = 300;

export interface Settings {
  searchEngine: SearchEngine;
  homePage: string;
  sidebarCollapsed: boolean;
  /** Compact the sidebar when unused, open it again on hover. */
  autoCompactSidebar: boolean;
  /** Show the lines between sections (sidebar, bars, rows). */
  showDividers: boolean;
  /** Soft, faded dividers instead of sharp 1px lines. */
  smoothDividers: boolean;
  /** The web page's rounded corners (--radius-page); off: square. */
  roundedCorners: boolean;
  /** Make websites without a dark mode dark (built-in forcer). */
  forceDark: boolean;
  /** Mouse wheel over the sidebar switches tabs. */
  scrollTabs: boolean;
  /** Holding the reload key (F5) for 2 s turns auto-refresh on or off. */
  holdToAutoRefresh: boolean;
  /** Button tooltips and the right-click menu show each action's shortcut. */
  showShortcuts: boolean;
  /** Tabs unused this many minutes go to sleep and free their memory (0 = never). */
  sleepTabsAfter: number;
  /** Show a Save dialog for every download instead of using Downloads. */
  askDownloadLocation: boolean;
  /** Key or mouse button for each action ("" = not set). */
  bindings: Bindings;
  /** User-made shortcuts that open a site. */
  customBindings: CustomBinding[];
  theme: Theme;
  /** Main accent color as #rrggbb. */
  accentColor: string;
  /**
   * Color blended into the backgrounds in dark and light mode: '' for none,
   * 'accent' to follow the accent color, or #rrggbb.
   */
  backgroundTint: string;
  /**
   * Liquid glass: the window's background becomes frosted glass with soft
   * light in the accent's colors under it (dark and light mode).
   */
  liquidGlass: boolean;
  /**
   * The glass's colors: the accent color, what's behind the window, or the
   * main colors of the open website.
   */
  glassColors: GlassColors;
  /**
   * "Behind the window" glass: how see-through the background is, 0 to 100
   * percent (see glassLayer), or null for the color mode's own amount.
   */
  glassTransparency: number | null;
  /** Zoom and fade the window when it opens and closes. */
  windowAnimations: boolean;
  /** See BINDINGS_VERSION. */
  bindingsVersion: number;
  /** What opens when Terra starts. */
  startup: 'restore' | 'newTab';
  /** Ask the search engine for suggestions while typing (sends the text). */
  searchSuggestions: boolean;
  /** Block ads and trackers. */
  blockAds: boolean;
  /** Offer to save passwords and fill them in. */
  offerPasswords: boolean;
  /** Fill in the saved login by itself when a site has only one. */
  autofillPasswords: boolean;
  /** Ask for the Windows sign-in before showing, copying, editing or exporting a password. */
  askWindowsForPasswords: boolean;
  /** Search engines the user added (address bar keywords). */
  customEngines: CustomEngine[];
  /** Sites embedded in other sites can't use cookies (applies on restart). */
  blockThirdPartyCookies: boolean;
  /** Ask sites not to sell or share your data (Sec-GPC header). */
  sendGpc: boolean;
  /** Look site names up over an encrypted connection when possible. */
  secureDns: boolean;
  /** Languages sent to sites, "en-US, pl"; empty follows Windows. */
  languages: string;
  /** Delete cookies, cache and site data when Terra closes. */
  clearOnExit: boolean;
  /** Download new versions in the background and offer to restart. */
  autoUpdate: boolean;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A search engine the user added: type its keyword and Tab to use it. */
export interface CustomEngine {
  id: string;
  name: string;
  keyword: string;
  /** An address with %s where the search words go. */
  url: string;
}

export const SEARCH_ENGINES: Record<
  SearchEngine,
  { name: string; url: string }
> = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=' },
};

export const DEFAULT_SETTINGS: Settings = {
  searchEngine: 'google',
  // Empty = new tabs show the clean search page.
  homePage: '',
  sidebarCollapsed: false,
  autoCompactSidebar: false,
  showDividers: true,
  smoothDividers: false,
  roundedCorners: true,
  forceDark: false,
  scrollTabs: false,
  holdToAutoRefresh: false,
  showShortcuts: false,
  sleepTabsAfter: 30,
  askDownloadLocation: false,
  bindings: defaultBindings(),
  customBindings: [],
  theme: 'dark',
  accentColor: '#4f7cff',
  backgroundTint: '',
  liquidGlass: false,
  glassColors: 'accent',
  glassTransparency: null,
  windowAnimations: true,
  bindingsVersion: BINDINGS_VERSION,
  startup: 'restore',
  searchSuggestions: false,
  blockAds: true,
  customEngines: [],
  blockThirdPartyCookies: false,
  sendGpc: false,
  secureDns: true,
  languages: '',
  offerPasswords: true,
  autofillPasswords: true,
  askWindowsForPasswords: true,
  clearOnExit: false,
  autoUpdate: true,
};
