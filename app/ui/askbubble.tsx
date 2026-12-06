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

import { useEffect, useRef, useState } from 'react';
import type { AgentStore } from './useAgent';
import { citeLabel, type Answer } from '../../src/agent/answer';
import type { QueueItem } from '../../src/agent/approvals';
import { Icon } from './icons';

type Choice = 'yes' | 'show' | 'later';
type Turn =
  | { kind: 'q'; text: string }
  | { kind: 'a'; a: Answer }
  | { kind: 'usher'; text: string; lines?: string[]; quote?: { who: string; subject: string; body: string }; ids?: string[]; flagIds?: string[]; choices?: Choice[]; done?: boolean };

const PEOPLE_FACING = new Set(['notify_people', 'update_website', 'send_vote_form', 'vendor_contingency']);
const SEEN_KEY = 'usher-chat-seen-v1';
const CHAT_KEY = 'usher-chat-v1';
/** A flag in a few words, for the chat: "Zuri Bellweather double-booked", "The Hum's Q&A left behind". */
const shortFlag = (title: string) => title
  .replace(/^Guest clash: (.+)$/, '$1 double-booked')
  .replace(/^Venue double-booked: (.+)$/, '$1 double-booked')
  .replace(/^Q&A left behind: (?:Q&A: )?(.+)$/, "$1's Q&A left behind");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function readSeen(fid: string | null): { q: string[]; f: string[]; feed: number } | null {
  try { const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? 'null'); return v && v.fid === (fid ?? '') ? v : null; } catch { return null; }
}
function writeSeen(fid: string | null, q: string[], f: string[], feed: number) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify({ fid: fid ?? '', q, f, feed })); } catch { /* private mode */ }
}

