// Walk and shuttle times between venues.
// A festival's travel tab can hold one grid ("From / To (minutes)") or two
// labelled grids, one under the other: "Walk: From / To (minutes)" and
// "Shuttle: From / To (minutes)". With both, Usher plans with the quicker of
// the two (f.travel) and tells people which way that is.

import type { Festival, TravelMatrix } from './types';

export type TravelMode = 'walk' | 'shuttle';
export interface TravelGrid { mode: TravelMode | null; table: string[][] }

/** Walk or shuttle, from a label such as "Shuttle: From / To" or a file name. Null when it names neither, or both. */
export function modeOf(label: string): TravelMode | null {
  const s = /shuttle|\bbus\b|\bvan\b|drive|driving|ride/i.test(label);
  const w = /walk|on foot/i.test(label);
  return s === w ? null : s ? 'shuttle' : 'walk';
}

const isHeader = (cell: string) => /from\s*[/\\|,-]?\s*.*\bto\b/i.test(cell);
const blank = (r: string[]) => !r.some(c => (c ?? '').trim());

/**
 * Split a travel tab into its grids. A grid starts at a row whose first cell
 * reads like "From / To"; a row with only a label (e.g. "SHUTTLE TIMES") just
 * above it names the grid too. The first row always starts a grid.
 */
export function splitTravelGrids(t: string[][]): TravelGrid[] {
  const grids: TravelGrid[] = [];
  let label = '';
  t.forEach((r, i) => {
    const first = (r[0] ?? '').trim();
    if (blank(r)) { label = ''; return; }
    const onlyLabel = first && r.slice(1).every(c => !(c ?? '').trim());
    if (onlyLabel && i < t.length - 1 && isHeader((t[i + 1][0] ?? '').trim())) { label = first; return; }
    if (!grids.length || isHeader(first)) {
      grids.push({ mode: modeOf(first) ?? modeOf(label), table: [r] });
      label = '';
      return;
    }
    if (grids.length) grids[grids.length - 1].table.push(r);
  });
  return grids;
}

/** A grid's rows as a matrix. Cells that aren't numbers come out as NaN. */
export function gridToMatrix(table: string[][]): TravelMatrix {
  const out: TravelMatrix = {};
  const cols = (table[0] ?? []).slice(1).map(c => (c ?? '').trim());
  for (const r of table.slice(1)) {
    const from = (r[0] ?? '').trim();
    if (!from) continue;
    out[from] = {};
    cols.forEach((to, j) => { if (to) out[from][to] = Number((r[j + 1] ?? '').toString().trim() || NaN); });
  }
  return out;
}

/** The quicker of walking and the shuttle, pair by pair. */
export function quickest(walk: TravelMatrix, shuttle: TravelMatrix): TravelMatrix {
  const out: TravelMatrix = {};
  for (const a of new Set([...Object.keys(walk), ...Object.keys(shuttle)])) {
    out[a] = {};
    for (const b of new Set([...Object.keys(walk[a] ?? {}), ...Object.keys(shuttle[a] ?? {})])) {
      const vals = [walk[a]?.[b], shuttle[a]?.[b]].filter((x): x is number => x !== undefined && !Number.isNaN(x));
      out[a][b] = vals.length ? Math.min(...vals) : NaN;
    }
  }
  return out;
}

export interface Trip { min: number; walk?: number; shuttle?: number; by: TravelMode | null }

/** How to get from venue a to venue b, and how long it takes. */
export function trip(f: Pick<Festival, 'travel' | 'walk' | 'shuttle'>, a: string, b: string, fallback = 20): Trip {
  if (a === b) return { min: 0, by: null };
  const walk = f.walk?.[a]?.[b];
  const shuttle = f.shuttle?.[a]?.[b];
  const min = f.travel?.[a]?.[b] ?? fallback;
  const w = walk !== undefined && !Number.isNaN(walk) ? walk : undefined;
  const s = shuttle !== undefined && !Number.isNaN(shuttle) ? shuttle : undefined;
  const by: TravelMode | null = w !== undefined && (s === undefined || w <= s) ? 'walk' : s !== undefined ? 'shuttle' : null;
  return { min, walk: w, shuttle: s, by };
}

/** "6 min walk", "12 min by shuttle", or "15 min" when the festival has one grid. */
export function tripShort(f: Pick<Festival, 'travel' | 'walk' | 'shuttle'>, a: string, b: string, fallback = 20): string {
  const t = trip(f, a, b, fallback);
  return t.by === 'walk' ? `${t.min} min walk` : t.by === 'shuttle' ? `${t.min} min by shuttle` : `${t.min} min`;
}

/** Both ways, for a venue card: "6 min walk · 11 min by shuttle". */
export function tripBoth(f: Pick<Festival, 'travel' | 'walk' | 'shuttle'>, a: string, b: string, fallback = 20): string {
  const t = trip(f, a, b, fallback);
  if (t.walk !== undefined && t.shuttle !== undefined) return `${t.walk} min walk · ${t.shuttle} min by shuttle`;
  return tripShort(f, a, b, fallback);
}
