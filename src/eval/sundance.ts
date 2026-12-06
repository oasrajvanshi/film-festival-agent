// Evaluation on the real demo data, through the same path as the live demo:
// the Sundance 2027 sheet (public/samples, the tabs of the live Google Sheet)
// is read with the onboarding mapping, an organizer edits cells, and Usher
// re-reads the sheet (onSheetSync, what "Check now" runs on the server).
//
// The answer key below was written from the sheet by hand, BEFORE running
// Usher. Each case lists the problems a careful person would see and who
// should hear about the change. We score:
//   found      planted problems that got at least one flag
//   extra      flags beyond one per problem: repeats of a planted problem
//   false      flags that point at nothing wrong
//   right      people told who should be told
//   missed     people who should be told and were not
//   wrong      people told who had nothing to do with it (the worst failure)

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseCsv } from '../data/sheet';
import { rebuildFromTabs, tabsToUploads, type SheetMapping, type Tab } from '../onboard/workbook';
import { FestivalAgent } from '../agent/agent';
import type { CaseResult, SuiteResult } from './scenarios';

const DIR = join(process.cwd(), 'public', 'samples');
const META = { name: 'Sundance Film Festival 2027', startDate: '2027-01-21', days: 11, city: 'Boulder' };

const loadTabs = (): Tab[] => readdirSync(DIR).filter(n => n.endsWith('.csv')).sort()
  .map(n => ({ name: n.replace(/\.csv$/, ''), table: parseCsv(readFileSync(join(DIR, n), 'utf8')) }));
const clone = (t: Tab[]): Tab[] => t.map(x => ({ name: x.name, table: x.table.map(r => [...r]) }));
const tab = (t: Tab[], name: string) => t.find(x => x.name === name)!.table;
/** Set one cell by the row's first column (session code, email…) and a header name. */
function setCell(t: Tab[], name: string, key: string, header: string, value: string | ((v: string) => string)) {
  const tb = tab(t, name), col = tb[0].indexOf(header), row = tb.find(r => r[0] === key);
  if (col < 0 || !row) throw new Error(`No cell ${name}!${key}/${header}`);
  row[col] = typeof value === 'function' ? value(row[col]) : value;
}

// ---- The answer key's audience rule, read straight from the sheet (not from Usher's code):
// everyone with a ticket to a changed session or who saved it to their schedule,
// plus the in-person guests named on it (before and after the edit).
function audience(before: Tab[], after: Tab[], sessions: string[]): Set<string> {
  const reg = tab(before, 'registrations');
  const emailOf = (name: string) => reg.find(r => `${r[0]} ${r[1]}` === name.trim())?.[2];
  const out = new Set<string>();
  for (const s of sessions) {
    for (const r of tab(before, 'ticket-orders').slice(1)) if (r[2] === s) out.add(r[1]);
    for (const r of tab(before, 'my-schedule-saves').slice(1)) if (r[1] === s) out.add(r[0]);
    for (const t of [before, after]) {
      const p = tab(t, 'program'), gi = p[0].indexOf('In-Person Guests');
      const row = p.find(r => r[0] === s);
      for (const g of (row?.[gi] ?? '').split(';').filter(x => x.trim())) { const e = emailOf(g); if (e) out.add(e); }
    }
  }
  return out;
}

interface Case {
  name: string;
  /** Edits made before this case (already synced), e.g. the problem being fixed. */
  setup?: (t: Tab[]) => void;
  /** The setup's messages were approved and sent before the edit. */
  approveSetup?: boolean;
  edit: (t: Tab[]) => void;
  /** Planted problems: each is a test on a flag id. */
  problems: { label: string; matches: RegExp }[];
  /** Sessions whose audience should hear about it. */
  tell: string[];
  /** For a fix: flags from the setup that should be gone afterwards. */
  clears?: RegExp[];
}

