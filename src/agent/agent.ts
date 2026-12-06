// The agent loop: Trigger → Understand → Decide → Act or ask → Log.
// Public or outbound actions wait in the approval queue.

import type { Festival, FestivalEvent } from '../core/types';
import type { LlmClient } from '../llm/ollama';
import { AuditLog, type Actor } from './log';
import { PROFILES, profileOf } from '../access/profiles';
import { clock } from '../core/time';
import { gateFor, type Action, type QueueItem } from './approvals';
import { diffSchedules, planPropagation, describeChange } from './propagate';
import { findGuestClashes, findOrphanedQas, otherFlags } from './conflicts';
import { recordScan, type ScanResult } from '../rules/access';
import { answerQuestion, type Answer } from './answer';
import { handleVendorAlert, type VendorAlert } from './vendors';
import { planVoteForm } from './voting';
import { buildBrief, briefText } from './briefs';
import { suggestRedirects, venueView } from './crowd';
import { polishMessages } from './phrase';
import { checkArrival, dayAt, lateGuests, welcomeNote, type ArrivalResult } from './presence';
import { assessWeather, planWeather, riskSummary, type WeatherHour, type WeatherRisk } from './weather';

/** What a person decided before, so the agent can remind them next time. */
export interface Decision { actionId: string; kind: string; title: string; status: 'approved' | 'rejected'; by: string; at: string; note?: string; recipients: number }

export interface Delivery { actionId: string; personId: string; channel: string; subject: string; body: string; at: string }

export interface SortedFlag { id: string; title: string; by: string; at: string; how: string }

/** How Usher marks a flag it cleared because the sheet no longer has the problem. */
export const FIXED_IN_SHEET = 'Fixed in the sheet';

export class FestivalAgent {
  log: AuditLog;
  queue: QueueItem[] = [];
  outbox: Delivery[] = [];
  flags: Action[] = [];
  /** Flags a person has sorted out. Their ids are never raised again. */
  sorted: SortedFlag[] = [];
  changeFeed: string[] = [];
  memory: Decision[] = [];
  /** The schedule people were last told about, while a sheet change is waiting for approval.
   *  Sheet syncs plan people-facing messages from this, so a cell put back cancels its message
   *  and two edits to one event become one net change. null: nothing waiting. */
  announced: FestivalEvent[] | null = null;
  private runs = 0;
  /** The person signed in on this device or request, so the log can name their profile. Not saved. */
  actor: Actor | null = null;

  /** Name a person who acted, with their profile: the signed-in person, someone in the festival data, or the fallback. */
  who(name: string | undefined, fallback?: string): Actor {
    const n = (name ?? '').trim() || 'Someone';
    if (this.actor && this.actor.name === n) return this.actor;
    if (/^(organizer|dashboard)$/i.test(n)) return this.actor ?? { name: 'Organizer', role: 'Organizer' };
    const p = this.f.people.find(x => x.name === n);
    const role = p ? PROFILES.find(x => x.kind === profileOf(p))?.label : fallback;
    return role ? { name: n, role } : { name: n };
  }

  constructor(public f: Festival, private llm: LlmClient | null = null, private now: () => string = () => new Date().toISOString()) {
    this.log = new AuditLog(now);
  }

  private run(kind: string) { return `run-${++this.runs}-${kind}`; }

  /** Gate and either run or queue each action. */
  private dispatch(runId: string, actions: Action[]) {
    for (const a of actions) {
      const gate = gateFor(a);
      if (gate === 'auto') {
        this.log.add(runId, 'act', a.title, { actionId: a.id, kind: a.kind });
        this.execute(a);
      } else if (gate === 'needs_approval') {
        this.queue.push({ action: a, runId, status: 'pending' });
        this.log.add(runId, 'ask', `Approval needed: ${a.title}`, { actionId: a.id, kind: a.kind, recipients: a.messages?.length ?? 0 });
      } else {
        this.log.add(runId, 'error', `Blocked by policy: ${a.title}`, { actionId: a.id });
      }
    }
  }

