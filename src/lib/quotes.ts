import { StockQuote } from '@/types';
import { quoteIsOutdated } from './marketHours';

const FINNHUB_KEY = process.env.FINNHUB_API_KEY;

/** Upstreams answer in well under a second. A call that hangs would otherwise
 * hold the function open — and billed — until Vercel's 300s limit. */
const UPSTREAM_TIMEOUT_MS = 5000;

/** Parallel upstream calls per batch; stays inside Finnhub's per-second limit. */
const BATCH_CONCURRENCY = 8;

function withTimeout(init: RequestInit): RequestInit {
  return { ...init, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) };
}

type YahooQuotePoint = {
  open?: Array<number | null>;
  high?: Array<number | null>;
  low?: Array<number | null>;
  close?: Array<number | null>;
};

/**
 * `refresh` comes from the app's manual reload button: the user explicitly asked
 * for fresh numbers, so bypass the revalidate window rather than handing back a
 * response that may be up to `revalidate` seconds old.
 */
function upstreamCache(refresh: boolean, revalidate: number): RequestInit {
  return refresh ? { cache: 'no-store' } : { next: { revalidate } };
}

function isValidPrice(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function findLastValidPriceIndex(values?: Array<number | null>) {
  if (!values) return -1;

  for (let index = values.length - 1; index >= 0; index -= 1) {
    if (isValidPrice(values[index])) return index;
  }

  return -1;
}

async function fetchYahooQuote(symbol: string, cacheInit: RequestInit): Promise<StockQuote | null> {
  const res = await fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`,
    withTimeout({
      headers: { 'User-Agent': 'Mozilla/5.0' },
      ...cacheInit,
    })
  );

  if (!res.ok) {
    return null;
  }

  const data = await res.json();
  if (data.chart?.error) {
    return null;
  }

  const result = data.chart?.result?.[0];
  const meta = result?.meta;
  const quote: YahooQuotePoint | undefined = result?.indicators?.quote?.[0];
  const timestamps: number[] | undefined = result?.timestamp;

  if (!meta || !quote || !Array.isArray(timestamps)) {
    return null;
  }

  const lastIndex = findLastValidPriceIndex(quote.close);
  const currentPrice = isValidPrice(meta.regularMarketPrice) ? meta.regularMarketPrice : quote.close?.[lastIndex];
  const previousClose = isValidPrice(meta.chartPreviousClose)
    ? meta.chartPreviousClose
    : isValidPrice(meta.previousClose)
      ? meta.previousClose
      : quote.close?.[lastIndex - 1];

  if (!isValidPrice(currentPrice) || !isValidPrice(previousClose)) {
    return null;
  }

  const change = currentPrice - previousClose;

  return {
    currentPrice,
    change,
    percentChange: previousClose === 0 ? 0 : (change / previousClose) * 100,
    high: isValidPrice(quote.high?.[lastIndex]) ? quote.high[lastIndex] : currentPrice,
    low: isValidPrice(quote.low?.[lastIndex]) ? quote.low[lastIndex] : currentPrice,
    open: isValidPrice(quote.open?.[lastIndex]) ? quote.open[lastIndex] : currentPrice,
    previousClose,
    timestamp: (timestamps[lastIndex] ?? Math.floor(Date.now() / 1000)) * 1000,
  };
}

async function fetchBinanceQuote(symbol: string, cacheInit: RequestInit): Promise<StockQuote | null> {
  const cryptoSymbol = symbol.replace('BINANCE:', '');
  try {
    const res = await fetch(`https://api.binance.us/api/v3/ticker/24hr?symbol=${cryptoSymbol}`, withTimeout(cacheInit));
    if (!res.ok) return null;

    const data = await res.json();
    return {
      currentPrice: parseFloat(data.lastPrice),
      change: parseFloat(data.priceChange),
      percentChange: parseFloat(data.priceChangePercent),
      high: parseFloat(data.highPrice),
      low: parseFloat(data.lowPrice),
      open: parseFloat(data.openPrice),
      previousClose: parseFloat(data.prevClosePrice),
      timestamp: data.closeTime,
    };
  } catch (e) {
    console.error('Binance fetch error:', e);
    return null;
  }
}

/** Returns null when no upstream can price the symbol. */
export async function getQuote(symbol: string, { refresh = false } = {}): Promise<StockQuote | null> {
  const quote = await fetchQuote(symbol, upstreamCache(refresh, 30));
  if (!quote || refresh || !quoteIsOutdated(symbol, quote.timestamp)) return quote;

  // Next hands back an expired cache entry once while it revalidates in the
  // background, and a quote's URL never changes, so a symbol nobody asked about
  // for weeks comes back with weeks-old prices. Ask the upstream directly.
  return (await fetchQuote(symbol, { cache: 'no-store' })) ?? quote;
}

async function fetchQuote(symbol: string, cacheInit: RequestInit): Promise<StockQuote | null> {
  if (symbol.startsWith('BINANCE:')) {
    const binanceQuote = await fetchBinanceQuote(symbol, cacheInit);
    if (binanceQuote) return binanceQuote;
  }

  if (!FINNHUB_KEY || FINNHUB_KEY === 'your_finnhub_key_here') {
    return {
      currentPrice: 150 + Math.random() * 50,
      change: (Math.random() - 0.5) * 10,
      percentChange: (Math.random() - 0.5) * 5,
      high: 200,
      low: 140,
      open: 155,
      previousClose: 152,
      timestamp: Date.now(),
    };
  }

  try {
    const res = await fetch(
      `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${FINNHUB_KEY}`,
      withTimeout(cacheInit)
    );

    if (!res.ok) {
      return await fetchYahooQuote(symbol, cacheInit);
    }

    const data = await res.json();

    if (!Number.isFinite(data.c) || data.c <= 0 || !data.t) {
      return await fetchYahooQuote(symbol, cacheInit);
    }

    return {
      currentPrice: data.c,
      change: data.d,
      percentChange: data.dp,
      high: data.h,
      low: data.l,
      open: data.o,
      previousClose: data.pc,
      timestamp: data.t * 1000,
    };
  } catch (error) {
    console.error('Quote fetch error:', error);
    return null;
  }
}

/** Best-effort batch lookup; symbols that fail to price are omitted. */
export async function getQuotes(
  symbols: string[],
  { refresh = false } = {}
): Promise<Record<string, StockQuote>> {
  const unique = Array.from(new Set(symbols));
  const quotes: Record<string, StockQuote> = {};
  let next = 0;

  const worker = async () => {
    while (next < unique.length) {
      const symbol = unique[next++];
      try {
        const quote = await getQuote(symbol, { refresh });
        if (quote) quotes[symbol] = quote;
      } catch (error) {
        // One bad symbol must not sink the rest of the batch.
        console.error(`Quote fetch error for ${symbol}:`, error);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(BATCH_CONCURRENCY, unique.length) }, worker));
  return quotes;
}
