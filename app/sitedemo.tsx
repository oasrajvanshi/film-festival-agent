'use client';
// The landing page's "new plan" section, shown as the product itself: the
// alert, the recommendation with its checklist, the calendar preview moving
// events, one approval, and the message an attendee receives. It plays when
// it scrolls into view and loops, always forward (old plan to new plan).

import { useEffect, useRef, useState } from 'react';

const VENUES = ['Boulder Theater', 'Macky Auditorium', 'Canyon Theater', 'eTown Hall'];
const T0 = 13 * 60, T1 = 19 * 60;
const m = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
const top = (hm: string) => ((m(hm) - T0) / (T1 - T0)) * 100;
const h12 = (hm: string) => `${Number(hm.slice(0, 2)) % 12 || 12}:${hm.slice(3)}`;
const add = (hm: string, d: number) => { const t = m(hm) + d; return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };

interface Ev { col: number; t: string; s: string; e: string; img: string; move?: number; faces?: string[]; swap?: boolean }
const EVENTS: Ev[] = [
  { col: 0, t: 'The Weight of Snow', s: '13:00', e: '14:30', img: 'f-07', faces: ['FH'] },
  { col: 0, t: 'Low Sun', s: '15:00', e: '16:40', img: 'f-13', move: 15 },
  { col: 0, t: 'Borrowed Light', s: '17:30', e: '18:50', img: 'f-19' },
  { col: 1, t: 'Saltwater Hymns', s: '13:00', e: '14:40', img: 'f-24' },
  { col: 1, t: 'Soft Animals', s: '15:00', e: '16:30', img: 'f-30', move: 15 },
  { col: 1, t: 'Every Kind of Weather', s: '17:30', e: '18:55', img: 'f-36' },
  { col: 2, t: 'Documentary Ethics', s: '13:30', e: '14:30', img: 'talk-speaker', faces: ['NT', 'YH'] },
  { col: 2, t: 'Cinema Café: Producers', s: '16:00', e: '17:00', img: 'talk-stage', faces: ['PK', 'LP'], swap: true },
  { col: 3, t: 'Night Swimmers', s: '15:00', e: '16:20', img: 'f-02', move: 15, faces: ['SW'] },
  { col: 3, t: 'Copper Valley', s: '17:30', e: '18:55', img: 'f-08' },
];

// The product's own flow: the alert, Usher recommends, two ways to fix it (one is Usher's pick),
// the chosen way with its steps already ticked, Approve, then the calendar moves and a phone lights up.
const STEPS = [
  { at: 0 },      // 0 the alert
  { at: 700 },    // 1 arrow down
  { at: 1100 },   // 2 the Usher recommends button
  { at: 1700 },   // 3 button pressed
  { at: 2000 },   // 4 arrow down
  { at: 2400 },   // 5 two ways to fix it
  { at: 3300 },   // 6 Usher's pick is chosen; the other way shrinks to one line
  { at: 3800 },   // 7 its steps, already ticked
  { at: 4500 },   // 8 Approve appears
  { at: 5100 },   // 9 Approve pressed
  { at: 5400 },   // 10 arrow to the calendar
  { at: 5900 },   // 11 the calendar appears
  { at: 6600 },   // 12 events move, the guest swaps
  { at: 8100 },   // 13 the attendee's phone lights up
];
const LOOP = 11600;

