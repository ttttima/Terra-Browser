# Terra vs Chrome: what works differently, and what to fix

Checked on 2026-12-11 against Terra 0.8.7 (Electron 45, Chromium 156). Looks
are left out on purpose: this is only about what websites and the browser
can do.

How each item was checked:

- **Tested**: seen in a running test copy of Terra.
- **Code**: read from Terra's source, not run.
- **Unchecked**: expected from how Electron works, still needs a real test.

Size of the fix: **S** (an hour or less), **M** (a day), **L** (several
days), **No** (not possible in Electron, or against Terra's rules).

## 1. Websites break or behave wrongly (fix first)

- [x] **1.1 Sites see every permission as already blocked.** Tested. On a
      site that was never asked, `Notification.permission` is `denied` and
      `navigator.permissions.query` answers `denied` for location, camera,
      microphone, notifications, clipboard and MIDI. Chrome answers
      `default` / `prompt`. Sites that look before asking show "you blocked
      this" and never ask. Cause: `setPermissionCheckHandler` in `main.ts`
      can only say yes or no. Fix: for sites with no saved decision, report
      `prompt` / `default` from the page side (`tab-preload.ts`, main
      world). **M**
      Done: new IPC terra:permission-states plus a page script in tab-preload.ts (pageFixes) report prompt / default for sites nobody asked; tested allow, block and reset on the Privacy page.
- [x] **1.2 A page with unsaved changes can't be left.** Tested. After one
      click on a page that uses `beforeunload` (mail being written, web
      editors, forms), a navigation was refused with no question shown.
      Chrome asks "Leave site?". Reload, Back and the address bar go the
      same way (not each tested). Closing the tab still works. Fix: handle
      `will-prevent-unload` in `wireTab` and ask Leave / Stay. **S**
      Done: a Leave / Stay question appears (will-prevent-unload in wireTab); Leave goes on, tested with a beforeunload page.
- [x] **1.3 No pop-up blocker.** Tested. A page opened two tabs and one
      window with no click at all. Chrome blocks these and shows "Pop-up
      blocked". Fix: in `setWindowOpenHandler`, allow only shortly after a
      click or key press in that tab; otherwise ask in the question bar and
      remember the answer per site. **M**
      Done: pop-ups opened more than 5 s after the user's last click or key are blocked with an Always allow / Close question (per site, saved on the Privacy page as Open pop-ups; private tabs remember it in memory only). Tested: blocked without a click, opens after a real click, Always allow opens the waiting ones and later ones.
- [x] **1.4 Sound plays by itself.** Tested. `audio.play()` and
      `AudioContext` run with no click. Chrome blocks sound until you
      interact with the page. Fix: the `autoplay-policy` switch set to
      `document-user-activation-required` before the app is ready. **S**
      Done: tabs use autoplayPolicy document-user-activation-required; sound is blocked until a click (tested).
- [x] **1.5 `prompt()` throws an error.** Tested: "prompt() is not
      supported." Chrome shows a text box. Fix: replace `window.prompt` in
      the page with one that asks through Terra. **M**
      Done: prompt() now asks in the question bar with a text box (tab-preload.ts replaces it, main.ts answers terra:dialog; a late event.returnValue works). Tested with a default value, OK and Escape-less cancel.
- [x] **1.6 `alert()` and `confirm()` are Windows message boxes.** Tested.
      Chrome shows them inside the tab and lets you stop a page that keeps
      showing them. Fix: show them in Terra's own UI, with "don't let this
      page ask again". **M**
      Done: alert() and confirm() also use the question bar; from the second box on there is a Block dialogs button that answers the rest of that page's boxes at once; a box in a background tab switches to it; closing the tab while one waits is fine. Tested. Boxes inside iframes are still the old native ones (the page script only runs in the top frame).
      Tested again in a visible window: `confirm('Delete everything?')` on a localhost page shows "localhost says: Delete everything?" with OK and Cancel in the bar under the toolbar (screenshot checked); Cancel answered false.
- [x] **1.7 Sign-in through the browser (FedCM) never answers.** Tested.
      `IdentityCredential` exists, but the request hangs with nothing
      shown, so sites that use it for "Sign in with Google" wait forever.
      Fix: turn the `FedCm` feature off so sites fall back to their normal
      sign-in window. **S**
      Done: FedCM switched off with disable-features; the request now rejects at once (tested).
- [x] **1.8 Payment Request is broken.** Tested. `PaymentRequest` exists but
      `canMakePayment()` throws. Checkout pages that try it first can
      fail. Fix: turn the feature off (`disableBlinkFeatures`) so sites
      show their card form. **S**
      Done: PaymentRequest is removed from the page in tab-preload.ts (disableBlinkFeatures did not remove it); tested.
- [x] **1.9 Bluetooth, USB and serial devices never connect.** Tested. All
      three end in "no device selected". Chrome shows a device list. HID
      (keyboards, mice) already works. Fix: the same picker as
      `devices.ts` for `select-bluetooth-device`, `select-usb-device` and
      `select-serial-port`. **M**
      Done: USB, serial and Bluetooth now use the same question-bar picker as HID (devices.ts shares one pickDevice; USB and serial choices are remembered per site and device and shown on the Privacy page; Bluetooth asks every time and has a pairing PIN question). Tested on this PC: each lists its real devices and Cancel rejects the page's promise. Connecting to a real device and the Bluetooth PIN step were not tested.
- [x] **1.10 Web apps can't save back to your files.** Code. The
      `fileSystem` permission (File System Access: editors that save into
      an opened file or folder) isn't in `permissionNames`, so it's denied.
      Fix: add it with its own question. **S**
      Done: pages can now save into a file they got from showSaveFilePicker (tested: file written). Electron only asks the permission check here (no request, so no question), so a page with a file handle may write to it without asking; Chrome would also re-ask for handles kept from an earlier visit.
- [x] **1.11 Quiet permissions are denied.** Tested. Keep screen awake,
      persistent storage, background sync, motion sensors, storage access
      and local fonts all answer `denied`; `navigator.storage.persist()`
      returns `false`. Chrome allows the first four without asking. Fix:
      add them to `AUTO_ALLOWED`; ask for local fonts. **S**
      Done: screen-wake-lock, sensors, background-sync and persistent-storage are allowed; storage access and local fonts stay as they are on purpose (storage access would undo third-party cookie blocking). Wake lock and persist() tested.
- [x] **1.12 Web push doesn't exist.** Tested: "push service not
      available". Sites can't notify you while their tab is closed.
      Electron has no push service on Windows. Fix: hide `PushManager` so
      sites don't offer it. **No** (real push), **S** (hiding)
      Done: PushManager and ServiceWorkerRegistration.pushManager are removed from pages; service workers still register (tested).
- [x] **1.13 Pop-up windows are bare.** Code, partly tested. Sign-in and
      call windows open at a fixed 520x680 whatever size the site asked
      for, show no address, get no password filling, and every permission
      asked from them is denied (`if (!tab) return callback(false)`). A
      page that fails to load in one stays blank (tested). Fix: give them a
      small bar with the address, the asked size, and the question bar.
      **M**
      Done: pop-ups open at the size the site asked for (kept on screen, placed below the question bar), their window title is "host - page title" (no address bar), questions from them (camera, microphone, screen, devices, HTTP sign-in) appear in the opener's tab marked "In a pop-up:", and a failed load shows Terra's error page. Tested size, title and a camera question + Allow; the failed-load page is not tested. Still missing: password filling in pop-ups.
- [x] **1.14 Sites are told only one language.** Tested. The
      `Accept-Language` header is `en-US`, while the page sees
      `en-US, pl`. Chrome sends the whole list. There's no language
      setting. Fix: send the full list, add a Languages setting (also for
      spell check, which follows Windows today). **S**
      Done: new Languages setting (Settings, Navigation); sites get it in Accept-Language and navigator.language(s), spell check follows it too; empty follows Windows. Tested with de-DE, fr.
- [x] **1.15 Terra doesn't call itself Chrome.** Tested. `window.chrome` is
      an empty object and the brand list says only "Chromium". Sites that
      check for "Google Chrome" may show "unsupported browser". Terra
      already adds the brand for Google sign-in and the Web Store only.
      Fix: do it for every site, and fill `window.chrome` the same way.
      **S**
      Done: every request names Google Chrome in sec-ch-ua (one header listener for all http and https requests, signInHeaders in main.ts) and every top page gets the Chrome brand list and window.chrome.app / csi / loadTimes. Tested.
- [ ] **1.16 Location may not work.** Tested. Electron ships without Google's
      location service. Test on a real site; if it fails, use Windows'
      location. **M**
      Tested (visible window, localhost page): the question "wants to know your location" appears and Allow works, but `getCurrentPosition` never gives a position: after 25 s it fails with error 3 "Timeout expired" (Windows location is allowed for apps and its service `lfsvc` was stopped; this PC is a desktop with no GPS). So location does not work; needs a code fix (Windows location, or hide the API). Earlier "waiting forever" came from the window being covered (Chromium then reports it as hidden): to test, keep Terra on top or start the test copy with `--disable-features=CalculateNativeWinOcclusion`.
- [ ] **1.17 Voice typing may not work.** Tested. `SpeechRecognition`
      exists, but Electron has no speech service behind it. If it fails,
      hide it. **S**
      Tested (webkitSpeechRecognition on a localhost page, start()): events were start, audiostart, then `error: network` and end, no results. It fails as expected; hide the API (or give it a service) in a code fix.
- [x] **1.18 Chrome's built-in AI is there but empty.** Tested.
      `LanguageModel` says `unavailable`; `Translator.availability()`
      never answers. Fix: turn these features off. **S**
      Done: LanguageModel, Translator, Summarizer, LanguageDetector, Writer, Rewriter and Proofreader are removed from pages (no blink feature name was tried; the page-script fallback was used).
- [ ] **1.19 No Share from pages.** Tested: `navigator.share` is missing.
      Sites fall back to their own share buttons. Low priority. **M**

## 2. Safety and privacy

- [ ] **2.1 No warnings for dangerous sites or downloads.** Code. Chrome
      has Safe Browsing. Terra has only the ad and tracker list. Sending
      addresses to Google is against Terra's rules; a phishing and malware
      list kept on the computer (like the ad list) fits. **M**
- [x] **2.2 Bad certificates: no explanation, no way through.** Code,
      partly tested. An expired or self-signed certificate shows "Can't
      reach this page" with a code. Chrome explains and offers "Proceed
      anyway", which routers, NAS boxes and dev servers need. Fix: a
      `certificate-error` page with Go back and Continue for this tab.
      **M**
      Done: certificate errors (-200...-299) show a "Your connection isn't private" page with Go back and Continue (unsafe); Continue is kept for that host and that exact certificate until Terra closes, and the lock shows not secure. Tested on expired.badssl.com. Not shown for sub-resources.
- [x] **2.3 A crashed tab stays blank.** Tested. The tab keeps its title and
      shows nothing. Chrome shows "Aw, Snap" with Reload, and "Page
      unresponsive" with Wait / Close. Fix: `render-process-gone` and
      `unresponsive` in `wireTab`. **S**
      Done: crashed tabs show a "This page crashed" page with Try again (tested with Page.crash); a frozen page asks Wait / Close tab (not tested, hard to freeze a page).
- [x] **2.4 No fallback from https to http.** Code. A typed address always
      becomes `https://`. If the site only has http (`192.168.1.1`, old
      sites) you get an error and must type `http://` yourself; Chrome
      falls back. Names without a dot (`nas`, `router`) become searches.
      **S**
      Done: private IP addresses and plain names with a port or path go to http://; an address typed without a scheme that fails to connect over https (connection, SSL or timeout errors, not certificate errors) is tried once as http. Tested with an IP that only has http. Plain names with no dot, port or path are still searches.
- [ ] **2.5 No third-party cookie setting.** Code. Chrome has one and blocks
      them in Incognito. Terra's private tabs allow them. **M**
      Partly done: Privacy switch "Block third-party cookies" uses Chromium's switch (test-third-party-cookie-phaseout, read at start, so it applies after a restart; tested: a frame on 127.0.0.1 inside a localhost page sent and read no cookies, first-party cookies still work). Private tabs always strip the Cookie header and Set-Cookie of embedded sites, but a cookie an embedded frame writes with document.cookie in a private tab can still be read by that frame.
- [x] **2.6 No "Do Not Track" / Global Privacy Control.** Tested: both are
      unset. Fix: a switch that adds the `Sec-GPC` header. **S**
      Done: Privacy switch "Ask sites not to sell or share your data": adds Sec-GPC: 1 to requests and sets navigator.globalPrivacyControl (tested).
- [x] **2.7 No secure DNS.** Code. Chrome looks names up over HTTPS when
      your provider supports it. Fix: `app.configureHostResolver`, with a
      setting. **S**
      Done: Privacy switch "Secure DNS" (on by default) calls app.configureHostResolver with secureDnsMode automatic or off. The call works; whether a lookup really used DNS over HTTPS was not measured.
- [ ] **2.8 Client certificates are picked without asking.** Code. There's
      no `select-client-certificate` handler, so Electron sends the first
      one. Chrome asks which. **S**
      Partly done: select-client-certificate now asks which certificate to use (Use / Cancel). Not tested: no client certificate site was available.
- [x] **2.9 Nothing shows that a site is using the camera, microphone or
      screen.** Code. Chrome marks the tab and shows "Stop sharing". **M**
      Done: tabs show camera, microphone and screen icons while the page uses them (page script follows getUserMedia and getDisplayMedia tracks); screen sharing also shows "<site> is sharing your screen" with Stop sharing, which ends the tracks. Tested with a camera and microphone page and a screen page; icons clear on stop and on navigation.
- [x] **2.10 Downloads from private tabs are outside Terra's list.** Code.
      `initDownloads` is set up for the normal session only, so private
      downloads always ask where to save and never show on the Downloads
      page. **S**
      Done: downloads from private tabs are now listed on the Downloads page while Terra runs and follow the normal save rules; they are never written to downloads.json and leave the list when the last private tab closes (files stay). Tested: listed, not saved, removed on close.
- [x] **2.11 No question before a site downloads many files.** Code. **S**
      Done: a second download from one page within 5 s with no click in between is paused and asks Allow / Block once per site (saved as Download several files on the Privacy page). Tested with slow files: held at 200 KB, Block cancelled them, Allow finished them. The first file always goes through.
- [x] **2.12 Clearing data is all or nothing.** Code. Chrome lets you pick
      a time range and what to clear. **M**
      Done: Settings, Features: Clear data opens options: time range (last hour, 24 hours, 7 days, all time) and history, cookies and site data, cached files, download list. History and the download list honor the range (tested: last hour removed 67 of 85 entries); cookies and cache are always cleared completely and the dialog says so.
- [x] **2.13 Fewer per-site switches.** Code. Missing next to Chrome:
      JavaScript, images, pop-ups, sound, automatic downloads. **M**
      Done: site menu (address bar button) has Site settings with Default / Allow / Block for JavaScript, images, pop-ups, sound and automatic downloads; the Privacy page has a Change dropdown on every site and shows them as chips. JavaScript and images use a Content-Security-Policy added to that site's pages (not webPreferences, which can't change after a tab is made), applied on the next load (the tab reloads); sound mutes the tab; pop-ups Block also stops clicked pop-ups. Tested: JS, images, sound, pop-ups. The native site menu itself opened without errors but its radio items were not clicked.