  private execute(a: Action) {
    if (a.kind === 'flag') {
      // A flag someone already sorted out, or one already showing, is not raised again.
      // One Usher settled because the sheet was fixed can come back if the sheet breaks again.
      if (!this.sorted.some(x => x.id === a.id && x.how !== FIXED_IN_SHEET) && !this.flags.some(x => x.id === a.id)) this.flags.push(a);
      return;
    }
    if (a.kind === 'update_website') {
      const p = a.payload as { after: FestivalEvent | null };
      this.changeFeed.push(`Website updated: ${a.rationale}`);
      void p;
    }
    for (const m of a.messages ?? []) {
      this.outbox.push({ actionId: a.id, personId: m.personId, channel: m.channel, subject: m.subject, body: m.body, at: this.now() });
    }
  }

  // --- Triggers ---------------------------------------------------------

  /** A schedule-grid edit: staff saved a new version of the grid. */
  async onGridEdit(newEvents: FestivalEvent[], editedBy = 'staff', opts: { peopleFacing?: boolean } = {}) {
    const runId = this.run('grid');
    const changes = diffSchedules(this.f.events, newEvents);
    this.log.add(runId, 'trigger', `Grid edited by ${editedBy}: ${changes.length} change(s)`, { changes: changes.map(c => ({ id: c.eventId, fields: c.fields })) }, this.who(editedBy));
    // Plan against the old state for "who was affected", then commit the new grid.
    const planned: Action[] = [];
    for (const c of changes) {
      const desc = describeChange(this.f, c);
      this.log.add(runId, 'understand', desc, { eventId: c.eventId });
      planned.push(...planPropagation(this.f, c));
      this.changeFeed.push(desc);
    }
    const clashesBefore = new Set(findGuestClashes(this.f).map(k => `${k.guestId}|${k.a.id}|${k.b.id}`));
    const flagsBefore = new Set(otherFlags(this.f).map(k => k.id));
    this.f.events = newEvents;
    for (const k of findGuestClashes(this.f)) {
      if (clashesBefore.has(`${k.guestId}|${k.a.id}|${k.b.id}`)) continue;
      planned.push({ id: `clash-${k.guestId}-${k.a.id}-${k.b.id}`, kind: 'flag', title: `Guest clash: ${k.guestName}`, rationale: k.summary, payload: k });
    }
    for (const k of otherFlags(this.f)) {
      if (flagsBefore.has(k.id)) continue;
      planned.push({ ...k, kind: 'flag' });
    }
    for (const q of findOrphanedQas(this.f)) {
      planned.push({ id: `orphan-${q.id}`, kind: 'flag', title: `Q&A left behind: ${q.title}`, rationale: 'Its screening moved but the Q&A did not.', payload: { eventId: q.id } });
    }
    if (opts.peopleFacing === false) planned.splice(0, planned.length, ...planned.filter(a => a.kind !== 'notify_people' && a.kind !== 'update_website'));
    this.mergeOutbound(runId, planned);
    for (const a of planned) if (a.messages && this.llm) a.messages = await polishMessages(this.llm, a.messages);
    this.log.add(runId, 'decide', `${planned.length} action(s) planned`, { actions: planned.map(a => ({ id: a.id, kind: a.kind, gate: gateFor(a) })) });
    this.dispatch(runId, planned);
    return { runId, changes, actions: planned };
  }

