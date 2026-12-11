// Right-click menus for web pages: links, images, video, selected text,
// text fields (with spelling fixes) and the page itself.
import {
  Menu,
  app,
  MenuItem,
  clipboard,
  type BrowserWindow,
  type ContextMenuParams,
  type MenuItemConstructorOptions,
  type WebContents,
} from 'electron';
import type { ActionId } from './shared';

export interface PageMenuActions {
  openTab: (
    url: string,
    options?: { private?: boolean; background?: boolean },
  ) => void;
  /** Starts a download with a Save dialog. */
  saveAs: (url: string) => void;
  search: (text: string) => void;
  searchEngineName: string;
  print: () => void;
  savePage: () => void;
  viewSource: () => void;
  toggleBookmark: () => void;
  isBookmarked: boolean;
  isPrivate: boolean;
  /** The key bound to an action, when "Show shortcuts" is on. */
  shortcut?: (action: ActionId) => string;
  /** Items added by extensions (chrome.contextMenus). */
  extensionItems?: MenuItem[];
}

/**
 * A binding ("Ctrl+Shift+T", "Alt+ArrowLeft") as the shortcut text shown on
 * the right of a menu item. Mouse buttons can't be shown there.
 */
function accelerator(binding: string | undefined) {
  if (!binding || binding.startsWith('Mouse')) return undefined;
  return binding
    .replace(/Arrow(Left|Right|Up|Down)$/, '$1')
    .replace(/\+\+$/, '+Plus')
    .replace(/^\+$/, 'Plus');
}

/**
 * A link that opens the page with this text highlighted (a text fragment,
 * "#:~:text="). Long or multi-line text is given as its start and end.
 */
