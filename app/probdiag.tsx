'use client';
// The two problems on the landing page, drawn as small diagrams (after LangChain's framework cards):
// one change rippling out into three knock-ons, and one screening that exists in four versions.
// Lines draw themselves and nodes come in when the diagram scrolls into view.

import { useEffect, useRef, useState, type ReactNode } from 'react';

function useInView<T extends Element>(threshold = 0.35) {
  const ref = useRef<T>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { setOn(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setOn(true); io.disconnect(); } }, { threshold });
    io.observe(el);
    return () => io.disconnect();
  }, [threshold]);
  return [ref, on] as const;
}

/** A node: a rounded pill with a bold line and an optional small line under it. */
function Node({ x, y, w, h, title, sub, tone = 'plain', delay = 0, badge, icon }: {
  x: number; y: number; w: number; h: number; title: string; sub?: string; tone?: 'plain' | 'hot' | 'cause' | 'stale' | 'fresh'; delay?: number; badge?: string; icon?: ReactNode;
}) {
  return (
    <g className={`pg-node t-${tone}`} style={{ transitionDelay: `${delay}ms` }}>
      <rect x={x - w / 2} y={y - h / 2} width={w} height={h} rx={h > 50 ? 14 : h / 2} />
      {icon && <g className="pg-icon" transform={`translate(${x - w / 2 + 20} ${y - 9})`}>{icon}</g>}
      <text className="pg-t" x={icon ? x + 10 : x} y={sub ? y - 3 : y + 5} textAnchor="middle">{title}</text>
      {sub && <text className="pg-s" x={x} y={y + 17} textAnchor="middle">{sub}</text>}
      {badge && <g className="pg-badge"><rect x={x + w / 2 - 74} y={y - h / 2 - 12} width={84} height={24} rx={12} /><text x={x + w / 2 - 32} y={y - h / 2 + 4} textAnchor="middle">{badge}</text></g>}
    </g>
  );
}
const Line = ({ d, tone = 'plain', delay = 0 }: { d: string; tone?: 'plain' | 'hot' | 'stale'; delay?: number }) => (
  <path className={`pg-line t-${tone}`} d={d} pathLength={1} style={{ transitionDelay: `${delay}ms` }} />
);

/** One change, three knock-ons, drawn the way the product draws things: the cause is an alert card
 *  (as in the organizer's "Needs you"), thin red connectors run down from it, and each knock-on is a
 *  small white card wearing a clay sticker in the mascot's style. The cause sits on its photo. */
export const ICONS = {
  snow: <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M9 1v16M2.1 5l13.8 8M2.1 13l13.8-8" /><path d="M6.5 2.2 9 4l2.5-1.8M6.5 15.8 9 14l2.5 1.8M2.4 8.2l2.7 0.8-.3 2.9M15.6 8.2l-2.7.8.3 2.9" /></g>,
  plane: <path fill="currentColor" d="M17.2 7.6c.9.3.9 2.5 0 2.8l-5 1.3-3.3 5.8H7.2l1.6-5.4-4.3.8-1.5 1.9H1.7l.9-3.8-.9-3.8H3l1.5 1.9 4.3.8-1.6-5.4h1.7l3.3 5.8z" />,
};
export const Glyph = ({ g }: { g: ReactNode }) => <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">{g}</svg>;

