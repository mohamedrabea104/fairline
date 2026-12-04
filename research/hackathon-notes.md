# Research notes — Solana Perps & Prediction Markets Hackathon

Compiled 4 Dec 2026. Sources are primary where possible.

## Hackathon rules (official)

- Page: https://hackathons.solana.com/hackathons/perps-and-prediction-markets
- Platform guide: https://hackathons.solana.com/how-it-works
- **Deadline: Tue 8 Dec 2026, 16:00 ET = 21:00 UTC = 23:00 Africa/Cairo.** Late submissions not accepted; edits allowed until close.
- Main track $50,000: 1st $9,900 / 2nd $9,000 / 3rd $8,500 / 4th $8,000 / 5th $7,500 / 6th $7,100. Judging partners: World, Phoenix, Solflare. Scores 1–10.
- Central judging question: *"could this be a real product that people will actually use?"* — real user/problem, working end-to-end demo, reason it belongs on Solana, execution quality. If extending an existing project, only hackathon-period work is scored and the description must say what was added.
- Build areas include prediction-market designs, AMMs/market makers, resolution/oracles, market-creation tools, trading terminals/aggregators/bots/agents, price feeds/data/analytics/risk dashboards.
- Submission: register first, then "Submit Project" with at least one link (GitHub / live demo / video). Up to 3 sponsor tracks selectable. Teammates invited by username; one submission per team. Projects private until after judging (ends ~15 Dec).
- Expected supporting materials: GitHub repo, live demo (devnet or mainnet), pitch video ≤3 min, technical video ≤5 min.
- Registration: connect wallet or sign in with Google. No fee, no stated country/age/KYC restriction on the official pages reviewed (absence of a stated restriction is not a payout guarantee).

## PREDICT Spark pm-AMM bounty ($1,000)

- Kit: https://predict-pm-amm.dev/hackathon.md · Docs: https://predict-pm-amm.dev · LLM ref: https://predict-pm-amm.dev/llms.txt
- SDK: https://github.com/sparkfun-labs/pm-amm (`@pm-amm/sdk`) · Devnet app: https://pm-amm-devnet.vercel.app · Support: https://t.me/sparkdotfun/4496
- Prize is a **$1,000 investment, not a grant**, plus Spark support to raise up to $25,000 on Backable. Funded by $PREDICT treasury (futarchy proposal #002). No winner if nothing meets the bar.
- pm-AMM must be **core**, not a side feature or mock. Working code + **public repo** + short demo required.
- Judging emphasis: 1) **traction** (real on-chain users/trades/volume/fees — biggest weight), 2) why pm-AMM beats order books/LMSR/CPMM/parimutuel, 3) narrative, 4) integration depth, 5) end-to-end product, 6) standalone potential.
- Tension to clarify with Spark: kit pushes devnet + burner wallets for judge usability, but traction criteria say "real" users/fees. FairLine plan: ship devnet demo, report traction honestly separated (builder tests vs organic), ask in Telegram whether devnet activity counts. **Do not** chase mainnet traction: pm-AMM mainnet is an unaudited, centrally-resolved PoC holding real money (single-key upgrade authority, no audit) per its own docs.

### pm-AMM technical facts used

- Program ID (devnet = mainnet): `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`; devnet mock USDC mint `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` (6 dp); RPC https://api.devnet.solana.com.
- Install: `npm i @pm-amm/sdk @solana/web3.js @anchor-lang/core @solana/spl-token` (web3.js must be 1.98.4 for the SDK peer range).
- Reads: `PmAmmClient.readOnly(...)`, `fetchAllMarkets()`, `fetchMarket(...)`. Writes: `send.swap`, `send.createMarket({name, durationSecs, initialPriceBps, depositUsdc})`, liquidity/redeem/claim helpers. Pricing math in `@pm-amm/sdk/math`.
- Market types: binary YES/NO seeded 50% or custom 1–99%, multi-outcome 2–32, commitment vaults.
- Fees: 2% on the USDC leg of swaps (50% protocol / 50% market creator); YES↔NO swaps free; settlement 1 winning token = 1 USDC, no fee.
- Faucet: `POST https://pm-amm-devnet.vercel.app/api/faucet` → 1,000 mock USDC, 1 claim/wallet/hour; SOL drip only if reserve allows (observed `sol: 0, solSkipped: "reserve"` on 4 Dec).
- Exact quotes are essential: stored reserves accrue over time; naive quoting over-promises 15–80% on idle markets and fails slippage. Use the kit's exact-quote helpers (FairLine's `src/lib/pmamm-helpers.ts` adapts them with attribution).
- Resolution is manual: creator is resolution authority after expiry; no oracle yet.
- Live universe check 4 Dec: 6,938 markets total, 1,054 live — many competitors already listing short-horizon crypto markets, so differentiation must come from pricing/signals/execution, not mere market creation.

