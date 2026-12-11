// "Show shortcuts" (Settings → Navigation, Shortcuts card): button tooltips
// end with the key that does the same thing, like "New tab (Ctrl+T)". The
// right-click menu shows them too, from main.ts. Off: plain tooltips.
import { bindingLabel, shownKey, type ActionId, type Settings } from './shared';
import { $ } from './ui-common';

let settings: Pick<Settings, 'showShortcuts' | 'bindings'> | null = null;

/** Sets a button's tooltip, plus its shortcut when that's turned on. */
export function setHintedTitle(
  element: HTMLElement,
  title: string,
  action: ActionId,
) {
  element.dataset.title = title;
  element.dataset.shortcut = action;
  const binding = settings?.showShortcuts
    ? shownKey(settings.bindings[action])
    : '';
  element.title = binding ? `${title} (${bindingLabel(binding)})` : title;
}

/** Buttons whose tooltip never changes, with the action they match. */
const STATIC: [string, ActionId][] = [
  ['#new-tab', 'newTab'],
  ['#open-downloads', 'openDownloads'],
  ['#open-settings', 'openSettings'],
  ['#zoom-chip', 'zoomReset'],
];
for (const [selector, action] of STATIC) {
  const element = $<HTMLElement>(selector);
  setHintedTitle(element, element.title, action);
}

window.browser.onSettingsChanged((next: Settings) => {
  settings = next;
  for (const element of document.querySelectorAll<HTMLElement>(
    '[data-shortcut]',
  )) {
    const { title, shortcut } = element.dataset;
    if (title && shortcut) setHintedTitle(element, title, shortcut as ActionId);
  }
});
