# Prompts to fix the Chrome differences

Ready-made prompts for a lighter model (Sonnet or Haiku) to work through
[chrome-differences.md](chrome-differences.md). Start one new session per
prompt, in this folder, and paste the prompt as it is. Each prompt is
self-contained: it points at the item numbers in chrome-differences.md and
at the code to change.

Model to use: **Sonnet** unless the prompt says **Haiku**. Do the prompts in
order: later ones assume the earlier ones are done.

The large items (5.1, 4.1, 2.1, 5.6, 5.7, 5.8, 5.11, 5.12, 5.14, 2.16, 1.19)
have no prompt here: they need a design first. Use the "Plan a large item"
prompt at the end, or a stronger model. Items marked **No** (real web push,
sync) and the owner's own step (3.1, DRM signing) are left out.

## Rules every prompt includes

Every prompt below starts with "Follow the rules in docs/fix-prompts.md".
Those rules are:

1. Read `.claude/CLAUDE.md` first and follow it, especially the design rules
   (tokens only, 4px grid, `--control` heights, `--divider`, inline SVG
   icons, sizes 12/13 only for UI text). Read the items you are fixing in
   `docs/chrome-differences.md`.
2. Keep every change small and in the style of the code around it: plain
   comments that say why, no new dependencies.
3. Questions to the user go in Terra's question bar: `ask()` in `main.ts`
   (text, `actions`, optional `choices` or `fields`). Don't add new kinds of
   windows or native dialogs unless the prompt says so.
4. Per-site decisions are saved with `site-settings.ts` (`getPermission`,
   `setPermission`); private tabs keep theirs in memory only, like
   `privateDecisions` in `main.ts`. A new permission name also gets a label
   in `PERMISSION_LABELS` in `shared.ts` so the Privacy page can show and
   reset it.
5. Electron allows only **one** listener per `webRequest` event per session.
   `adblock.ts` owns `onBeforeRequest`, `signInHeaders` in `main.ts` owns
   `onBeforeSendHeaders`. Extend those; never register a second one.
6. Scripts for the page's own world go through
   `contextBridge.executeInMainWorld` in `src/tab-preload.ts` (see
   `chromeLikeSignIn`). They run in the top frame only.
