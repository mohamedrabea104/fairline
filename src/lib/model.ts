export interface Candle {
  /** Unix seconds at the start of the 1-minute candle. */
  ts: number;
  open: number;
  close: number;
}

export interface FairValueInput {
  spot: number;
  strike: number;
  /** EWMA standard deviation of 1-minute log returns. */
  sigma1m: number;
  minutesLeft: number;
  /**
   * FairLine markets resolve on a short TWAP at expiry. The live Polymarket
   * model this is adapted from removes 40 seconds of variance for a 60-second
   * TWAP. Set to 0 for terminal-price settlement.
   */
  twapAdjustmentMinutes?: number;
}

export interface FairValue {
  probability: number;
  z: number;
  effectiveMinutes: number;
  distancePct: number;
}

/** Standard normal CDF via Abramowitz-Stegun erf approximation. */
export function normalCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t *
      Math.exp(-ax * ax));
  return 0.5 * (1 + sign * y);
}

/**
 * EWMA volatility of 1-minute log returns (RiskMetrics lambda = 0.94).
 * Mirrors the estimator used by Mohamed's live Polymarket GBM bot: initialise
 * variance to the sample variance, then update with squared returns.
 */
export function sigma1mEwma(candles: Candle[], lambda = 0.94): number | null {
  const sorted = [...candles].sort((a, b) => a.ts - b.ts);
  const returns: number[] = [];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1].close;
    const next = sorted[i].close;
    if (prev > 0 && next > 0) returns.push(Math.log(next / prev));
  }
  if (returns.length < 30) return null;

  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  let variance =
    returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1);
  for (const value of returns) {
    variance = lambda * variance + (1 - lambda) * value * value;
  }
  return Math.sqrt(variance);
}

/**
 * GBM fair probability that spot finishes above strike.
 *
 * P = Phi( ln(S/K) / (sigma_1m * sqrt(minutes_left - twap_adjustment)) )
 *
 * No drift term: over minutes-to-hours, estimated drift is mostly noise and
 * the reference live model deliberately excludes it.
 */
export function fairProbability(input: FairValueInput): FairValue | null {
  const { spot, strike, sigma1m, minutesLeft } = input;
  const twapAdjustment = input.twapAdjustmentMinutes ?? 40 / 60;
  if (!(spot > 0) || !(strike > 0) || !(sigma1m > 0) || !(minutesLeft > 0)) return null;

  const effectiveMinutes = Math.max(minutesLeft - twapAdjustment, 1 / 60);
  const z = Math.log(spot / strike) / (sigma1m * Math.sqrt(effectiveMinutes));
  return {
    probability: Math.min(0.999, Math.max(0.001, normalCdf(z))),
    z,
    effectiveMinutes,
    distancePct: (spot / strike - 1) * 100,
  };
}

export interface EdgeInput {
  fairProbability: number;
  poolYesPrice: number;
  /** Exact tokens received for the chosen mUSDC amount, from pm-AMM quote. */
  yesTokensOut?: number;
  noTokensOut?: number;
  amountUsdc: number;
}

export interface SideEdge {
  side: "YES" | "NO";
  fair: number;
  poolPrice: number;
  grossEdge: number;
  effectivePrice: number | null;
  /** Expected value per 1 mUSDC spent, after exact quote/fee/slippage. */
  netEvPerUsdc: number | null;
}

export interface EdgeAssessment {
  yes: SideEdge;
  no: SideEdge;
  best: SideEdge;
  signal: "BUY YES" | "BUY NO" | "WATCH";
  reason: string;
}

function sideEdge(
  side: "YES" | "NO",
  fair: number,
  poolPrice: number,
  tokensOut: number | undefined,
  amountUsdc: number,
): SideEdge {
  const effectivePrice = tokensOut && tokensOut > 0 ? amountUsdc / tokensOut : null;
  const netEvPerUsdc =
    tokensOut && tokensOut > 0 && amountUsdc > 0 ? (fair * tokensOut) / amountUsdc - 1 : null;
  return {
    side,
    fair,
    poolPrice,
    grossEdge: fair - poolPrice,
    effectivePrice,
    netEvPerUsdc,
  };
}

/**
 * Rank YES/NO by expected value using exact pm-AMM quotes. The 2% USDC-leg
 * fee and curve slippage are already inside tokensOut, so a positive gross
 * edge is not enough: FairLine only calls a trade when net EV clears 3% and
 * the raw model-vs-pool gap clears 4 probability points.
 */
export function assessEdge(input: EdgeInput): EdgeAssessment {
  const yes = sideEdge(
    "YES",
    input.fairProbability,
    input.poolYesPrice,
    input.yesTokensOut,
    input.amountUsdc,
  );
  const no = sideEdge(
    "NO",
    1 - input.fairProbability,
    1 - input.poolYesPrice,
    input.noTokensOut,
    input.amountUsdc,
  );
  const best =
    (yes.netEvPerUsdc ?? -Infinity) >= (no.netEvPerUsdc ?? -Infinity) ? yes : no;

  if ((best.netEvPerUsdc ?? -1) >= 0.03 && best.grossEdge >= 0.04) {
    return {
      yes,
      no,
      best,
      signal: best.side === "YES" ? "BUY YES" : "BUY NO",
      reason: `Net EV ${(best.netEvPerUsdc! * 100).toFixed(1)}% after pm-AMM fee and slippage.`,
    };
  }

  return {
    yes,
    no,
    best,
    signal: "WATCH",
    reason:
      best.netEvPerUsdc === null
        ? "Waiting for an exact pm-AMM quote."
        : `Best net EV ${(best.netEvPerUsdc * 100).toFixed(1)}% with ${(best.grossEdge * 100).toFixed(1)}pt gross edge; signal needs ≥3% net EV and ≥4pt gross edge.`,
  };
}
