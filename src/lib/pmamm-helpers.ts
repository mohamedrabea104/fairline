import type { PublicKey } from "@solana/web3.js";
import type { MarketAccount, PmAmmClient, SwapDirection } from "@pm-amm/sdk";
import { capitalPhi, i80f48ToNumber, phi } from "@pm-amm/sdk/math";

/**
 * Exact pm-AMM state/quote helpers adapted from the official hackathon kit:
 * https://predict-pm-amm.dev/helpers/pm-amm-helpers.ts
 *
 * They rescale reserves for liquidity accrual before quoting. Hand-rolling a
 * quote from stored reserves can over-promise output on idle markets and fail
 * slippage checks, so FairLine uses this math for every displayed quote and
 * every minOutput sent on-chain.
 */
const FEE_BPS = 200;
const Z_CLAMP = 5.9;

export interface MarketState {
  x: number;
  y: number;
  lEff: number;
  price: number;
  secondsLeft: number;
  expired: boolean;
  resolved: boolean;
  winner: "yes" | "no" | null;
}

const nowSecs = () => Math.floor(Date.now() / 1000);

export function marketState(m: MarketAccount, now = nowSecs()): MarketState {
  const endTs = m.endTs.toNumber();
  const lZero = i80f48ToNumber(m.lZero);
  const secondsLeft = Math.max(endTs - now, 0);
  const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
  const lLast = lZero * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  const scale = lLast > 0 ? lEff / lLast : 0;
  const x = i80f48ToNumber(m.reserveYes) * scale;
  const y = i80f48ToNumber(m.reserveNo) * scale;
  const winner = m.winningSide === 1 ? "yes" : m.winningSide === 2 ? "no" : null;
  const price = winner ? (winner === "yes" ? 1 : 0) : lEff > 0 ? capitalPhi((y - x) / lEff) : 0.5;
  return {
    x,
    y,
    lEff,
    price,
    secondsLeft,
    expired: secondsLeft === 0,
    resolved: m.resolved,
    winner,
  };
}

const base = (u: number) => u * capitalPhi(u) + phi(u);

function solveU(f: (u: number) => number, target: number, increasing: boolean): number {
  let lo = -40;
  let hi = 40;
  for (let i = 0; i < 200; i += 1) {
    const mid = (lo + hi) / 2;
    const value = f(mid);
    if (increasing ? value < target : value > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

const xFromY = (y: number, l: number) => y - l * solveU(base, y / l, true);
const yFromX = (x: number, l: number) => {
  const u = solveU((v) => base(v) - v, x / l, false);
  return x + u * l;
};

function curveOut(state: MarketState, direction: SwapDirection, amountIn: number): number {
  const { x, y, lEff: l } = state;
  const clampZ = (z: number) => Math.max(-Z_CLAMP, Math.min(Z_CLAMP, z));
  switch (direction) {
    case "usdcToYes":
      return amountIn + (x - xFromY(y + amountIn, l));
    case "usdcToNo":
      return amountIn + (y - yFromX(x + amountIn, l));
    case "yesToUsdc":
      return y - l * base(clampZ((y - x - amountIn) / l));
    case "noToUsdc": {
      const z = clampZ((y - x + amountIn) / l);
      return x - l * (base(z) - z);
    }
    case "yesToNo":
      return y - yFromX(x + amountIn, l);
    case "noToYes":
      return x - xFromY(y + amountIn, l);
  }
}

export interface SwapQuote {
  /** Raw 6-decimal units received, net of fee. */
  out: number;
  /** Raw units charged as fee. */
  fee: number;
  avgPrice: number;
}

export function quoteSwap(
  market: MarketAccount,
  direction: SwapDirection,
  amountIn: number,
  now = nowSecs(),
): SwapQuote {
  const state = marketState(market, now);
  if (state.resolved || state.expired) throw new Error("Market is resolved or expired");
  const usdcIn = direction === "usdcToYes" || direction === "usdcToNo";
  const usdcOut = direction === "yesToUsdc" || direction === "noToUsdc";
  const feeIn = usdcIn ? Math.floor((amountIn * FEE_BPS) / 10_000) : 0;
  const gross = Math.max(Math.floor(curveOut(state, direction, amountIn - feeIn)), 0);
  const feeOut = usdcOut ? Math.floor((gross * FEE_BPS) / 10_000) : 0;
  const out = gross - feeOut;
  return { out, fee: feeIn + feeOut, avgPrice: amountIn > 0 ? out / amountIn : 0 };
}

export function minOutput(quote: SwapQuote, slippageBps = 100): number {
  return Math.floor((quote.out * (10_000 - slippageBps)) / 10_000);
}

export async function fetchMarkets(
  client: PmAmmClient,
  pdas: PublicKey[],
): Promise<(MarketAccount | null)[]> {
  const namespace = client.program.account as unknown as {
    market: { fetchMultiple(addresses: PublicKey[]): Promise<(MarketAccount | null)[]> };
  };
  return namespace.market.fetchMultiple(pdas);
}