- [ ] **2.14 Passwords.** Code. No password generator, no leaked-password
      check, no editing or export (only show, copy, delete, CSV import), no
      Windows sign-in before showing a password, and forms inside frames
      are never filled or saved. **M** each
      Partly done: added: Edit (Passwords page, inline user name and password), Export CSV (warning that it isn't encrypted, then a Save dialog; tested, the file has the same columns the import reads), a strong-password generator (sign-up forms with autocomplete="new-password" or two password fields get a "Use a strong password" question; it fills both fields with 20 random characters and saves the login when the form is sent; tested), and logins in iframes (the preload now runs in frames and only the password helper does anything there; logins are saved and filled for the frame's own address; tested with a frame on another host; 40 frames cost about 15 ms of load time). Windows sign-in: Windows Hello when it is set up, otherwise the Windows password dialog checked with LogonUser, started through hidden PowerShell (no admin, no native module); one check lasts 5 minutes, a setting turns it off, and no answer in 2 minutes means no. Tested that the dialog opens and that cancel or no answer is a no; the success path needs a real sign-in (not typed in the test). Not done: the leaked-password check (needs a network service).
- [ ] **2.15 Passkeys.** Partly tested. The API is there, but the test PC
      has no Windows Hello (`isUserVerifyingPlatformAuthenticatorAvailable()` is false). Test with a real
      passkey and a security key. Terra has no place to see saved passkeys.
      Tested: `navigator.credentials.create` on a localhost page opens Windows' own "Choose where to save your passkey" dialog with only "iPhone, iPad, or Android device" (QR code) and "Security key"; the page's 20 s timeout does not close it, and it stays open until cancelled. A full register and sign-in on webauthn.io was not tried: this PC has no Hello, no security key and no phone paired, and it would create an account there. Still needs a try with a real security key or phone.