export function PlanDemo() {
  const box = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(-1);
  const [snap, setSnap] = useState(false);
  // Usher the guide talks the visitor through each step (app/guide.tsx).
  useEffect(() => { if (step >= 0) window.dispatchEvent(new CustomEvent('usher:plan-step', { detail: step })); }, [step]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { setStep(13); return; }
    let timers: ReturnType<typeof setTimeout>[] = [];
    let loop: ReturnType<typeof setInterval> | null = null;
    const play = () => {
      timers.forEach(clearTimeout); timers = [];
      setSnap(true); setStep(-1);
      timers.push(setTimeout(() => setSnap(false), 60));
      STEPS.forEach((st, i) => timers.push(setTimeout(() => setStep(i), st.at + 120)));
    };
    // It starts only once it is properly in view: the page asks for it ('pd-play') when the
    // section reaches the top of the screen, or it starts by itself once most of it is visible.
    // After the first full run it tells the page ('pd-done'), which lets scrolling go on.
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      play(); loop = setInterval(play, LOOP);
      timers.push(setTimeout(() => window.dispatchEvent(new Event('pd-done')), STEPS[STEPS.length - 1].at + 900));
    };
    window.addEventListener('pd-play', start);
    const io = new IntersectionObserver(([e]) => {
      if (!started) { if (e.intersectionRatio >= 0.35) start(); return; }
      if (e.isIntersecting && !loop) { play(); loop = setInterval(play, LOOP); }
      if (!e.isIntersecting && loop) { clearInterval(loop); loop = null; timers.forEach(clearTimeout); }
    }, { threshold: [0, 0.35] });
    io.observe(el);
    return () => { window.removeEventListener('pd-play', start); io.disconnect(); if (loop) clearInterval(loop); timers.forEach(clearTimeout); };
  }, []);
  const moved = step >= 12;
  const items = ['Start 3 screenings 15 min later', 'Send 21 people their new time', 'Ravi Castellanos takes Dana’s seat'];
  return (
    <div ref={box} className={`pd${snap ? ' snap' : ''}`} data-lve-skip aria-label="Usher suggesting a new plan, shown in the product">
      <div className="pd-flow">
        {/* 1. the alert the agent raised */}
        <div className={`pd-alert${step >= 0 ? ' in' : ''}`}>
          <span className="pd-ic">!</span>
          <span className="pd-alert-t"><b>Snow 1:00 to 7:00 pm</b><small>Day 1 · and Dana Whitfield can't make it</small></span>
        </div>
        <Arrow on={step >= 1} />
        {/* 2. the agent's recommendation */}
        <span className={`pd-btn${step >= 2 ? ' in' : ''}${step === 3 ? ' press' : ''}${step >= 4 ? ' on' : ''}`}><i>✦</i> Usher recommends</span>
        <Arrow on={step >= 4} />
      </div>

      {/* 3. its checklist, then Approve */}
      <aside className={`pd-rec${step >= 5 ? ' in' : ''}${step >= 6 ? ' picked' : ''}`}>
        {/* the decision: a way (Usher's pick marked); once chosen, the other shrinks to one line */}
        <div className="pd-way on"><i />Start 15 min later, Ravi steps in<em>My pick</em></div>
        {/* the details: what Usher will do for that way, already ticked, tucked under it */}
        <ul className={`pd-well${step >= 7 ? ' in' : ''}`}>
          {items.map(t => <li key={t} className="on"><i>✓</i>{t}</li>)}
        </ul>
        <div className="pd-way pd-way-other"><i />Keep the times, Dana joins by video</div>
        <span className={`pd-approve${step >= 8 ? ' in' : ''}${step === 9 ? ' press' : ''}${step >= 10 ? ' done' : ''}`}>
          {step >= 10 ? 'Approved' : 'Approve 3 steps'}
        </span>
      </aside>

      {/* 4. from Approve across to the calendar (down on a phone) */}
      <svg className={`pd-arrow pd-arrow-side${step >= 10 ? ' on' : ''}`} viewBox="0 0 56 24" aria-hidden="true">
        <path pathLength={1} d="M2 12 H50" /><path className="hd" d="M44 5 L52 12 L44 19" />
      </svg>
      <span className="pd-arrow-phone"><Arrow on={step >= 10} /></span>

        {/* the calendar previewing the plan */}
        <div className={`pd-cal${step >= 11 ? ' in' : ''}${moved ? ' moved' : ''}`}>
          <div className="pd-head"><span />{VENUES.map(v => <span key={v}>{v}</span>)}</div>
          <div className="pd-body">
            <div className="pd-hours">{[13, 14, 15, 16, 17, 18].map(h => <b key={h} style={{ top: `${((h * 60 - T0) / (T1 - T0)) * 100}%` }}>{h % 12 || 12} pm</b>)}</div>
            {VENUES.map((v, col) => (
              <div className="pd-col" key={v}>
                {EVENTS.filter(e => e.col === col && e.move).map(e => (
                  <div key={`g${e.t}`} className={`pd-ghost${moved ? ' on' : ''}`} style={{ top: `${top(e.s)}%`, height: `calc(${top(e.e) - top(e.s)}% - 3px)` }} />
                ))}
                {EVENTS.filter(e => e.col === col).map(e => {
                  const s = moved && e.move ? add(e.s, e.move) : e.s;
                  const en = moved && e.move ? add(e.e, e.move) : e.e;
                  return (
                    <div key={e.t} className={`pd-ev${e.move || e.swap ? ' hot' : ''}${moved && (e.move || e.swap) ? ' lit' : ''}`} style={{ top: `${top(s)}%`, height: `calc(${top(en) - top(s)}% - 3px)` }}>
                      <div className="pd-ev-main">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/hl/ev/${e.img}.jpg`} alt="" />
                        <span><b>{e.t}</b><small>{moved && e.move ? <><s>{h12(e.s)}</s> {h12(s)}</> : h12(s)}</small></span>
                      </div>
                      {e.faces && (
                        <span className={`pd-faces${e.swap && moved ? ' swapped' : ''}`}>
                          {e.swap && <i className="in">YH</i>}
                          {e.faces.map(f => <i key={f} className={e.swap && f === 'PK' ? 'out' : ''}>{f}</i>)}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

      {/* what an attendee sees once it is approved */}
      <div className={`pd-phone${step >= 13 ? ' in' : ''}`}>
        <span className="pd-phone-app">Usher · now</span>
        <b>Night Swimmers now starts at 3:15 pm</b>
        <small>Your seat is held. Leave 15 minutes early; the shuttle is running late.</small>
      </div>
    </div>
  );
}

/** A short arrow pointing down that draws itself when `on`. */
function Arrow({ on }: { on: boolean }) {
  return (
    <svg className={`pd-arrow pd-arrow-down${on ? ' on' : ''}`} viewBox="0 0 24 40" aria-hidden="true">
      <path pathLength={1} d="M12 2 V34" /><path className="hd" d="M5 28 L12 36 L19 28" />
    </svg>
  );
}
