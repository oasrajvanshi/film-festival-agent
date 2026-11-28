'use client';
// Ask, as a chat bubble that floats at the bottom of every organizer page.
// Answers come from the festival's own documents and schedule (with the model when
// it is connected), with the source named, or "I don't know".

import { useEffect, useRef, useState } from 'react';
import type { AgentStore } from './useAgent';
import { citeLabel, type Answer } from '../../src/agent/answer';
import { Icon } from './icons';


export function AskBubble({ s }: { s: AgentStore }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [chat, setChat] = useState<{ q: string; a: Answer }[]>([]);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { input.current?.focus(); end.current?.scrollIntoView({ block: 'end' }); } }, [open, chat.length, busy]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);
  const ask = async (text = q) => {
    const question = text.trim();
    if (!question || busy) return;
    setQ(''); setBusy(true);
    try {
      const a = await s.agent.onQuestion(question, 'dashboard');
      setChat(c => [...c, { q: question, a }]);
      s.commit();
    } finally { setBusy(false); }
  };
  const model = s.useModel && s.llmInfo.available;
  // Starter questions drawn from this festival's own days and venues.
  const f = s.agent.f;
  const firstDay = f.dates[Math.min(...Object.keys(f.dates).map(Number)) as keyof typeof f.dates];
  const IDEAS = [
    firstDay && `What's on ${new Date(`${firstDay}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })}?`,
    f.venues[0] && `What's at ${f.venues[0].name}?`,
    'Does a day pass get me into panels?',
  ].filter(Boolean) as string[];
  return (
    <div className={`askb${open ? ' open' : ''}`}>
      {open && (
        <section className="askb-panel" role="dialog" aria-label="Ask Usher">
          <header>
            <b>Ask Usher</b>
            <span className="askb-mode" title={model ? 'Answers are written by the model from your festival data' : 'No model connected: answers are matched straight from the schedule and documents'}>
              <i className={`model-dot ${model ? 'on' : ''}`} />{model ? 'Model on' : 'Model off'}
            </span>
            <button className="ghost small icon-only" aria-label="Close" onClick={() => setOpen(false)}><Icon name="x" size={16} /></button>
          </header>
          <div className="askb-body">
            {chat.length === 0 && (
              <div className="askb-empty">
                <p>Ask about the schedule, venues, passes or people. Answers come only from this festival's files.</p>
                <div className="askb-ideas">{IDEAS.map(t => <button key={t} className="small" onClick={() => ask(t)}>{t}</button>)}</div>
              </div>
            )}
            {chat.map((m, i) => (
              <div key={i} className="askb-turn">
                <p className="askb-q">{m.q}</p>
                <div className={`askb-a${m.a.known ? '' : ' idk'}`}>
                  {m.a.text}
                  {m.a.known && <small>Source: {[...new Set(m.a.citations.map(c => citeLabel(s.agent.f, c)))].join(' · ')}</small>}
                </div>
              </div>
            ))}
            {busy && <div className="askb-a askb-typing"><i /><i /><i /></div>}
            <div ref={end} />
          </div>
          <form className="askb-in" onSubmit={e => { e.preventDefault(); ask(); }}>
            <input ref={input} aria-label="Your question" placeholder="Ask a question…" value={q} onChange={e => setQ(e.target.value)} />
            <button className="primary icon-only" disabled={busy || !q.trim()} aria-label="Send"><Icon name="chat" size={16} /></button>
          </form>
        </section>
      )}
      <button className="askb-fab" aria-label={open ? 'Close Ask' : 'Ask Usher'} aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <Icon name={open ? 'x' : 'chat'} size={22} />
        {!open && <span>Ask</span>}
      </button>
    </div>
  );
}
