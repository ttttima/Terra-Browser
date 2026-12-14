// Runs inside every website tab before the site's own scripts, in an
// isolated world: the site cannot see or call anything here. It hosts the
// built-in dark mode forcer (here so it can decide before the first paint
// and the page never flashes), the mouse buttons and the password helper.
import { contextBridge, ipcRenderer } from 'electron';
import { initDarkMode, setForceDark } from './dark-mode';
import { glitter } from './glitter';
import { MIDDLE_BUTTON } from './shared';

// ---- Google sign-in (see SIGN_IN_URLS in main.ts). Google refuses to sign
// in browsers it takes for an embedded one: there window.chrome is empty
// and the brand list has no "Google Chrome". On accounts.google.com only,
// the page's scripts see what Chrome itself shows them.
function chromeLikeSignIn(version: string) {
  type Brand = { brand: string; version: string };
  const major = version.split('.')[0];
  const w = window as unknown as { chrome?: Record<string, unknown> };
  const chrome = w.chrome ?? {};
  const now = () => Date.now() / 1000;
  chrome.app ??= {
    isInstalled: false,
    InstallState: {
      DISABLED: 'disabled',
      INSTALLED: 'installed',
      NOT_INSTALLED: 'not_installed',
    },
    RunningState: {
      CANNOT_RUN: 'cannot_run',
      READY_TO_RUN: 'ready_to_run',
      RUNNING: 'running',
    },
    getDetails: () => null,
    getIsInstalled: () => false,
    runningState: () => 'cannot_run',
  };
  chrome.csi ??= () => ({
    startE: Math.round(performance.timeOrigin),
    onloadT: Math.round(performance.timeOrigin + performance.now()),
    pageT: performance.now(),
    tran: 15,
  });
  chrome.loadTimes ??= () => ({
    requestTime: performance.timeOrigin / 1000,
    startLoadTime: performance.timeOrigin / 1000,
    commitLoadTime: now(),
    finishDocumentLoadTime: now(),
    finishLoadTime: now(),
    firstPaintTime: now(),
    firstPaintAfterLoadTime: 0,
    navigationType: 'Other',
    wasFetchedViaSpdy: true,
    wasNpnNegotiated: true,
    npnNegotiatedProtocol: 'h2',
    wasAlternateProtocolAvailable: false,
    connectionInfo: 'h2',
  });
  w.chrome = chrome;

  const proto = (
    window as unknown as { NavigatorUAData?: { prototype: object } }
  ).NavigatorUAData?.prototype;
  if (!proto) return;
  const add = (list: Brand[], full: boolean) =>
    list.some((b) => b.brand === 'Google Chrome')
      ? list
      : [...list, { brand: 'Google Chrome', version: full ? version : major }];
  const brands = Object.getOwnPropertyDescriptor(proto, 'brands')?.get;
  if (brands) {
    Object.defineProperty(proto, 'brands', {
      configurable: true,
      enumerable: true,
      get(this: object) {
        return Object.freeze(add(brands.call(this) as Brand[], false));
      },
    });
  }
  const high = (proto as Record<string, unknown>).getHighEntropyValues as (
    hints: string[],
  ) => Promise<Record<string, unknown>>;
  if (typeof high === 'function') {
    (proto as Record<string, unknown>).getHighEntropyValues = function (
      this: object,
      hints: string[],
    ) {
      return high.call(this, hints).then((values) => {
        if (Array.isArray(values.brands)) {
          values.brands = add(values.brands as Brand[], false);
        }
        if (Array.isArray(values.fullVersionList)) {
          values.fullVersionList = add(values.fullVersionList as Brand[], true);
        }
        return values;
      });
    };
  }
}
// Every website sees the browser the way Chrome shows itself to it.
if (window === window.top && /^https?:$/.test(location.protocol)) {
  try {
    contextBridge.executeInMainWorld({
      func: chromeLikeSignIn,
      args: [process.versions.chrome],
    });
  } catch {
    // Not available: some sites may call this an unsupported browser.
  }
}