  /**
   * The Google Sheet changed. Reference data (people, passes, tickets, shifts,
   * documents...) is replaced first, then the schedule grid goes through the
   * normal grid-edit run so the right people hear about changes.
   */
  async onSheetSync(next: Festival, by = 'Google Sheet') {
    const runId = this.run('sync');
    this.log.add(runId, 'trigger', `Sheet sync from ${by}`);
    const { events, checkIns: _c, arrivals: _a, ...rest } = next;
    void _c; void _a;
    // What the sheet says about people (arrivals, availability) can raise or settle a flag
    // without the schedule moving, so compare the flags before and after the whole sync.
    const before = new Set(otherFlags(this.f).map(k => k.id));
    const travel = new Map(this.f.people.map(p => [p.id, `${p.arrives ?? ''}|${p.departs ?? ''}|${p.travelNote ?? ''}`]));
    const people: string[] = [];
    for (const p of rest.people ?? []) {
      const was = travel.get(p.id);
      if (was !== undefined && was !== `${p.arrives ?? ''}|${p.departs ?? ''}|${p.travelNote ?? ''}`) {
        const line = `${p.name}'s travel changed in the sheet${p.arrives ? `: now arrives ${p.arrives.slice(5, 10).replace('-', '/')} ${clock(p.arrives)}` : ''}${p.travelNote ? ` (${p.travelNote})` : ''}`;
        people.push(line);
        this.log.add(runId, 'understand', line, { personId: p.id });
        this.changeFeed.push(line);
      }
    }
    Object.assign(this.f, rest);
    // People-facing messages are planned from what people were last told, not from the last read:
    // the team-only steps (briefs, staff heads-ups) run on each real edit as before.
    const baseline = this.announced ?? structuredClone(this.f.events);
    const out = await this.onGridEdit(events, by, { peopleFacing: false });
    if (out.changes.length) this.replanOutbound(runId, baseline);
    const now = otherFlags(this.f);
    const fresh = now.filter(k => !before.has(k.id) && !this.flags.some(x => x.id === k.id) && !this.sorted.some(x => x.id === k.id && x.how !== FIXED_IN_SHEET));
    if (fresh.length) this.dispatch(runId, fresh.map(k => ({ ...k, kind: 'flag' as const })));
    // A problem the sheet no longer has is settled by Usher on its own (it only clears a warning).
    const still = new Set([
      ...now.map(k => k.id),
      ...findGuestClashes(this.f).map(k => `clash-${k.guestId}-${k.a.id}-${k.b.id}`),
      ...findOrphanedQas(this.f).map(q => `orphan-${q.id}`),
    ]);
    const settled = this.flags.filter(x => /^(arrival|room|seats|shift|clash|orphan)-/.test(x.id) && !still.has(x.id));
    for (const fl of settled) this.resolveFlag(fl.id, 'Usher', FIXED_IN_SHEET);
    return { ...out, people, newFlags: fresh.map(k => k.title), settled: settled.map(x => x.title) };
  }

  /** Sheet-sync messages still waiting for approval (ids start with "sync-"). */
  pendingSync() { return this.queue.filter(q => q.status === 'pending' && q.action.id.startsWith('sync-')); }

  /**
   * Replace the waiting sheet-sync messages with one plan for the net change from what
   * people were last told. An edit put back leaves nothing to send.
   */
  private replanOutbound(runId: string, baseline: FestivalEvent[]) {
    const net = diffSchedules(baseline, this.f.events);
    const fBase = { ...this.f, events: baseline } as Festival;
    const lineOf = new Map(net.map(c => [c.eventId, describeChange(fBase, c)]));
    // A waiting message whose event still has the same net change stays as it is; the rest are withdrawn.
    const keep = new Set<string>();
    for (const q of this.pendingSync()) {
      const p = q.action.payload as { eventId?: string; change?: string } | undefined;
      if (p?.eventId && lineOf.get(p.eventId) === p.change) { keep.add(p.eventId); continue; }
      q.status = 'rejected'; q.decidedBy = 'Usher'; q.decidedAt = this.now(); q.note = 'Replaced: the sheet changed again';
      this.log.add(q.runId, 'approval', `Withdrawn by Usher: ${q.action.title} (the sheet changed again)`, { actionId: q.action.id });
    }
    if (!net.length) { this.announced = null; this.log.add(runId, 'decide', 'The sheet is back to what people were told: nothing to send'); return; }
    this.announced = baseline;
    // One message set per changed event, so the organizer can take them one at a time.
    const planned = net.filter(c => !keep.has(c.eventId)).flatMap(c => {
      const change = lineOf.get(c.eventId)!;
      return planPropagation(fBase, c).filter(a => a.kind === 'notify_people' || a.kind === 'update_website')
        .map(a => ({ ...a, id: `sync-${a.id}`, payload: { ...(a.payload as object ?? {}), eventId: c.eventId, change } }));
    });
    this.dispatch(runId, planned);
  }