function highlightLink(pageUrl: string, selection: string) {
  if (!/^https?:/i.test(pageUrl)) return '';
  const text = selection.replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const encode = (part: string) =>
    encodeURIComponent(part)
      .replace(/-/g, '%2D')
      .replace(/!/g, '%21')
      .replace(/'/g, '%27')
      .replace(/\(/g, '%28')
      .replace(/\)/g, '%29')
      .replace(/\*/g, '%2A');
  const words = text.split(' ');
  const directive =
    text.length <= 300 || words.length < 8
      ? encode(text)
      : `${encode(words.slice(0, 3).join(' '))},${encode(words.slice(-3).join(' '))}`;
  const { origin, pathname, search } = new URL(pageUrl);
  return `${origin}${pathname}${search}#:~:text=${directive}`;
}

const short = (text: string, max = 32) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** Runs a media command on the video/audio element under the cursor. */
function media(
  contents: WebContents,
  params: ContextMenuParams,
  command: string,
) {
  const zoom = contents.getZoomFactor() || 1;
  const x = Math.round(params.x / zoom);
  const y = Math.round(params.y / zoom);
  const code = `(() => {
    const el = document.elementFromPoint(${x}, ${y});
    const m = el && (el.closest('video, audio') || el.querySelector?.('video, audio'));
    if (!m) return;
    ${command}
  })()`;
  // true = counts as a user gesture (needed for picture-in-picture).
  contents.executeJavaScript(code, true).catch(() => {});
}

export function showPageMenu(
  window: BrowserWindow,
  contents: WebContents,
  params: ContextMenuParams,
  actions: PageMenuActions,
) {
  const items: MenuItemConstructorOptions[] = [];
  const separator = () => {
    if (items.length && items[items.length - 1].type !== 'separator') {
      items.push({ type: 'separator' });
    }
  };
  const flags = params.editFlags;
  /** Shows the action's key on the right; the menu doesn't listen for it. */
  const keys = (action: ActionId) => {
    const shown = accelerator(actions.shortcut?.(action));
    return shown ? { accelerator: shown, registerAccelerator: false } : {};
  };

  // Spelling fixes first, like other browsers.
  if (params.isEditable && params.misspelledWord) {
    for (const word of params.dictionarySuggestions.slice(0, 5)) {
      items.push({
        label: word,
        click: () => contents.replaceMisspelling(word),
      });
    }
    if (!params.dictionarySuggestions.length) {
      items.push({ label: 'No spelling suggestions', enabled: false });
    }
    items.push({
      label: 'Add to dictionary',
      click: () =>
        contents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
    });
    separator();
  }

  if (params.linkURL && /^(https?|file):/i.test(params.linkURL)) {
    const link = params.linkURL;
    items.push(
      {
        label: 'Open link in new tab',
        click: () => actions.openTab(link, { background: true }),
      },
      {
        label: 'Open link in private tab',
        click: () => actions.openTab(link, { private: true }),
      },
      { label: 'Copy link address', click: () => clipboard.writeText(link) },
      { label: 'Save link as…', click: () => actions.saveAs(link) },
    );
    if (params.linkText && !params.hasImageContents) {
      items.push({
        label: 'Copy link text',
        click: () => clipboard.writeText(params.linkText),
      });
    }
    separator();
  }

  if (params.mediaType === 'image' && params.srcURL) {
    const src = params.srcURL;
    items.push(
      {
        label: 'Open image in new tab',
        click: () => actions.openTab(src, { background: true }),
      },
      { label: 'Save image as…', click: () => actions.saveAs(src) },
      {
        label: 'Copy image',
        click: () => contents.copyImageAt(params.x, params.y),
      },
      { label: 'Copy image address', click: () => clipboard.writeText(src) },
    );
    separator();
  }

  if (params.mediaType === 'video' || params.mediaType === 'audio') {
    const m = params.mediaFlags;
    items.push(
      {
        label: m.isPaused ? 'Play' : 'Pause',
        click: () =>
          media(contents, params, 'm.paused ? m.play() : m.pause();'),
      },
      {
        label: m.isMuted ? 'Unmute' : 'Mute',
        click: () => media(contents, params, 'm.muted = !m.muted;'),
      },
      {
        label: 'Loop',
        type: 'checkbox',
        checked: m.isLooping,
        click: () => media(contents, params, 'm.loop = !m.loop;'),
      },
      {
        label: 'Show controls',
        type: 'checkbox',
        checked: m.isControlsVisible,
        click: () => media(contents, params, 'm.controls = !m.controls;'),
      },
    );
    if (params.mediaType === 'video') {
      items.push({
        label: 'Picture in picture',
        click: () =>
          media(
            contents,
            params,
            'document.pictureInPictureElement ? document.exitPictureInPicture() : m.requestPictureInPicture();',
          ),
      });
    }
    if (params.srcURL && /^https?:/i.test(params.srcURL)) {
      const src = params.srcURL;
      items.push(
        {
          label: `Copy ${params.mediaType} address`,
          click: () => clipboard.writeText(src),
        },
        {
          label: `Save ${params.mediaType} as…`,
          click: () => actions.saveAs(src),
        },
      );
    }
    separator();
  }

  if (params.isEditable) {
    items.push(
      { label: 'Undo', role: 'undo', enabled: flags.canUndo },
      { label: 'Redo', role: 'redo', enabled: flags.canRedo },
      { type: 'separator' },
      { label: 'Cut', role: 'cut', enabled: flags.canCut },
      { label: 'Copy', role: 'copy', enabled: flags.canCopy },
      { label: 'Paste', role: 'paste', enabled: flags.canPaste },
      {
        label: 'Paste as plain text',
        role: 'pasteAndMatchStyle',
        enabled: flags.canPaste,
      },
      { label: 'Select all', role: 'selectAll', enabled: flags.canSelectAll },
    );
    // Windows' own emoji picker, typing into the field that was clicked.
    if (process.platform === 'win32' || process.platform === 'darwin') {
      items.push(
        { type: 'separator' },
        {
          label: 'Emoji',
          click: () => {
            contents.focus();
            app.showEmojiPanel();
          },
        },
      );
    }
    separator();
  } else if (params.selectionText.trim()) {
    const text = params.selectionText.trim();
    items.push(
      { label: 'Copy', role: 'copy' },
      {
        label: `Search ${actions.searchEngineName} for “${short(text)}”`,
        click: () => actions.search(text),
      },
    );
    const fragment = highlightLink(contents.getURL(), text);
    if (fragment) {
      items.push({
        label: 'Copy link to highlight',
        click: () => clipboard.writeText(fragment),
      });
    }
    separator();
  }

  // Nothing special under the cursor: actions for the whole page.
  if (
    !params.linkURL &&
    params.mediaType === 'none' &&
    !params.isEditable &&
    !params.selectionText.trim()
  ) {
    items.push(
      {
        label: 'Back',
        enabled: contents.navigationHistory.canGoBack(),
        click: () => contents.navigationHistory.goBack(),
        ...keys('back'),
      },
      {
        label: 'Forward',
        enabled: contents.navigationHistory.canGoForward(),
        click: () => contents.navigationHistory.goForward(),
        ...keys('forward'),
      },
      { label: 'Reload', click: () => contents.reload(), ...keys('reload') },
      { type: 'separator' },
      {
        label: actions.isBookmarked ? 'Remove bookmark' : 'Bookmark this page',
        click: actions.toggleBookmark,
        ...keys('bookmarkPage'),
      },
      {
        label: 'Save page as…',
        click: actions.savePage,
        ...keys('savePage'),
      },
      { label: 'Print…', click: actions.print, ...keys('print') },
      {
        label: 'View page source',
        click: actions.viewSource,
        ...keys('viewSource'),
      },
    );
    separator();
  }

  // Inside a frame of the page: reload just that frame.
  const frame = params.frame;
  if (frame && frame !== contents.mainFrame && /^https?:/i.test(frame.url)) {
    separator();
    items.push({
      label: 'Reload frame',
      click: () => void frame.executeJavaScript('location.reload()'),
    });
    separator();
  }

  items.push({
    label: 'Inspect',
    click: () => contents.inspectElement(params.x, params.y),
    ...keys('devTools'),
  });
  const menu = Menu.buildFromTemplate(items);
  const extra = actions.extensionItems ?? [];
  if (extra.length) {
    // Above Inspect, like Chrome.
    const at = menu.items.length - 1;
    menu.insert(at, new MenuItem({ type: 'separator' }));
    extra.forEach((item, i) => menu.insert(at + i, item));
  }
  menu.popup({ window });
}

/** Right-click in our own UI: just the text editing commands. */
export function showEditMenu(window: BrowserWindow, params: ContextMenuParams) {
  if (!params.isEditable && !params.selectionText) return;
  const flags = params.editFlags;
  Menu.buildFromTemplate(
    params.isEditable
      ? [
          { label: 'Undo', role: 'undo', enabled: flags.canUndo },
          { label: 'Redo', role: 'redo', enabled: flags.canRedo },
          { type: 'separator' },
          { label: 'Cut', role: 'cut', enabled: flags.canCut },
          { label: 'Copy', role: 'copy', enabled: flags.canCopy },
          { label: 'Paste', role: 'paste', enabled: flags.canPaste },
          {
            label: 'Select all',
            role: 'selectAll',
            enabled: flags.canSelectAll,
          },
        ]
      : [{ label: 'Copy', role: 'copy' }],
  ).popup({ window });
}