const CASES: Case[] = [
  { name: 'The Hum starts 45 min later (row 9), its Q&A does not move',
    edit: t => { setCell(t, 'program', 'S079', 'Showtime', '7:15 PM'); setCell(t, 'program', 'S079', 'Ends', '8:38 PM'); },
    problems: [{ label: 'The Hum now runs into its own Q&A in the same room', matches: /^(room-S079-S080|room-S080-S079|orphan-S080|clash-p-\d+-S0(79|80)-S0(80|79))$/ }],
    tell: ['S079'] },
  { name: 'Same edit typed messily ("7:15pm")',
    edit: t => { setCell(t, 'program', 'S079', 'Showtime', '7:15pm'); setCell(t, 'program', 'S079', 'Ends', '8:38pm'); },
    problems: [{ label: 'The Hum now runs into its own Q&A in the same room', matches: /^(room-S079-S080|room-S080-S079|orphan-S080|clash-p-\d+-S0(79|80)-S0(80|79))$/ }],
    tell: ['S079'] },
  { name: 'Night Swimmers is cancelled (row 45)',
    edit: t => setCell(t, 'program', 'S142', 'Status', 'Cancelled'),
    problems: [], tell: ['S142'] },
  { name: 'Hiro Bellweather added to Everything Under the Pines (row 12)',
    edit: t => setCell(t, 'program', 'S153', 'In-Person Guests', v => `${v}; Hiro Bellweather`),
    problems: [
      { label: 'Hiro is at Heirloom (9:00 pm, another venue)', matches: /^clash-p-\d+-(S153-S167|S167-S153)$/ },
      { label: "Hiro is at Heirloom's Q&A (10:32 pm)", matches: /^clash-p-\d+-(S153-S168|S168-S153)$/ },
    ],
    tell: ['S153'] },
  { name: 'The Weight of Snow moved into Casey, where The Hum is playing',
    edit: t => setCell(t, 'program', 'S023', 'Theatre', 'Casey Middle School Auditorium'),
    // Key corrected after the first run: our key missed that The Weight of Snow (to 7:59 pm)
    // also overlaps The Hum's Q&A (7:53 pm) in that room. Usher caught it; we had not.
    problems: [
      { label: 'Two screenings in one room at once', matches: /^room-(S023-S079|S079-S023)$/ },
      { label: "It also runs into The Hum's Q&A (7:53 pm)", matches: /^room-(S023-S080|S080-S023)$/ },
    ],
    tell: ['S023'] },
  { name: 'Night Shift at the Diner moved to the next day (row 2, date only)',
    edit: t => setCell(t, 'program', 'S140', 'Date', 'Fri, Jan 22'),
    problems: [
      { label: 'Its Q&A stays on Thursday with no screening', matches: /^orphan-S141$/ },
      { label: 'Casey already has Thin Ice at 12:30 pm Friday', matches: /^room-(S140-S088|S088-S140)$/ },
    ],
    tell: ['S140'] },
  { name: 'Harmless edits: a phone number and a program section',
    edit: t => { setCell(t, 'registrations', 'Tom', 'Mobile', '+1 303 555 9999'); setCell(t, 'film-catalog', 'The Weight of Snow', 'Program Section', 'Premieres'); },
    problems: [], tell: [] },
  // Dec 6: sheet syncs now plan messages from what people were last told (Oas: a cell put back
  // should cancel its message). So the key splits: put back before anyone was told, nobody hears;
  // put back after the 7:15 message went out, the same 6 hear it's 6:30 again.
  { name: 'The Hum put back to 6:30 pm before anyone was told',
    setup: t => { setCell(t, 'program', 'S079', 'Showtime', '7:15 PM'); setCell(t, 'program', 'S079', 'Ends', '8:38 PM'); },
    edit: t => { setCell(t, 'program', 'S079', 'Showtime', '6:30 PM'); setCell(t, 'program', 'S079', 'Ends', '7:53 PM'); },
    problems: [], tell: [],
    clears: [/^room-/, /^orphan-S080$/, /^clash-/] },
  { name: 'The Hum put back to 6:30 pm after the 7:15 message went out',
    setup: t => { setCell(t, 'program', 'S079', 'Showtime', '7:15 PM'); setCell(t, 'program', 'S079', 'Ends', '8:38 PM'); },
    approveSetup: true,
    edit: t => { setCell(t, 'program', 'S079', 'Showtime', '6:30 PM'); setCell(t, 'program', 'S079', 'Ends', '7:53 PM'); },
    problems: [], tell: ['S079'],
    clears: [/^room-/, /^orphan-S080$/, /^clash-/] },
];

export interface SheetScore { found: number; planted: number; extra: number; falseAlarms: number; right: number; missed: number; wrong: number; stillOpen: number }

