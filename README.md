# FairLine — Model-Priced Prediction Markets on Solana

**FairLine creates and curates short-horizon crypto strike markets on PREDICT pm-AMM, prices them with a live GBM fair-value model, and only signals a trade when the edge survives the pool's exact quote, slippage, and 2% fee.**

Built for the Solana Perps and Prediction Markets Hackathon (Solana Foundation). Deadline: **Tue 8 Dec 2026, 16:00 ET / 23:00 Africa/Cairo**.

**Live demo:** https://mohamedrabea104.github.io/fairline/ · **Repo:** https://github.com/mohamedrabea104/fairline

## The problem

Short-horizon binary markets ("BTC above $X in one hour?") are priced by gut feel and stale pool quotes. A trader staring at a pool price of 35% has no idea whether fair value is 30% or 45% — and even when a gap exists, AMM curve slippage plus fees can quietly erase it. Generic prediction-market clones don't solve this; they just add another empty order book.

## The product

FairLine is a model-priced trading terminal for pm-AMM binary markets:

1. **Live fair value.** For each BTC/ETH/SOL strike market, FairLine computes
   `P(YES) = Φ( ln(spot / strike) / (σ_EWMA · √(minutes_left − 0.667)) )`
   using live Coinbase spot and 1-minute candles. σ is an EWMA (λ = 0.94) of 1-minute log returns; the −0.667-minute term mirrors TWAP-style settlement. This is the same model family the builder runs live on Polymarket (175+ settled trades).
2. **Cross-check.** The current Polymarket 1-hour Up/Down reference price is shown alongside, clearly labelled as a *different* contract (different strike/settlement) — a sanity check, not claimed arbitrage.
3. **Exact pool quotes.** FairLine reads the live pm-AMM pool state and computes exact YES/NO output for the chosen size, including reserve accrual rescaling, curve slippage, and the 2% USDC-leg swap fee. Naive spot-price math over-promises by 15–80% on idle pm-AMM pools; FairLine never quotes naively.
4. **Disciplined signals.** A **BUY YES / BUY NO** signal fires only when *both* hold:
   - gross model-vs-pool edge ≥ **4 probability points**, and
   - net expected value after the exact quote ≥ **3% per dollar**.
   Otherwise the signal is **WATCH**, with the reason printed on the card.
5. **One-tap execution.** A devnet burner wallet is created and funded in-browser (1,000 mock USDC from the pm-AMM faucet). Trading is a real `send.swap` against the pm-AMM program on Solana devnet, with a fresh quote and 1% slippage guard at click time.
6. **Market factory + resolver.** Scripts create FairLine-owned hourly strike markets seeded at model fair value, and resolve expired markets from Coinbase candle evidence. This is how FairLine keeps a fresh, fairly-seeded market universe instead of depending on whatever strangers listed.

## Why pm-AMM / why Solana