// ---- What websites see of the browser (in the page's own world). Things
// Electron has no working service behind are removed, so sites use their
// fallback instead of waiting for an answer that never comes.
function pageFixes(
  permissionStates: () => Record<string, string>,
  showDialog: (kind: string, message: string, initial: string) => unknown,
  flags: { gpc: boolean; languages: string[] },
  reportCapture: (kinds: string) => void,
) {
  const w = window as unknown as Record<string, unknown>;

  // Which of camera, microphone and screen the page is using, so Terra can
  // mark the tab and offer to stop sharing.
  const live = new Map<MediaStreamTrack, string>();
  const publish = () => {
    const on = new Set(live.values());
    reportCapture(
      ['camera', 'microphone', 'screen'].filter((k) => on.has(k)).join(','),
    );
  };
  const trackStop = MediaStreamTrack.prototype.stop;
  const watch = (stream: MediaStream, display: boolean) => {
    for (const track of stream.getTracks()) {
      live.set(
        track,
        display ? 'screen' : track.kind === 'audio' ? 'microphone' : 'camera',
      );
      track.addEventListener('ended', () => {
        live.delete(track);
        publish();
      });
    }
    publish();
  };
  MediaStreamTrack.prototype.stop = new Proxy(trackStop, {
    apply(target, thisArg, args) {
      const result = Reflect.apply(target, thisArg, args);
      if (live.delete(thisArg)) publish();
      return result;
    },
  });
  for (const [name, display] of [
    ['getUserMedia', false],
    ['getDisplayMedia', true],
  ] as const) {
    const original = MediaDevices.prototype[name];
    if (!original) continue;
    MediaDevices.prototype[name] = new Proxy(original, {
      apply(target, thisArg, args) {
        return Reflect.apply(target, thisArg, args).then(
          (stream: MediaStream) => {
            watch(stream, display);
            return stream;
          },
        );
      },
    });
  }
  // "Stop sharing" in Terra's question bar.
  Object.defineProperty(w, Symbol.for('terra.stopCapture'), {
    configurable: true,
    value: () => {
      for (const track of [...live.keys()]) {
        Reflect.apply(trackStop, track, []);
        track.dispatchEvent(new Event('ended'));
      }
    },
  });
  // No payment sheet in Electron: sites show their own card form.
  delete w.PaymentRequest;
  // No push service: sites that offer notifications while closed would
  // wait for a subscription that never comes.
  delete w.PushManager;
  try {
    delete (
      ServiceWorkerRegistration.prototype as unknown as Record<string, unknown>
    ).pushManager;
  } catch {
    // Not there in this page.
  }
  // Chrome's built-in AI models are not available here.
  for (const name of [
    'LanguageModel',
    'Translator',
    'Summarizer',
    'LanguageDetector',
    'Writer',
    'Rewriter',
    'Proofreader',
  ]) {
    delete w[name];
  }

  // alert(), confirm() and prompt() in Terra's question bar (prompt has no
  // answer at all in Electron). Same names, lengths and return types.
  const boxes = {
    alert(message?: unknown) {
      showDialog('alert', String(message ?? ''), '');
    },
    confirm(message?: unknown) {
      return showDialog('confirm', String(message ?? ''), '') === true;
    },
    prompt(message?: unknown, initial?: unknown) {
      const answer = showDialog(
        'prompt',
        String(message ?? ''),
        initial === undefined ? '' : String(initial),
      );
      return typeof answer === 'string' ? answer : null;
    },
  };
  for (const name of ['alert', 'confirm', 'prompt'] as const) {
    Object.defineProperty(w, name, {
      configurable: true,
      writable: true,
      enumerable: true,
      value: boxes[name],
    });
  }

  // The page sees the same languages the requests send.
  const languages = Object.freeze([...flags.languages]);
  Object.defineProperty(Navigator.prototype, 'languages', {
    configurable: true,
    enumerable: true,
    get: () => languages,
  });
  Object.defineProperty(Navigator.prototype, 'language', {
    configurable: true,
    enumerable: true,
    get: () => languages[0],
  });

  // "Ask sites not to sell or share my data" (Settings, Privacy).
  if (flags.gpc) {
    Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', {
      configurable: true,
      enumerable: true,
      get: () => true,
    });
  }

  // "denied" only when the user really blocked the site; a site nobody
  // asked yet is "prompt" (Notification.permission: "default"), like Chrome.
  const OURS: Record<string, string> = {
    geolocation: 'geolocation',
    notifications: 'notifications',
    camera: 'camera',
    microphone: 'microphone',
    'clipboard-read': 'clipboard-read',
    midi: 'midi',
    'idle-detection': 'idle-detection',
    'window-management': 'window-management',
  };
  const permissions = navigator.permissions;
  const query = permissions?.query;
  if (typeof query === 'function') {
    const wrapped = {
      query(this: Permissions, descriptor: PermissionDescriptor) {
        const name = OURS[String(descriptor?.name)];
        return query.call(this, descriptor).then((status) => {
          if (name && status.state === 'denied') {
            Object.defineProperty(status, 'state', {
              configurable: true,
              get: () =>
                permissionStates()[name] === 'prompt' ? 'prompt' : 'denied',
            });
          }
          return status;
        });
      },
    };
    Object.defineProperty(Permissions.prototype, 'query', {
      configurable: true,
      writable: true,
      enumerable: true,
      value: wrapped.query,
    });
  }
  const notification = Object.getOwnPropertyDescriptor(
    Notification,
    'permission',
  );
  if (notification?.get) {
    const original = notification.get;
    Object.defineProperty(Notification, 'permission', {
      configurable: true,
      enumerable: true,
      get: {
        permission(this: unknown) {
          const value = original.call(this);
          return value === 'denied' &&
            permissionStates().notifications === 'prompt'
            ? 'default'
            : value;
        },
      }.permission,
    });
  }
}
// Only the page itself: this script also runs inside frames (for the
// password helper below), where the rest stays as it was.
const inFrame = window !== window.top;
if (!inFrame && /^https?:$/.test(location.protocol)) {
  try {
    contextBridge.executeInMainWorld({
      func: pageFixes,
      args: [
        () => ipcRenderer.sendSync('terra:permission-states'),
        (kind: string, message: string, initial: string) =>
          ipcRenderer.sendSync('terra:dialog', kind, message, initial),
        ipcRenderer.sendSync('terra:page-flags'),
        (kinds: string) => ipcRenderer.send('terra:capture', kinds),
      ],
    });
  } catch {
    // Not available: the page just sees the browser as it is.
  }
}