## Other Solana prediction venues (why not them)

- **Jupiter Prediction** (https://developers.jup.ag/docs/prediction): mainnet, liquidity aggregated from Polymarket/Kalshi, REST API `https://api.jup.ag/prediction/v1`. Read endpoints can work without a key; orders need a Portal API key (`x-api-key`), real USDC/JupUSD, minimum $5 order. No devnet path → cannot demo without real money. Useful later as a mainnet venue/reference, wrong for a 4-day devnet build.
- **Drift BET — dead, do not use**: Drift was exploited for ~$285–296M on 1 Apr 2026 and paused; relaunched Sep 2026 as Velocity (perps-only, no prediction markets), which suspended trading again 25 Nov 2026. Stale docs still describe BET as live; citing the researched exclusion in the pitch is a plus.
- **DFlow → Kalshi on Solana**: Kalshi YES/NO tokenized as SPL tokens. Dev Metadata API `https://dev-prediction-markets-api.dflow.net` needs no key (production needs a key from DFlow; buying needs KYC via DFlow Proof, reading doesn't). WebSocket `wss://dev-prediction-markets-api.dflow.net/api/v1/ws` streams prices/trades/orderbook. Genuinely separate book from Polymarket (unlike Jupiter), so it's the credible second leg if FairLine adds a cross-venue reference later. Watch resolution-rule differences vs Polymarket — main source of false arbitrage.
- **Jupiter Forecast**: native 5/15-min BTC up/down rounds via the same Prediction API (`provider=bisonfi`, Chainlink settlement). A model-vs-Forecast comparison is a credible future FairLine extension; trading still needs mainnet funds/API key and US/KR/AU IPs are geo-blocked for buys.
- **Space** (into.space): Solana-native CLOB, public REST/WS per docs (100 req/min), but API release status ambiguous — verify-first, optional stretch only. Hedgehog and Pump.fun Predict: no usable public API, excluded.
- **Polymarket** (reference only): Gamma + CLOB public APIs, CORS-open. Note CLOB semantics verified against `/book`: `side=BUY` returns best bid, `side=SELL` returns best ask; a buyer crosses the ask, so FairLine reads `SELL` for the reference ask.
- **Coinbase Exchange public API**: spot ticker + 1-minute candles, CORS `*`, no key. FairLine's spot/volatility source and resolution evidence.

## Devnet SOL reality (Dec 2026)

- Public RPC `requestAirdrop` is closed on devnet (HTTP 410: "The RPC faucet is closed on this cluster"). Source: https://solana.com/developers/cookbook/development/airdrops-and-faucets
- Official web faucet https://faucet.solana.com: max 2 requests/8h, up to 5 SOL, GitHub sign-in raises limit; page asks AI agents/scripts not to use the web form → **user claims manually**.
- Alternatives: DevnetFaucet.org (20 SOL advertised, GitHub/anonymous), QuickNode (1/12h, needs mainnet balance), Chainstack/Alchemy (API key + mainnet balance), Ellipsis Labs `devnet-pow` (mines SOL but needs a seed balance for fees — cannot start from zero).
- Hackathon RPC perks (optional, need user signup): OrbitFlare free Developer plan 1 week (Discord ticket), Helius free Developer plan 1 month (Telegram to Brady with signup email).

## Concept decision

Chosen: **FairLine** — model-priced pm-AMM strike markets + mispricing signals net of exact costs + one-tap devnet execution + market factory/resolver.

- Exploits Mohamed's real edge: live Polymarket GBM fair-value model, 175+ settled trades.
- Fits main-track judging (real problem, working demo, Solana-native execution) and PREDICT core-integration test (creation/pricing/quotes/swaps/resolution all pm-AMM).
- Rejected: read-only mispricing scanner (fails PREDICT core test, weak traction story); Jupiter/Drift integration (mainnet real money, API key/permissioning); custom Anchor signal registry (builds infra nobody asked for, weaker product story in 4 days).
