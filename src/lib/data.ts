import type { Candle } from "./model";

export type Asset = "BTC" | "ETH" | "SOL";

export interface SpotSnapshot {
  asset: Asset;
  pair: string;
  price: number;
  bid: number;
  ask: number;
  candles: Candle[];
  fetchedAt: number;
}

export interface PolymarketReference {
  asset: Asset;
  slug: string;
  question: string;
  upAsk: number | null;
  downAsk: number | null;
  upMid: number | null;
  liquidity: number | null;
  endTs: number;
  fetchedAt: number;
}

const COINBASE = "https://api.exchange.coinbase.com";
const GAMMA = "https://gamma-api.polymarket.com";
const CLOB = "https://clob.polymarket.com";

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  return (await response.json()) as T;
}

export async function fetchSpot(asset: Asset): Promise<SpotSnapshot> {
  const pair = `${asset}-USD`;
  const [ticker, rawCandles] = await Promise.all([
    fetchJson<{ price: string; bid: string; ask: string }>(`${COINBASE}/products/${pair}/ticker`),
    fetchJson<Array<[number, number, number, number, number, number]>>(
      `${COINBASE}/products/${pair}/candles?granularity=60`,
    ),
  ]);

  // Coinbase returns newest first: [time, low, high, open, close, volume].
  const candles = rawCandles
    .slice(0, 181)
    .map(([ts, , , open, close]) => ({ ts, open, close }))
    .sort((a, b) => a.ts - b.ts);

  return {
    asset,
    pair,
    price: Number(ticker.price),
    bid: Number(ticker.bid),
    ask: Number(ticker.ask),
    candles,
    fetchedAt: Date.now(),
  };
}

function parseJsonArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

async function clobPrice(tokenId: string, side: "BUY" | "SELL"): Promise<number | null> {
  try {
    const data = await fetchJson<{ price?: string }>(
      `${CLOB}/price?token_id=${encodeURIComponent(tokenId)}&side=${side}`,
    );
    const price = Number(data.price);
    return Number.isFinite(price) ? price : null;
  } catch {
    return null;
  }
}

/**
 * Current Polymarket 1-hour Up/Down market for the same asset. This is a
 * reference price, not the same contract as the pm-AMM strike market: the
 * strike and settlement source differ, so FairLine labels it as a cross-check
 * rather than claiming a risk-free arbitrage.
 */
export async function fetchPolymarketReference(
  asset: Asset,
): Promise<PolymarketReference | null> {
  const nowSecs = Math.floor(Date.now() / 1000);
  const windowStart = Math.floor(nowSecs / 3600) * 3600;
  const slug = `${asset.toLowerCase()}-updown-1h-${windowStart}`;
  const markets = await fetchJson<Array<Record<string, unknown>>>(
    `${GAMMA}/markets?slug=${encodeURIComponent(slug)}`,
  );
  const market = markets[0];
  if (!market) return null;

  const tokenIds = parseJsonArray(market.clobTokenIds);
  const outcomePrices = parseJsonArray(market.outcomePrices).map(Number);
  // Polymarket CLOB /price: side=BUY returns the best bid and side=SELL the
  // best ask (verified against /book). A buyer crosses the ask, so use SELL.
  const [upAsk, downAsk] = await Promise.all([
    tokenIds[0] ? clobPrice(tokenIds[0], "SELL") : Promise.resolve(null),
    tokenIds[1] ? clobPrice(tokenIds[1], "SELL") : Promise.resolve(null),
  ]);

  return {
    asset,
    slug,
    question: String(market.question ?? slug),
    upAsk,
    downAsk,
    upMid: Number.isFinite(outcomePrices[0]) ? outcomePrices[0] : null,
    liquidity: Number(market.liquidityNum ?? market.liquidity) || null,
    endTs: windowStart + 3600,
    fetchedAt: Date.now(),
  };
}

export async function fetchMarketInputs(assets: Asset[]) {
  const [spots, references] = await Promise.all([
    Promise.all(assets.map((asset) => fetchSpot(asset))),
    Promise.all(
      assets.map((asset) => fetchPolymarketReference(asset).catch(() => null)),
    ),
  ]);
  return {
    spots: Object.fromEntries(spots.map((spot) => [spot.asset, spot])) as Record<
      Asset,
      SpotSnapshot
    >,
    references: Object.fromEntries(
      references.filter(Boolean).map((reference) => [reference!.asset, reference]),
    ) as Partial<Record<Asset, PolymarketReference>>,
  };
}
