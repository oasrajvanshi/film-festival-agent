// Works out the festival's name and city from the files an organizer brings,
// so step 1 can fill them in. Pure: file names, a workbook or sheet title,
// venue addresses and cells. When this finds nothing, onboarding may ask the
// model with `identityDigest` (see app/onboarding).

export interface NamedTable { name: string; table: string[][] }
export interface Identity { name?: string; city?: string }

/** Words that describe the file, not the festival. */
const FILLER = /\b(usher|data|export(ed)?|download(ed)?|sheet|sheets|workbook|spreadsheet|copy( of)?|final|v\d+|draft|files?|master|tracker|csv|xlsx)\b/gi;
const ADDRESS_HEAD = /address|street|location address|venue address/i;
const US_STATE = /^(A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])$/;

const tidy = (s: string) => s.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
/** "harbor-lights" → "Harbor Lights"; leaves "Sundance 2027" alone. */
const titleCase = (s: string) => /[A-Z]/.test(s) ? s : s.replace(/\b[a-z]/g, c => c.toUpperCase());

/** The part of a file name before " - " (workbook tabs and Google downloads are "<book> - <tab>.csv"). */
function bookPart(fileName: string): string | null {
  const base = fileName.replace(/\.(csv|txt|xlsx)$/i, '');
  const i = base.indexOf(' - ');
  return i > 0 ? base.slice(0, i) : null;
}

/** Turns a workbook or file title into a festival name, or null if it says nothing. */
export function nameFromTitle(title: string): string | null {
  const t = tidy(title.replace(/\.(csv|txt|xlsx)$/i, '').replace(/[-–—]+/g, ' ').replace(FILLER, ' ').replace(/[()[\]]/g, ' '));
  if (!/[a-z]/i.test(t) || t.length < 3) return null;
  return titleCase(t);
}

/** A title shared by the uploaded files (a workbook name or a Google Sheet's title), if any. */
function sharedTitle(files: NamedTable[], hint?: string): string | null {
  if (hint) return hint;
  const books = files.map(f => bookPart(f.name)).filter((b): b is string => !!b);
  if (!books.length) return null;
  const counts = new Map<string, number>();
  for (const b of books) counts.set(b, (counts.get(b) ?? 0) + 1);
  const [best, n] = [...counts].sort((a, b) => b[1] - a[1])[0];
  return n >= Math.min(2, files.length) ? best : null;
}

/** "1595 Pleasant St, Boulder, CO 80302" → "Boulder". */
function cityFromAddress(a: string): string | null {
  const parts = a.split(',').map(p => p.trim()).filter(Boolean);
  for (let i = parts.length - 1; i >= 1; i--) {
    const st = parts[i].replace(/\s*\d{5}(-\d{4})?$/, '').trim();
    if (US_STATE.test(st) || /^\d{5}/.test(parts[i])) {
      const c = parts[i - 1];
      if (/^[A-Za-z .'-]{2,40}$/.test(c) && !/\d/.test(c)) return c;
    }
  }
  // "…, Chicago IL 60601"
  const m = a.match(/,\s*([A-Za-z .'-]{2,40}?)\s+([A-Z]{2})\s+\d{5}\b/);
  if (m && US_STATE.test(m[2])) return m[1].trim();
  return null;
}

/** The most common city in any address column. */
function cityFromTables(files: NamedTable[]): string | null {
  const counts = new Map<string, number>();
  for (const f of files) {
    const head = f.table[0] ?? [];
    head.forEach((h, i) => {
      if (!ADDRESS_HEAD.test(h)) return;
      for (const row of f.table.slice(1)) {
        const c = cityFromAddress(row[i] ?? '');
        if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
      }
    });
  }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : null;
}

/** A "<Something> Film Festival" written in the cells, if one shows up more than once. */
function nameFromCells(files: NamedTable[]): string | null {
  const counts = new Map<string, number>();
  const re = /\b((?:[A-Z][\w'&.]*\s+){1,4}(?:International\s+)?Film\s+Festival(?:\s+20\d\d)?)\b/g;
  for (const f of files) for (const row of f.table.slice(0, 400)) for (const cell of row) {
    for (const m of cell.matchAll(re)) {
      const n = m[1].replace(/^(The|At|For|Of|And)\s+/, '').trim();
      counts.set(n, (counts.get(n) ?? 0) + 1);
    }
  }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] >= 2 ? best[0] : null;
}

/** Name and city read from the files. Either may be missing. */
export function guessIdentity(files: NamedTable[], hint?: string): Identity {
  const city = cityFromTables(files) ?? undefined;
  const title = sharedTitle(files, hint);
  let name = (title && nameFromTitle(title)) || nameFromCells(files) || undefined;
  // "Sundance 2027 Boulder" with city Boulder → "Sundance 2027".
  if (name && city) {
    const stripped = tidy(name.replace(new RegExp(`\\b${city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'), ''));
    if (stripped.length >= 3 && /[a-z]/i.test(stripped)) name = stripped;
  }
  return { name, city };
}

/** A short text sample of the files for the model: names, headers and a few rows each. */
export function identityDigest(files: NamedTable[], hint?: string, maxChars = 6000): string {
  const out: string[] = [];
  if (hint) out.push(`Workbook title: ${hint}`);
  for (const f of files) {
    out.push(`## ${f.name}`);
    const head = f.table[0] ?? [];
    out.push(head.join(' | '));
    // A few different values from each column (addresses, hotels and strands give the city away).
    head.forEach((h, i) => {
      const vals = [...new Set(f.table.slice(1).map(r => (r[i] ?? '').trim()).filter(Boolean))].slice(0, 6);
      if (vals.length) out.push(`${h}: ${vals.map(v => v.slice(0, 50)).join('; ')}`);
    });
  }
  return out.join('\n').slice(0, maxChars);
}
