# Terra

Terra is a desktop web browser built with Electron + TypeScript + Vite (Electron Forge).

- `src/main.ts`: main process (tabs, windows, settings, shortcuts, security)
- `src/preload.ts`: the only bridge between the UI and the main process
- `src/renderer.ts` + `index.html` + `src/index.css`: the browser UI
- `src/shared.ts`: types and constants used by all three
- `src/ui-*.ts`: UI modules (toolbar: suggestions, find, questions bar;
  bookmarks pop-out with folders; auto-compact sidebar; backdrop: the
  window's soft gradients drawn dithered on the GPU; motion: sliding lists,
  the selected pill and color crossfades;
  pages: privacy, bookmarks, passwords)
- `src/tab-preload.ts`: runs in every website (dark mode forcer from
  `dark-mode.ts`, password helper with the fill glitter from
  `glitter.ts`), in an isolated world
- Data modules: `library.ts` (history, downloads), `bookmarks.ts`,
  `passwords.ts`, `site-settings.ts`, `session-store.ts`, plus `importer.ts`,
  `adblock.ts`, `updater.ts`, `suggest.ts`, `context-menu.ts`,
  `devices.ts` (which keyboards and other HID devices a site may use),
  `extensions.ts` (Chrome extensions from the Web Store, with
  `ui-extensions.ts` for their toolbar buttons and Settings list, and
  `extension-preload.ts`, which runs inside extensions and supplies the
  `chrome.*` APIs Electron and the library lack)
- `src/from-nya.ts`: Terra used to be called Nya; on the first start it
  copies Nya's data over and removes the old Nya app

Everything the user saves (history, bookmarks, passwords, settings, open
tabs) stays on their computer in the user data folder; never send it
anywhere. Passwords are encrypted with `safeStorage`. Only GitHub (updates),
the ad block list, opt-in search suggestions, and the Chrome Web Store
(downloading extensions the user adds, and their updates) use the network.

Terra must never need administrator rights: the app and installer run as
`asInvoker` and Squirrel installs per user into `%LocalAppData%`. Don't add
anything that requires elevation (machine-wide installs, writing to Program
Files or HKLM, services, drivers).

Run `npm start`. Before finishing, run `npm run typecheck` and `npm run lint`.

## Terra for Android

The Android app lives in its own repo,
[ttttima/Terra-mobile](https://github.com/ttttima/Terra-mobile) (locally
`../Terra-mobile`). It keeps copies of `src/shared.ts`, `ui-common.ts`,
`ui-pages.ts`, `ui-bookmarks-pop.ts`, `ui-color-panel.ts`, `ui-backdrop.ts`,
`suggest-local.ts` and `index.css`: keep those free of Electron and
desktop-only DOM, and when they change here, copy them over there.

## Design rules

The owner cares a lot about symmetry and cleanliness. Every UI change must
follow these rules. All values live as tokens at the top of `src/index.css`;
use the tokens and never hard-code a size, radius, color or duration.

### 1. Everything sits on a 4px grid

- Spacing (padding, margin, gap) uses only: 4, 8, 12, 16, 24, 32, 48.
- Every size (width, height, icon) is a multiple of 4.
- No odd pixels (3px, 6px, 10px, 14px, 12.5px...). The only exception is 1px
  borders and 2px focus/selection rings.

### 2. Three control heights

| Token          | Size | Used for                                           |
| -------------- | ---- | -------------------------------------------------- |
| `--control-sm` | 24   | small inline buttons (tab close), swatches         |
| `--control`    | 32   | buttons, inputs, selects, tabs, list rows          |
| `--control-lg` | 48   | bars (toolbar, sidebar header/footer), hero search |

A bar is always `--control-lg` tall and holds `--control` items, giving
exactly 8px above and below them.

### 3. Four radii, nested correctly

- `--radius-sm` 4: tiny things inside controls (letter badges, close button)
- `--radius` 8: every control
- `--radius-lg` 12: cards
- `--radius-full`: only for things that are round by nature (switches,
  color swatches, the new-tab search pill)
- `--radius-page` 35: the web page's corners, a rounded card next to the
  sidebar and toolbar. The owner's choice and the one value off the 4px
  grid; it must equal `PAGE_RADIUS` in `main.ts`.
- A shape inside another uses `outer radius - padding` so curves stay parallel.

### 4. Shared axes and lines

- Sidebar, settings nav and any future side panel are `--sidebar-full` (240)
  wide; collapsed sidebar is 48.
- Every icon in the sidebar is centered on the same vertical axis, 24px from
  the left edge. This axis is identical when collapsed, so icons never jump.
- In a row with an icon on the left and a button on the right (a tab), both
  are centered the same distance (16px) from their edge: mirrored.
