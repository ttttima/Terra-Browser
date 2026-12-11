// Bookmarks as an HTML file in the "Netscape" format every browser reads and
// writes (Chrome, Firefox, Edge...). Pure text work, no Electron here.

export interface ParsedBookmark {
  /** The folder it is in: "Work", or "Work / Docs" for deeper ones. */
  folder: string | null;
  url: string;
  title: string;
  /** ms since 1970 (0 when the file has no date). */
  time: number;
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decode(text: string) {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code =
        name[1].toLowerCase() === 'x'
          ? parseInt(name.slice(2), 16)
          : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** The value of an attribute (ADD_DATE="123") in a tag's text. */
function attribute(tag: string, name: string) {
  const match = new RegExp(
    `\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|(\\S+))`,
    'i',
  ).exec(tag);
  return match ? decode(match[2] ?? match[3] ?? match[4] ?? '') : '';
}

/**
 * Reads a bookmarks file. Folders in folders are flattened: the bookmark
 * gets the folder path as its folder name ("Work / Docs").
 */
export function parseBookmarksHtml(html: string): ParsedBookmark[] {
  const result: ParsedBookmark[] = [];
  // One entry per open <DL>: the folder's name, or null for the root list.
  const lists: (string | null)[] = [];
  // The name waiting for the <DL> that opens its folder.
  let pending: string | null = null;
  const tokens =
    /<H3\b([^>]*)>([\s\S]*?)<\/H3>|<A\b([^>]*)>([\s\S]*?)<\/A>|<DL\b[^>]*>|<\/DL>/gi;
  for (const match of html.matchAll(tokens)) {
    const whole = match[0].toUpperCase();
    if (whole.startsWith('<H3')) {
      pending = decode(match[2].replace(/<[^>]*>/g, '')).trim() || 'Folder';
    } else if (whole.startsWith('<A')) {
      const url = attribute(match[3], 'HREF').trim();
      if (!/^https?:\/\//i.test(url)) continue;
      const date = Number(attribute(match[3], 'ADD_DATE'));
      result.push({
        folder: lists.filter(Boolean).join(' / ') || null,
        url,
        title: decode(match[4].replace(/<[^>]*>/g, '')).trim() || url,
        time: Number.isFinite(date) && date > 0 ? date * 1000 : 0,
      });
    } else if (whole.startsWith('<DL')) {
      lists.push(pending);
      pending = null;
    } else {
      lists.pop();
    }
  }
  return result;
}

/** Writes bookmarks in the same format (one level of folders). */
export function writeBookmarksHtml(
  folders: { id: string; title: string }[],
  bookmarks: { url: string; title: string; time: number; folderId?: string }[],
) {
  const link = (b: { url: string; title: string; time: number }) =>
    `        <DT><A HREF="${escapeHtml(b.url)}" ADD_DATE="${Math.round(b.time / 1000)}">${escapeHtml(b.title)}</A>`;
  const lines = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<!-- This is an automatically generated file. It will be read and overwritten. DO NOT EDIT! -->',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
  ];
  for (const folder of folders) {
    lines.push(`    <DT><H3>${escapeHtml(folder.title)}</H3>`, '    <DL><p>');
    for (const b of bookmarks)
      if (b.folderId === folder.id) lines.push(link(b));
    lines.push('    </DL><p>');
  }
  const known = new Set(folders.map((f) => f.id));
  for (const b of bookmarks) {
    if (!b.folderId || !known.has(b.folderId)) lines.push(link(b).slice(4));
  }
  lines.push('</DL><p>', '');
  return lines.join('\n');
}