  /** One step: every outbound notice in a run becomes one bundle (one message per person), and listings one update. */
  private mergeOutbound(runId: string, planned: Action[], prefix = '') {
    // One step: merge every outbound notice from this edit into one bundle,
    // one message per person, for a single approval.
    const notices = planned.filter(a => a.kind === 'notify_people');
    if (notices.length > 1) {
      const byPerson = new Map<string, NonNullable<Action['messages']>[number]>();
      for (const m of notices.flatMap(a => a.messages ?? [])) {
        const prev = byPerson.get(m.personId);
        // Keep the first change's one-line subject; say how many more are in the message.
        const more = prev ? Number(/ \+ (\d+) more$/.exec(prev.subject)?.[1] ?? 0) + 1 : 0;
        byPerson.set(m.personId, prev ? { ...prev, subject: `${prev.subject.replace(/ \+ \d+ more$/, '')} + ${more} more`, body: `${prev.body}\n\n${m.body}` } : m);
      }
      const merged: Action = { id: `${prefix}notify-${runId}`, kind: 'notify_people', title: `Notify ${byPerson.size} affected people`,
        rationale: notices.map(a => a.rationale).join(' '), messages: [...byPerson.values()] };
      planned.splice(0, planned.length, merged, ...planned.filter(a => a.kind !== 'notify_people'));
    }
    const listings = planned.filter(a => a.kind === 'update_website');
    if (listings.length > 1) {
      const merged: Action = { id: `${prefix}web-${runId}`, kind: 'update_website', title: `Update ${listings.length} public listings`,
        rationale: listings.map(a => a.rationale).join(' '), payload: listings.map(a => a.payload) };
      const at = planned.indexOf(listings[0]);
      const rest = planned.filter(a => a.kind !== 'update_website');
      rest.splice(at, 0, merged);
      planned.splice(0, planned.length, ...rest);
    }
  }

  /** Full clash sweep, e.g. on load. */
  sweepClashes() {
    const runId = this.run('sweep');
    const clashes = findGuestClashes(this.f);
    this.log.add(runId, 'trigger', 'Clash sweep');
    this.dispatch(runId, [
      ...clashes.map(k => ({ id: `clash-${k.guestId}-${k.a.id}-${k.b.id}`, kind: 'flag' as const, title: `Guest clash: ${k.guestName}`, rationale: k.summary, payload: k })),
      ...otherFlags(this.f).map(k => ({ ...k, kind: 'flag' as const })),
    ]);
    this.sweepPresence();
    return clashes;
  }

  /**
   * Flag guests who are on soon but haven't been scanned in, and clear those
   * flags by themselves once the guest arrives or the event is over.
   */
  sweepPresence(at = this.now()) {
    const late = lateGuests(this.f, at);
    const still = new Set(late.map(k => k.id));
    for (const fl of this.flags.filter(x => x.id.startsWith('noshow-') && !still.has(x.id))) {
      const g = (fl.payload as { guestId?: string } | undefined)?.guestId;
      const arr = (this.f.arrivals ?? []).find(a => a.personId === g && a.day === dayAt(this.f, at));
      this.resolveFlag(fl.id, 'Usher', arr ? `Arrived at ${clock(arr.at)}` : 'Event is over');
    }
    const fresh = late.filter(k => !this.flags.some(x => x.id === k.id) && !this.sorted.some(x => x.id === k.id));
    if (fresh.length) this.dispatch(this.run('presence'), fresh.map(k => ({ ...k, kind: 'flag' as const })));
  }

