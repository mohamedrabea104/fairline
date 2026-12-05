# FairLine — submission plan to Tue 8 Dec 2026, 23:00 Cairo

Deadline: **Tue 8 Dec 2026, 16:00 ET = 21:00 UTC = 23:00 Africa/Cairo**. Submit hours early, never in the final hour. Edits allowed until close.

## Immediate unblock (user, ~2 minutes)

1. Claim devnet SOL at https://faucet.solana.com (or https://devnetfaucet.org) to builder wallet:
   **`Hw35zaR8egh42MDNUdsyt7jYzYY1rv9qfppT1zaYPZhv`** — request 2–5 SOL (minimum useful: 0.2 SOL).
   The official faucet asks AI agents not to use its web form, so this must be done by Mohamed personally. It is free testnet SOL, no real money, no wallet connection needed — just paste the address.
2. Register on https://hackathons.solana.com/hackathons/perps-and-prediction-markets (wallet connect or Google sign-in). Decide team name (suggested: FairLine / CryptoTiTans) and solo vs teammates (invited by username).

## Day by day

### Fri 4 Dec (tonight) — slice done, unblock SOL
- ✅ Research, concept, scaffold, live signal board, headless proof, README/docs.
- ⏳ User: devnet SOL claim + hackathon registration.
- On SOL arrival: create FairLine BTC/ETH/SOL markets (`npm run markets:create -- --asset BTC` etc., 50 mUSDC seed each), update `src/markets.json`, re-run `npm run proof`, execute one recorded 1–10 mUSDC test swap on a genuine signal (disclosed as builder test), verify tx + balances.

### Sat 5 Dec — make it a product judges can use
- Keeper/roll routine: create next hourly markets before expiry, resolve expired ones (`scripts/resolve-market.ts`), keep `markets.json` fresh; decide roll cadence for judging window (through 15 Dec) — longer-dated markets (e.g. 24h) may be safer for judges than hourly rolls nobody maintains.
- UI polish: error/empty states, expired-market handling, mobile layout, visual QA in a real browser (screenshot), copy-address for burner, clear "needs devnet SOL" state if faucet reserve stays empty.
- Deploy hosted demo (static Vite build; Vercel/Netlify/GitHub Pages) and verify from a clean browser: board loads, burner funds, trade path works.
- Create **public GitHub repo** (required for PREDICT bounty), push, check no secrets (`.builder-wallet.json`, `.env` gitignored), README renders.
- Optional: ask PREDICT/Spark in https://t.me/sparkdotfun/4496 whether devnet/burner activity counts toward traction.

### Sun 6 Dec — traction + narrative
- Share demo link (X post from @CryptoTitans1 / Telegram) to get real devnet users; record honest numbers: unique wallets, trades, mUSDC volume, fees — separated into builder tests vs organic.
- Submission draft: problem, product, why pm-AMM/Solana, what was built during the hackathon vs pre-existing Polymarket model experience, real-vs-simulated, traction, roadmap.
- Feedback pass: fix top usability issues from anyone who tried it.

### Mon 7 Dec — videos + freeze
- Record pitch video ≤3 min (problem → live signal → one-tap trade → why pm-AMM) and technical walkthrough ≤5 min (model, exact quotes, factory/resolver, code tour).
- Feature freeze. Final QA: fresh-browser demo run, repo links, video links, market roll so nothing expires mid-judging without a successor.
- Create submission draft on hackathon site if registered; select main track + PREDICT Spark sponsor track.

### Tue 8 Dec — submit early
- Morning: final market roll, verify live demo + repo + videos, confirm traction numbers are current and honest.
- Submit by **~18:00 Cairo** (5 hours before deadline). Verify submission appears; keep editing only if something breaks.

## Registration / submission checklist (needs from Mohamed)

- [x] Devnet SOL claim — done 5 Dec (10 SOL arrived); FairLine BTC/ETH/SOL markets created, proof re-run, builder test swap finalized.
- [ ] Hackathon registration (wallet or Google) + team name + teammate usernames if any.
- [x] Public GitHub repo: https://github.com/mohamedrabea104/fairline (no secrets tracked).
- [x] Hosted demo: https://mohamedrabea104.github.io/fairline/ (GitHub Pages; redeploy after rolls via `bash scripts/deploy-pages.sh`).
- [ ] Approval to post demo link publicly for traction (X/Telegram).
- [ ] Optional: OrbitFlare/Helius RPC perk signups; Spark Telegram question.
- [ ] Explicit approval before any mainnet activity — **not planned**; pm-AMM mainnet is unaudited/centrally resolved, FairLine stays devnet.

## Risks

- **Traction interpretation:** PREDICT weights real users/fees; devnet activity may score less. Mitigation: real shared demo + honest numbers + ask Spark early. Main track still rewards a working product.
- **Market expiry during judging:** hourly markets die fast. Mitigation: keeper rolls + longer-dated judge markets before submission.
- **Faucet SOL reserve empty:** burner trades blocked for judges without SOL. Mitigation: builder-funded SOL drip from our own wallet if needed (devnet only), or clear in-UI instructions; monitor reserve.
- **Public RPC rate limits:** app polls every 15s; hosted demo with many judges may throttle. Mitigation: batch reads (done), optional Helius/OrbitFlare RPC via `VITE_SOLANA_RPC_URL`.
- **FiberPay conflict:** Fiber deadline 18 Dec; Solana sprint ends 8 Dec. Keep Solana scope frozen after 7 Dec.
