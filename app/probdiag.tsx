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
function Node({ x, y, w, h, title, sub, tone = 'plain', delay = 0, badge }: {
  x: number; y: number; w: number; h: number; title: string; sub?: string; tone?: 'plain' | 'hot' | 'cause' | 'stale' | 'fresh'; delay?: number; badge?: string;
}) {
  return (
    <g className={`pg-node t-${tone}`} style={{ transitionDelay: `${delay}ms` }}>
      <rect x={x - w / 2} y={y - h / 2} width={w} height={h} rx={h > 50 ? 14 : h / 2} />
      <text className="pg-t" x={x} y={sub ? y - 3 : y + 5} textAnchor="middle">{title}</text>
      {sub && <text className="pg-s" x={x} y={y + 17} textAnchor="middle">{sub}</text>}
      {badge && <g className="pg-badge"><rect x={x + w / 2 - 74} y={y - h / 2 - 12} width={84} height={24} rx={12} /><text x={x + w / 2 - 32} y={y - h / 2 + 4} textAnchor="middle">{badge}</text></g>}
    </g>
  );
}
const Line = ({ d, tone = 'plain', delay = 0 }: { d: string; tone?: 'plain' | 'hot' | 'stale'; delay?: number }) => (
  <path className={`pg-line t-${tone}`} d={d} pathLength={1} style={{ transitionDelay: `${delay}ms` }} />
);

/** One change, three knock-ons: the cause on top, dotted lines down to what it touches. */
export function RippleCard({ label, title, note, cause, effects, icon }: {
  label: string; title: string; note: string; cause: string; icon: ReactNode;
  effects: [string, string][];
}) {
  const [ref, on] = useInView<HTMLElement>();
  const xs = [96, 260, 424];
  return (
    <article ref={ref} className={`pg-card s-prob-item${on ? ' on' : ''}`}>
      <div className="pg-stage">
        <svg viewBox="0 0 520 250" role="img" aria-label={`${cause}: ${effects.map(e => `${e[0]} ${e[1]}`).join(', ')}`}>
          {xs.map((x, i) => <Line key={x} tone="hot" delay={350 + i * 120} d={`M260 66 C260 120, ${x} 110, ${x} 164`} />)}
          <Node x={260} y={44} w={250} h={44} title={cause} tone="cause" />
          {effects.map(([t, s], i) => <Node key={t} x={xs[i]} y={196} w={150} h={58} title={t} sub={s} tone="hot" delay={700 + i * 140} />)}
        </svg>
      </div>
      <div className="pg-cap">
        <p className="pg-k"><span className="pg-ic">{icon}</span>{label}</p>
        <h3>{title}</h3>
        <p className="pg-note">{note}</p>
      </div>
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
