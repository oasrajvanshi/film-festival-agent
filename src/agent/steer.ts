// Steering a recommendation in plain words: "keep her seats", "do it by video", "skip the buses".
// The organizer's sentence only changes which way is chosen and which steps are ticked. It never
// adds a step Usher can't carry out, and nothing is sent until a person presses Approve.
// With a model available the sentence goes to it; otherwise (and if the model fails) simple
// word rules do the same job for the common cases.
import type { LlmClient } from '../llm';

export interface SteerItem { key: string; text: string }
export interface SteerOption { key: string; name: string; plain?: string; items: SteerItem[] }
export interface SteerProblem { id: string; title: string; options: SteerOption[] }
/** The current plan: the way chosen for each problem, and the ticked steps as "<problem id>:<step key>". */
export interface SteerPlan { choice: Record<string, string>; on: string[] }
export interface SteerResult extends SteerPlan { reply: string; understood: boolean }

const STOP = new Set(['the', 'and', 'her', 'his', 'their', 'with', 'for', 'from', 'that', 'this', 'into', 'onto', 'at', 'to', 'of', 'in', 'on', 'a', 'an',
  'by', 'is', 'are', 'be', 'it', 'its', 'all', 'min', 'later', 'people', 'person', 'tell', 'send', 'who', 'what', 'them', 'they', 'she', 'he', 'please', 'just', 'only', 'one']);
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9&' ]+/g, ' ').split(/\s+/).map(w => w.replace(/'s$/, '')).filter(w => w.length > 2 && !STOP.has(w));
const stem = (w: string) => w.replace(/(ing|ed|es|s)$/, '');
const overlap = (a: string[], b: string[]) => { const sb = new Set(b.map(stem)); return a.filter(w => sb.has(stem(w))).length; };

