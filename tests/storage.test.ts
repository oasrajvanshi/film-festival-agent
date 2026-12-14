import { beforeEach, describe, expect, it } from 'vitest';
import { getKv, type Kv } from '../src/server/kv';
import { clearOldFestivals, festTtl, freshSample, newRecord, saveFest, withRoom, type FestRecord } from '../src/server/festivals';
import { FESTIVAL_NAME, SCENARIOS } from '../src/data/sundance2027';

process.env.USHER_MEMORY_STORE = '1';

const deckSetup = (extra = {}) => ({ festivalName: FESTIVAL_NAME, city: 'Boulder', approver: SCENARIOS.organizer, channels: ['push'], onboardedAt: '', ...extra });
const sample = freshSample();
const copy = (id: string, setup: FestRecord['setup'], hoursAgo: number): FestRecord => {
  const rec = newRecord({ id, festival: sample.initial.festival, snapshot: sample.state.agent, clock: sample.state.clock, sheet: sample.state.sheet, setup });
  rec.updatedAt = new Date(Date.now() - hoursAgo * 3600_000).toISOString();
  return rec;
};

describe('storage does not fill up with deck copies', () => {
  let kv: Kv;
  beforeEach(() => { (globalThis as { __usherMem?: unknown }).__usherMem = undefined; kv = getKv()!; });

  it('gives deck copies a short life, real festivals a long one, the sample none', () => {
    expect(festTtl(sample)).toBeUndefined();
    expect(festTtl({ sample: false, setup: deckSetup({ deck: true }) })).toBe(2 * 86400);
    expect(festTtl({ sample: false, setup: deckSetup() })).toBe(2 * 86400); // made before the mark
    expect(festTtl({ sample: false, setup: deckSetup({ sheetUrl: 'https://docs.google.com/x' }) })).toBe(90 * 86400);
  });

  it('clears old deck copies, and other festivals idle for days', async () => {
    await kv.set('usher:f:sample', sample);
    await kv.set('usher:f:olddeck', copy('olddeck', deckSetup({ deck: true }), 48));
    await kv.set('usher:f:legacy', copy('legacy', deckSetup(), 48));
    await kv.set('usher:f:freshdeck', copy('freshdeck', deckSetup({ deck: true }), 1));
    await kv.set('usher:f:sheet', copy('sheet', deckSetup({ sheetUrl: 'https://docs.google.com/x', approver: 'Operations lead' }), 500));
    await kv.set('usher:f:bgckzlmu', copy('bgckzlmu', deckSetup({ deck: true }), 500));
    await kv.set('usher:f:other', copy('other', { ...deckSetup(), festivalName: 'Tribeca' }, 500));
    await kv.set('usher:f:recent', copy('recent', { ...deckSetup(), festivalName: 'Tribeca' }, 30));
    expect(await clearOldFestivals(kv)).toBe(4);
    expect((await kv.keys('usher:f:*')).sort()).toEqual(['usher:f:bgckzlmu', 'usher:f:freshdeck', 'usher:f:recent', 'usher:f:sample']);
  });

  it('when storage is full, clears room and saves', async () => {
    await kv.set('usher:f:olddeck', copy('olddeck', deckSetup({ deck: true }), 48));
    let full = true;
    const tight: Kv = { ...kv, set: async (k, v, t) => { if (full && (await kv.keys('usher:f:olddeck')).length) throw new Error('Storage error: ERR This database has reached current Fixed plan limits.'); full = false; return kv.set(k, v, t); } };
    const rec = copy('newdeck', deckSetup({ deck: true }), 0);
    await saveFest(withRoom(tight), rec);
    expect(await kv.get('usher:f:newdeck')).not.toBeNull();
    expect(await kv.get('usher:f:olddeck')).toBeNull();
  });
});