- pm-AMM is **core**, not a side feature: market creation, pool pricing, exact quotes, swaps, and resolution all run through the pm-AMM program (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`) via `@pm-amm/sdk`.
- A passive AMM is the right venue for short-horizon binaries: no market-maker coordination, instant fills, and — FairLine's wedge — a pool price that can drift from model fair value, which is exactly the edge the product surfaces and lets users act on.
- Solana gives sub-second, near-zero-fee execution, which is what makes one-tap $10 binary trades and hourly market rolls viable at all.
- Versus order books (Polymarket/Drift BET): books need two-sided flow; a seeded AMM is tradable from minute one. Versus constant-product/LMSR: pm-AMM's design targets binary outcomes with bounded loss for LPs. FairLine adds the missing piece on top: **model-based seeding + mispricing detection net of all costs**.

## What is real vs simulated (honest list)

### Real
- Live Coinbase spot + 1-minute candles for BTC/ETH/SOL (public API, CORS-open).
- Live Polymarket Gamma/CLOB reference prices for the current 1-hour Up/Down markets.
- Live pm-AMM devnet pool state, prices, and exact swap quotes via `@pm-amm/sdk`.
- GBM/EWMA fair-value model (unit-tested) and the dual-hurdle signal rule.
- Devnet burner wallet creation and pm-AMM faucet funding (1,000 mock USDC).
- Trade path: fresh quote → slippage-guarded `send.swap` on Solana devnet → explorer link → local activity record.
- Market factory and resolver scripts (dry-run verified; see status note below).

### Simulated / devnet / disclosed limits
- **Everything on-chain is Solana devnet with mock USDC.** No real money anywhere. pm-AMM mainnet is an unaudited, centrally-resolved proof of concept per its own docs; FairLine does not touch it.
- The three markets in `src/markets.json` are **FairLine-created** pm-AMM devnet markets (BTC/ETH/SOL, 24h, seeded at model fair value with 100 mUSDC each; keeper rolls daily via `scripts/roll-markets.ts`, resolving expired markets from Coinbase evidence).
- Resolution is manual (market creator is resolution authority; pm-AMM has no oracle yet). The resolver script uses Coinbase candle closes as evidence, but a human/script still submits the resolution.
- The "traction" panel counts only trades executed in *this browser* (localStorage). It is not global traction and is labelled as such.
- The Polymarket reference is a different contract; price gaps vs FairLine fair value are not risk-free arbitrage.
- Model edge is probabilistic, not a profit guarantee. The builder's live Polymarket record is 175+ settled trades with a high win rate but negative net to date (win/loss asymmetry) — FairLine's net-EV hurdle exists precisely because gross edge alone is not enough.

## Stack

- **Frontend:** React 19 + Vite 8 + TypeScript, static site (no backend needed: Coinbase, Polymarket, and Solana RPC are all browser-reachable).
- **Solana:** `@solana/web3.js` 1.98.4 (pinned for SDK peer compatibility), `@anchor-lang/core`, `@solana/spl-token`.
- **pm-AMM:** `@pm-amm/sdk` 0.2.0 — reads, exact-quote helpers, `send.swap`, `send.createMarket`, resolution.
- **Data:** Coinbase Exchange public API (spot/candles), Polymarket Gamma + CLOB (reference only).
- **Scripts:** `tsx` CLIs for market listing, creation, resolution, and a headless proof of the full slice.

## Run the demo

```bash
cd ~/workspace/solana-prediction-hackathon
npm install
npm run dev        # http://127.0.0.1:4173
```

Then open the URL. The signal board refreshes every 15 seconds; a burner wallet is created/funded automatically. Pick a size ($5/$10/$25), and trade from a BUY signal card or the manual YES/NO buttons. If the faucet's devnet SOL reserve is empty, the wallet card shows how to claim free devnet SOL to your burner address.

Verify without a browser:

```bash
npm test           # model unit tests (4)
npm run build      # typecheck + production build
npm run proof      # headless: live inputs → model → pool quotes → signals
npm run markets:list
npm run markets:create -- --asset BTC --dry-run
```

## Repo layout

```
src/
  App.tsx                 signal board UI, burner wallet, trade flow, traction panel
  markets.json            curated pm-AMM market config (verify PDA name/expiry before demo)
  lib/model.ts            GBM fair value, EWMA sigma, dual-hurdle edge assessment
  lib/data.ts             Coinbase spot/candles, Polymarket reference
  lib/pmamm-helpers.ts    exact pm-AMM state/quote math (adapted from official kit, attributed)
  lib/burner.ts           devnet burner wallet + faucet (adapted from official kit, attributed)
scripts/
  list-markets.cjs        list live pm-AMM devnet markets
  create-market.ts        FairLine market factory (seeded at model fair value)
  resolve-market.ts       resolve expired markets from Coinbase evidence
  proof-slice.ts          headless end-to-end proof
  test-swap.ts            disclosed builder test swap via the app trade path
  roll-markets.ts         keeper: resolve expired + create next markets
  find-market.ts          locate markets by name/authority (confirmation recovery)
  common.ts               shared builder wallet/client/funding helpers
test/model.test.ts        model tests
docs/submission-plan.md   day-by-day plan to 8 Dec, registration/submission checklist
research/hackathon-notes.md  rules, PREDICT bounty, venue/API research with sources
docs/proof.md             recorded live proof output + blocker evidence
```

Secrets: none in code. `.env` is gitignored; the builder devnet keypair lives in `.builder-wallet.json` (0600, gitignored) and only ever holds devnet assets.

## Status (5 Dec 2026)

- ✅ Vertical slice working: live data → model → exact quotes → signals in UI; headless proof recorded in `docs/proof.md` (ETH showed a genuine BUY YES: +7.41pt gross, +26.27% net EV after costs).
- ✅ Tests pass, production build passes, dev server serves 200.
- ✅ Devnet SOL unblocked (builder claimed 10 SOL); FairLine BTC/ETH/SOL 24h markets created on pm-AMM devnet seeded at model fair value; proof re-run against them; one disclosed builder test swap executed through the app's slippage-guarded path (see `docs/proof.md`).
- ✅ Hosted demo on GitHub Pages (auto-deploys on push); public repo.
- ⏳ Not yet: pitch/technical videos, hackathon registration/submission (deadline 8 Dec 23:00 Cairo).