export function RippleCard({ cause, sub, effects, img, icon, focus }: { cause: string; sub: string; img: string; icon: ReactNode; effects: { t: string; s: string; k: string }[];
  /** where the light falls on the photo: x, y, width, height (percent); the rest goes dark */ focus: [number, number, number, number] }) {
  const [ref, on] = useInView<HTMLElement>();
  const [fx, fy, fw, fh] = focus;
  return (
    <article ref={ref} className={`pg-card rp s-prob-item${on ? ' on' : ''}`} data-spot-host>
      <div className="rp-pic" aria-hidden="true" data-spot data-sx={fx} data-sy={fy} data-follow="0.5"
        style={{ backgroundImage: `url(${img})`, backgroundPosition: `${fx}% ${fy}%`, ['--sx' as string]: `${fx}%`, ['--sy' as string]: `${fy}%`, ['--sw' as string]: `${fw}%`, ['--sh' as string]: `${fh}%`, ['--dim' as string]: '0.82' }}>
        <i className="s-flash" />
      </div>
      <div className="rp-cause">
        <span className="rp-ic"><Glyph g={icon} /></span>
        <span className="rp-cause-t"><b>{cause}</b><small>{sub}</small></span>
      </div>
      <div className="rp-tree" aria-hidden="true"><i className="rp-stem" /><i className="rp-bar" /></div>
      <ul className="rp-fx">
        {effects.map((e, i) => (
          <li key={e.t} style={{ transitionDelay: `${620 + i * 130}ms` }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="rp-sticker" src={`/hl/sticker/${e.k}.webp`} alt="" width={56} height={56} />
            <b>{e.t}</b><span>{e.s}</span>
          </li>
        ))}
      </ul>
    </article>
  );
}

const TOOLS: { x: number; y: number; name: string; dot: string; value: string; tone: 'stale' | 'fresh' }[] = [
  { x: 180, y: 86, name: 'Google Sheet', dot: '#21a464', value: '3:15 pm', tone: 'fresh' },
  { x: 180, y: 294, name: 'Email', dot: '#ea4335', value: '3:00 pm', tone: 'stale' },
  { x: 920, y: 86, name: 'Word brief', dot: '#2b7cd3', value: '3:00 pm', tone: 'stale' },
  { x: 920, y: 294, name: 'WhatsApp', dot: '#25d366', value: '“Still 3:00?”', tone: 'stale' },
];

const PY = [60, 150, 450, 540];

/** One screening, four versions: the same event told four ways, only one of them current. */
export function VersionsDiagram() {
  const [ref, on] = useInView<HTMLDivElement>();
  const node = (t: typeof TOOLS[number], i: number, x = t.x, y = t.y) => (
    <g key={t.name} className={`pg-node pg-tool t-${t.tone}`} style={{ transitionDelay: `${500 + i * 140}ms` }}>
      <rect x={x - 120} y={y - 38} width={240} height={76} rx={14} />
      <circle cx={x - 96} cy={y - 14} r={5} fill={t.dot} />
      <text className="pg-s pg-tool-n" x={x - 84} y={y - 9}>{t.name}</text>
      <text className="pg-t pg-tool-v" x={x - 102} y={y + 20}>{t.value}</text>
    </g>
  );
  return (
    <div ref={ref} className={`pg-card pg-wide s-prob-item${on ? ' on' : ''}`} aria-label="Low Sun on Saturday: the sheet says 3:15 pm, the email, the Word brief and the volunteers' chat still say 3:00 pm">
      <div className="pg-stage">
        {/* laptop: the event in the middle, the four tools around it */}
        <svg className="pg-h" viewBox="0 0 1100 380" aria-hidden="true">
          {TOOLS.map((t, i) => <Line key={t.name} tone={t.tone === 'fresh' ? 'plain' : 'stale'} delay={250 + i * 110}
            d={`M${t.x < 550 ? t.x + 120 : t.x - 120} ${t.y} C ${t.x < 550 ? 420 : 680} ${t.y}, ${t.x < 550 ? 400 : 700} 190, ${t.x < 550 ? 420 : 680} 190`} />)}
          <Node x={550} y={190} w={260} h={84} title="Low Sun" sub="Saturday · Boulder Theater" tone="cause" badge="4 versions" />
          {TOOLS.map((t, i) => node(t, i))}
        </svg>
        {/* phone: a spine down the left, the event in the middle, two tools above it and two below */}
        <svg className="pg-v" viewBox="0 0 360 600" aria-hidden="true">
          <Line d="M26 60 L26 540" tone="plain" delay={200} />
          {TOOLS.map((t, i) => { const y = PY[i]; return <Line key={t.name} tone={t.tone === 'fresh' ? 'plain' : 'stale'} delay={300 + i * 110} d={`M26 ${y} L60 ${y}`} />; })}
          <Line d="M26 300 L50 300" tone="plain" delay={300} />
          <Node x={205} y={300} w={300} h={84} title="Low Sun" sub="Saturday · Boulder Theater" tone="cause" badge="4 versions" />
          {TOOLS.map((t, i) => node(t, i, 180, PY[i]))}
        </svg>
      </div>
      <div className="pg-legend">
        <span><i className="fresh" />Current</span>
        <span><i className="stale" />Out of date</span>
      </div>
    </div>
  );
}
