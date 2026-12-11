// Chrome extensions (see extensions.ts): their buttons in the toolbar, and
// Settings → Features → Extensions, which lists them with a Remove button
// and a link to the Chrome Web Store, where "Add to Chrome" installs one.
import type { ExtensionInfo } from './shared';
import {
  $,
  actionButton,
  emptyState,
  letterBadge,
  listText,
  terra,
} from './ui-common';

const actions = $<HTMLElement>('#extension-actions');
const list = $<HTMLDivElement>('#extensions-list');
const title = $<HTMLElement>('#extensions-title');

function row(ext: ExtensionInfo) {
  const element = document.createElement('div');
  element.className = 'list-row';
  let icon: HTMLElement;
  if (ext.icon) {
    const img = document.createElement('img');
    img.className = 'tab-icon';
    img.alt = '';
    img.src = ext.icon;
    icon = img;
  } else {
    icon = letterBadge(ext.name);
  }
  const buttons = document.createElement('span');
  buttons.className = 'list-actions';
  if (ext.options) {
    const options = document.createElement('button');
    options.className = 'text-button';
    options.textContent = 'Options';
    options.addEventListener('click', () =>
      terra.send('terra:extension-options', ext.id),
    );
    buttons.append(options);
  }
  const power = document.createElement('input');
  power.type = 'checkbox';
  power.className = 'switch';
  power.checked = ext.enabled;
  power.title = ext.enabled ? 'Turn off' : 'Turn on';
  power.ariaLabel = `${ext.name} on or off`;
  power.addEventListener('change', () =>
    terra.send('terra:extension-enabled', ext.id, power.checked),
  );
  buttons.append(
    power,
    actionButton('remove', 'Remove', () => {
      const where = ext.unpacked ? ' (its folder stays where it is)' : '';
      if (confirm(`Remove ${ext.name}?${where}`)) {
        terra.send('terra:extension-remove', ext.id);
      }
    }),
  );
  element.classList.toggle('off', !ext.enabled);
  // Shortcuts the extension asks for, read-only: Terra's own keys win.
  const keys = ext.commands
    .filter((c) => c.key)
    .map((c) => `${c.key}${c.description ? ` ${c.description}` : ''}`)
    .join(' · ');
  const text = listText(
    ext.name,
    `${ext.enabled ? '' : 'Off · '}Version ${ext.version}${ext.unpacked ? ' · From a folder' : ''}`,
  );
  if (keys) {
    const line = document.createElement('small');
    line.textContent = `Keys: ${keys}`;
    text.append(line);
  }
  element.append(icon, text, buttons);
  return element;
}

async function refresh() {
  let extensions: ExtensionInfo[] = [];
  try {
    extensions = await terra.invoke<ExtensionInfo[]>('terra:extensions');
  } catch {
    // Not ready yet: the next change refreshes.
  }
  actions.hidden = !extensions.some((e) => e.enabled);
  title.textContent = `Extensions${extensions.length ? ` (${extensions.length})` : ''}`;
  list.replaceChildren(
    ...(extensions.length
      ? extensions.map(row)
      : [
          emptyState(
            'No extensions yet. Open the Chrome Web Store and click "Add to Terra".',
          ),
        ]),
  );
}

$<HTMLButtonElement>('#load-unpacked').addEventListener('click', async () => {
  const result = await terra.invoke<{ name?: string; error?: string } | null>(
    'terra:extension-load-unpacked',
  );
  if (!result) return;
  title.textContent = result.name
    ? `Loaded ${result.name}`
    : (result.error ?? "Couldn't load it");
  setTimeout(() => void refresh(), 3000);
});
$<HTMLButtonElement>('#open-web-store').addEventListener('click', () =>
  terra.send('terra:open-web-store'),
);
terra.on('terra:extensions-changed', () => void refresh());
void refresh();
