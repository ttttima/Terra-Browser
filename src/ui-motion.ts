// Motion the stylesheet can't do by itself: lists whose rows slide to their
// new places, rows and panels that fade out after they were removed, the
// selected pill that moves between tabs and settings pages, and the
// crossfade when the colors change.
//
// The rest (press, hover, pop-outs, pages) is CSS: see "motion" in
// index.css. Both use the same tokens, and only ever move and fade things
// (transform and opacity), so the page is never laid out again for it.
//
// Lists need no code of their own. They redraw by replacing their rows;
// animateList() watches that, matches the new rows to the old ones and
// slides what moved. The real rows are in their final place right away, so
// nothing ever waits for an animation.

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const token = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** A duration token in ms (the production build may write 150ms as .15s). */
export function tokenMs(name: string) {
  const value = token(name);
  return value.endsWith('ms') ? parseFloat(value) : parseFloat(value) * 1000;
}

/** Not before the first paint: that one must show the final state. */
const ready = () =>
  !document.body.classList.contains('starting') && !document.hidden;

const timing = (duration: string): KeyframeAnimationOptions => ({
  duration: tokenMs(duration),
  easing: token('--ease-out'),
});

type Axis = 'x' | 'y';

/** The small offset things arrive from and leave to; none when reduced. */
function shifted(axis: Axis, direction = -1) {
  if (reducedMotion.matches) return 'none';
  const distance = parseFloat(token('--shift')) * direction;
  return axis === 'x'
    ? `translateX(${distance}px)`
    : `translateY(${distance}px)`;
}

/** Fades an element in from slightly to one side. */
export function arrive(element: Element, axis: Axis = 'y', direction = -1) {
  if (!ready()) return;
  element.animate(
    [
      { opacity: 0, transform: shifted(axis, direction) },
      { opacity: 1, transform: 'none' },
    ],
    timing('--duration-enter'),
  );
}

/** A short "got it" bump, for rare moments like adding a bookmark. */
export function bump(element: Element) {
  if (!ready() || reducedMotion.matches) return;
  element.animate(
    [
      { transform: 'scale(1)' },
      { transform: 'scale(1.25)' },
      { transform: 'scale(1)' },
    ],
    {
      ...timing('--duration-enter'),
      duration: tokenMs('--duration-enter') * 2,
    },
  );
}

/** Fades out an element that is no longer part of the UI, then drops it. */
function leave(ghost: HTMLElement, to: Keyframe) {
  ghost.classList.add('leaving');
  ghost.inert = true;
  ghost.ariaHidden = 'true';
  ghost
    .animate(
      [
        { opacity: 1, transform: 'none' },
        { opacity: 0, ...to },
      ],
      {
        ...timing('--duration'),
        fill: 'forwards',
      },
    )
    .finished.catch(() => {})
    .finally(() => ghost.remove());
}

// ---------------------------------------------------------------- moving

interface Flight {
  x: number;
  y: number;
  animation: Animation;
}

/** How far from its place something still is, while it slides there. */
function remaining(flight: Flight | undefined) {
  const progress = flight?.animation.effect?.getComputedTiming().progress;
  if (!flight || flight.animation.playState !== 'running' || progress == null) {
    return { x: 0, y: 0 };
  }
  return { x: flight.x * (1 - progress), y: flight.y * (1 - progress) };
}

function slideFrom(
  element: Element,
  x: number,
  y: number,
  pseudoElement?: string,
): Flight {
  const animation = element.animate(
    [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }],
    { ...timing('--duration-enter'), pseudoElement },
  );
  return { x, y, animation };
}

// ---------------------------------------------------------------- lists