  /**
   * Someone's QR was scanned at a venue entrance. The first scan of the day is
   * their arrival: it's recorded, guests and vendors get a welcome note with
   * what they have next, and any "not here yet" flag for them clears.
   */
  onArrival(qr: string, venueId: string, at: string, scannedBy = 'door'): ArrivalResult {
    const runId = this.run('arrival');
    const res = checkArrival(this.f, qr, at);
    const day = dayAt(this.f, at);
    const id = qr.trim().split('.')[1];
    if (res.allowed && day != null && res.kind) {
      const list = (this.f.arrivals ??= []);
      list.push({ id: `a-${day}-${id}-${at.slice(11, 16).replace(':', '')}-${list.length + 1}`, personId: id, kind: res.kind, day, venueId, at, by: scannedBy, reentry: !!res.reentry });
      const note = res.reentry ? null : welcomeNote(this.f, id, res.kind, venueId, res.next);
      if (note) this.outbox.push({ actionId: `arrive-${day}-${id}`, personId: id, channel: 'app_push', subject: note.subject, body: note.body, at });
    }
    this.log.add(runId, 'act', `${res.allowed ? (res.reentry ? 'BACK IN' : 'ARRIVED') : 'DENY'} ${res.personName ?? 'unknown'} at ${venueId}: ${res.reason}`, { scannedBy, at }, this.who(scannedBy, 'Staff'));
    this.sweepPresence(at);
    return res;
  }

  onScan(qr: string, eventId: string, at: string, scannedBy = 'volunteer'): ScanResult {
    const runId = this.run('scan');
    const res = recordScan(this.f, qr, eventId, at);
    this.log.add(runId, 'act', `${res.allowed ? 'ALLOW' : 'DENY'} ${res.personName ?? 'unknown'} at ${eventId}: ${res.reason}`, { scannedBy, at }, this.who(scannedBy, 'Staff'));
    return res;
  }

  async onQuestion(question: string, askedBy = 'anonymous'): Promise<Answer> {
    const runId = this.run('question');
    const asker = this.who(askedBy);
    this.log.add(runId, 'trigger', `${asker.name} asked: "${question.slice(0, 200)}"`, { question }, asker);
    const ans = await answerQuestion(this.f, question, this.llm);
    this.log.add(runId, 'act', ans.known ? 'Answered' : "Said I don't know", { answer: ans.text, citations: ans.citations, via: ans.via });
    return ans;
  }

  onVendorAlert(alert: VendorAlert) {
    const runId = this.run('vendor');
    this.log.add(runId, 'trigger', `Vendor feed: ${alert.type}`, alert);
    const actions = handleVendorAlert(this.f, alert);
    this.log.add(runId, 'decide', `${actions.length} action(s)`, actions.map(a => a.id));
    this.dispatch(runId, actions);
    return actions;
  }

  /**
   * A guest's flight changed (live flight status or someone on the phone).
   * Their arrival time is updated, the usual delay actions are drafted, and
   * any appearance they can no longer make is flagged.
   */
  onFlightUpdate(guestId: string, flight: string, newArrival: string, arrivalVenueMin: number) {
    const guest = this.f.people.find(p => p.id === guestId);
    if (!guest) return [];
    const before = new Set(this.flags.map(fl => fl.id));
    guest.arrives = newArrival;
    if (flight && !(guest.travelNote ?? '').includes(flight)) guest.travelNote = guest.travelNote ? `${flight}, ${guest.travelNote}` : flight;
    const actions = this.onVendorAlert({ type: 'flight_delay', guestId, flight: flight || 'their flight', newArrival, arrivalVenueMin });
    const late = otherFlags(this.f).filter(k => k.id.startsWith(`arrival-${guestId}-`) && !before.has(k.id));
    this.dispatch(this.run('flight'), late.map(k => ({ ...k, kind: 'flag' as const })));
    return [...actions, ...late];
  }

