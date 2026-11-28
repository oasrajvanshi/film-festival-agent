import { describe, expect, it } from 'vitest';
import { steer, steerByRules, type SteerProblem } from '../src/agent/steer';

const guest: SteerProblem = {
  id: 'guest-d2', title: "Dana Whitfield can't make it",
  options: [
    { key: 'swap', name: 'Ravi steps in', items: [
      { key: 'swap', text: 'Ravi Castellanos takes Dana\'s seat at "Cinema Café"' },
      { key: 'seats', text: 'Release her 4 held seats to the waitlist' },
      { key: 'people', text: 'Tell 9 people with her talk or premiere in their plan' },
      { key: 'team', text: 'Brief 15 staff members and 5 volunteers' },
    ] },
    { key: 'video', name: 'Dana joins by video', items: [
      { key: 'videoTalk', text: 'Dana joins "Cinema Café" at 2:00 pm by video' },
      { key: 'seats', text: 'Release her 4 held seats to the waitlist' },
      { key: 'team', text: 'Brief 15 staff members and 5 volunteers' },
    ] },
  ],
};
const snow: SteerProblem = {
  id: 'snow-d3', title: 'Snow 1:00 pm to 7:00 pm',
  options: [
    { key: 'shift', name: 'Start the afternoon 20 min later', items: [
      { key: 'shift', text: 'Start 28 events 20 min later' }, { key: 'shuttle', text: 'Ask RTD to add buses on HOP and CHAT' }, { key: 'team', text: 'Brief 15 staff members and 66 volunteers' },
    ] },
    { key: 'keep', name: 'Keep the times, help people get there', items: [
      { key: 'people', text: 'Tell 70 people to allow 20 extra minutes' }, { key: 'shuttle', text: 'Ask RTD to add buses on HOP and CHAT' },
    ] },
  ],
};
const all = (p: SteerProblem, way: string) => p.options.find(o => o.key === way)!.items.map(i => `${p.id}:${i.key}`);

describe('steering a recommendation in plain words', () => {
  it('leaves out a step the organizer says no to', () => {
    const r = steerByRules("don't release her seats", [guest], { choice: { 'guest-d2': 'swap' }, on: all(guest, 'swap') });
    expect(r.understood).toBe(true);
    expect(r.on).not.toContain('guest-d2:seats');
    expect(r.on).toContain('guest-d2:team');
  });
  it('switches to another way and ticks its steps', () => {
    const r = steerByRules('do it by video instead', [guest], { choice: { 'guest-d2': 'swap' }, on: all(guest, 'swap') });
    expect(r.choice['guest-d2']).toBe('video');
    expect(r.on.sort()).toEqual(all(guest, 'video').sort());
  });
  it('switches and leaves out a step in one sentence', () => {
    const r = steerByRules('keep the times, but skip the buses', [snow], { choice: { 'snow-d3': 'shift' }, on: all(snow, 'shift') });
    expect(r.choice['snow-d3']).toBe('keep');
    expect(r.on).toEqual(['snow-d3:people']);
  });
  it('handles two commands joined by "and"', () => {
    const r = steerByRules("don't brief the volunteers and skip the buses", [snow], { choice: { 'snow-d3': 'shift' }, on: all(snow, 'shift') });
    expect(r.on).toEqual(['snow-d3:shift']);
  });
  it('puts a step back on', () => {
    const r = steerByRules('also brief the team', [guest], { choice: { 'guest-d2': 'swap' }, on: ['guest-d2:swap'] });
    expect(r.on).toContain('guest-d2:team');
  });
  it('says so when nothing matches', () => {
    const r = steerByRules('make it nicer', [guest], { choice: { 'guest-d2': 'swap' }, on: all(guest, 'swap') });
    expect(r.understood).toBe(false);
    expect(r.on.sort()).toEqual(all(guest, 'swap').sort());
  });
  it('never takes a step the model invents, and falls back when the model fails', async () => {
    const liar = { model: 't', chat: async () => '{"choice":{"guest-d2":"video"},"ticked":{"guest-d2":["videoTalk","email-everyone"]},"reply":"Switched to video."}' };
    const r = await steer('video please', [guest], { choice: { 'guest-d2': 'swap' }, on: all(guest, 'swap') }, liar);
    expect(r.choice['guest-d2']).toBe('video');
    expect(r.on).toEqual(['guest-d2:videoTalk']);
    const broken = { model: 't', chat: async () => { throw new Error('down'); } };
    const f = await steer("don't release her seats", [guest], { choice: { 'guest-d2': 'swap' }, on: all(guest, 'swap') }, broken);
    expect(f.on).not.toContain('guest-d2:seats');
  });
});
