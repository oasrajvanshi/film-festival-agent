'use client';
// Usher chat: one place for everything, floating at the bottom of every organizer page.
// - Usher speaks first: when a sheet change (or anything else) leaves new approvals or
//   flags, it says what changed, who is affected, and asks before telling anyone.
//   "Yes" approves those same approvals, so a person still decides.
// - Ask anything, typed or spoken (the browser's speech-to-text). Answers come from the
//   festival's own data: what Usher is holding (who's affected, flags, approvals) is read
//   straight from its state; schedule and policy questions go to the answer engine
//   (with the model when it is connected), with the source named, or "I don't know".
// Approvals and Log stay the full record.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AgentStore } from './useAgent';
import { citeLabel, type Answer } from '../../src/agent/answer';
import type { QueueItem } from '../../src/agent/approvals';
import { Icon } from './icons';
import { clock, dayLabel } from '../../src/core/time';
import { FIX_ALL_EVENT, RECOMMEND_EVENT, VOICE_EVENT, VOICE_STATE, type Reported } from './weatherplan';

type Choice = 'yes' | 'later';
/** One line in Usher's "needs attention" list: a changed event (with its flags) or a lone flag. */
type Item = { key: string; eventId?: string; label: string; sub: string; ids: string[]; flagIds: string[] };
type Turn =
  | { kind: 'q'; text: string }
  | { kind: 'a'; a: Answer }
  | { kind: 'list'; items: Item[]; back?: string[] }
  | { kind: 'usher'; head?: string; text: string; lines?: string[]; quote?: { who: string; subject: string; body: string }; ids?: string[]; flagIds?: string[]; choices?: Choice[]; yes?: string; done?: boolean; fixAll?: boolean; recommend?: string };

const eventOf = (x: QueueItem) => (x.action.payload as { eventId?: string } | undefined)?.eventId;

const PEOPLE_FACING = new Set(['notify_people', 'update_website', 'send_vote_form', 'vendor_contingency']);
const SEEN_KEY = 'usher-chat-seen-v2';
const CHAT_KEY = 'usher-chat-v3';
/** A flag in a few words, for the chat: "Zuri Bellweather double-booked", "The Hum's Q&A left behind". */
const shortFlag = (title: string) => title
  .replace(/^Guest clash: (.+)$/, '$1 double-booked')
  .replace(/^Venue double-booked: (.+)$/, '$1 double-booked')
  .replace(/^Venue double-booked$/, 'Room double-booked')
  .replace(/^Q&A left behind: (?:Q&A: )?(.+)$/, "$1's Q&A left behind");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What the "Needs attention" card last showed: one key per line (what changed, worded). */
type Seen = { keys: string[]; events: string[] };
function readSeen(fid: string | null): Seen | null {
  try { const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? 'null'); return v && v.fid === (fid ?? '') && Array.isArray(v.keys) ? v : null; } catch { return null; }
}
function writeSeen(fid: string | null, seen: Seen) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify({ fid: fid ?? '', ...seen })); } catch { /* private mode */ }
}
const sigOf = (it: Item) => `${it.key}|${it.label}`;
/** Only one "Needs attention" card in a conversation: keep the latest, drop repeats saved earlier. */
const oneList = (c: Turn[]) => { const last = c.map(t => t.kind).lastIndexOf('list'); return c.filter((t, i) => t.kind !== 'list' || i === last); };

// SpeechRecognition is not in TypeScript's DOM types everywhere.
type Rec = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error?: string }) => void) | null };
const speechCtor = (): (new () => Rec) | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

/** Inside another window (Overview's mascot chat): no button of its own; `lead` (Usher's own
 *  messages, the problems) comes first, then the conversation and the box to type in. */
export interface ChatEmbed {
  open: boolean; lead?: ReactNode;
  /** After the conversation: where an opened recommendation shows up as Usher's latest message. */
  tail?: ReactNode; onAttention?: () => void; onClose?: () => void; epoch?: unknown;
  /** The organizer tells Usher what happened: a reply means Usher took it as news (not a question). */
  onSay?: (text: string) => Reported | null;
}