/** Words that point to a way, beyond the words in its name. */
const HINTS: Record<string, string[]> = {
  video: ['video', 'screen', 'remote', 'remotely', 'zoom', 'online', 'stream'],
  swap: ['replace', 'stand', 'stands', 'instead', 'backup', 'step', 'steps'],
  shift: ['delay', 'later', 'push', 'move', 'shift', 'postpone'],
  keep: ['keep', 'nothing', 'same', 'stay', 'don\'t move', 'no delay'],
};
const NEG = /\b(don'?t|do not|no|not|skip|without|leave out|hold off on|hold off|drop|cancel|never|stop|exclude|keep (?:her|his|their|the) )\b/;
const POS = /\b(also|add|include|do|and|plus|still|yes|tick)\b/;

/** Plain word rules, used when there is no model. Returns understood: false when nothing matched. */
export function steerByRules(text: string, problems: SteerProblem[], plan: SteerPlan): SteerResult {
  const choice = { ...plan.choice };
  const on = new Set(plan.on);
  const said = text.toLowerCase();
  const notes: string[] = [];
  // 1. A different way, if the sentence points at one clearly.
  for (const p of problems) {
    let best: { o: SteerOption; score: number } | null = null;
    for (const o of p.options) {
      const hint = HINTS[o.key] ?? [];
      const score = overlap(words(said), words(o.name)) * 2 + hint.filter(h => said.includes(h)).length * 2;
      if (score > 0 && (!best || score > best.score)) best = { o, score };
    }
    if (best && best.score >= 2 && choice[p.id] !== best.o.key) {
      // Only switch on a clause that isn't negated ("not by video" shouldn't pick video).
      const hit = [...words(best.o.name), ...(HINTS[best.o.key] ?? [])].find(w => said.includes(w));
      const before = hit ? said.slice(0, said.indexOf(hit)) : '';
      if (!NEG.test(before.split(/[,.;]| but /).pop() ?? '')) {
        const was = p.options.find(o => o.key === choice[p.id]);
        for (const i of was?.items ?? []) on.delete(`${p.id}:${i.key}`);
        choice[p.id] = best.o.key;
        for (const i of best.o.items) on.add(`${p.id}:${i.key}`);
        notes.push(`switched to “${best.o.name}”`);
      }
    }
  }
  // 2. Steps named in a clause: negated ones come off, others go on.
  const clauses = said.split(/[,.;]|\bbut\b|\band then\b|\band (?=(?:don'?t|do not|skip|also|add|no|leave|drop|keep|hold|include|still|cancel)\b)/).map(c => c.trim()).filter(Boolean);
  const off: string[] = []; const added: string[] = [];
  for (const c of clauses) {
    const neg = NEG.test(c);
    if (!neg && !POS.test(c)) continue;
    const cw = words(c.replace(NEG, ' '));
    for (const p of problems) {
      const o = p.options.find(x => x.key === choice[p.id]);
      if (!o) continue;
      let best: { i: SteerItem; n: number } | null = null;
      for (const i of o.items) { const n = overlap(cw, words(i.text)); if (n > 0 && (!best || n > best.n)) best = { i, n }; }
      if (!best) continue;
      const k = `${p.id}:${best.i.key}`;
      if (neg && on.has(k)) { on.delete(k); off.push(best.i.text); }
      else if (!neg && !on.has(k)) { on.add(k); added.push(best.i.text); }
    }
  }
  if (off.length) notes.push(`left out “${off.join('”, “')}”`);
  if (added.length) notes.push(`added “${added.join('”, “')}”`);
  const understood = notes.length > 0;
  return {
    choice, on: [...on], understood,
    reply: understood ? `Done: I ${notes.join(', and ')}. Check the calendar, then approve.` : 'I couldn’t match that to a step. Name the step, for example “skip the seats” or “do it by video”.',
  };
}

/** Ask the model to re-tick the plan; falls back to the word rules if it fails or answers badly. */
export async function steer(text: string, problems: SteerProblem[], plan: SteerPlan, llm: LlmClient | null): Promise<SteerResult> {
  const rules = steerByRules(text, problems, plan);
  if (!llm) return rules;
  const brief = problems.map(p => ({
    id: p.id, problem: p.title, chosen: plan.choice[p.id] ?? null,
    ways: p.options.map(o => ({ key: o.key, name: o.name, steps: o.items.map(i => ({ key: i.key, text: i.text, ticked: plan.on.includes(`${p.id}:${i.key}`) })) })),
  }));
  try {
    const raw = await llm.chat([
      { role: 'system', content: 'You are Usher, a film festival operations agent. The organizer is adjusting your recommendation. You may only choose one of the listed ways per problem and tick or untick its listed steps. You cannot add new steps or send anything. Reply with JSON only: {"choice": {"<problem id>": "<way key>"}, "ticked": {"<problem id>": ["<step key>", ...]}, "reply": "<one short sentence in first person saying what you changed, or what you cannot do>"}' },
      { role: 'user', content: `Plan: ${JSON.stringify(brief)}\nOrganizer says: ${text.slice(0, 400)}` },
    ], { json: true });
    const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { choice?: Record<string, string>; ticked?: Record<string, string[]>; reply?: string };
    const choice = { ...plan.choice }; const on = new Set(plan.on);
    for (const p of problems) {
      const key = j.choice?.[p.id];
      const o = p.options.find(x => x.key === (key && p.options.some(y => y.key === key) ? key : choice[p.id]));
      if (!o) continue;
      if (o.key !== choice[p.id]) for (const x of p.options) for (const i of x.items) on.delete(`${p.id}:${i.key}`);
      choice[p.id] = o.key;
      const t = j.ticked?.[p.id];
      if (Array.isArray(t)) { for (const i of o.items) on.delete(`${p.id}:${i.key}`); for (const k of t) if (o.items.some(i => i.key === k)) on.add(`${p.id}:${k}`); }
    }
    const reply = typeof j.reply === 'string' && j.reply.trim() ? j.reply.trim().slice(0, 240) : rules.reply;
    return { choice, on: [...on], reply, understood: true };
  } catch {
    return rules;
  }
}
