import assert from "node:assert/strict";
import test from "node:test";
import { assessEdge, fairProbability, normalCdf, sigma1mEwma } from "../src/lib/model";

test("normalCdf is calibrated at key points", () => {
  assert.ok(Math.abs(normalCdf(0) - 0.5) < 0.00001);
  assert.ok(Math.abs(normalCdf(1) - 0.8413447) < 0.0001);
  assert.ok(Math.abs(normalCdf(-1) - 0.1586553) < 0.0001);
});

test("sigma1mEwma returns a positive volatility for a moving series", () => {
  const candles = Array.from({ length: 181 }, (_, i) => ({
    ts: i * 60,
    open: 100 * Math.exp(0.001 * i),
    close: 100 * Math.exp(0.001 * (i + 1)),
  }));
  const sigma = sigma1mEwma(candles);
  assert.ok(sigma !== null && sigma > 0.0009 && sigma < 0.0011);
});

test("fairProbability is 50% at strike and rises with spot", () => {
  const atStrike = fairProbability({ spot: 100, strike: 100, sigma1m: 0.001, minutesLeft: 60 });
  const above = fairProbability({ spot: 101, strike: 100, sigma1m: 0.001, minutesLeft: 60 });
  assert.ok(atStrike && Math.abs(atStrike.probability - 0.5) < 0.00001);
  assert.ok(above && above.probability > 0.85);
});

test("assessEdge requires net EV after exact quote, not just gross edge", () => {
  const weak = assessEdge({
    fairProbability: 0.56,
    poolYesPrice: 0.5,
    yesTokensOut: 18,
    noTokensOut: 17,
    amountUsdc: 10,
  });
  assert.equal(weak.signal, "WATCH");

  const strong = assessEdge({
    fairProbability: 0.65,
    poolYesPrice: 0.5,
    yesTokensOut: 19.2,
    noTokensOut: 17,
    amountUsdc: 10,
  });
  assert.equal(strong.signal, "BUY YES");
  assert.ok((strong.best.netEvPerUsdc ?? 0) > 0.2);
});