export function AskBubble({ s, user = 'Organizer', go, embed }: { s: AgentStore; user?: string; go?: (page: 'approvals') => void; embed?: ChatEmbed }) {
  const [openState, setOpenState] = useState(false);
  const open = embed ? embed.open : openState;
  const setOpen = (v: boolean | ((o: boolean) => boolean)) => {
    const next = typeof v === 'function' ? v(open) : v;
    if (embed) { if (next) embed.onAttention?.(); else embed.onClose?.(); } else setOpenState(next);
  };
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [chat, setChat] = useState<Turn[]>([]);
  // Keep the conversation across reloads on this device (last 30 turns).
  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current || s.mode === 'loading') return;
    loaded.current = true;
    // The mascot chat starts fresh on every refresh: nothing from the last visit comes back.
    if (embed) { try { localStorage.removeItem(CHAT_KEY); } catch { /* private mode */ } return; }
    try { const v = JSON.parse(localStorage.getItem(CHAT_KEY) ?? 'null'); if (v?.fid === (s.fid ?? '') && Array.isArray(v.chat)) setChat(c => oneList([...v.chat, ...c])); } catch { /* ignore */ }
  }, [s.mode, s.fid]);
  useEffect(() => { if (loaded.current && !embed) try { localStorage.setItem(CHAT_KEY, JSON.stringify({ fid: s.fid ?? '', chat: chat.slice(-30) })); } catch { /* full */ } }, [chat, s.fid]);
  const [unread, setUnread] = useState(false);
  const [listening, setListening] = useState(false);
  const rec = useRef<Rec | null>(null);
  const heard = useRef('');
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const a = s.agent;
  const canSpeak = typeof window !== 'undefined' && !!speechCtor();

  useEffect(() => {
    if (!open) return;
    setUnread(false);
    if (embed) { const b = end.current?.parentElement; if (b && chat.length) b.scrollTop = b.scrollHeight; return; }
    if (!listening) input.current?.focus();
    end.current?.scrollIntoView({ block: 'end' });
  }, [open, chat, busy, listening]); // eslint-disable-line react-hooks/exhaustive-deps
  // The Voice button (beside "Bring on the problems"): open the chat and listen; tap again to send.
  const talkRef = useRef<{ start: (tap?: boolean) => void; stop: () => void; on: boolean }>({ start: () => {}, stop: () => {}, on: false });
  useEffect(() => {
    if (!embed) return;
    const go = () => { embed.onAttention?.(); if (talkRef.current.on) talkRef.current.stop(); else talkRef.current.start(true); };
    window.addEventListener(VOICE_EVENT, go);
    return () => window.removeEventListener(VOICE_EVENT, go);
  }, [embed?.onAttention]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (embed) window.dispatchEvent(new CustomEvent(VOICE_STATE, { detail: listening })); }, [listening]); // eslint-disable-line react-hooks/exhaustive-deps
  // Embedded: a fresh start (the problems brought on again) clears the old conversation.
  const epoch = useRef(embed?.epoch);
  useEffect(() => { if (embed && embed.epoch !== epoch.current) { epoch.current = embed.epoch; if (embed.epoch) setChat([]); } }, [embed?.epoch]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);

  // ---- Usher speaks first. One "Needs attention" card that updates in place: it moves to the
  // bottom and opens only when something new needs the organizer. Syncs that change nothing
  // (or only re-save the same messages) post nothing.
  const fresh = useRef(false);
  useEffect(() => {
    if (s.mode === 'loading') return;
    const pending = a.queue.filter(x => x.status === 'pending' && PEOPLE_FACING.has(x.action.kind));
    const cur = buildItems(pending, a.flags);
    const keys = cur.map(sigOf);
    const events = cur.map(i => i.eventId).filter(Boolean) as string[];
    // The mascot chat starts fresh on a refresh, so what still waits is listed again once.
    const seen = embed && !fresh.current ? null : readSeen(s.fid);
    fresh.current = true;
    writeSeen(s.fid, { keys, events });
    const added = seen ? keys.filter(k => !seen.keys.includes(k)) : [];
    // Changes that went away because the sheet went back to what people were told.
    const lastWord = (id: string) => a.queue.filter(x => eventOf(x) === id && x.status !== 'pending').sort((x, y) => (x.decidedAt ?? '').localeCompare(y.decidedAt ?? '')).pop();
    const back = seen ? seen.events.filter(id => !events.includes(id) && lastWord(id)?.status === 'rejected' && lastWord(id)?.decidedBy === 'Usher')
      .map(id => `${a.f.events.find(e => e.id === id)?.title ?? 'That change'} is back as it was. Nothing to send.`) : [];
    setChat(c => {
      const at = c.map(t => t.kind).lastIndexOf('list');
      const prev = at >= 0 ? (c[at] as Extract<Turn, { kind: 'list' }>) : null;
      // Lines already shown stay (ticked once done); open ones get fresh approval ids.
      const merged = [...cur, ...(prev?.items ?? []).filter(i => !cur.some(x => x.key === i.key)).map(i => ({ ...i, ids: [], flagIds: [] }))];
      if (added.length || (!seen && cur.length && !prev)) {
        // Something new: start a fresh card at the bottom with only what is open now.
        return [...settle(c).filter(t => t.kind !== 'list'), { kind: 'list', items: cur, back: back.length ? back : undefined }];
      }
      if (back.length) return [...settle(c), { kind: 'usher', text: back.join(' ') }];
      if (!prev) return c;
      const same = JSON.stringify(prev.items) === JSON.stringify(merged);
      return same ? c : c.map((t, i) => (i === at ? { ...prev, items: merged } : t));
    });
    if (added.length || back.length) setUnread(true);
    // In the deck's scripted live demo frame, just show the badge; anywhere else, open and say it.
    if (added.length && !/[?&]demoframe=1/.test(location.search)) setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.version, s.mode]);

  const nameOf = (pid: string) => a.f.people.find(p => p.id === pid)?.name ?? pid;
  // Approval ids can repeat after a sheet change is put back and made again, so prefer the waiting one.
  const itemsFor = (ids: string[] = []) => ids.map(id => a.queue.find(x => x.action.id === id && x.status === 'pending') ?? a.queue.find(x => x.action.id === id)).filter(Boolean) as QueueItem[];
  const markDone = (i: number) => setChat(c => c.map((t, k) => (k === i && t.kind === 'usher' ? { ...t, done: true } : t)));
  /** Old questions whose approvals were decided or withdrawn lose their buttons. */
  const settle = (c: Turn[]) => c.map(t => (t.kind === 'usher' && t.ids?.length && !itemsFor(t.ids).some(x => x.status === 'pending') ? { ...t, done: true } : t));

  /** Group new approvals by the event they are about; flags go with the event they involve. */
  const buildItems = (newQ: QueueItem[], newF: { id: string; title: string }[]): Item[] => {
    const groups = new Map<string, QueueItem[]>();
    const loose: QueueItem[] = [];
    for (const x of newQ) { const id = eventOf(x); if (id) groups.set(id, [...(groups.get(id) ?? []), x]); else loose.push(x); }
    const used = new Set<string>();
    const out: Item[] = [];
    for (const [eid, xs] of groups) {
      const change = (xs.map(x => (x.action.payload as { change?: string } | undefined)?.change).find(Boolean) ?? a.f.events.find(e => e.id === eid)?.title ?? eid).replace(/\.$/, '');
      const flagIds = a.flags.filter(f => flagTouches(f.id, eid)).map(f => f.id);
      flagIds.forEach(id => used.add(id));
      const people = new Set(xs.filter(x => x.action.kind === 'notify_people').flatMap(x => x.action.messages ?? []).map(m => m.personId)).size;
      out.push({ key: eid, eventId: eid, label: change, sub: [flagIds.length ? plural(flagIds.length, 'problem') : '', people ? plural(people, 'person', 'people') : 'listing only'].filter(Boolean).join(' · '), ids: xs.map(x => x.action.id), flagIds });
    }
    for (const f of newF) if (!used.has(f.id)) out.push({ key: f.id, label: shortFlag(f.title), sub: 'Flag', ids: [], flagIds: [f.id] });
    for (const x of loose) out.push({ key: x.action.id, label: x.action.title, sub: 'Waiting for approval', ids: [x.action.id], flagIds: [] });
    return out;
  };
  /** Does a flag involve this event, or another showing of the same film (its Q&A)? */
  const flagTouches = (flagId: string, eid: string) => {
    const film = a.f.events.find(e => e.id === eid)?.filmId;
    const ids = a.f.events.filter(e => e.id === eid || (film && e.filmId === film)).map(e => e.id);
    return ids.some(id => new RegExp(`(^|-)${id}(-|$)`).test(flagId));
  };

  /** A concrete fix for an event's flags, worked out from the schedule. */
  const fixFor = (eid: string | undefined, flagIds: string[]): string | null => {
    const ev = (id: string) => a.f.events.find(e => e.id === id);
    const orphan = flagIds.find(id => id.startsWith('orphan-'));
    if (orphan) {
      const q = ev(orphan.slice('orphan-'.length));
      const scr = q && a.f.events.filter(e => e.kind === 'screening' && e.filmId === q.filmId && e.status === 'scheduled' && (!eid || e.id === eid || e.day === q.day))
        .sort((x, y) => (x.id === eid ? -1 : y.id === eid ? 1 : 0))[0];
      if (q && scr) {
        const sameDay = scr.start.slice(0, 10) === q.start.slice(0, 10);
        const others = flagIds.filter(id => id !== orphan);
        const allSameFilm = others.every(id => flagTouches(id, scr.id));
        return `Move ${/^Q&A:/.test(q.title) ? 'the Q&A' : q.title} to ${sameDay ? '' : `${dayLabel(scr.end)}, `}${clock(scr.end)} in the sheet, right after the screening.${others.length && allSameFilm ? ` That clears the other ${plural(others.length, 'flag')} too.` : ''}`;
      }
    }
    const fixes = flagIds.map(id => {
      const f = a.flags.find(x => x.id === id);
      const p = f?.payload as { a?: { title: string }; b?: { title: string }; guestName?: string } | undefined;
      if (id.startsWith('room-') && p?.a && p.b) return `Move "${p.a.title}" or "${p.b.title}" to another room or time in the sheet.`;
      if (id.startsWith('clash-') && p?.a && p.b) return `Take ${p.guestName ?? 'the guest'} off one of them, or move "${p.b.title}" in the sheet.`;
      return null;
    }).filter(Boolean) as string[];
    return fixes.length ? [...new Set(fixes)].join(' ') : null;
  };

  /** Open one item from the list: what happened, the problems, who hears, the fix, and the question. */
  const openItem = (it: Item) => {
    const items = itemsFor(it.ids).filter(x => x.status === 'pending');
    const msgs = items.filter(x => x.action.kind === 'notify_people').flatMap(x => x.action.messages ?? []);
    const ppl = [...new Set(msgs.map(m => m.personId))];
    const flags = a.flags.filter(f => it.flagIds.includes(f.id));
    const fix = fixFor(it.eventId, flags.map(f => f.id));
    const lines = [
      ...(it.eventId ? [] : flags.map(f => f.rationale)),
      flags.length && it.eventId ? `Problems: ${flags.map(f => shortFlag(f.title)).join(', ')}.` : '',
      ppl.length ? `Who hears: ${ppl.slice(0, 4).map(nameOf).join(', ')}${ppl.length > 4 ? ` and ${ppl.length - 4} more` : ''}.` : '',
      fix ? `Suggested fix: ${fix}` : '',
    ].filter(Boolean);
    const listings = items.some(x => x.action.kind === 'update_website');
    const ask = ppl.length ? `Tell ${plural(ppl.length, 'person', 'people')}${listings ? ' and update the listing' : ''}?` : listings ? 'Update the public listing?' : flags.length ? 'Fix it in the sheet and I will clear the flag.' : 'Nothing waiting.';
    const first = msgs[0];
    setChat(x => [...x, { kind: 'q', text: it.label }, {
      kind: 'usher', head: it.eventId ? it.label + '.' : undefined, text: ask, lines,
      quote: first ? { who: nameOf(first.personId), subject: first.subject, body: first.body } : undefined,
      ids: items.map(x => x.action.id), flagIds: it.flagIds, choices: items.length ? ['yes', 'later'] : [],
      yes: ppl.length ? `Yes, tell ${ppl.length}` : 'Yes, update',
    }]);
  };

  const choose = (i: number, t: Extract<Turn, { kind: 'usher' }>, c: Choice) => {
    markDone(i);
    if (c === 'later') {
      setChat(x => [...x, { kind: 'q', text: 'Not now' }, { kind: 'usher', text: 'Okay. It waits in Approvals.' }]);
      return;
    }
    // Yes: approve the same approvals a person would approve on the Approvals page.
    let sentTo = 0, listings = 0;
    for (const it of itemsFor(t.ids).filter(x => x.status === 'pending')) {
      try {
        a.approve(it.action.id, user, 'Approved in Usher chat');
        if (it.action.kind === 'notify_people') sentTo += it.action.messages?.length ?? 0;
        else if (it.action.kind === 'update_website') listings += it.action.messages?.length || 1;
      } catch { /* already decided elsewhere */ }
    }
    s.commit();
    const open = a.flags.filter(f => t.flagIds?.includes(f.id)).length;
    const done = [sentTo ? `Sent to ${plural(sentTo, 'person', 'people')}` : '', listings ? 'listing updated' : ''].filter(Boolean).join(' · ') || 'Done';
    setChat(x => [...x, { kind: 'q', text: t.yes ?? 'Yes' }, {
      kind: 'usher', text: `${done}.${open ? ` Fix the sheet and I'll clear the ${plural(open, 'flag')}.` : ''}`,
    }]);
  };

  // ---- Questions about what Usher is holding are answered from its own state.
  const fromState = (question: string): Turn | null => {
    const t = question.toLowerCase();
    const pending = a.queue.filter(x => x.status === 'pending');
    if (/\b(affected|who('s| is)? (told|getting|notified)|who gets|who hears)\b/.test(t)) {
      const msgs = pending.filter(x => x.action.kind === 'notify_people').flatMap(x => x.action.messages ?? []);
      const ppl = [...new Set(msgs.map(m => m.personId))];
      return ppl.length
        ? { kind: 'usher', text: `${plural(ppl.length, 'person is', 'people are')} waiting to hear: ${ppl.slice(0, 12).map(nameOf).join(', ')}${ppl.length > 12 ? ` and ${ppl.length - 12} more` : ''}.`, ids: pending.filter(x => x.action.kind === 'notify_people').map(x => x.action.id), choices: ['yes', 'later'] }
        : { kind: 'usher', text: 'Nobody is waiting to hear from us right now.' };
    }
    if (/\b(flags?|problems?|issues?|double.?booked|clash(es)?|wrong)\b/.test(t)) {
      return a.flags.length
        ? { kind: 'usher', text: `${plural(a.flags.length, 'flag')} open.`, lines: a.flags.slice(-6).map(f => `${f.title}: ${f.rationale}`) }
        : { kind: 'usher', text: 'No flags. All calm.' };
    }
    if (/\b(approv|waiting|pending|to do|todo)/.test(t)) {
      return pending.length
        ? { kind: 'usher', text: `${plural(pending.length, 'approval')} waiting.`, lines: pending.map(x => x.action.title + '.'), ids: pending.map(x => x.action.id), choices: ['yes', 'later'] }
        : { kind: 'usher', text: 'Nothing is waiting for approval.' };
    }
    return null;
  };

  const ask = async (text = q) => {
    const question = text.trim();
    if (!question || busy) return;
    setQ(''); setChat(c => [...c, { kind: 'q', text: question }]);
    const news = embed?.onSay?.(question);
    if (news) {
      // Usher takes a moment with it, answers, and only then pins the new problem at the top.
      setBusy(true);
      await new Promise(r => setTimeout(r, 1800));
      setBusy(false);
      setChat(c => [...c, { kind: 'usher', text: '', lines: [news.reply], fixAll: news.fixAll, recommend: news.recommend }]);
      if (news.apply) { await new Promise(r => setTimeout(r, 700)); news.apply(); }
      return;
    }
    const own = fromState(question);
    if (own) { setChat(c => [...c, own]); return; }
    setBusy(true);
    try {
      const ans = await a.onQuestion(question, 'dashboard');
      setChat(c => [...c, { kind: 'a', a: ans }]);
      s.commit();
    } finally { setBusy(false); }
  };

  // ---- Hold the mic (or tap it) to speak; what you said waits in the box until you press send.
  const askRef = useRef(ask); askRef.current = ask;
  const startTalk = (tap = false) => {
    const C = speechCtor();
    if (!C) { setChat(c => [...c, { kind: 'usher', text: '', lines: ["This browser can't listen. Type it here instead."] }]); input.current?.focus(); return; }
    if (listening) return;
    const r = new C();
    r.lang = 'en-US'; r.interimResults = true; r.continuous = !tap;
    heard.current = '';
    r.onresult = e => { heard.current = Array.from(e.results).map(x => x[0].transcript).join(' ').trim(); setQ(heard.current); };
    // What was heard stays in the box: the person reads it, fixes it if needed, and presses send.
    r.onend = () => { setListening(false); rec.current = null; if (heard.current) { setQ(heard.current); requestAnimationFrame(() => input.current?.focus()); } };
    r.onerror = e => {
      setListening(false); rec.current = null;
      if (e?.error === 'not-allowed' || e?.error === 'service-not-allowed') setChat(c => [...c, { kind: 'usher', text: '', lines: ["I can't use the microphone here. Allow it in the browser, or type it instead."] }]);
    };
    rec.current = r; setListening(true);
    try { r.start(); } catch { setListening(false); rec.current = null; }
  };
  const stopTalk = () => { try { rec.current?.stop(); } catch { /* already stopped */ } };
  talkRef.current = { start: startTalk, stop: stopTalk, on: listening };

  const model = s.useModel && s.llmInfo.available;
  const f = a.f;
  const firstDay = f.dates[Math.min(...Object.keys(f.dates).map(Number)) as keyof typeof f.dates];
  const IDEAS = [
    'Any flags?',
    "Who's affected?",
    firstDay && `What's on ${new Date(`${firstDay}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })}?`,
    f.venues[0] && `What's at ${f.venues[0].name}?`,
  ].filter(Boolean) as string[];
  const LABEL: Record<Choice, string> = { yes: 'Yes, send', later: 'Not now' };
  const live = (it: Item) => itemsFor(it.ids).some(x => x.status === 'pending') || a.flags.some(f => it.flagIds.includes(f.id));

  const body = (
    <div className="askb-body">
      {embed?.lead}
      {chat.length === 0 && (
        <div className="askb-empty">
          {!embed && <p>I watch the sheet and tell you when something needs you. Ask me anything about the festival.</p>}
          <div className="askb-ideas">{IDEAS.map(t => <button key={t} className="small" onClick={() => ask(t)}>{t}</button>)}</div>
        </div>
      )}
      {chat.map((m, i) => m.kind === 'q' ? <p key={i} className="askb-q">{m.text}</p>
        : m.kind === 'a' ? (
          <div key={i} className={`askb-a${m.a.known ? '' : ' idk'}`}>
            {m.a.text}
            {m.a.known && <small>Source: {[...new Set(m.a.citations.map(c => citeLabel(a.f, c)))].join(' · ')}</small>}
          </div>
        ) : m.kind === 'list' ? (
          <div key={i} className="askb-a askb-list">
            <b className="askb-list-h">Needs attention ({m.items.length})</b>
            {m.items.map(it => {
              const on = live(it);
              return (
                <button key={it.key} className={`askb-item${on ? '' : ' done'}`} disabled={!on} onClick={() => openItem(it)}>
                  <span className="ic"><Icon name={on ? 'alert' : 'check'} size={15} /></span>
                  <span className="t"><b>{it.label}</b><small>{on ? it.sub : 'Done'}</small></span>
                </button>
              );
            })}
            {m.back?.map((l, k) => <p key={k} className="askb-back">{l}</p>)}
            {m.items.length > 1 && <small>Tap one to start.</small>}
          </div>
        ) : (
          <div key={i} className="askb-a askb-usher">
            {m.head && <p><b>{m.head}</b></p>}
            {m.lines?.map((l, k) => <p key={k}>{l}</p>)}
            {m.quote && <blockquote><small>What {m.quote.who} gets</small><b>{m.quote.subject}</b>{m.quote.body}</blockquote>}
            {m.text && <p><b>{m.text}</b></p>}
            {(m.recommend || m.fixAll) && (
              <div className="askb-recs">
                {m.recommend && <button className="small askb-rec" onClick={() => window.dispatchEvent(new CustomEvent(RECOMMEND_EVENT, { detail: m.recommend }))}><Icon name="sparkle" size={14} /> Usher recommends</button>}
                {m.fixAll && <button className="small askb-fixall" onClick={() => window.dispatchEvent(new Event(FIX_ALL_EVENT))}><Icon name="sparkle" size={14} /> Fix them all</button>}
              </div>
            )}
            {!m.done && !!m.choices?.length && (
              <div className="askb-choices">
                {m.choices.map(c => <button key={c} className={`small${c === 'yes' ? ' human-btn' : ''}`} onClick={() => choose(i, m, c)}>{c === 'yes' ? m.yes ?? LABEL.yes : LABEL[c]}</button>)}
                {go && <button className="small ghost" onClick={() => { setOpen(false); go('approvals'); }}>Open Approvals</button>}
              </div>
            )}
          </div>
        ))}
      {busy && <div className="askb-a askb-typing"><i /><i /><i /></div>}
      {embed?.tail}
      <div ref={end} />
    </div>
  );
  const form = (
    <form className="askb-in" onSubmit={e => { e.preventDefault(); void ask(); }}>
      <input ref={input} aria-label="Message Usher" placeholder={listening ? 'Listening…' : 'Ask Usher, or tell me what happened…'} value={q} onChange={e => setQ(e.target.value)} />
      {canSpeak && (
        embed ? (
          // In the mascot chat: tap to talk, tap again (or just stop talking) to stop; then press send.
          <button type="button" className={`icon-only askb-mic${listening ? ' on' : ''}`} aria-pressed={listening}
            aria-label={listening ? 'Listening… tap to stop' : 'Tell Usher what happened'} title={listening ? 'Listening… tap to stop' : 'Tell Usher what happened'}
            onClick={() => (listening ? stopTalk() : startTalk(true))}>
            <Icon name="mic" size={16} />
          </button>
        ) : (
        <button type="button" className={`icon-only askb-mic${listening ? ' on' : ''}`} aria-label="Hold to speak" title="Hold to speak"
          onPointerDown={e => { e.preventDefault(); startTalk(); }} onPointerUp={stopTalk} onPointerLeave={() => listening && stopTalk()}>
          <Icon name="mic" size={16} />
        </button>
        )
      )}
      <button className="primary icon-only" disabled={busy || !q.trim()} aria-label="Send"><Icon name="send" size={16} /></button>
    </form>
  );
  if (embed) return <div className="askb-embed">{body}{form}</div>;

  return (
    <div className={`askb${open ? ' open' : ''}`}>
      {open && (
        <section className="askb-panel" role="dialog" aria-label="Usher">
          <header>
            <b>Usher</b>
            <span className="askb-mode" title={model ? 'Answers are written by the model from your festival data' : 'No model connected: answers are matched straight from the schedule and documents'}>
              <i className={`model-dot ${model ? 'on' : ''}`} />{model ? 'Model on' : 'Model off'}
            </span>
            <button className="ghost small icon-only" aria-label="Close" onClick={() => setOpen(false)}><Icon name="x" size={16} /></button>
          </header>
          {body}
          {form}
        </section>
      )}
      <button className={`askb-fab${unread && !open ? ' unread' : ''}`} aria-label={open ? 'Close Usher' : 'Open Usher'} aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <Icon name={open ? 'x' : 'chat'} size={22} />
        {!open && <span>Usher</span>}
      </button>
    </div>
  );
}
