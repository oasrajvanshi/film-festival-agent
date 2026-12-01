'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { readSetup, useAgent, writeSetup } from '../ui/useAgent';
import { writeWho } from '../ui/profiles';
import { HeroPhoto } from '../ui/photos';
import { OverviewCalendar } from '../ui/overviewcal';
import { Icon } from '../ui/icons';
import '../mobile.css';
import { FestivalAgent } from '../../src/agent/agent';
import { GATE_POLICY, type ActionKind } from '../../src/agent/approvals';
import type { Festival } from '../../src/core/types';
import { parseCsv, tablesToFestival } from '../../src/data/sheet';
import { buildTables, guessKind, KIND_ORDER, KINDS, matchColumns, scheduleDateRange, summarizeNotes, type Kind, type Upload } from '../../src/onboard/mapping';
import { clock } from '../../src/core/time';
import { tabsToUploads } from '../../src/onboard/workbook';
import { DEFAULT_SHEET } from '../ui/useAgent';
import { guessIdentity, identityDigest, type Identity } from '../../src/onboard/identity';
import type { GuestClash, VenueClash } from '../../src/agent/conflicts';

const STEPS = ['Festival & data', 'Check', 'Team'] as const;
const SAMPLES = ['program.csv', 'theatres.csv', 'walking-times.csv', 'film-catalog.csv', 'registrations.csv', 'ticket-orders.csv', 'my-schedule-saves.csv', 'volunteer-rota.csv', 'faq-and-policies.csv'];
const GATE_LABELS: Partial<Record<ActionKind, string>> = {
  notify_people: 'Messages to attendees and guests', update_website: 'Website listing changes', public_announcement: 'Festival-wide announcements',
  roster_change: 'Volunteer roster changes', vendor_contingency: 'Messages to vendors and partners', send_vote_form: 'Audience voting forms',
  update_brief: 'Volunteer briefs', notify_staff: 'Heads-ups to staff', flag: 'Warnings on the dashboard',
};
const CHANNELS = [
  { id: 'push', label: 'App notifications', icon: 'bolt' }, { id: 'email', label: 'Email', icon: 'send' }, { id: 'sms', label: 'Text messages', icon: 'chat' },
  { id: 'weather', label: 'Weather watch', icon: 'alert' }, { id: 'flights', label: 'Guest flight watch', icon: 'clock' },
];

type Meta = { name: string; startDate: string; days: number; city: string };
const MAX_DAYS = 31;
const DAY_MS = 864e5;
/** Last festival day as YYYY-MM-DD. */
const endDate = (m: Meta) => /^\d{4}-\d{2}-\d{2}$/.test(m.startDate) ? new Date(Date.parse(`${m.startDate}T12:00:00Z`) + (m.days - 1) * DAY_MS).toISOString().slice(0, 10) : '';
/** Days from first to last, inclusive (1 to 31). */
const daysBetween = (a: string, b: string) => { const n = Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY_MS) + 1; return Number.isFinite(n) ? Math.min(MAX_DAYS, Math.max(1, n)) : 1; };