  /** A weather forecast arrived (live or a demo scenario). Only new risk windows produce actions. */
  async onWeather(hours: WeatherHour[], source: string) {
    const runId = this.run('weather');
    const risks = assessWeather(hours);
    this.log.add(runId, 'trigger', `Weather forecast from ${source}: ${hours.length} hours`, { risks: risks.map(riskSummary) });
    const seen = new Set(this.flags.map(fl => (fl.payload as { risk?: WeatherRisk } | undefined)?.risk).filter(Boolean).map(r => `${r!.hazard}|${r!.from}`));
    const fresh = risks.filter(r => !seen.has(`${r.hazard}|${r.from}`));
    this.log.add(runId, 'understand', fresh.length ? fresh.map(riskSummary).join('; ') : 'No new weather risks', {});
    const actions = planWeather(this.f, fresh, source);
    for (const a of actions) if (a.messages && this.llm && a.kind === 'notify_people') a.messages = await polishMessages(this.llm, a.messages);
    this.log.add(runId, 'decide', `${actions.length} action(s)`, actions.map(a => a.id));
    this.dispatch(runId, actions);
    return { risks, fresh, actions };
  }

  proposeVoteForm(eventId: string) {
    const runId = this.run('vote');
    const a = planVoteForm(this.f, eventId);
    if (a) this.dispatch(runId, [a]);
    return a;
  }

  brief(personId: string, at: string) {
    return briefText(buildBrief(this.f, personId, at, this.changeFeed));
  }

  crowd(at: string) {
    return { venues: venueView(this.f, at), redirects: suggestRedirects(this.f, at) };
  }

  // --- People sorting out flags ------------------------------------------

  /** A person marks a flag as sorted. It leaves Needs attention and is not raised again. */
  resolveFlag(id: string, by: string, how = 'Marked as sorted') {
    const fl = this.flags.find(x => x.id === id);
    if (!fl) return null;
    this.flags = this.flags.filter(x => x.id !== id);
    const done: SortedFlag = { id, title: fl.title, by, at: this.now(), how };
    this.sorted.push(done);
    this.log.add(this.run('sorted'), 'act', `${by} sorted out "${fl.title}": ${how}`, { flagId: id }, by === 'Usher' ? undefined : this.who(by));
    return done;
  }

