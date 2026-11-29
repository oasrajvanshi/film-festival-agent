'use client';
// Usher as the guide of the home page: one figure in the bottom-left corner that talks the visitor
// through the story, a line or two per section, and through each step of the product demo.
// The page tells it which section is on screen ('usher:guide'); the demo tells it its step
// ('usher:plan-step'). It never takes a click, so it never gets in the way of the page.

import { useEffect, useRef, useState } from 'react';
import { Mascot, type Pose } from './ui/mascot';

export type GuideScene = 'off' | 'risk' | 'tools' | 'watch' | 'plan';

const SCENES: Record<Exclude<GuideScene, 'off'>, { pose: Pose; lines: string[] }> = {
  risk: { pose: 'headsup', lines: ['Let me walk you through one Saturday at Sundance.', 'One snowstorm, one cancelled flight. Look how far each one reaches.'] },
  tools: { pose: 'ask', lines: ['Now, how does the news get around today?', 'Four tools, four different times. Nobody knows which one is right.'] },
  watch: { pose: 'working', lines: ['So I keep watch, all day long.', 'That’s me in the middle. I check every event, plan and shift.'] },
  plan: { pose: 'options', lines: ['A problem comes in. I tell you first.', 'I show you two ways to fix it. You choose, you approve.', 'Then the calendar moves, and everyone hears.'] },
};
/** Which line of the plan scene goes with which step of the demo. */
const PLAN_LINE: Record<number, number> = { 0: 0, 5: 1, 11: 2 };

export function Guide() {
  const [scene, setScene] = useState<GuideScene>('off');
  // the last section it spoke about stays drawn while it leaves, so it can fade out
  const [last, setLast] = useState<Exclude<GuideScene, 'off'> | null>(null);
  const [line, setLine] = useState(0);
  const [typed, setTyped] = useState(0);
  const reduce = useRef(false);
  // The footer has its own Usher: the guide steps aside whenever the footer is on screen.
  const [atEnd, setAtEnd] = useState(false);
  // Phones: the bubble folds away once a line has been read, so it never sits on the page for long.
  const [quiet, setQuiet] = useState(false);

  useEffect(() => {
    reduce.current = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const onScene = (e: Event) => { const s = (e as CustomEvent<GuideScene>).detail; setScene(s); if (s !== 'off') { setLast(s); setLine(0); } };
    const onStep = (e: Event) => { const k = PLAN_LINE[(e as CustomEvent<number>).detail]; if (k !== undefined) setLine(k); };
    const foot = document.querySelector('.s-footer');
    const io = foot ? new IntersectionObserver(([e]) => setAtEnd(e.isIntersecting), { threshold: 0.12 }) : null;
    if (foot && io) io.observe(foot);
    window.addEventListener('usher:guide', onScene);
    window.addEventListener('usher:plan-step', onStep);
    return () => { io?.disconnect(); window.removeEventListener('usher:guide', onScene); window.removeEventListener('usher:plan-step', onStep); };
  }, []);

  const cur = last ? SCENES[last] : null;
  const on = scene !== 'off' && !!cur && !atEnd;
  const text = cur ? cur.lines[Math.min(line, cur.lines.length - 1)] : '';

  // Typed out, as if said now. The full line holds its place so the bubble never changes size while typing.
  useEffect(() => {
    if (!text) return;
    if (reduce.current) { setTyped(text.length); return; }
    setTyped(0);
    const id = setInterval(() => setTyped(v => (v >= text.length ? v : v + 1)), 20);
    return () => clearInterval(id);
  }, [text]);

  useEffect(() => {
    setQuiet(false);
    if (!text || !matchMedia('(max-width: 760px)').matches) return;
    const t = setTimeout(() => setQuiet(true), 2600 + text.length * 40);
    return () => clearTimeout(t);
  }, [text]);

  // Outside the demo, the second line follows once the first has been read.
  useEffect(() => {
    if (!on || !cur || last === 'plan' || line >= cur.lines.length - 1) return;
    const t = setTimeout(() => setLine(l => l + 1), 1800 + text.length * 45);
    return () => clearTimeout(t);
  }, [on, cur, last, line, text]);

  return (
    <div className={`s-guide${on ? ' on' : ''}`} data-lve-skip aria-hidden="true">
      {cur && (
        <>
          <span className="s-guide-me" key={last}><Mascot pose={cur.pose} /></span>
          <p className={`s-guide-say${quiet ? ' quiet' : ''}`} key={`${last}:${line}`}>
            <span>{text.slice(0, typed)}</span><span className="rest">{text.slice(typed)}</span>
          </p>
        </>
      )}
    </div>
  );
}
