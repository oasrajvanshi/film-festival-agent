import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { buildTables, dayFrom, guessKind, matchColumns, normPass, type Upload } from '../src/onboard/mapping';
import { parseCsv, tablesToFestival } from '../src/data/sheet';
import { buildSundance } from '../src/data/sundance';
import { DATES, FESTIVAL_NAME } from '../src/data/sundance2027';

const files = readdirSync('public/samples').filter(n => n.endsWith('.csv'));
const uploads: Upload[] = files.map(name => {
  const table = parseCsv(readFileSync(`public/samples/${name}`, 'utf8'));
  const { kind } = guessKind(name, table[0]);
  return { name, table, kind, columns: matchColumns(kind, table[0]) };
});

describe('onboarding from a festival’s own exports', () => {
  it('recognises what each file is', () => {
    const kinds = Object.fromEntries(uploads.map(u => [u.name, u.kind]));
    expect(kinds).toEqual({
      'faq-and-policies.csv': 'docs', 'film-catalog.csv': 'films', 'my-schedule-saves.csv': 'saved', 'program.csv': 'schedule',
      'registrations.csv': 'people', 'theatres.csv': 'venues', 'ticket-orders.csv': 'tickets', 'volunteer-rota.csv': 'shifts', 'travel-times.csv': 'travel',
    });
  });
  it('matches the columns', () => {
    const prog = uploads.find(u => u.name === 'program.csv')!;
    const m = Object.fromEntries(prog.columns.map(c => [c.field, c.header]));
    expect(m).toMatchObject({ title: 'Event', date: 'Date', start: 'Showtime', end: 'Ends', venue: 'Theatre', type: 'Category', guests: 'In-Person Guests', id: 'Session Code' });
  });
  it('rebuilds the same festival', () => {
    const r = buildTables({ name: FESTIVAL_NAME, startDate: DATES[1], days: Object.keys(DATES).length }, uploads);
    expect(r.unresolved).toEqual([]);
    const res = tablesToFestival(r.tables);
    expect(res.errors).toEqual([]);
    const a = res.festival!, b = buildSundance();
    expect([a.events.length, a.films.length, a.venues.length, a.people.length, a.tickets.length, a.bookings.length, a.shifts.length])
      .toEqual([b.events.length, b.films.length, b.venues.length, b.people.length, b.tickets.length, b.bookings.length, b.shifts.length]);
    expect(a.passes.map(p => p.type).sort()).toEqual(b.passes.map(p => p.type).sort());
    expect(a.events.filter(e => e.guestIds.length).length).toBe(b.events.filter(e => e.guestIds.length).length);
  });
  it('reads dates and pass names', () => {
    expect(dayFrom('Fri, Apr 16', ['2027-04-15', '2027-04-16', '2027-04-17'])).toBe(2);
    expect(dayFrom('4/17/2027', ['2027-04-15', '2027-04-16', '2027-04-17'])).toBe(3);
    expect(dayFrom('Day 1', ['2027-04-15'])).toBe(1);
    expect(normPass('3-Day Festival Pass')).toBe('three_day');
    expect(normPass('Press badge')).toBe('press');
  });
});

describe('badge and job names from other festivals', () => {
  it('reads speaker and jury badges as guests', async () => {
    const { normPass: np } = await import('../src/onboard/mapping');
    expect(np('Speaker')).toBe('panelist');
    expect(np('Moderator')).toBe('panelist');
    expect(np('Jury')).toBe('featured_filmmaker');
  });
  it('treats directors, operations and programmers as organizers whatever the casing', async () => {
    const { isOrganizerJob } = await import('../src/access/profiles');
    expect(['Operations', 'Festival Director', 'Lead Programmer', 'operations'].every(j => isOrganizerJob(j))).toBe(true);
    expect(['Box Office', 'Guest Relations', ''].some(j => isOrganizerJob(j))).toBe(false);
  });
});

describe('Check step stays short', () => {
  it('groups row-by-row notes', async () => {
    const { summarizeNotes } = await import('../src/onboard/mapping');
    const out = summarizeNotes([
      'People row 24: pass "Speaker" not recognised', 'People row 25: pass "Speaker" not recognised',
      '"A": no end time, so it ends at 12:00 (from its length).', '"B": no end time, so it ends at 13:00 (from its length).',
      'No travel times between venues, so 15 minutes is assumed between any two.',
    ]);
    expect(out).toEqual([
      '2 events have no end time, so Usher worked them out from the running time.',
      'People: pass "Speaker" not recognised (2 rows)',
      'No travel times between venues, so 15 minutes is assumed between any two.',
    ]);
  });
});

describe('walk and shuttle times', () => {
  const venues = [['Venue', 'Capacity', 'Address'], ['Hall A', '300', '1 Main St'], ['Hall B', '200', '9 Hill Rd']];
  const stacked = [
    ['Walk: From / To (minutes)', 'Hall A', 'Hall B'], ['Hall A', '0', '25'], ['Hall B', '30', '0'],
    ['', '', ''],
    ['Shuttle: From / To (minutes)', 'Hall A', 'Hall B'], ['Hall A', '0', '12'], ['Hall B', '12', '0'],
  ];
  const up = (name: string, table: string[][]): Upload => { const { kind } = guessKind(name, table[0]); return { name, table, kind, columns: matchColumns(kind, table[0]) }; };
  const build = (...extra: Upload[]) => {
    const r = buildTables({ name: 'Test Fest', startDate: '2027-01-21', days: 2 }, [up('venues.csv', venues), ...extra]);
    const res = tablesToFestival(r.tables);
    expect(res.errors).toEqual([]);
    return res.festival!;
  };
  it('reads both grids from one tab and plans with the quicker one', async () => {
    const { tripShort, tripBoth } = await import('../src/core/travel');
    const f = build(up('Shuttle and walk times.csv', stacked));
    const [a, b] = f.venues.map(v => v.id);
    expect(f.walk![a][b]).toBe(25);
    expect(f.walk![b][a]).toBe(30);
    expect(f.shuttle![a][b]).toBe(12);
    expect(f.travel[a][b]).toBe(12);
    expect(tripShort(f, a, b)).toBe('12 min by shuttle');
    expect(tripBoth(f, a, b)).toBe('25 min walk · 12 min by shuttle');
  });
  it('reads a walk file and a shuttle file', () => {
    const f = build(up('walk-times.csv', stacked.slice(0, 3).map((r, i) => i ? r : ['From / To', 'Hall A', 'Hall B'])),
      up('shuttle-times.csv', stacked.slice(4).map((r, i) => i ? r : ['From / To', 'Hall A', 'Hall B'])));
    const [a, b] = f.venues.map(v => v.id);
    expect([f.walk![a][b], f.shuttle![a][b], f.travel[a][b]]).toEqual([25, 12, 12]);
  });
  it('keeps one unlabelled grid as plain travel times', () => {
    const f = build(up('travel-times.csv', [['From / To', 'Hall A', 'Hall B'], ['Hall A', '0', '9'], ['Hall B', '9', '0']]));
    const [a, b] = f.venues.map(v => v.id);
    expect(f.travel[a][b]).toBe(9);
    expect(f.walk).toBeUndefined();
  });
});