  /** Give an uncovered shift to a volunteer who is free, tell them, and close the flag. */
  assignCover(flagId: string, coverName: string, by: string) {
    const fl = this.flags.find(x => x.id === flagId);
    const gap = fl?.payload as { shiftId?: string; personName?: string } | undefined;
    const shift = this.f.shifts.find(s => s.id === gap?.shiftId);
    const cover = this.f.people.find(p => p.name === coverName && p.role === 'volunteer');
    if (!fl || !shift || !cover) return null;
    shift.personId = cover.id;
    const venue = this.f.venues.find(v => v.id === shift.venueId)?.name ?? shift.venueId;
    const when = `${new Date(`${shift.start.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })}, ${clock(shift.start)}–${clock(shift.end)}`;
    this.outbox.push({ actionId: `cover-${shift.id}`, personId: cover.id, channel: 'volunteer brief', subject: 'New shift',
      body: `You're now covering ${gap?.personName ?? 'a'}'s shift: ${shift.task} at ${venue}, ${when}. Thank you!`, at: this.now() });
    return this.resolveFlag(flagId, by, `${cover.name} now covers the shift (was ${gap?.personName ?? 'unassigned'})`);
  }

  // --- Persistence (the dashboard keeps state in the browser) -----------

  snapshot() {
    return { f: this.f, queue: this.queue, outbox: this.outbox, flags: this.flags, sorted: this.sorted, changeFeed: this.changeFeed, log: this.log.entries, runs: this.runs, memory: this.memory, announced: this.announced };
  }

  static restore(s: Omit<ReturnType<FestivalAgent['snapshot']>, 'memory' | 'sorted' | 'announced'> & { memory?: Decision[]; sorted?: SortedFlag[]; announced?: FestivalEvent[] | null }, llm: LlmClient | null, now: () => string) {
    const a = new FestivalAgent(s.f, llm, now);
    a.queue = s.queue; a.outbox = s.outbox; a.flags = s.flags; a.changeFeed = s.changeFeed; a.runs = s.runs;
    a.sorted = s.sorted ?? [];
    a.memory = s.memory ?? [];
    a.announced = s.announced ?? null;
    a.log.restore(s.log);
    return a;
  }

  setLlm(llm: LlmClient | null) { this.llm = llm; }
  /** Run something without the model (e.g. approving a recommendation whose wording is already set): fast and deterministic. */
  async withoutModel<T>(fn: () => Promise<T>): Promise<T> {
    const keep = this.llm; this.llm = null;
    try { return await fn(); } finally { this.llm = keep; }
  }

  // --- Human decisions --------------------------------------------------

  /**
   * Run an action the policy lets the agent take alone (staff heads-ups, volunteer
   * briefs, flags). Anything that reaches attendees, guests or partners is refused.
   */
  actOnOwn(a: Action, why = 'Safe to do alone: it only reaches the festival team') {
    if (gateFor(a) !== 'auto') throw new Error(`${a.kind} needs a person's approval`);
    this.log.add(this.run('auto'), 'act', `Did on its own: ${a.title}`, { actionId: a.id, kind: a.kind, recipients: a.messages?.length ?? 0, why });
    this.execute(a);
  }

  /** Take back what the agent did on its own: its messages leave phones and briefs. */
  undoOwn(actionIds: string[], by: string) {
    const ids = new Set(actionIds);
    const n = this.outbox.filter(d => ids.has(d.actionId)).length;
    this.outbox = this.outbox.filter(d => !ids.has(d.actionId));
    this.log.add(this.run('undo'), 'approval', `Undone by ${by}: ${n} message(s) Usher sent on its own were taken back`, { actionIds }, this.who(by));
    return n;
  }

  approve(actionId: string, by: string, note?: string) { return this.decide(actionId, by, 'approved', note); }
  reject(actionId: string, by: string, note?: string) { return this.decide(actionId, by, 'rejected', note); }

  private decide(actionId: string, by: string, status: 'approved' | 'rejected', note?: string) {
    const item = this.queue.find(q => q.action.id === actionId && q.status === 'pending');
    if (!item) throw new Error(`No pending action ${actionId}`);
    item.status = status; item.decidedBy = by; item.decidedAt = this.now(); item.note = note;
    this.log.add(item.runId, 'approval', `${status === 'approved' ? 'Approved' : 'Rejected'} by ${by}: ${item.action.title}`, { actionId, note }, this.who(by));
    this.memory.push({ actionId, kind: item.action.kind, title: item.action.title, status, by, at: this.now(), note, recipients: item.action.messages?.length ?? 0 });
    if (this.memory.length > 200) this.memory = this.memory.slice(-200);
    if (status === 'approved') { this.execute(item.action); item.status = 'done'; }
    // Everyone has been told (or the organizer chose not to): the next sheet change starts from here.
    if (actionId.startsWith('sync-') && this.announced) {
      // This event's people now know its current version: it is the new starting point for it.
      const id = (item.action.payload as { eventId?: string } | undefined)?.eventId;
      if (id && !this.pendingSync().some(q => (q.action.payload as { eventId?: string } | undefined)?.eventId === id)) {
        const cur = this.f.events.find(e => e.id === id);
        const rest = this.announced.filter(e => e.id !== id);
        this.announced = cur ? [...rest, structuredClone(cur)] : rest;
      }
      if (!this.pendingSync().length) this.announced = null;
    }
    return item;
  }

  /** Earlier decisions on the same kind of action, newest first. */
  pastDecisions(a: { id: string; kind: string }, n = 3): Decision[] {
    return this.memory.filter(d => d.kind === a.kind && d.actionId !== a.id).slice(-n).reverse();
  }
}