- Horizontal lines line up across columns: the sidebar header's bottom border
  continues the toolbar's bottom border; settings uses the same 48px top bar.
- Content columns (settings panels, new-tab search) are max 640 wide and
  centered.

### 5. One icon style

- Icons are inline SVG, 24x24 viewBox, `stroke: currentColor`, stroke-width
  2, round caps and joins, no fill. Drawn at `--icon` (16px).
- Never use text characters as icons (no ←, →, ⟳, ×, +).

### 6. Type scale

- Only these sizes: 10 (letter badges only), 12 (secondary text, labels),
  13 (all normal UI text), 16 (new-tab search), 24 (page titles), 40 (new-tab headline only,
  in Playwrite AU VIC).
- Only two weights: 400 and 600.

### 7. Color and motion

- Colors only from theme tokens (`--bg`, `--panel`, `--text`, `--accent`...),
  so all three color modes (dark, light, OLED) and the accent color work.
- The selected state is the same everywhere: `--accent-soft` background and
  `--text-strong` text (active tab, active settings category).
- Hover is the same everywhere: `--hover` background.
- Lines between sections (bars, sidebar edge, rows) use `--divider`, never
  `--border`, so the "Section dividers" setting can hide them. Hidden lines
  stay 1px wide and transparent so nothing shifts. New dividers must also
  get a rule in the "smooth dividers" section of `index.css`.
- Everything the user clicks, opens, closes, adds or removes moves a little.
  New UI must too: see the "motion" section at the end of `index.css`.
  - Two durations: `--duration` (150ms) for colors, presses and things going
    away, `--duration-enter` (200ms) for things arriving or moving. One
    curve, `--ease-out`.
  - Only transform (`translate`, `scale`) and opacity move. Exceptions:
    settings rows that fold open (height) and the sidebar slide.
  - Buttons go down to `--press` when pressed, small icon buttons to
    `--press-sm`. Things arrive from `--shift` (8px) away and leave the same
    way; pop-outs grow from `--pop` out of the button that opened them.
  - CSS transitions with `@starting-style`, not keyframes, so clicking again
    mid-way turns around. Hiding with `[hidden]` fades out when `display` is
    in the transition with `allow-discrete`.
  - Nothing may wait for an animation: the real state is there at once, and
    what is typed or read (suggestions, search results) isn't animated.
  - With reduced motion things only fade: the tokens above are neutral then,
    and `ui-motion.ts` checks it.
- `src/ui-motion.ts` does what CSS can't: lists that slide when they redraw
  (add a new list to "what moves" at its end), the selected pill sliding
  between tabs or settings pages, and the crossfade of color changes.
- The window opening/closing animation is not CSS UI motion: it lives in
  `src/window-animation.ts`.
- Liquid glass (`body.glass`, Appearance) only changes the background: the
  window's own background becomes frosted glass with soft light
  (`--glass*` tokens), drawn with plain gradients. Its three colors
  (`--glass-1/2/3`) come from the accent or the open website
  (`pagePalette` in `main.ts`): sampled live from small local pictures of
  the page, every 250 ms while its colors change and 750 ms when still,
  skipped while the window is covered or minimized. "Behind the window"
  instead shows the desktop and apps behind Terra: Windows' acrylic
  material (`applyWindowMaterial` in `main.ts`, live and free, blur fixed by
  Windows) under a light translucent layer (`--glass-behind`, set by the
  Transparency slider); above `GLASS_FROSTED_MAX` the acrylic is off and the
  window is clear (acrylic first, then `none`: that order keeps a normal
  window see-through with its frame, corners and shadow). It's the only
  see-through mode. Controls, cards and the web page never change.
- Large, soft gradients (anything spanning more than a few dozen pixels,
  like the glass light or the smooth-divider glows) band into rings in
  plain CSS: Chromium doesn't dither them. Draw them in `ui-backdrop.ts`,
  which computes them in float and dithers before rounding to 8 bits; the
  CSS versions stay only as the fallback without WebGL. Don't add noise
  overlays on top: they can't remove banding, only add grain.
- The sidebar slides between compact and normal
  (`--sidebar-open` in `index.css`, `toggleSidebar` in `main.ts`) in
  `--duration`; the web page is swapped for a picture while it slides. The
  question bar moves the real page along (`changeNotices` in `main.ts`).

### 8. Sync with main.ts

`TOOLBAR_HEIGHT`, `SIDEBAR_WIDTH`, `SIDEBAR_COLLAPSED_WIDTH` and
`PAGE_RADIUS` in `src/main.ts` position and shape the web page and must
equal `--control-lg`, `--sidebar-width`, `--sidebar-collapsed` and
`--radius-page` in `src/index.css`.