7. Test in a separate test copy, never in the owner's installed Terra:
   - Start it in the background with
     `npx electron-forge start -- --remote-debugging-port=9333 "--remote-allow-origins=*" "--user-data-dir=<your scratch folder>/pwtest-profile"`.
   - Serve test pages from a small `node:http` server in your scratch
     folder on a free port (8766 and up). `localhost` pages are real
     websites for Terra.
   - Drive it over the DevTools port: `http://127.0.0.1:9333/json` lists
     the tabs. The Terra UI is the `localhost:5173` target and has
     `window.browser.navigate(url)`, `newTab()`, `activateTab(id)`,
     `updateSettings({...})`. Evaluate in a tab with `Runtime.evaluate`
     over its `webSocketDebuggerUrl`; pass `userGesture: true` when the
     test needs a click. Read the question bar from the UI target:
     `#notice-bar`, `#notice-text`, `#notice-controls`.
   - A hidden test window stops timers and animations, and pages in it
     report `visibilityState: hidden`. Some APIs refuse to work then; say
     so instead of guessing.
   - When done, stop only the processes you started: match them by
     `pwtest-profile` (or your server script's name) in their command line.
     The installed Terra runs from `%LocalAppData%\Programs\terra`; never
     stop it.
8. Before committing, run `npm run typecheck` and `npm run lint`. Lint
   already fails on `.claude/launch.json`: that file is the owner's, leave
   it alone and ignore that one failure. Fix formatting of your own files
   with `npx oxfmt <files>`.
9. In `docs/chrome-differences.md`, tick each item you finished (`- [x]`)
   and add one line under it saying how it was fixed and tested. If you
   could only do part of an item, leave it unticked and say what's left.
10. Commit only the files you changed, by path, with a short plain message
    (what changed for the user), and push to `main`. No branches, no pull
    requests. Never add `Co-Authored-By` or "Generated with" lines. Don't
    publish a release and don't change the version.
11. Don't edit `../Terra-mobile`, even when you change a shared file; the
    owner syncs it separately.
12. Finish with a short report: what works now, how you tested it, and
    anything you couldn't test.

---

## P1. Small fixes that break real sites (items 1.2, 1.4, 1.7, 1.8, 1.11, 2.3)

```text
Follow the rules in docs/fix-prompts.md. Fix items 1.2, 1.4, 1.7, 1.8, 1.11
and 2.3 in docs/chrome-differences.md, all in src/main.ts:

- 1.2 "Leave site?": in wireTab, handle the webContents
  'will-prevent-unload' event. Ask with dialog.showMessageBoxSync on Terra's
  window ("Leave site?", "Changes you made may not be saved.", buttons
  Leave / Stay); call event.preventDefault() when the user picks Leave (that
  lets the page go). This also covers reload and back. Closing a tab must
  keep working as it does now.
- 1.4 Autoplay: at the top of main.ts, before the app is ready, add
  app.commandLine.appendSwitch('autoplay-policy',
  'document-user-activation-required').
- 1.7 and 1.8: turn off FedCM and Payment Request. FedCM:
  app.commandLine.appendSwitch('disable-features', 'FedCm'), and keep all
  disabled features in that one switch as a comma list. Payment Request:
  disableBlinkFeatures: 'PaymentRequest' in the tab webPreferences
  (createTab) and the pop-up window webPreferences (setWindowOpenHandler in
  wireTab). Check in a test copy that 'PaymentRequest' in window is false
  and navigator.credentials.get({identity: ...}) rejects quickly instead of
  hanging.
- 1.11 Quiet permissions: during a test, log the permission names the
  request and check handlers in setUpSession receive for: Screen Wake Lock,
  navigator.storage.persist(), background sync, motion sensors and storage
  access. Add those names to AUTO_ALLOWED. Remove the logging afterwards.
- 2.3 Crashed and frozen tabs: in wireTab handle 'render-process-gone'
  (show a page like errorPage() saying "This page crashed" with a Reload
  button; skip it when the tab is closing or the reason is 'clean-exit')
  and 'unresponsive' / 'responsive' (ask in the question bar "<site> isn't
  responding" with Wait and Close tab, and drop the question on
  'responsive'). Test the crash with the DevTools command Page.crash and
  check the Reload button loads the page again.
```

## P2. Permissions and features as sites see them (items 1.1, 1.12, 1.18)

```text
Follow the rules in docs/fix-prompts.md. Fix items 1.1, 1.12 and 1.18 in
docs/chrome-differences.md.

1.1: sites are told camera, microphone, location, notifications, clipboard
and MIDI are "denied" before anyone was asked, because
setPermissionCheckHandler in setUpSession (main.ts) can only answer
true/false. Fix it in the page:
- In main.ts add a synchronous IPC 'terra:permission-states' (like
  'browser:force-dark-get') that returns, for the asking page's origin,
  each permission name in PERMISSION_LABELS mapped to 'granted', 'denied'
  or 'prompt' (no saved decision), using decisionFor(). Answer only for
  tabs and pop-ups Terra made.
- In tab-preload.ts, for http(s) pages, use contextBridge.executeInMainWorld
  to wrap navigator.permissions.query and the Notification.permission
  getter so that 'prompt' is reported as 'prompt' / 'default' instead of
  'denied'. Map our names: camera, microphone, geolocation, notifications,
  clipboard-read, midi. Granted and denied stay as the engine says. Keep the
  wrapped functions looking native (same name and length).
- After the user answers a question, the next query must show the new
  state (the IPC is asked each time, nothing cached in the page).
Test on a localhost page: before asking, Notification.permission is
'default' and permissions.query({name:'geolocation'}) is 'prompt'; after
Allow it's 'granted'; after Block it's 'denied'; after resetting the site
on the Privacy page it's 'prompt' again.

1.12: web push can't work in Electron. In the same main-world script,
remove PushManager and ServiceWorkerRegistration.prototype.pushManager so
sites don't offer push, and check that service workers still register.

1.18: Chrome's built-in AI (LanguageModel, Translator, Summarizer,
LanguageDetector, Writer, Rewriter) exists but doesn't work. First try
turning the features off with disableBlinkFeatures; find the right names by
testing until 'LanguageModel' in window is false. If no name works, delete
those globals in the main-world script instead.
```

## P3. Pop-up blocker (item 1.3)

```text
Follow the rules in docs/fix-prompts.md. Fix item 1.3 in
docs/chrome-differences.md: a page can open tabs and windows without any
click.

In main.ts, wireTab: remember for each tab when the user last clicked or
pressed a key in the page (the webContents 'input-event' event, mouseDown
and keyDown; also count the existing before-input-event). In
setWindowOpenHandler, a window.open or target=_blank that comes more than
5 seconds after the last input is a pop-up to block, unless the site is
allowed. Links the user middle-clicks or Ctrl+clicks are always allowed.

A blocked pop-up asks in the question bar for that tab: "<site> tried to
open a pop-up" (or "N pop-ups" when more come while it's shown; update the
same question), with "Always allow" (saves permission 'popups' = allow for
the site and opens the blocked ones) and "Close". Add 'popups' to
PERMISSION_LABELS ("Open pop-ups") so it shows on the Privacy page.
Private tabs keep the decision in memory only.

Test: a page that calls window.open three times with no gesture opens
nothing and shows the question; with userGesture: true it opens; after
Always allow it opens without asking; Google sign-in pop-ups opened from a
button click still work.
```

## P4. Pop-up windows (item 1.13)

```text
Follow the rules in docs/fix-prompts.md. Fix item 1.13 in
docs/chrome-differences.md: pop-up windows (sign-in, calls, payment) are
always 520x680, show no address, and every permission they ask for is
denied.

In main.ts:
- setWindowOpenHandler gives `features` ("width=500,height=600,left=...").
  Use the width and height the site asked for (clamped to 240..the screen's
  work area), and center the pop-up over Terra's window when no position is
  given.
- Keep a map from each pop-up's webContents to the tab that opened it. In
  setUpSession, setDisplayMediaRequestHandler and the device pickers, when
  the asking page is a pop-up, ask in the question bar of the opener tab
  (prefix the text with "In a pop-up:"), and switch to that tab if it isn't
  the active one. Decisions are saved for the pop-up's own origin.
- Show the pop-up's address: set the pop-up window's title to
  "<host> - <page title>" and keep it updated on navigation, so the user
  can see which site it is.
- When a page in a pop-up fails to load, show errorPage() there as tabs do.
Test with a localhost page that opens a 400x300 pop-up which asks for the
camera: the pop-up has that size, the question appears in the opener tab,
and Allow works.
```

## P5. alert, confirm and prompt (items 1.5, 1.6)

```text
Follow the rules in docs/fix-prompts.md. Fix items 1.5 and 1.6 in
docs/chrome-differences.md: prompt() throws "not supported", and alert()
and confirm() are plain Windows message boxes with no way to stop a page
that keeps showing them.

Plan:
- In tab-preload.ts, replace window.alert, window.confirm and window.prompt
  in the page's world (contextBridge.executeInMainWorld) with functions
  that call into the preload, which uses ipcRenderer.sendSync to main. They
  must block like the real ones and return the same types (undefined,
  boolean, string or null).
- In main.ts, answer that IPC by asking in the question bar of that tab:
  the text is "<site> says: <message>" (cut long messages), prompt gets a
  text field with the default value, buttons OK / Cancel, plus "Block
  dialogs" after the second dialog from the same page, which makes the rest
  of that page's dialogs return at once (undefined / false / null) until it
  navigates. Set event.returnValue when the user answers. First check with
  a tiny test that setting event.returnValue later (after an await) really
  answers a sendSync; if it doesn't, stop and report instead of building a
  workaround.
- A dialog from a tab that isn't active switches to that tab, like Chrome.
Test all three on a localhost page, including Cancel, Escape and closing
the tab while a dialog waits (the page must not hang).
```

## P6. Bluetooth, USB, serial and file access (items 1.9, 1.10)

```text
Follow the rules in docs/fix-prompts.md. Fix items 1.9 and 1.10 in
docs/chrome-differences.md.

1.9: src/devices.ts already lets sites connect to HID devices: a picker in
the question bar, choices remembered per site and device, shown on the
Privacy page. Do the same for:
- USB: the session event 'select-usb-device' and setDevicePermissionHandler
  for deviceType 'usb' ('usb-device-added', 'usb-device-removed',
  'usb-device-revoked').
- Serial: 'select-serial-port' ('serial-port-added', 'serial-port-removed',
  'serial-port-revoked'), deviceType 'serial'.
- Bluetooth: the webContents event 'select-bluetooth-device' (in wireTab).
  It fires again and again while Windows scans: keep one question open and
  update its list (hooks.update), and answer with callback('') on Cancel.
  Also set ses.setBluetoothPairingHandler so devices that need a PIN or a
  confirmation can ask through the question bar.
Share code with the HID picker instead of copying it three times. Keys for
remembered devices must stay stable across replugging (vendor, product,
serial number). setPermissionCheckHandler must let sites ask for 'usb',
'serial' and 'bluetooth' (like 'hid').

1.10: the 'fileSystem' permission (File System Access API) is denied today.
In setUpSession, ask "<site> wants to edit <file or folder name>" with Allow
/ Block for write access; read access to a file the user just picked in the
file dialog is allowed without asking. Remember "allow" for the site only
until Terra closes (like Chrome), never on disk.

You can't test real devices: test that requestDevice / requestPort shows
the question with "none plugged in" and that Cancel rejects the page's
promise. Test file editing with showSaveFilePicker on a localhost page.
```

## P7. Reaching sites Chrome can open (items 2.2, 2.4, 2.8)

```text
Follow the rules in docs/fix-prompts.md. Fix items 2.2, 2.4 and 2.8 in
docs/chrome-differences.md, in src/main.ts.

2.2 Certificate errors: today an expired or self-signed certificate shows
the generic "Can't reach this page". Make did-fail-load recognize
certificate errors (codes -200 to -299) and show a page made like
errorPage(): "Your connection isn't private", the host, the error name in
plain words (expired, wrong name, not trusted), "Go back" and a smaller
"Continue to <host> (unsafe)" link. The link points to a made-up address
such as terra-proceed:<encoded url>; catch it in will-navigate before
openOutsideLink, remember the host and certificate fingerprint for this
Terra run only (a Map, never saved), and reload. Handle app
'certificate-error': event.preventDefault() and callback(true) only for a
remembered host + fingerprint. The address bar must show the page as not
secure (look at how PageSecurity is worked out). Test with
https://expired.badssl.com and https://self-signed.badssl.com.

2.4 http fallback: in toUrl, also send plain names with a port or path
(nas:5000, router/, intranet names) and private IP addresses
(192.168.x.x, 10.x.x.x, 172.16-31.x.x) to http://. When an address the user
typed without a scheme was upgraded to https:// and fails with a
connection or SSL error, load the http:// version once instead of showing
the error page (remember it on the tab so it can't loop). Test with a
localhost http server reached by typing "127.0.0.1:<port>" and a hostname
that only has http.

2.8 Client certificates: handle app 'select-client-certificate': ask in the
question bar with the certificate list as choices (subject name and
issuer), Use / Cancel; Cancel answers callback() with nothing.
```

## P8. Language, browser name and privacy headers (items 1.14, 1.15, 2.6, 2.7)

```text
Follow the rules in docs/fix-prompts.md. Fix items 1.14, 1.15, 2.6 and 2.7
in docs/chrome-differences.md. All header changes go into the existing
onBeforeSendHeaders listener (signInHeaders in main.ts): there can only be
one.

1.14 Languages: sites get Accept-Language "en-US" only, while the page sees
"en-US, pl". Add a "Languages" setting (Settings, Navigation page: a text
field like "en-US, pl", empty = follow Windows via
app.getPreferredSystemLanguages()). Apply it with
session.setUserAgent(session.getUserAgent(), languages) on both the normal
and private session, and use it for spell check with
setSpellCheckerLanguages (only languages in
session.availableSpellCheckerLanguages). Add the field to Settings in
shared.ts (with a default and sanitizing in main.ts like the others).

1.15 Chrome brand: today only accounts.google.com and the Chrome Web Store
are told Terra is "Google Chrome" (SIGN_IN_URLS in main.ts,
chromeLikeSignIn in tab-preload.ts). Do it for all http(s) sites: the
sec-ch-ua headers for every request, and the main-world script for every
top-level page. Keep it cheap: no extra work for requests that don't carry
those headers.

2.6 Global Privacy Control: a switch on the Privacy page, "Ask sites not to
sell or share your data", default off. When on, add the header
"Sec-GPC: 1" to every request and set navigator.globalPrivacyControl to
true in the main-world script.

2.7 Secure DNS: after the app is ready, call app.configureHostResolver with
secureDnsMode 'automatic' (uses DNS over HTTPS when the system's DNS
provider supports it), and add a Privacy page choice "Secure DNS: Automatic
/ Off".

Test the headers with a localhost page that echoes its request headers.
```

## P9. Downloads (items 2.10, 2.11)

```text
Follow the rules in docs/fix-prompts.md. Fix items 2.10 and 2.11 in
docs/chrome-differences.md.

2.10: initDownloads in library.ts is set up for the normal session only, so
downloads from private tabs always ask where to save and never show on the
Downloads page. Set it up for the private session too (when it's first
used, in setUpPrivateSession). Private downloads show on the Downloads page
while Terra runs, but are never written to the saved downloads list, and
disappear from it when the last private tab closes (the files stay).

2.11: in will-download, when one tab starts a second download within a few
seconds without the user clicking in between (reuse the last-input time
from the pop-up blocker in main.ts if it's there), pause it and ask
"<site> wants to download several files" with Allow / Block, remembered
per site as permission 'automatic-downloads' (add a label in
PERMISSION_LABELS). Block cancels the paused ones.
Test both with a localhost server that sends Content-Disposition:
attachment.
```

## P10. More than one key per action (item 5.2)

```text
Follow the rules in docs/fix-prompts.md. Fix item 5.2 in
docs/chrome-differences.md: every action has one key, so Chrome's usual
second keys do nothing.

- In shared.ts, let a binding hold several keys. Keep the type change as
  small as possible (for example Bindings becomes Record<ActionId,
  string[]>), update keyCombo users, actionFor in main.ts, bindingLabel,
  the context-menu shortcut labels (first key only) and the tooltip hints
  in ui-shortcut-hints.ts (first key only).
- Migrate saved settings: old single strings become one-item lists. Bump
  BINDINGS_VERSION so people get the new defaults for actions they never
  changed, as the existing code does.
- New defaults, as in Chrome: Refresh also Ctrl+R; Refresh without cache
  also Ctrl+Shift+R and Shift+F5; Back Alt+ArrowLeft; Forward
  Alt+ArrowRight; Address bar also Alt+D and F6; Find also F3; Developer
  tools also Ctrl+Shift+I; Next tab also Ctrl+PageDown; Previous tab also
  Ctrl+PageUp; Zoom in also Ctrl++ (numpad). Add actions "Go to tab 1..8"
  (Ctrl+1..Ctrl+8), "Go to last tab" (Ctrl+9), "Find next" (Ctrl+G, F3)
  and "Find previous" (Ctrl+Shift+G, Shift+F3).
- Settings, Navigation, Shortcuts: each action shows its keys as chips with
  a small remove button, plus an add button to record another. Follow the
  design rules (control heights, tokens, icons as SVG). A key already used
  by another action moves to the new one, as today.
Test that Ctrl+R, Alt+Left and Ctrl+2 work in a web page and in the new-tab
page, and that settings saved by the old version load correctly.
```

## P11. Closed and restored tabs keep their history (item 5.3)

```text
Follow the rules in docs/fix-prompts.md. Fix item 5.3 in
docs/chrome-differences.md: reopened and restored tabs keep only their
address.

Sleeping tabs already keep their back/forward history (sleptHistory in
main.ts, restored with navigationHistory.restore). Reuse that:
- closeTab: store the closed tab's navigationHistory entries and index
  (not for private tabs), and "Reopen closed tab" restores them, so Back
  works.
- session-store.ts: save each tab's entries (url, title; at most 50 per
  tab; only http, https and file addresses) and index, and restore them
  when Terra starts, still loading only the active tab (lazyUrl). Keep old
  session.json files loading.
- Save the closed-tabs list too, so "Reopen closed tab" works after a
  restart (25 at most).
Test: open a tab, go through three pages, close it, reopen: Back goes
through the three pages. Restart the test copy: the same holds for open
tabs and the closed list.
```

## P12. Privacy controls (items 2.5, 2.9, 2.12, 2.13)

```text
Follow the rules in docs/fix-prompts.md. Fix items 2.5, 2.9, 2.12 and 2.13
in docs/chrome-differences.md. Look at the Privacy page in index.html and
ui-pages.ts first and add to it in the same style.

2.5 Third-party cookies: a Privacy setting "Block third-party cookies" (off
by default; always on in private tabs). Use the Chromium switch or the
session API that exists in this Electron version; find out which by
testing with a localhost page that embeds an iframe from a second local
host name, and report if neither works.

2.9 Camera, microphone and screen in use: when a tab is using one, show a
small icon on its tab in the sidebar (camera, mic or screen, SVG, the same
size as the speaker icon) and, for screen sharing, a question-bar notice
"<site> is sharing your screen" with "Stop sharing". Find out what Electron
tells us (media-started/stopped events, the display-media callback) and
use that.

2.12 Clear browsing data: the dialog lets the user pick a time range (last
hour, last day, last week, all time) and what to clear (history, cookies
and site data, cached files, downloads list). History and the downloads
list honor the range; cookies and cache are all-or-nothing if the session
API can't do ranges, and the dialog says so.

2.13 Per-site switches on the Privacy page and in the site menu (the
address bar's site button): JavaScript, images, pop-ups, sound and
automatic downloads, each Allow / Block for the site. Block JavaScript and
images with the right webPreferences on the next load, sound with
setAudioMuted.
```

## P13. Smaller browser features (items 5.4, 5.5, 5.10, 5.13, 5.15)

```text
Follow the rules in docs/fix-prompts.md. Fix items 5.4, 5.5, 5.10, 5.13 and
5.15 in docs/chrome-differences.md.

- 5.4 Address bar: let the user add their own search engines in Settings
  (name, keyword, address with %s); typing the keyword and Tab or Space
  searches that engine, shown as a chip in the address bar. Right-clicking
  the address bar offers "Paste and go". chrome:// addresses Electron can
  show (chrome://gpu, chrome://version, chrome://media-internals and
  similar) open as pages instead of becoming searches; test which ones
  work and allow only those.
- 5.5 The site menu (address bar site button) gets "Certificate": a small
  panel with who it was issued to and by, valid from and to, and the
  SHA-256 fingerprint (from the certificate-error handler or
  ses.setCertificateVerifyProc, whichever works without slowing pages).
- 5.10 Bookmarks: import from and export to a bookmarks HTML file (the
  Netscape format every browser uses), in the Bookmarks page. Folders
  nested deeper than one level are flattened on import, keeping a path
  name like "Work / Docs".
- 5.13 Right-click menu (context-menu.ts): add Copy video address, Copy
  link to highlight (text fragment URL) and Reload frame (for iframes).
  Add Emoji only if Electron offers a clean way to open Windows' emoji
  panel; otherwise skip it and say so.
- 5.15 History: keep 90 days instead of 10,000 entries (with a safety cap
  of 100,000), and make sure loading and searching stay fast.
```

## P14. Passwords (item 2.14)

```text
Follow the rules in docs/fix-prompts.md. Fix item 2.14 in
docs/chrome-differences.md. Passwords live in passwords.ts (encrypted with
safeStorage), the Passwords page in ui-pages.ts, and the page helper in
tab-preload.ts. Passwords must never leave the computer.

- Edit: the Passwords page can change a saved username and password.
- Export: "Export passwords" writes a CSV (the same columns the CSV import
  reads) through a Save dialog, after a warning that the file isn't
  encrypted.
- Ask Windows first: showing, copying, editing or exporting a password
  asks for the Windows sign-in once per few minutes. Find a way that
  doesn't need administrator rights and no native module; if there is
  none, skip this part and report it.
- Generator: when a sign-up form has a new-password field
  (autocomplete="new-password", or a second password field to confirm),
  offer "Use a strong password" in the helper; it fills both fields and
  saves the login when the form is sent.
- Frames: sign-in forms inside iframes (many bank and shop logins) are
  filled and saved too, for the iframe's own origin. This needs the tab
  preload in sub-frames: check what that costs before turning it on.
Skip the leaked-password check: it needs a network service.
```

## P15. Extensions (items 4.2, 4.3, 4.4, 4.5)

```text
Follow the rules in docs/fix-prompts.md. Work on items 4.2 to 4.5 in
docs/chrome-differences.md. Extensions use electron-chrome-extensions and
electron-chrome-web-store (src/extensions.ts, src/ui-extensions.ts).
Read src/extensions.ts fully first: the comment about fromTerra explains a
bug (tabs switching and reloading by themselves) that came back twice;
keep it fixed.

- 4.4 In Settings, Extensions: each extension gets an on/off switch
  (unload and load again, remembered across restarts), "Options" when it
  has an options page, and a "Load unpacked" button that loads an
  extension from a folder (kept across restarts).
- 4.3 Where the library lacks tabs.duplicate, tabs.move,
  tabs.captureVisibleTab, contextMenus.update or action.enable/disable,
  check whether its options or newer version let Terra supply them (look at
  the package's README and source in node_modules). Add what it allows
  without patching node_modules; list the rest in your report.
- 4.2 chrome.commands: read each extension's manifest "commands" and run
  them from Terra's key handling (handleShortcut in main.ts) when no Terra
  action uses the key; show them, read-only, under the extension in
  Settings. If the library has no way to fire onCommand, report that and
  stop.
- 4.5 Leave private tabs without extensions (Chrome's default) but add the
  per-extension switch "Allow in private tabs" only if the library supports
  a second session; otherwise report it.
Test with a real extension from the Chrome Web Store that has a popup and
an options page (for example a simple color picker).
```

## P16. Test the unchecked items (1.6, 1.16, 1.17, 2.15, 5.9) - Haiku

```text
Follow the rules in docs/fix-prompts.md, but don't change any code. Test
the items marked "Unchecked" in docs/chrome-differences.md in a visible
test copy (the window must be on screen, not hidden, or location and other
APIs wait forever):
- 1.16 location: navigator.geolocation.getCurrentPosition on a localhost
  page, after allowing it.
- 1.17 voice typing: webkitSpeechRecognition start() on a localhost page;
  does it give results or an error?
- 2.15 passkeys: https://webauthn.io register and sign in (needs Windows
  Hello or a security key; if the PC has neither, say so).
- 5.9 touchpad swipe back, if this PC has a touchpad.
- 1.6 alert/confirm: what they look like now (take a screenshot).
For each, write the result into the item in docs/chrome-differences.md
(replace "Unchecked" with "Tested" and what happened). Commit only that
file.
```

## P17. Keep the engine current (item 2.17) - Haiku

```text
Follow the rules in docs/fix-prompts.md. Item 2.17 in
docs/chrome-differences.md: check
https://github.com/castlabs/electron-releases/releases for the newest
stable castLabs Electron with "+wvcus". If it's newer than the one in
package.json, update the dependency, run npm install, start the test copy
and check that tabs, the Chrome Web Store, extensions, Widevine (a
protected-video test page) and Google sign-in still work. Report what
changed; don't publish a release.
```

## Plan a large item

```text
Follow the rules in docs/fix-prompts.md, but don't change any code yet.
Item <number> in docs/chrome-differences.md is large. Read the code it
touches and write a plan in your reply: what Electron offers for it (check
the docs for the Electron version in package.json), what Terra would need
to change, the pieces in the order to build them, what can't be done, and
how to test each piece. Point out anything that would break Terra's rules
in .claude/CLAUDE.md (data stays on the computer, no administrator rights,
design rules). Wait for the owner to approve before building.
```