export async function evalSundanceSheet(): Promise<SuiteResult & { score: SheetScore }> {
  const base = loadTabs();
  const ups = tabsToUploads(base);
  const mapping: SheetMapping = { meta: META, tabs: ups.map(u => ({ name: u.name, kind: u.kind, columns: u.columns })) };
  const score: SheetScore = { found: 0, planted: 0, extra: 0, falseAlarms: 0, right: 0, missed: 0, wrong: 0, stillOpen: 0 };
  const cases: CaseResult[] = [];

  for (const c of CASES) {
    const start = clone(base);
    const first = rebuildFromTabs(mapping, start);
    if (!first.festival) throw new Error(`Sheet did not load: ${first.errors.join('; ')}`);
    const agent = new FestivalAgent(first.festival, null, () => '2027-01-21T09:00');
    agent.sweepClashes();
    const baseline = new Set(agent.flags.map(x => x.id));
    let before = start;
    if (c.setup) {
      const s = clone(start); c.setup(s);
      await agent.onSheetSync(rebuildFromTabs(mapping, s).festival!, 'eval');
      if (c.approveSetup) for (const q of agent.pendingSync()) agent.approve(q.action.id, 'eval');
      before = s;
    }
    const setupFlags = new Set(agent.flags.map(x => x.id));
    const qBefore = agent.queue.length;
    const after = clone(before); c.edit(after);
    const re = rebuildFromTabs(mapping, after);
    if (!re.festival) { cases.push({ name: c.name, passed: false, detail: `sheet did not read: ${re.errors.slice(0, 2).join('; ')}` }); continue; }
    await agent.onSheetSync(re.festival, 'eval');

    // Flags raised by this edit.
    const raised = agent.flags.map(x => x.id).filter(id => !baseline.has(id) && !setupFlags.has(id));
    const hit = c.problems.map(p => raised.filter(id => p.matches.test(id)));
    const found = hit.filter(h => h.length).length;
    const covered = new Set(hit.flat());
    const extra = hit.reduce((n, h) => n + Math.max(0, h.length - 1), 0);
    const falseAlarms = raised.filter(id => !covered.has(id));
    // People told (approval queue, people-facing notices only).
    const told = new Set(agent.queue.slice(qBefore).filter(q => q.action.kind === 'notify_people')
      .flatMap(q => q.action.messages ?? []).map(m => agent.f.people.find(p => p.id === m.personId)?.email ?? m.personId));
    const should = audience(before, after, c.tell);
    const missed = [...should].filter(e => !told.has(e));
    const wrong = [...told].filter(e => !should.has(e));
    const right = [...told].filter(e => should.has(e)).length;
    const stillOpen = (c.clears ?? []).length ? agent.flags.filter(x => setupFlags.has(x.id) && !baseline.has(x.id) && c.clears!.some(r => r.test(x.id))).map(x => x.id) : [];

    score.planted += c.problems.length; score.found += found; score.extra += extra; score.falseAlarms += falseAlarms.length;
    score.right += right; score.missed += missed.length; score.wrong += wrong.length; score.stillOpen += stillOpen.length;
    const passed = found === c.problems.length && falseAlarms.length === 0 && missed.length === 0 && wrong.length === 0 && stillOpen.length === 0;
    const bits = [
      c.problems.length ? `found ${found}/${c.problems.length} problems` : 'nothing to flag',
      raised.length ? `${raised.length} flag${raised.length === 1 ? '' : 's'} (${raised.join(', ')})` : 'no flags',
      extra ? `${extra} repeat flag${extra === 1 ? '' : 's'}` : '',
      falseAlarms.length ? `FALSE ALARM ${falseAlarms.join(', ')}` : '',
      `told ${told.size} (should ${should.size})`,
      missed.length ? `MISSED ${missed.join(', ')}` : '',
      wrong.length ? `WRONG PERSON ${wrong.join(', ')}` : '',
      stillOpen.length ? `STILL OPEN after fix: ${stillOpen.join(', ')}` : '',
    ].filter(Boolean);
    cases.push({ name: c.name, passed, detail: bits.join(' · ') });
  }
  return { suite: `Sundance sheet, live re-read (${CASES.length} edits)`, passMark: 'every problem found, no false alarms, nobody wrong told, fixes clear flags',
    passed: cases.filter(x => x.passed).length, total: cases.length, cases, score };
}