// SpeechRecognition is not in TypeScript's DOM types everywhere.
type Rec = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null };
const speechCtor = (): (new () => Rec) | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export function AskBubble({ s, user = 'Organizer', go }: { s: AgentStore; user?: string; go?: (page: 'approvals') => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [chat, setChat] = useState<Turn[]>([]);
  // Keep the conversation across reloads on this device (last 30 turns).
  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current || s.mode === 'loading') return;
    loaded.current = true;
    try { const v = JSON.parse(localStorage.getItem(CHAT_KEY) ?? 'null'); if (v?.fid === (s.fid ?? '') && Array.isArray(v.chat)) setChat(c => [...v.chat, ...c]); } catch { /* ignore */ }
  }, [s.mode, s.fid]);
  useEffect(() => { if (loaded.current) try { localStorage.setItem(CHAT_KEY, JSON.stringify({ fid: s.fid ?? '', chat: chat.slice(-30) })); } catch { /* full */ } }, [chat, s.fid]);
  const [unread, setUnread] = useState(false);
  const [listening, setListening] = useState(false);
  const rec = useRef<Rec | null>(null);
  const heard = useRef('');
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const a = s.agent;
  const canSpeak = typeof window !== 'undefined' && !!speechCtor();

  useEffect(() => { if (open) { setUnread(false); if (!listening) input.current?.focus(); end.current?.scrollIntoView({ block: 'end' }); } }, [open, chat, busy, listening]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);

  // ---- Usher speaks first: watch for new approvals and flags after every change.
  useEffect(() => {
    if (s.mode === 'loading') return;
    const pending = a.queue.filter(x => x.status === 'pending');
    const qIds = pending.map(x => x.action.id), fIds = a.flags.map(x => x.id), feed = a.changeFeed.length;
    const seen = readSeen(s.fid);
    writeSeen(s.fid, qIds, fIds, feed);
    if (!seen) return; // first look at this festival: start quiet
    const newQ = pending.filter(x => !seen.q.includes(x.action.id) && PEOPLE_FACING.has(x.action.kind));
    const newF = a.flags.filter(x => !seen.f.includes(x.id));
    if (!newQ.length && !newF.length) return;
    const changes = [...new Set(a.changeFeed.slice(Math.min(seen.feed, feed)))].slice(-3);
    const people = new Set(newQ.filter(x => x.action.kind === 'notify_people').flatMap(x => x.action.messages ?? []).map(m => m.personId));
    const listings = newQ.filter(x => x.action.kind === 'update_website').reduce((n, x) => n + (x.action.messages?.length || 1), 0);
    const lines = [
      ...changes,
      newF.length ? `That leaves ${plural(newF.length, 'problem')}: ${newF.map(f => shortFlag(f.title)).join(', ')}.` : '',
    ].filter(Boolean);
    const ask = people.size ? `${plural(people.size, 'person is', 'people are')} affected. Want me to tell them${listings ? ' and update the listings' : ''}?`
      : listings ? 'Want me to update the public listings?'
      : newQ.length ? `${plural(newQ.length, 'approval')} waiting. Want me to go ahead?`
      : 'Nothing goes out for this. Want to see the details?';
    setChat(c => [...c, { kind: 'usher', text: ask, lines, ids: newQ.map(x => x.action.id), flagIds: newF.map(x => x.id), choices: newQ.length ? ['yes', 'show', 'later'] : ['show', 'later'] }]);
    // In the deck's scripted live demo frame, just show the badge; anywhere else, open and say it.
    setUnread(true);
    if (!/[?&]demoframe=1/.test(location.search)) setOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.version, s.mode]);

  const nameOf = (pid: string) => a.f.people.find(p => p.id === pid)?.name ?? pid;
  const itemsFor = (ids: string[] = []) => ids.map(id => a.queue.find(x => x.action.id === id)).filter(Boolean) as QueueItem[];
  const markDone = (i: number) => setChat(c => c.map((t, k) => (k === i && t.kind === 'usher' ? { ...t, done: true } : t)));

  const choose = (i: number, t: Extract<Turn, { kind: 'usher' }>, c: Choice) => {
    if (c === 'later') {
      markDone(i);
      setChat(x => [...x, { kind: 'q', text: 'Not now' }, { kind: 'usher', text: 'Okay. It waits in Approvals until someone decides.' }]);
      return;
    }
    if (c === 'show') {
      const items = itemsFor(t.ids);
      const msgs = items.flatMap(x => x.action.messages ?? []);
      const ppl = [...new Set(msgs.map(m => m.personId))];
      const flags = a.flags.filter(f => t.flagIds?.includes(f.id));
      const lines = [
        ...(ppl.length ? [`Who hears: ${ppl.slice(0, 8).map(nameOf).join(', ')}${ppl.length > 8 ? ` and ${ppl.length - 8} more` : ''}.`] : []),
        ...items.filter(x => x.action.kind !== 'notify_people').map(x => x.action.title + '.'),
        ...flags.map(f => `${f.title}: ${f.rationale}`),
      ];
      const first = msgs[0];
      setChat(x => [...x, { kind: 'q', text: 'Show me' }, {
        kind: 'usher', text: items.some(x => x.status === 'pending') ? 'Send it?' : 'That is everything.', lines,
        quote: first ? { who: nameOf(first.personId), subject: first.subject, body: first.body } : undefined,
        ids: t.ids, flagIds: t.flagIds, choices: items.some(x => x.status === 'pending') ? ['yes', 'later'] : [],
      }]);
      markDone(i);
      return;
    }
    // Yes: approve the same approvals a person would approve on the Approvals page.
    const items = itemsFor(t.ids).filter(x => x.status === 'pending');
    let sentTo = 0, listings = 0, first: { personId: string; subject: string; body: string } | undefined;
    for (const it of items) {
      try {
        a.approve(it.action.id, user, 'Approved in Usher chat');
        if (it.action.kind === 'notify_people') { sentTo += it.action.messages?.length ?? 0; first ??= it.action.messages?.[0]; }
        else if (it.action.kind === 'update_website') listings += it.action.messages?.length || 1;
      } catch { /* already decided elsewhere */ }
    }
    s.commit();
    markDone(i);
    const open = a.flags.filter(f => t.flagIds?.includes(f.id)).length;
    const done = [sentTo ? `Sent to ${plural(sentTo, 'person', 'people')}` : '', listings ? `${plural(listings, 'listing')} updated` : ''].filter(Boolean).join(' · ') || 'Done';
    setChat(x => [...x, { kind: 'q', text: 'Yes' }, {
      kind: 'usher', text: `${done}.${open ? ` ${plural(open, 'flag')} stay${open === 1 ? 's' : ''} open until the sheet is fixed or someone marks ${open === 1 ? 'it' : 'them'} sorted.` : ''}`,
      quote: first && !t.quote ? { who: nameOf(first.personId), subject: first.subject, body: first.body } : undefined,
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
    const own = fromState(question);
    if (own) { setChat(c => [...c, own]); return; }
    setBusy(true);
    try {
      const ans = await a.onQuestion(question, 'dashboard');
      setChat(c => [...c, { kind: 'a', a: ans }]);
      s.commit();
    } finally { setBusy(false); }
  };

  // ---- Hold the mic to speak; let go to send.
  const startTalk = () => {
    const C = speechCtor();
    if (!C || listening) return;
    const r = new C();
    r.lang = 'en-US'; r.interimResults = true; r.continuous = true;
    heard.current = '';
    r.onresult = e => { heard.current = Array.from(e.results).map(x => x[0].transcript).join(' ').trim(); setQ(heard.current); };
    r.onend = () => { setListening(false); rec.current = null; if (heard.current) void ask(heard.current); };
    r.onerror = () => { setListening(false); rec.current = null; };
    rec.current = r; setListening(true);
    try { r.start(); } catch { setListening(false); rec.current = null; }
  };
  const stopTalk = () => { try { rec.current?.stop(); } catch { /* already stopped */ } };

  const model = s.useModel && s.llmInfo.available;
  const f = a.f;
  const firstDay = f.dates[Math.min(...Object.keys(f.dates).map(Number)) as keyof typeof f.dates];
  const IDEAS = [
    'Any flags?',
    "Who's affected?",
    firstDay && `What's on ${new Date(`${firstDay}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })}?`,
    f.venues[0] && `What's at ${f.venues[0].name}?`,
  ].filter(Boolean) as string[];
  const LABEL: Record<Choice, string> = { yes: 'Yes, send', show: 'Show me', later: 'Not now' };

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
          <div className="askb-body">
            {chat.length === 0 && (
              <div className="askb-empty">
                <p>I watch the sheet and tell you when something needs you. Ask me anything about the festival.</p>
                <div className="askb-ideas">{IDEAS.map(t => <button key={t} className="small" onClick={() => ask(t)}>{t}</button>)}</div>
              </div>
            )}
            {chat.map((m, i) => m.kind === 'q' ? <p key={i} className="askb-q">{m.text}</p>
              : m.kind === 'a' ? (
                <div key={i} className={`askb-a${m.a.known ? '' : ' idk'}`}>
                  {m.a.text}
                  {m.a.known && <small>Source: {[...new Set(m.a.citations.map(c => citeLabel(a.f, c)))].join(' · ')}</small>}
                </div>
              ) : (
                <div key={i} className="askb-a askb-usher">
                  {m.lines?.map((l, k) => <p key={k}>{l}</p>)}
                  <p><b>{m.text}</b></p>
                  {m.quote && <blockquote><small>What {m.quote.who} gets</small><b>{m.quote.subject}</b>{m.quote.body}</blockquote>}
                  {!m.done && !!m.choices?.length && (
                    <div className="askb-choices">
                      {m.choices.map(c => <button key={c} className={`small${c === 'yes' ? ' human-btn' : ''}`} onClick={() => choose(i, m, c)}>{LABEL[c]}</button>)}
                      {go && m.choices.includes('show') && <button className="small ghost" onClick={() => { setOpen(false); go('approvals'); }}>Open Approvals</button>}
                    </div>
                  )}
                </div>
              ))}
            {busy && <div className="askb-a askb-typing"><i /><i /><i /></div>}
            <div ref={end} />
          </div>
          <form className="askb-in" onSubmit={e => { e.preventDefault(); void ask(); }}>
            <input ref={input} aria-label="Message Usher" placeholder={listening ? 'Listening… let go to send' : 'Ask Usher…'} value={q} onChange={e => setQ(e.target.value)} />
            {canSpeak && (
              <button type="button" className={`icon-only askb-mic${listening ? ' on' : ''}`} aria-label="Hold to speak" title="Hold to speak"
                onPointerDown={e => { e.preventDefault(); startTalk(); }} onPointerUp={stopTalk} onPointerLeave={() => listening && stopTalk()}>
                <Icon name="mic" size={16} />
              </button>
            )}
            <button className="primary icon-only" disabled={busy || !q.trim()} aria-label="Send"><Icon name="send" size={16} /></button>
          </form>
        </section>
      )}
      <button className={`askb-fab${unread && !open ? ' unread' : ''}`} aria-label={open ? 'Close Usher' : 'Open Usher'} aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <Icon name={open ? 'x' : 'chat'} size={22} />
        {!open && <span>Usher</span>}
      </button>
    </div>
  );
}