export default function Onboarding() {
  const s = useAgent();
  const [step, setStep] = useState(0);
  const [showAll, setShowAll] = useState(false);
  /** A file needs a person only if its type has a required column Usher couldn't find, or a column it isn't sure of. */
  const needsLook = (u: Upload) => {
    if (u.kind === 'travel') return false;
    // Usher confirms its own matches; only a must-have column it couldn't place, or placed on a weak guess, needs a look.
    return KINDS[u.kind].fields.some(f => {
      if (!f.required) return false;
      const c = u.columns.find(x => x.field === f.key);
      if (!c?.header) return !(f.key === 'name' && u.columns.find(x => x.field === 'first')?.header);
      return c.confidence < 0.6;
    });
  };
  const [started, setStarted] = useState(false);
  // A new organizer starts from blank fields; dates are filled in from the schedule once it arrives.
  const [meta, setMeta] = useState<Meta>({ name: '', startDate: '', days: 1, city: '' });
  const [dateNote, setDateNote] = useState('');
  // Name and city read from the files. `auto` remembers what Usher filled in, so it never overwrites what the organizer typed.
  const [identNote, setIdentNote] = useState('');
  const [sheetTitle, setSheetTitle] = useState('');
  const [listOpen, setListOpen] = useState(false);
  const auto = useRef<Identity>({});
  const metaRef = useRef(meta); metaRef.current = meta;
  const [leaving, setLeaving] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  useEffect(() => { setCurrent(readSetup()?.festivalName ?? null); }, []);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [sheetFest, setSheetFest] = useState<Festival | null>(null);
  const [sheetUrl, setSheetUrl] = useState('');
  const [fromSheet, setFromSheet] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [approver, setApprover] = useState('Operations lead');
  const [channels, setChannels] = useState<string[]>(['push', 'email', 'sms', 'weather', 'flights']);
  const [revealed, setRevealed] = useState(0);
  const [openFiles, setOpenFiles] = useState<Record<string, boolean>>({});
  const fileRef = useRef<HTMLInputElement>(null);

  /** CSV and text files as they are; each sheet of an Excel workbook becomes its own file. */
  const readFiles = async (list: File[]) => {
    const out: { name: string; text: string }[] = [];
    for (const f of list) {
      if (/\.xlsx$/i.test(f.name)) {
        try { out.push(...await excelToCsv(f)); } catch { setError(`Couldn't read ${f.name}. Try saving it again from Excel, or download each sheet as CSV.`); }
      } else out.push({ name: f.name, text: await f.text() });
    }
    return out;
  };
  const addFiles = async (files: { name: string; text: string }[]) => {
    const next = files.filter(f => /\.(csv|txt)$/i.test(f.name)).map(f => {
      const table = parseCsv(f.text.replace(/^﻿/, ''));
      const { kind } = guessKind(f.name, table[0] ?? []);
      return { name: f.name, table, kind, columns: matchColumns(kind, table[0] ?? []) };
    });
    if (!next.length) { setError('Please choose CSV or Excel (.xlsx) files. From Google Sheets, use File, then Download, then CSV.'); return; }
    setError(''); setSheetFest(null);
    setUploads(u => [...u.filter(x => !next.some(n => n.name === x.name)), ...next]);
  };
  const useSamples = async () => {
    setBusy('Loading sample files…');
    const files = await Promise.all(SAMPLES.map(async name => ({ name, text: await (await fetch(`/samples/${name}`)).text() })));
    setMeta(m => ({ ...m, name: m.name || 'Sundance Film Festival 2027', city: m.city || 'Boulder, Colorado' }));
    await addFiles(files); setBusy('');
  };
  const useSheet = async () => {
    setBusy('Reading your Google Sheet…'); setError('');
    try {
      const r = await fetch(`/api/festival?sheet=${encodeURIComponent(sheetUrl)}`);
      const b = await r.json();
      if (r.ok && !b.error && b.festival) { setSheetFest(b.festival); setUploads([]); setStep(1); setBusy(''); return; }
      // Not in Usher's own layout: read every tab and match it like uploaded files.
      const t = await fetch(`/api/festival?tabs=1&sheet=${encodeURIComponent(sheetUrl)}`);
      const tb = await t.json() as { tabs?: { name: string; table: string[][] }[]; title?: string | null; error?: string };
      if (!t.ok || tb.error || !tb.tabs?.length) throw new Error(tb.error ?? b.error ?? 'The sheet has no tabs Usher can read.');
      setSheetFest(null); setFromSheet(true);
      setSheetTitle(tb.title ?? '');
      // Stay on this step, like uploaded files: dates, name and city fill in from the sheet, then Continue.
      setUploads(tabsToUploads(tb.tabs));
    } catch (e) { setError((e as Error).message); }
    setBusy('');
  };

  // Festival dates follow the schedule: filled in when blank, corrected when the schedule runs outside them.
  useEffect(() => {
    const r = scheduleDateRange(uploads, meta.startDate.slice(0, 4) || undefined);
    if (!r) return;
    const span = daysBetween(r.first, r.last);
    if (Math.round((Date.parse(`${r.last}T12:00:00Z`) - Date.parse(`${r.first}T12:00:00Z`)) / DAY_MS) + 1 > MAX_DAYS) return;
    const end = endDate(meta);
    if (meta.startDate && r.first >= meta.startDate && r.last <= end) return;
    const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
    setDateNote(meta.startDate
      ? `Your schedule runs ${fmt(r.first)} to ${fmt(r.last)}, so the dates now match it. Change them if that's wrong.`
      : `Dates filled in from your schedule: ${fmt(r.first)} to ${fmt(r.last)}. Change them if that's wrong.`);
    setMeta(m => ({ ...m, startDate: r.first, days: span }));
  }, [uploads]); // eslint-disable-line react-hooks/exhaustive-deps

  // Name and city follow the files the same way: filled in while blank (or still Usher's guess), never over what was typed.
  useEffect(() => {
    let live = true;
    const free = (k: keyof Identity) => !metaRef.current[k] || metaRef.current[k] === auto.current[k];
    const apply = (g: Identity) => {
      const fill: Partial<Meta> = {};
      for (const k of ['name', 'city'] as const) if (g[k] && free(k)) { fill[k] = g[k]; auto.current[k] = g[k]; }
      if (!Object.keys(fill).length) return;
      setMeta(m => ({ ...m, ...fill }));
      const said = [auto.current.name, auto.current.city].filter(Boolean).join(', ');
      setIdentNote(`Filled in from your files: ${said}. Change it if that's wrong.`);
    };
    if (!uploads.length) {
      // Files removed: take back only what Usher filled in.
      const clear: Partial<Meta> = {};
      for (const k of ['name', 'city'] as const) if (auto.current[k] && metaRef.current[k] === auto.current[k]) clear[k] = '';
      if (Object.keys(clear).length) setMeta(m => ({ ...m, ...clear }));
      auto.current = {}; setIdentNote('');
      return;
    }
    const files = uploads.map(u => ({ name: u.name, table: u.table }));
    const g = guessIdentity(files, sheetTitle || undefined);
    apply(g);
    // Still missing one the organizer hasn't typed: ask the model, from a short sample of the files.
    const ask = (['name', 'city'] as const).filter(k => !g[k] && free(k));
    if (!ask.length) return;
    const t = setTimeout(async () => {
      try {
        const r = await fetch('/api/llm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ json: true, messages: [
          { role: 'system', content: 'You read the data files of a film festival and say what the festival is called and which city it takes place in. Answer only from evidence in the files: a festival name written in a title, file name or cell; a city from addresses, hotels, phone area codes or street names. Never make up a festival name from a venue, film, strand or the city. Use null when the files do not show it. Reply as JSON: {"name": string|null, "city": string|null}. City is the city name only, e.g. "Chicago".' },
          { role: 'user', content: identityDigest(files, sheetTitle || undefined) },
        ] }) });
        if (!r.ok || !live) return;
        const { content } = await r.json() as { content?: string };
        const j = JSON.parse(content ?? '{}') as { name?: unknown; city?: unknown };
        const pick = (v: unknown) => typeof v === 'string' && v.trim() && v.trim().length <= 80 && !/^(null|unknown|n\/a)$/i.test(v.trim()) ? v.trim() : undefined;
        if (live) apply({ name: ask.includes('name') ? pick(j.name) : undefined, city: ask.includes('city') ? pick(j.city) : undefined });
      } catch { /* the organizer can type them */ }
    }, 400);
    return () => { live = false; clearTimeout(t); };
  }, [uploads, sheetTitle]); // eslint-disable-line react-hooks/exhaustive-deps

  // Matching: reveal files one by one, like the agent reading them.
  useEffect(() => { setRevealed(uploads.length); }, [uploads.length]);

  const built = useMemo(() => {
    if (step < 1) return null;
    if (sheetFest) return { festival: sheetFest, errors: [] as string[], unresolved: [] as string[], warnings: [] as string[], notes: [] as string[] };
    const b = buildTables(meta, uploads);
    const r = tablesToFestival(b.tables);
    return { festival: r.festival, errors: r.errors, warnings: r.warnings, unresolved: b.unresolved, notes: b.notes };
  }, [step, meta, uploads, sheetFest]);

  const preview = useMemo(() => {
    if (!built?.festival) return null;
    const a = new FestivalAgent(structuredClone(built.festival));
    a.sweepClashes();
    return a;
  }, [built]);

  // One short line per flag on the Check step; the full wording is on the dashboard.
  const shortFlag = (fl: { id: string; title: string; payload?: unknown }) => {
    const f = built?.festival;
    const venue = (id: string) => f?.venues.find(v => v.id === id)?.name ?? id;
    const day = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    if (fl.id.startsWith('clash-')) {
      const k = fl.payload as GuestClash;
      return <><b>{k.guestName}</b> is double-booked {day(k.a.start)} {clock(k.b.start)}: {venue(k.a.venueId)} and {venue(k.b.venueId)}.</>;
    }
    if (fl.id.startsWith('room-')) {
      const k = fl.payload as VenueClash;
      return <><b>{venue(k.venueId)}</b> has two events at once, {day(k.b.start)} {clock(k.b.start)}.</>;
    }
    return <b>{fl.title}</b>;
  };

  // Nothing goes live without events; rows outside the festival dates are called out, not folded away.
  const outside = built ? built.unresolved.filter(x => /not a festival day/.test(x)).length : 0;
  const mustFix = built ? [
    ...(built.festival && built.festival.events.length === 0 ? ['No events came through from your schedule. Go back to step 1 and check that the festival dates match the dates in your schedule.'] : []),
    ...built.errors,
  ] : [];
  const ready = !!built?.festival && mustFix.length === 0;

  const goodToKnow = useMemo(() => (built ? summarizeNotes([...built.unresolved, ...built.warnings, ...built.notes]) : []), [built]);

  const goLive = async () => {
    if (!built?.festival) return;
    setBusy('Going live…'); setError('');
    try {
      await s.goLive(structuredClone(built.festival), sheetFest ? 'Google Sheet' : `${uploads.length} uploaded files`,
        { festivalName: built.festival.name || meta.name, city: meta.city, approver, channels, onboardedAt: new Date().toISOString(),
          ...(sheetFest || fromSheet ? { sheetUrl } : {}),
          ...(fromSheet ? { sheetMapping: { meta, tabs: uploads.map(u => ({ name: u.name, kind: u.kind, columns: u.columns })) } } : {}) });
      // Replace, not push: once the festival is live, Back never returns to onboarding.
      location.replace('/app#today');
    } catch (e) { setError((e as Error).message); setBusy(''); }
  };

  const canNext = [
    !!meta.name && /^\d{4}-\d{2}-\d{2}$/.test(meta.startDate) && (uploads.length > 0 || !!sheetFest),
    ready && (!!sheetFest || uploads.some(u => u.kind === 'schedule')),
    !!approver,
  ][step];
  const next = () => setStep(n => Math.min(STEPS.length - 1, n + 1));
  const back = () => setStep(n => Math.max(0, n - 1));

  if (!started) {
    return (
      <div className="ob ob-hi">
        <HeroPhoto k="hero" />
        <div className="ob-hi-card">
          <div className="ob-hi-name display">Usher</div>
          <p className="ob-hi-line">Usher your festival with ease.</p>
          <button className="primary big ob-hi-go" onClick={() => setStarted(true)}>Set up a festival</button>
          <a className="ob-link ob-hi-try" href="/app" onClick={async e => { e.preventDefault(); if (s.mode === 'loading') return; await s.openSample(); location.replace('/app'); }}>Or try a sample festival</a>
        </div>
      </div>
    );
  }

  return (
    <div className="ob">
      <header className="ob-head">
        <div className="brand-mark"><Icon name="film" size={18} /></div>
        <div className="ob-title display">Usher</div>
        {uploads.length || meta.name || sheetFest
          ? <button className="ob-link" onClick={() => setLeaving(true)}>Exit</button>
          : <a className="ob-link" href="/">Exit</a>}
      </header>
      {leaving && (
        <div className="ob-leave" role="alertdialog" aria-label="Leave setup">
          <span>Leave setup? What you've entered and uploaded here won't be kept.</span>
          <button className="small" onClick={() => setLeaving(false)}>Keep going</button>
          <a className="small ob-leave-go" href="/">Leave</a>
        </div>
      )}
      <nav className="ob-strip" aria-label="Steps">
        {STEPS.map((t, i) => (
          <button key={t} className={`frame ${i === step ? 'on' : ''} ${i < step ? 'done' : ''}`} disabled={i > step} onClick={() => setStep(i)}>
            <span className="n">{i < step ? <Icon name="check" size={14} /> : String(i + 1).padStart(2, '0')}</span>{t}
          </button>
        ))}
      </nav>

      <main className="ob-body">
        {step === 0 && (
          <section className="ob-card">
            <h2 className="display">Tell us about your festival</h2>
            <p className="muted">Start with the files you already have. Usher reads the name, dates and city from them.</p>
            <div className={`drop ${uploads.length ? 'has' : ''}`}
              onDragOver={e => e.preventDefault()}
              onDrop={async e => { e.preventDefault(); await addFiles(await readFiles([...e.dataTransfer.files])); }}
              onClick={() => fileRef.current?.click()}>
              <Icon name="sheet" size={28} />
              <div><strong>Drop CSV or Excel files here</strong> or tap to choose</div>
              <div className="muted">Schedule, venues, films, people, tickets, shifts, FAQ — any or all</div>
              <input ref={fileRef} type="file" accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" multiple hidden
                onChange={async e => { await addFiles(await readFiles([...(e.target.files ?? [])])); e.target.value = ''; }} />
            </div>
            <div className="ob-or"><span>or</span></div>
            <div className="ob-two">
              <button onClick={useSamples} disabled={!!busy}><Icon name="film" size={16} />Use sample festival files</button>
              <div style={{ display: 'grid', gap: 6 }}>
                <div className="row" style={{ flexWrap: 'nowrap' }}>
                  <input placeholder="Paste a Google Sheet link" value={sheetUrl} onChange={e => setSheetUrl(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
                  <button disabled={!sheetUrl || !!busy} onClick={useSheet}>Connect</button>
                </div>
                {!sheetUrl && <button className="ob-link" style={{ justifySelf: 'start', padding: 0 }} onClick={() => setSheetUrl(DEFAULT_SHEET)}>Use the Sundance 2027 database</button>}
              </div>
            </div>
            {busy && <p className="muted">{busy}</p>}
            {error && <p className="chip bad" style={{ whiteSpace: 'normal' }}>{error}</p>}
            {uploads.length > 0 && (
              <div className="files">
                {uploads.length > 3 && !listOpen
                  ? <div className="file">
                      <Icon name="sheet" size={16} /><span className="fname">{uploads.length} files</span><span className="muted">{uploads.reduce((a, u) => a + u.table.length - 1, 0).toLocaleString()} rows</span>
                      <button className="ghost small" onClick={() => setListOpen(true)}>Show</button>
                    </div>
                  : uploads.map(u => (
                  <div className="file" key={u.name}>
                    <Icon name="sheet" size={16} /><span className="fname">{u.name}</span><span className="muted">{u.table.length - 1} rows</span>
                    <button className="ghost small" aria-label={`Remove ${u.name}`} onClick={e => { e.stopPropagation(); setUploads(uploads.filter(x => x.name !== u.name)); }}><Icon name="x" size={14} /></button>
                  </div>
                ))}
              </div>
            )}
            <h3 className="ob-sub">The basics</h3>
            <div className="ob-two">
              <label className="field">Festival name<input value={meta.name} placeholder="e.g. Prairie Light Film Festival" onChange={e => { setIdentNote(''); setMeta({ ...meta, name: e.target.value }); }} /></label>
              <label className="field">City<input value={meta.city} onChange={e => { setIdentNote(''); setMeta({ ...meta, city: e.target.value }); }} placeholder="e.g. Chicago (for weather)" /></label>
            </div>
            {identNote && <p className="muted ob-hint">{identNote}</p>}
            <div className="ob-two">
              <label className="field">First day<input type="date" value={meta.startDate} onChange={e => { setDateNote(''); setMeta({ ...meta, startDate: e.target.value }); }} /></label>
              <label className="field">Last day<input type="date" value={endDate(meta)} min={meta.startDate} disabled={!meta.startDate} onChange={e => { setDateNote(''); setMeta({ ...meta, days: daysBetween(meta.startDate, e.target.value) }); }} /></label>
            </div>
            {dateNote ? <p className="muted ob-hint">{dateNote}</p> : !meta.startDate && <p className="muted ob-hint">Or skip the dates: Usher reads them from your schedule.</p>}
          </section>
        )}

        {step === 1 && built && (
          <section className="ob-card wide">
            <h2 className="display">{ready ? (outside ? 'Almost there' : 'Everything checks out') : 'A few things to fix'}</h2>
            {built.festival && built.festival.events.length > 0 && <>
              <OverviewCalendar f={built.festival} />
              <div className="stats ob-stats">
                {[['Events', built.festival.events.length], ['Films', built.festival.films.length], ['Venues', built.festival.venues.length], ['People', built.festival.people.length]].map(([k, v]) => (
                  <div className="stat" key={k as string}><div className="k">{k}</div><div className="v">{v}</div></div>
                ))}
              </div>
              <p className="muted">Also {built.festival.tickets.length} tickets, {built.festival.bookings.length} saved events, {built.festival.shifts.length} volunteer shifts and {built.festival.docs.reduce((a, d) => a + d.sections.length, 0)} FAQ answers.</p>
            </>}
            {mustFix.length > 0 && <div className="issues bad"><h3>Must fix ({mustFix.length})</h3>{mustFix.slice(0, 12).map((e, i) => <div key={i}>{e}</div>)}<p className="muted">Fix these in your file and upload it again, or go back and change the dates or a column match.</p>
              <button className="small" onClick={() => setStep(0)}>Back to step 1</button></div>}
            {ready && outside > 0 && <div className="issues warn"><h3>Outside your dates</h3><div>{outside} schedule {outside === 1 ? 'row falls' : 'rows fall'} outside your festival dates and {outside === 1 ? 'was' : 'were'} left out.</div>
              <button className="small" style={{ marginTop: 8 }} onClick={() => setStep(0)}>Check the dates</button></div>}
            {preview && preview.flags.length > 0 && (
              <div className="issues warn"><h3>Needs a person ({preview.flags.length})</h3>
                {preview.flags.slice(0, 8).map(fl => <div key={fl.id}>{shortFlag(fl)}</div>)}
                {preview.flags.length > 8 && <div className="muted">and {preview.flags.length - 8} more</div>}
                <p className="muted">They'll wait on the dashboard until someone sorts them out.</p></div>
            )}
            {goodToKnow.length > 0 && (
              <details className="issues"><summary>Good to know ({goodToKnow.length})</summary>
                {goodToKnow.slice(0, 8).map((n, i) => <div key={i}>{n}</div>)}</details>
            )}
            {uploads.length > 0 && (() => {
              const look = uploads.filter(needsLook);
              const fine = uploads.filter(u => !needsLook(u));
              return <>
                <h3 className="ob-sub">Your files</h3>
                {fine.length > 0 && <p className="muted"><span className="chip ok"><Icon name="check" size={12} />Matched</span> {fine.map(u => u.name).join(', ')}</p>}
                {look.length > 0 && <p className="muted">Usher wasn&apos;t sure about {look.length === 1 ? 'one file' : `${look.length} files`}. Pick the right column below.</p>}
                {uploads.filter(u => showAll || needsLook(u)).map(u => {
              const headers = u.table[0] ?? [];
              const fields = KINDS[u.kind].fields;
              const setKind = (k: Kind) => setUploads(uploads.map(x => x.name === u.name ? { ...x, kind: k, columns: matchColumns(k, headers) } : x));
              const setCol = (field: string, header: string) => setUploads(uploads.map(x => x.name === u.name
                ? { ...x, columns: x.columns.map(c => c.field === field ? { ...c, header: header || null, confidence: header ? 1 : 0 } : c) } : x));
              return (
                <div className="match" key={u.name}>
                  <div className="match-head">
                    <Icon name="sheet" size={18} />
                    <div style={{ minWidth: 0, flex: 1 }}><strong>{u.name}</strong><div className="muted">{u.table.length - 1} rows · looks like your <b>{KINDS[u.kind].label.toLowerCase()}</b> ({KINDS[u.kind].describe})</div></div>
                    <select value={u.kind} onChange={e => setKind(e.target.value as Kind)} aria-label="File type">
                      {KIND_ORDER.map(k => <option key={k} value={k}>{KINDS[k].label}</option>)}
                    </select>
                  </div>
                  {u.kind !== 'travel' && (() => {
                    const rows = fields.filter(f => f.required || u.columns.find(c => c.field === f.key)?.header).map(f => {
                      const c = u.columns.find(x => x.field === f.key)!;
                      const st = !c.header ? (f.required && !(f.key === 'name' && u.columns.find(x => x.field === 'first')?.header) ? 'bad' : 'muted') : c.confidence >= 0.9 ? 'ok' : 'warn';
                      return { f, c, st };
                    });
                    const sure = rows.filter(r => r.st === 'ok').length;
                    const open = openFiles[u.name];
                    const shown = open ? rows : rows.filter(r => r.st === 'warn' || r.st === 'bad');
                    return (
                      <>
                        <div className="match-sum">
                          <span className="chip ok"><Icon name="check" size={12} />{sure} sure</span>
                          {rows.length - sure > 0 && <span className="chip warn">{rows.length - sure} to check</span>}
                          <button className="ghost small" onClick={() => setOpenFiles({ ...openFiles, [u.name]: !open })}>{open ? 'Hide columns' : `See all ${rows.length} columns`}</button>
                        </div>
                        {shown.length > 0 && <div className="cols">
                          {shown.map(({ f, c, st }) => (
                            <div className="col" key={f.key}>
                              <span className="from">{c.header ?? '—'}</span>
                              <Icon name="send" size={12} />
                              <span className="to">{f.label}</span>
                              <span className={`chip ${st === 'muted' ? '' : st}`}>{st === 'ok' ? 'sure' : st === 'warn' ? 'check' : st === 'bad' ? 'missing' : 'optional'}</span>
                              {st === 'warn' && <button className="small" onClick={() => setCol(f.key, c.header ?? '')}>Looks right</button>}
                              <select value={c.header ?? ''} onChange={e => setCol(f.key, e.target.value)} aria-label={`Column for ${f.label}`}>
                                <option value="">Not in this file</option>
                                {headers.map(h => <option key={h} value={h}>{h}</option>)}
                              </select>
                            </div>
                          ))}
                        </div>}
                      </>
                    );
                  })()}
                </div>
              );
            })}
                <button className="ghost small" onClick={() => setShowAll(!showAll)}>{showAll ? 'Hide matched files' : 'Review all matching'}</button>
                {!uploads.some(u => u.kind === 'schedule') && <p className="chip bad">None of these files is a schedule. Mark the right file as Schedule.</p>}
              </>;
            })()}
          </section>
        )}

        {step === 2 && (
          <section className="ob-card wide">
            <h2 className="display">Your team and the rules</h2>
            <label className="field">Who approves outgoing messages<input value={approver} onChange={e => setApprover(e.target.value)} /></label>
            <h3>What the agent may do on its own</h3>
            <div className="gate">
              {(Object.keys(GATE_POLICY) as ActionKind[]).sort((a, b) => GATE_POLICY[a].localeCompare(GATE_POLICY[b])).map(k => (
                <div key={k} className="gate-row">
                  <span>{GATE_LABELS[k] ?? k}</span>
                  <span className={`chip ${GATE_POLICY[k] === 'auto' ? 'ok' : 'warn'}`}>{GATE_POLICY[k] === 'auto' ? 'On its own' : `Waits for ${approver || 'approval'}`}</span>
                </div>
              ))}
            </div>
            <p className="muted" style={{ fontSize: 12.5 }}>These rules are fixed so the model can never decide on its own to contact the public.</p>
            {current && current !== (built?.festival?.name || meta.name) && <p className="chip warn" style={{ whiteSpace: 'normal' }}>Going live replaces {current} on this device.</p>}
            <h3>Channels and watchers</h3>
            <div className="toggles">
              {CHANNELS.map(c => (
                <button key={c.id} className={`toggle ${channels.includes(c.id) ? 'on' : ''}`} onClick={() => setChannels(channels.includes(c.id) ? channels.filter(x => x !== c.id) : [...channels, c.id])}>
                  <Icon name={c.icon} size={18} />{c.label}<span className="sw" />
                </button>
              ))}
            </div>
          </section>
        )}
      </main>

      <footer className="ob-foot">
        <button onClick={back} disabled={step === 0}>Back</button>
        <span className="muted">{step + 1} of {STEPS.length}</span>
        {step < STEPS.length - 1
          ? <button className="primary" disabled={!canNext} onClick={next}>Continue</button>
          : <button className="primary" disabled={!ready} onClick={goLive}>Go live <Icon name="send" size={16} /></button>}
      </footer>
    </div>
  );
}

/** Each sheet of an .xlsx workbook as CSV text, named "<file> - <sheet>.csv". Loaded only when needed. */
async function excelToCsv(file: File): Promise<{ name: string; text: string }[]> {
  const { workbookTabs } = await import('../../src/onboard/workbook');
  const tabs = workbookTabs(new Uint8Array(await file.arrayBuffer()));
  const base = file.name.replace(/\.xlsx$/i, '');
  const csv = (rows: string[][]) => rows.map(r => r.map(t => /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t).join(',')).join('\n');
  return tabs.filter(t => t.table.length > 1).map(t => ({ name: tabs.length > 1 ? `${base} - ${t.name}.csv` : `${base}.csv`, text: csv(t.table) }));
}
