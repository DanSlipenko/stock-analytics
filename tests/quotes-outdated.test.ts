import { test } from 'node:test';
import assert from 'node:assert/strict';

// quotes.ts reads the key at import; with it set, getQuote goes to (stubbed) Finnhub.
process.env.FINNHUB_API_KEY = 'test-key';

const OCT_7 = { c: 160.63, d: 0.24, dp: 0.1496, h: 161, l: 159, o: 160.4, pc: 160.39, t: Date.parse('2026-10-07T20:00:00Z') / 1000 };
const fresh = () => ({ c: 184.32, d: -0.22, dp: -0.1192, h: 185.76, l: 183.02, o: 184.26, pc: 184.54, t: Math.floor(Date.now() / 1000) });

/** Finnhub stand-in: the Data Cache path answers with `cached`, an uncached request with today's quote. */
function stubFinnhub(cached: object) {
  const calls: string[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit = {}) => {
    const uncached = init.cache === 'no-store';
    calls.push(uncached ? 'no-store' : 'cached');
    return new Response(JSON.stringify(uncached ? fresh() : cached), { status: 200 });
  }) as typeof fetch;
  return calls;
}

test('a weeks-old cached quote is replaced by a fresh one', async () => {
  const { getQuote } = await import('@/lib/quotes');
  const calls = stubFinnhub(OCT_7);
  const quote = await getQuote('ABNB');
  assert.equal(quote?.currentPrice, 184.32);
  assert.deepEqual(calls, ['cached', 'no-store']);
});

test('a current cached quote is used as is, with no extra request', async () => {
  const { getQuote } = await import('@/lib/quotes');
  const calls = stubFinnhub(fresh());
  assert.equal((await getQuote('ABNB'))?.currentPrice, 184.32);
  assert.deepEqual(calls, ['cached']);
});

test('a manual refresh already skips the cache, so it makes one request', async () => {
  const { getQuote } = await import('@/lib/quotes');
  const calls = stubFinnhub(OCT_7);
  assert.equal((await getQuote('ABNB', { refresh: true }))?.currentPrice, 184.32);
  assert.deepEqual(calls, ['no-store']);
});

test('if the fresh request fails, the cached quote is still returned', async () => {
  const { getQuote } = await import('@/lib/quotes');
  const calls: string[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit = {}) => {
    calls.push(init.cache === 'no-store' ? 'no-store' : 'cached');
    if (init.cache === 'no-store') throw new Error('network down');
    return new Response(JSON.stringify(OCT_7), { status: 200 });
  }) as typeof fetch;
  assert.equal((await getQuote('ABNB'))?.currentPrice, 160.63);
  assert.deepEqual(calls, ['cached', 'no-store']);
});