interface Item {
  element: HTMLElement;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Key of the item it sits in (a history row in its day's card). */
  parent: string | null;
  flight?: Flight;
}

interface ListOptions {
  /** What slides: rows, and cards or chips around or inside them. */
  items: string;
  /** Rows are replaced deeper than the container's own children. */
  deep?: boolean;
  /** Where leaving rows fade out, if not directly in the container. */
  inside?: string;
  axis?: Axis;
}

/** More rows than this coming and going at once: fade the list instead. */
const MANY = 24;

/** What makes a row the same row after a redraw. */
function keyOf(element: HTMLElement) {
  if (element.dataset.id) return element.dataset.id;
  const name = element.querySelector(
    '.list-title, .tab-title, strong, .card-title',
  );
  const when = element.querySelector('.list-meta');
  const typed = [...element.querySelectorAll('input')].map((i) => i.value);
  return [
    element.className.split(' ')[0],
    (name ?? element).textContent,
    name && when ? when.textContent : '',
    ...typed,
  ].join('|');
}

/** Someone is filtering the list as they type: results just appear. */
const filtering = () => !!document.activeElement?.closest('.panel-tools input');

const onScreen = (element: Element) => {
  const box = element.getBoundingClientRect();
  return box.bottom > 0 && box.top < innerHeight;
};

/** Makes a list that redraws itself slide and fade to its new state. */
export function animateList(container: HTMLElement, options: ListOptions) {
  const axis = options.axis ?? 'y';
  let items = new Map<string, Item>();
  /** Seen on screen already, so an empty list is known to be empty. */
  let measured = false;
  container.classList.add('moving-list');

  function measure() {
    const next = new Map<string, Item>();
    // Not on screen: nothing to slide from later.
    if (!container.getClientRects().length) return next;
    const keys = new Map<Element, string>();
    for (const element of container.querySelectorAll<HTMLElement>(
      options.items,
    )) {
      if (element.closest('.leaving')) continue;
      const base = keyOf(element);
      let key = base;
      for (let n = 2; next.has(key); n++) key = `${base}#${n}`;
      keys.set(element, key);
      const around = element.parentElement?.closest(options.items);
      next.set(key, {
        element,
        x: element.offsetLeft,
        y: element.offsetTop,
        width: element.offsetWidth,
        height: element.offsetHeight,
        parent: (around && keys.get(around)) ?? null,
      });
    }
    return next;
  }

  function changed() {
    const before = items;
    const now = measure();
    items = now;
    // The first row of an empty list, if it's just one: added by the user.
    // More is a list that was still loading, which its page brings in.
    const first = !before.size && now.size === 1 && measured;
    measured = !!container.getClientRects().length;
    if ((!before.size && !first) || !ready() || filtering()) return;

    const added = [...now].filter(([key]) => !before.has(key));
    const gone = [...before].filter(([key]) => !now.has(key));
    const kept = now.size - added.length;
    if (
      (added.length && !kept && !first) ||
      added.length + gone.length > MANY
    ) {
      // Another list altogether (a different space, history cleared...).
      arrive(container, axis);
      return;
    }

    for (const [key, item] of now) {
      const old = before.get(key);
      if (!old) continue;
      const still = remaining(old.flight);
      const x = old.x + still.x - item.x;
      const y = old.y + still.y - item.y;
      if (Math.abs(x) < 1 && Math.abs(y) < 1) {
        if (item.element === old.element) item.flight = old.flight;
        continue;
      }
      if (reducedMotion.matches || !onScreen(item.element)) continue;
      if (item.element === old.element) old.flight?.animation.cancel();
      item.flight = slideFrom(item.element, x, y);
    }
    // The last row went: what the list says instead ("No downloads yet").
    const empty = !now.size && container.querySelector('.empty-state');
    if (empty) arrive(empty, axis);
    for (const [, item] of added) {
      // A new card brings its rows with it.
      if (item.parent && added.some(([key]) => key === item.parent)) continue;
      arrive(item.element, axis);
    }
    const place = options.inside
      ? container.querySelector<HTMLElement>(options.inside)
      : container;
    for (const [, item] of gone) {
      const parent = item.parent ? now.get(item.parent)?.element : place;
      if (!parent || item.element.isConnected) continue;
      Object.assign(item.element.style, {
        left: `${item.x}px`,
        top: `${item.y}px`,
        width: `${item.width}px`,
        height: `${item.height}px`,
      });
      item.element.classList.remove('active');
      // Always last, so the real rows keep their positions in the list.
      parent.append(item.element);
      leave(item.element, { transform: shifted(axis) });
    }
  }

  const observer = new MutationObserver((records) => {
    const isGhost = (node: Node) =>
      node instanceof HTMLElement && node.classList.contains('leaving');
    const real = records.some((r) =>
      [...r.addedNodes, ...r.removedNodes].some((node) => !isGhost(node)),
    );
    if (!real) return;
    changed();
    // Adding the leaving rows isn't a change of the list.
    observer.takeRecords();
  });
  observer.observe(container, { childList: true, subtree: options.deep });

  // Shown again, or a new width: rows are elsewhere without a redraw.
  new ResizeObserver(() => {
    const before = items;
    items = measure();
    measured = !!container.getClientRects().length;
    for (const [key, item] of items) item.flight = before.get(key)?.flight;
  }).observe(container);
}

// ---------------------------------------------------------------- selection

/**
 * The selected pill (::before of .active) moves from the old row to the new
 * one. Call before redrawing, while both are where the user sees them, and
 * call what it returns after: an animation started on a ::before that isn't
 * there yet never shows.
 */
export function selectionSlider() {
  let flight: Flight | undefined;
  const stay = () => {};
  return (from: Element | null | undefined, to: Element | null | undefined) => {
    if (!from || !to || from === to || !ready() || reducedMotion.matches) {
      return stay;
    }
    const start = from.getBoundingClientRect();
    const end = to.getBoundingClientRect();
    if (!start.height || !end.height) return stay;
    const y = start.top + remaining(flight).y - end.top;
    flight?.animation.cancel();
    return () => {
      flight = slideFrom(to, 0, y, '::before');
    };
  };
}

// ---------------------------------------------------------------- colors

/** Changes the window's colors with a crossfade instead of a jump. */
export function crossfade(change: () => void) {
  if (!ready() || !document.startViewTransition) {
    change();
    return;
  }
  const transition = document.startViewTransition(change);
  // Another color picked meanwhile ends this fade early: that's fine.
  transition.ready.catch(() => {});
  transition.finished.catch(() => {});
}

// ---------------------------------------------------------------- what moves

const list = (selector: string, options: ListOptions) => {
  const element = document.querySelector<HTMLElement>(selector);
  if (element) animateList(element, options);
};

list('#tabs', { items: '.tab', axis: 'x' });
const POP: ListOptions = {
  items: '.pop-row, .pop-folder-empty',
  deep: true,
  inside: '.pop-list',
};
list('#bookmarks-pop', POP);
list('#spaces-pop', POP);
list('#history-list', { items: '.list-card, .list-row', deep: true });
for (const id of ['downloads', 'bookmarks', 'passwords', 'extensions']) {
  list(`#${id}-list`, { items: '.list-row' });
}
list('#sites-list', { items: '.list-row, .permission-chip', deep: true });
list('#engines-list', { items: '.engine-row' });
list('#bindings', { items: '.binding-row, .binding', deep: true });
list('#custom-bindings', { items: '.binding-row, .binding', deep: true });

// The color panel is made when it opens and removed when it closes: it
// grows out of its button (index.css) and fades out where it was.
new MutationObserver((records) => {
  for (const { addedNodes, removedNodes } of records) {
    for (const node of addedNodes) {
      if (
        !(node instanceof HTMLElement) ||
        !node.classList.contains('color-panel') ||
        node.classList.contains('leaving')
      ) {
        continue;
      }
      const button = document.querySelector('.panel-open');
      const above =
        !!button && node.offsetTop < button.getBoundingClientRect().top;
      node.style.transformOrigin = above ? 'bottom right' : 'top right';
    }
    for (const node of removedNodes) {
      if (
        node instanceof HTMLElement &&
        node.classList.contains('color-panel') &&
        !node.classList.contains('leaving') &&
        ready()
      ) {
        document.body.append(node);
        leave(node, {
          transform: reducedMotion.matches
            ? 'none'
            : `scale(${token('--pop')})`,
        });
      }
    }
  }
}).observe(document.body, { childList: true });