- [ ] **2.16 No address or card autofill.** Code. **L**
- [x] **2.17 Engine fixes arrive only with a new Terra.** Chrome patches
      its engine every week or two; Terra gets them when a release moves
      to a newer castLabs Electron. Keep Electron current on every
      release. **S**, ongoing
      Done: checked the castLabs releases: v45.5.0+wvcus is the newest stable (was v45.2.1). Updated package.json and package-lock.json and ran npm install. Started the test copy and checked: tabs and pages load, the Chrome Web Store loads, the folder extension still loads with its keys, Widevine (requestMediaKeySystemAccess and a key session on the Shaka Player demo) works, and Google's sign-in page loads without the "not secure" message (not signed in). Not published. Keep checking on every release.

## 3. Protected video (DRM)

- [ ] **3.1 Netflix and similar services.** Tested: Widevine works at the
      software level, as in Chrome. The build still isn't VMP-signed, which
      some services demand. Needs the castLabs account sign-up (the
      owner's step), then builds sign themselves (`forge.config.mts`).

## 4. Extensions

From the list of what `electron-chrome-extensions` supports (Code); each is
worth a test with a real extension.

- [ ] **4.1 Whole APIs that aren't supported:** `sidePanel`,
      `declarativeNetRequest` (newer ad blockers), `identity` (sign-in
      inside extensions), `nativeMessaging` (password managers talking to
      their desktop app), `downloads`, `history`, `bookmarks`, `sessions`,
      `tabGroups`, `debugger`, `offscreen`, `omnibox`. **L**, one at a time
      Partly done: `chrome.identity` is supplied by Terra
      (`extension-preload.ts`): `getRedirectURL` and `launchWebAuthFlow`
      (opens the sign-in in a tab) work; `getAuthToken` always answers "not
      signed in". `browser` is now the same object as `chrome`: Chromium has
      its own `browser`, which the library doesn't complete, so extensions
      using it missed most APIs. Phantom crashed on both and showed an empty
      popup; tested that it starts and opens its set-up page.
- [x] **4.2 Extension keyboard shortcuts don't work** (`chrome.commands`).
      **M**
      Done: chrome.commands works. Each extension's manifest "commands" are read; a key no Terra action uses runs the extension's onCommand (with the active tab), and "\_execute_action" opens its button's popup. chrome.commands.getAll now returns the keys (the library left them empty). Settings, Extensions shows each extension's keys read-only. Tested with a folder extension (key pressed, event reached its service worker, popup opened). Reaches into the library's private ctx (router and store), so a library update needs a recheck.
- [ ] **4.3 Missing pieces of supported APIs:** `tabs.captureVisibleTab`,
      `tabs.move`, `tabs.duplicate`, `tabs.discard`,
      `contextMenus.update`, `action.enable` / `disable`, notification
      buttons. **M**
      Not done: the library's page-side API (its preload) lacks these or
      has them as no-ops. Terra's own `extension-preload.ts` now runs before
      it and could supply the missing `tabs.*` ones without patching
      node_modules.
      `commands.onCommand` was the one that could be supplied (see 4.2).
- [ ] **4.4 Managing them.** Code. Settings can only remove an extension.
      Chrome can also turn one off, open its options, allow it in
      private windows, limit it to some sites, and load one from a folder.
      **M**
      Partly done: Settings, Extensions: each extension has an on/off switch (unloaded, stays installed, remembered in extensions.json, kept off when an update reloads it), an Options button when it has an options page, and Load unpacked (a folder, kept across restarts; Remove only forgets the folder). Tested with a real Chrome Web Store extension (uBlock Origin Lite: install, off, on, options, remove) and a test folder extension (including off across a restart). Not done: Allow in private tabs (see 4.5) and limiting an extension to some sites.
- [ ] **4.5 They don't run in private tabs or pop-up windows.** Code.
      Blocked: electron-chrome-extensions says Electron doesn't support
      extensions in non-persistent (private) sessions, so there is no
      second session to switch on. Private tabs stay without extensions,
      like Chrome's default, and there is no "Allow in private tabs"
      switch. Pop-up windows were not looked at.

## 5. Browser features Chrome has and Terra doesn't

- [ ] **5.1 One window only.** Code. No New window (Ctrl+N), no moving a
      tab to its own window, no Shift+click to open a link in a new
      window. **L**
- [x] **5.2 One key per action, so Chrome's second keys do nothing.** Code.
      Missing by default: Ctrl+R and Ctrl+Shift+R, Alt+Left / Alt+Right
      (Back and Forward are on the mouse side buttons only), Ctrl+1 to
      Ctrl+9, Ctrl+PgUp / PgDn, Alt+D / F6 / Ctrl+E, F3 / Ctrl+G,
      Ctrl+Shift+I, Ctrl+Shift+Delete, Ctrl+N, Ctrl+Shift+W, Alt+Home,
      Ctrl + numpad plus. Fix: several keys per action in `shared.ts`,
      then add these. **M**
      Done: every action now holds a list of keys (Settings, Features, Shortcuts: chips with a remove button and a + button). Old settings migrate (an action still on its one default key gets the new ones, unless another action uses that key). New defaults: Ctrl+R, Ctrl+Shift+R, Shift+F5, Alt+Left/Right, Alt+D, F6, Ctrl+PageUp/PageDown, Ctrl+Shift+I, Ctrl++; new actions Go to tab 1 to 8 (Ctrl+1..8), last tab (Ctrl+9), Find next and previous (Ctrl+G, F3 and with Shift). Tested with real key events. Find next with a key pressed while the page itself has the focus skipped matches in the test; with the find bar focused it steps correctly.
- [x] **5.3 Reopened and restored tabs lose their past.** Code. "Reopen
      closed tab" and the tabs saved for the next start keep only the
      address: no Back history, scroll position or typed text. Closed tabs
      (25) are forgotten when Terra closes. **M**
      Done: session.json now keeps each tab's back/forward pages (url and title, 50 at most around the current page, web and file addresses only, error pages left out) and the closed-tabs list (25). Reopen closed tab brings the pages back, also after a restart; restored tabs still load only when opened. Old session.json files load. Tested: 3 pages, close, reopen, Back x2; restart, Back x2 on a restored tab, reopen a closed tab after the restart and go Back.
- [ ] **5.4 Address bar.** Code. Four fixed search engines: no custom ones
      and no site search (`yt` + Tab). No "Paste and go". `chrome://`
      pages (`chrome://gpu`, `chrome://version`) become a search. **M**
      Partly done: Settings, Navigation: Search engines you added (name, keyword, address with %s, up to 20). Typing the keyword and Tab or Space puts a "Search <name>" chip in the address bar; "loc cats" + Enter also works. chrome:// pages that open in Electron (gpu, media-internals, webrtc-internals, accessibility, process-internals, histograms, serviceworker-internals, indexeddb-internals, blob-internals, network-errors, quota-internals, tracing, ukm) open as pages; version, flags, net-internals, inspect and others fail in Electron and stay searches. Right-click the address bar: Cut, Copy, Paste, Paste and go, Select all (native menu, built and typechecked but not clicked in the test). Keyword search and chip tested.
- [ ] **5.5 No certificate viewer** for the open site. Code. **S**
      Partly done: site menu has "Certificate…" for https pages: a message box with issued to, issued by, valid from and until, and the SHA-256 fingerprint (kept from ses.setCertificateVerifyProc, which hands everything on to normal checking; https and bad-certificate pages still behave). The menu and box are native windows and could not be clicked in the test.
- [ ] **5.6 Printing uses the Windows dialog.** Code. Chrome has its own
      preview with "Save as PDF". **M**
- [ ] **5.7 No Translate.** Code. A translation service would send page
      text out, so it must be opt-in. **L**
- [ ] **5.8 No Cast, reading mode, Live Caption, caret browsing (F7), task
      manager (Shift+Esc), tab search, or media controls in the toolbar.**
      Code. **M** to **L** each
- [ ] **5.9 Swipe to go back with a touchpad or touchscreen.** Not tested:
      this PC is a desktop with only a mouse (no touchpad or touch screen
      in the device list), so it could not be tried. Needs a laptop.
      Chrome has it on Windows; Electron doesn't. **M**
- [ ] **5.10 Bookmarks.** Code. One level of folders (Chrome nests them),
      and no import from or export to a bookmarks HTML file. **M**
      Partly done: Bookmarks page: Import and Export buttons for a bookmarks HTML file (Netscape format). Deeper folders are flattened to "Work / Docs". The reader and writer were tested on sample files (nesting, entities, bad links); the file dialogs could not be driven in the test.
- [ ] **5.11 Importing from another browser** brings bookmarks and history
      only: no passwords (CSV by hand), sign-ins, extensions or search
      engines. Code. **M**
- [ ] **5.12 Sites can't become link handlers or apps.** Tested / Code.
      `registerProtocolHandler` does nothing (Gmail can't take `mailto:`
      links), and there's no "Install app". **M**
- [ ] **5.13 Right-click menu.** Code. Missing: Open link in new window,
      Copy link to highlight, Copy video address, Copy video frame,
      Reload frame, Emoji. **S** each
      Partly done: right-click menu: Copy video / audio address, Copy link to highlight (text fragment) for selected text, Reload frame inside frames, Emoji in text fields (app.showEmojiPanel, Windows and macOS). Not added: Open link in new window, Copy video frame. Native menus, built and typechecked but not clicked in the test.
- [ ] **5.14 Profiles and sync.** Code. Spaces share one set of cookies and
      sign-ins; Chrome profiles are separate. Sync between devices is
      **No** by Terra's rule that data stays on the computer; separate
      sign-ins per space would be **L**.
- [x] **5.15 History** keeps the last 10,000 pages; Chrome keeps 90 days.
      Code. **S**
      Done: history keeps 90 days (cap 100,000). Tested with a seeded file of 30,000 entries over 120 days: the 7,500 older than 90 days were dropped on start and the page list loaded 22,501 entries in 29 ms.

## 6. Checked and the same as Chrome (nothing to do)

- Video and sound formats: H.264, HEVC, AV1, VP9, AAC, Opus, MP3 play;
  AC-3 doesn't in either browser.
- WebGL 2, WebGPU, service workers, the PDF viewer, WebTransport,
  WebCodecs, gamepads, MIDI.
- Downloads get Windows' "came from the internet" mark, so SmartScreen
  still checks them. Pause, resume and retry work.
- Screen sharing with a picker, HID devices, HTTP sign-in boxes, spell
  check with suggestions, zoom per site, find on page, view source,
  developer tools.
- Every page runs sandboxed and isolated from Terra's own UI.

## Suggested order

1. The small ones that fix real sites: 1.2, 1.4, 1.7, 1.8, 1.11, 2.3.
2. Permissions done properly: 1.1, 1.3, 1.10, 1.13.
3. Getting to sites Chrome can open: 2.2, 2.4, 1.14, 1.15.
4. Keys and tabs: 5.2, 5.3.
5. Test the unchecked ones (1.6, 1.16, 1.17, 2.15, 5.9) before planning
   them.
6. The large ones, one at a time: 5.1, 4.1, 2.1.