// The dark mode forcer (dark-mode.ts) decides before the first paint.
if (!inFrame) {
  initDarkMode(ipcRenderer.sendSync('browser:force-dark-get') === true);
}

// Mouse side buttons (back / forward by default) are user bindings, so
// report them instead of letting the page handle them.
if (!inFrame) {
  window.addEventListener(
    'mouseup',
    (event) => {
      if (!event.isTrusted) return; // made up by the page
      if (event.button !== 3 && event.button !== 4) return;
      event.preventDefault();
      event.stopPropagation();
      ipcRenderer.send('browser:mouse-button', event.button);
    },
    true,
  );
}

// The middle button can be bound too. It runs when pressed down, which also
// keeps Chromium's scroll mode from starting. On a link it still opens the
// link in a new tab. Only asks Terra whether it's bound at the press itself,
// so pages load no slower and a changed binding works at once.
/** This press ran an action: the page doesn't get the rest of the click. */
let middleTaken = false;
window.addEventListener(
  'mousedown',
  (event) => {
    if (event.button !== MIDDLE_BUTTON || !event.isTrusted) return;
    const onLink = event
      .composedPath()
      .some(
        (node) => node instanceof Element && node.matches('a, area, [href]'),
      );
    middleTaken =
      !onLink && ipcRenderer.sendSync('browser:middle-press') === true;
    if (!middleTaken) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  },
  true,
);
for (const type of ['mouseup', 'auxclick'] as const) {
  window.addEventListener(
    type,
    (event) => {
      if (event.button !== MIDDLE_BUTTON || !middleTaken) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
}

// The setting was switched while the page is open.
// "Stop sharing" was pressed in Terra's question bar.
ipcRenderer.on('terra:stop-capture', () => {
  try {
    contextBridge.executeInMainWorld({
      func: () => {
        const stop = (window as unknown as Record<symbol, unknown>)[
          Symbol.for('terra.stopCapture')
        ];
        if (typeof stop === 'function') stop();
      },
    });
  } catch {
    // The page is gone.
  }
});

ipcRenderer.on('browser:force-dark', (_event, on: unknown) =>
  setForceDark(on === true),
);

// ---------------------------------------------------------------- passwords
//
// Tells Terra when the page shows a sign-in form (so it can offer a saved
// login) and when one is sent (so it can offer to save it). Terra fills the
// form by itself when the site has one saved login (a setting), otherwise
// after the user clicks "Fill in" in Terra's bar; either way with glitter.
// Frames take part too (many bank and shop sign-ins live in one); Terra
// tells the frame's own address apart from the page's and only uses logins
// saved for that address.

const isTopPage = /^https?:$/.test(window.location.protocol);

function visible(element: HTMLElement) {
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.height > 0 && !element.closest('[hidden]');
}

function passwordFields(): HTMLInputElement[] {
  return [
    ...document.querySelectorAll<HTMLInputElement>('input[type="password"]'),
  ].filter(visible);
}

/** The username field that belongs to a password field. */
function usernameFor(password: HTMLInputElement): HTMLInputElement | null {
  const scope: ParentNode = password.form ?? document;
  const named = scope.querySelector<HTMLInputElement>(
    'input[autocomplete="username"], input[autocomplete="email"]',
  );
  if (named && visible(named)) return named;
  // Otherwise the last text-like field before the password.
  const inputs = [...scope.querySelectorAll<HTMLInputElement>('input')];
  const before = inputs.slice(0, inputs.indexOf(password)).reverse();
  return (
    before.find(
      (input) =>
        ['text', 'email', 'tel', ''].includes(input.type) && visible(input),
    ) ?? null
  );
}

const autocompleteOf = (input: HTMLInputElement) =>
  input.getAttribute('autocomplete') ?? '';

/**
 * The fields of a sign-up (or change password) form that want a new
 * password: marked autocomplete="new-password", or two password fields
 * (choose and confirm) with nothing marked as the current password.
 */
function newPasswordFields(): HTMLInputElement[] {
  const fields = passwordFields().filter(
    (f) => !/\bcurrent-password\b/.test(autocompleteOf(f)),
  );
  const marked = (f: HTMLInputElement) =>
    /\bnew-password\b/.test(autocompleteOf(f));
  if (fields.some(marked)) {
    return fields.filter((f) => marked(f) || !autocompleteOf(f));
  }
  return fields.length === 2 && passwordFields().length === 2 ? fields : [];
}

let formReported = false;
let newReported = false;
let lastSent = '';

function reportForm() {
  if (newPasswordFields().length > 0) {
    if (!newReported) {
      newReported = true;
      ipcRenderer.send('terra:new-password-form');
    }
    return;
  }
  if (formReported || passwordFields().length === 0) return;
  formReported = true;
  ipcRenderer.send('terra:login-form');
}

function captureLogin() {
  const password = passwordFields().find((field) => field.value);
  if (!password) return;
  const username = usernameFor(password)?.value.trim() ?? '';
  const key = `${username}\n${password.value}`;
  if (key === lastSent) return;
  lastSent = key;
  ipcRenderer.send('terra:login-submitted', username, password.value);
}

if (isTopPage) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const check = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      reportForm();
    }, 400);
  };
  window.addEventListener('DOMContentLoaded', () => {
    check();
    new MutationObserver(check).observe(document.body ?? document, {
      childList: true,
      subtree: true,
    });
  });

  // Sent by a form, a button, or Enter in the password field.
  window.addEventListener('submit', captureLogin, true);
  window.addEventListener(
    'click',
    (event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('button, input[type="submit"], [role="button"]')) {
        captureLogin();
      }
    },
    true,
  );
  window.addEventListener(
    'keydown',
    (event) => {
      if (
        event.key === 'Enter' &&
        (event.target as HTMLElement)?.matches?.('input')
      ) {
        captureLogin();
      }
    },
    true,
  );

  // A strong password to put in the new-password fields, chosen in Terra's
  // bar. It is sent with the form like a typed one and saved when it is.
  ipcRenderer.on(
    'terra:login-generated',
    (_event, password: unknown, accent: unknown) => {
      if (typeof password !== 'string' || !password) return;
      const fields = newPasswordFields().filter((f) => !f.value);
      if (!fields.length) return;
      for (const field of fields) {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )?.set;
        setter?.call(field, password);
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
      }
      glitter(fields, typeof accent === 'string' ? accent : '');
    },
  );

  // A saved login to fill in: chosen in Terra's bar, or sent by itself
  // (`auto`) when the site has only one.
  ipcRenderer.on(
    'terra:login-fill',
    (_event, username: unknown, password: unknown, options: unknown) => {
      if (typeof username !== 'string' || typeof password !== 'string') return;
      const { auto = false, accent = '' } =
        (options as { auto?: boolean; accent?: string } | null) ?? {};
      const field = passwordFields()[0];
      if (!field) return;
      const user = usernameFor(field);
      // Never write over what the user has started typing.
      if (auto && (field.value || (user?.value && user.value !== username))) {
        return;
      }
      // Set values the way typing does, so sites built with React etc. notice.
      const setValue = (input: HTMLInputElement, value: string) => {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )?.set;
        setter?.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      };
      if (user && username) setValue(user, username);
      setValue(field, password);
      lastSent = `${username}\n${password}`;
      if (!auto) field.focus();
      glitter(user && username ? [user, field] : [field], accent);
    },
  );
}
