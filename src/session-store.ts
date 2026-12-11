// The open tabs, saved locally (session.json) so Terra can reopen them after a
// restart or crash. Private tabs are never saved. Each tab keeps its
// back/forward history (addresses and titles), and so does the list of
// closed tabs ("Reopen closed tab").
import { isText, readJson, saveSoon } from './library';

/** One page of a tab's back/forward history. */
export interface SavedEntry {
  url: string;
  title: string;
}

export interface SavedHistory {
  entries: SavedEntry[];
  /** The entry the tab is on. */
  index: number;
}

export interface SavedTab {
  url: string;
  title: string;
  pinned: boolean;
  /** The space it belongs to (spaces-store.ts); '' = the first one. */
  space: string;
  history: SavedHistory | null;
}

/** A tab that was closed: what "Reopen closed tab" brings back. */
export interface SavedClosedTab {
  url: string;
  title: string;
  history: SavedHistory | null;
}

export interface SavedSession {
  tabs: SavedTab[];
  active: number;
  closed: SavedClosedTab[];
}

/** At most this many pages of history are kept per tab. */
export const MAX_SAVED_ENTRIES = 50;
const MAX_CLOSED = 25;

const WEB_URL = /^(https?|file):/i;

let current: SavedSession = { tabs: [], active: 0, closed: [] };

/** Checks history read from disk: web addresses only, and an index that fits. */
function cleanHistory(value: unknown, url: string): SavedHistory | null {
  if (!value || typeof value !== 'object') return null;
  const { entries, index } = value as Partial<SavedHistory>;
  if (!Array.isArray(entries) || !Number.isInteger(index)) return null;
  const clean: SavedEntry[] = [];
  for (const entry of entries.slice(0, MAX_SAVED_ENTRIES)) {
    if (!entry || !isText(entry.url, 8192) || !WEB_URL.test(entry.url)) {
      return null;
    }
    clean.push({
      url: entry.url,
      title: isText(entry.title, 1024) ? entry.title : '',
    });
  }
  const at = Number(index);
  // The tab must be on the entry its address says.
  if (at < 0 || at >= clean.length || clean[at].url !== url) return null;
  return { entries: clean, index: at };
}

export function loadSession(): SavedSession {
  const saved = readJson('session.json') as Partial<SavedSession> | null;
  const tabs = Array.isArray(saved?.tabs)
    ? saved.tabs
        .filter(
          (t): t is SavedTab =>
            t && isText(t.url) && WEB_URL.test(t.url) && isText(t.title, 1024),
        )
        .map((t) => ({
          url: t.url,
          title: t.title,
          pinned: t.pinned === true,
          space: isText(t.space, 64) ? t.space : '',
          history: cleanHistory(t.history, t.url),
        }))
        .slice(0, 500)
    : [];
  const closed = Array.isArray(saved?.closed)
    ? saved.closed
        .filter(
          (t): t is SavedClosedTab =>
            t && isText(t.url) && WEB_URL.test(t.url) && isText(t.title, 1024),
        )
        .map((t) => ({
          url: t.url,
          title: t.title,
          history: cleanHistory(t.history, t.url),
        }))
        .slice(-MAX_CLOSED)
    : [];
  const active = Number(saved?.active);
  return {
    tabs,
    closed,
    active:
      Number.isInteger(active) && active >= 0 && active < tabs.length
        ? active
        : 0,
  };
}

export function saveSession(session: SavedSession) {
  current = session;
  saveSoon('session.json', () => current);
}
