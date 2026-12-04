# FairLine — vertical-slice proof (4 Dec 2026)

## Headless proof run

Command: `npm run proof` · Generated: 2026-12-04T20:28:11Z · Size: 10 mUSDC · RPC: https://api.devnet.solana.com

Live inputs (Coinbase spot/candles) → GBM/EWMA fair value → live pm-AMM pool state + exact quotes → dual-hurdle signal. Polymarket column is the current 1-hour Up/Down reference (different contract, sanity check only).

| Market | Spot | Strike | σ (1m) | Fair YES | Pool YES | Poly ref mid/ask | Pool value | YES quote (10 mUSDC) | NO quote | Signal | Gross edge | Net EV/$ |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| BTC > $48,800, 5 Dec 03:00 UTC | 47,958.58 | 48,800 | 0.002199 | 34.46% | 35.43% | 45% / 47% | ~255.85 mUSDC | 27.097 | 15.082 | WATCH (best NO) | 0.97pt | −1.15% |
| ETH > $1,555, 5 Dec 02:00 UTC | 1,520.09 | 1,555 | 0.002219 | 28.70% | 21.29% | 5% / 5% | ~192.01 mUSDC | 44.001 | 12.408 | **BUY YES** | 7.41pt | **+26.27%** |
| SOL > $63.5, 5 Dec 01:00 UTC | 60.74 | 63.5 | 0.002556 | 14.55% | 10.57% | 10% / 5% | ~102.49 mUSDC | 81.777 | 10.937 | WATCH | 3.98pt | +19.00% |

Reading: the rule fired only where both hurdles cleared (ETH). SOL had high net EV but gross edge 3.98pt < 4pt hurdle → correctly WATCH. BTC had neither → WATCH. This is the discipline the product sells: no signal without edge *after* exact quote, slippage, and the 2% fee.

Configured market PDAs (existing pm-AMM devnet markets, verified on-chain by name/expiry):
- BTC `6SFmUq5T8cTS9reBWauNNi6tabuzooP5Lh8ji5CrXXJ6`
- ETH `237czjg347zr9NDHjBTtBWfX6rf6sDCgz4HE5tePjCZU`
- SOL `Bqm49PeycFhKfMbdhAW7yMk2o7fqhnskSr8uYMCHsVuR`

Note: an initially mis-copied SOL PDA (actually a "BTC up or down in 15 min?" market) was caught by the proof script's on-chain name check and corrected. Always verify configured PDA name/expiry before demoing.

## Other verification

- `npm test`: 4/4 model tests pass (normal CDF calibration, EWMA σ scale, fair value = 50% at strike and rising with spot, edge rule requires net EV after exact quote).
- `npm run build`: passes (tsc + Vite, 247 modules). Warnings only: Anchor browser bundle externalizes `fs`/`process`; main chunk ~548 kB minified / ~151 kB gzip.
- Dev server: `http://127.0.0.1:4173/` → HTTP 200, title "FairLine — Model-Priced Prediction Markets". No screenshot/visual QA yet.
- CORS verified for browser use: Coinbase, Polymarket Gamma, Polymarket CLOB all return `access-control-allow-origin: *`.
- Market discovery: `fetchAllMarkets()` returned 6,938 markets / 1,054 live on 4 Dec; app polls curated PDAs in batch instead of the full list.
- Create-market dry run (`--asset BTC --dry-run`): plan OK — `FAIRLINE BTC > $47,925 @ Dec 4 22:00 UTC`, fair 49.60%, seed 4960 bps, 50 mUSDC deposit. No transaction sent.

## Blocker evidence: devnet SOL

Real market creation attempt (`npm run markets:create -- --asset BTC --deposit 50`):

- Builder wallet generated: `Hw35zaR8egh42MDNUdsyt7jYzYY1rv9qfppT1zaYPZhv` (key in `.builder-wallet.json`, 0600, gitignored).
- pm-AMM faucet claim succeeded on-chain (finalized, slot 529504000, signature `2s4Srf3bc1Zi4L4tonHRyprXfcb2n9xXXoLgQNwfeRmAxBQeyYi6erNv4oxXjkVBQsJygJMHMmNm2bHug9J3eGuR`): builder holds **1,000 mUSDC, 0 devnet SOL**. Confirmation originally timed out because websocket subscriptions fail through this VM's proxy; fixed by polling `getSignatureStatuses` over HTTP (`confirmByPolling` in `scripts/common.ts` and `src/lib/burner.ts`).
- Fresh-wallet faucet probe confirmed the cause: `{"ok":true,"amount":1000,"sol":0,"solSkipped":"reserve"}` — the faucet's SOL reserve is empty.
- Public RPC airdrop: HTTP 410, faucet closed on devnet.
- Result: no FairLine market created yet; burner trades likewise need fee SOL. **Unblock: one manual claim at https://faucet.solana.com to the builder address above (request ~2–5 SOL; ~0.05 SOL rent/fees per market creation, so 0.2+ SOL covers 3 markets + resolution + test trades), or DevnetFaucet.org.** Do not re-claim the pm-AMM faucet for the builder wallet within the hour (429).
