import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { decodeName, type MarketAccount, type SwapDirection } from "@pm-amm/sdk";
import { poolValue } from "@pm-amm/sdk/math";
import marketsConfig from "./markets.json";
import {
  DEVNET,
  createBurnerClient,
  createReadOnlyClient,
  ensureFunded,
  getBalances,
  loadOrCreateBurner,
  type Balances,
} from "./lib/burner";
import { fetchMarketInputs, type Asset, type PolymarketReference, type SpotSnapshot } from "./lib/data";
import { assessEdge, fairProbability, sigma1mEwma, type EdgeAssessment, type FairValue } from "./lib/model";
import { fetchMarkets, marketState, minOutput, quoteSwap, type MarketState, type SwapQuote } from "./lib/pmamm-helpers";

interface MarketConfig {
  id: string;
  asset: Asset;
  pair: string;
  question: string;
  strike: number;
  expiryTs: number;
  pda: string;
  source: string;
}

interface ActivityItem {
  signature: string;
  marketId: string;
  question: string;
  side: "YES" | "NO";
  amountUsdc: number;
  quotedTokens: number;
  feeUsdc: number;
  netEvPerUsdc: number | null;
  ts: number;
}

interface Row {
  config: MarketConfig;
  account: MarketAccount | null;
  state: MarketState | null;
  spot: SpotSnapshot | null;
  reference: PolymarketReference | null;
  sigma: number | null;
  fair: FairValue | null;
  yesQuote: SwapQuote | null;
  noQuote: SwapQuote | null;
  edge: EdgeAssessment | null;
  poolValueUsdc: number | null;
  error: string | null;
}

const MARKETS = marketsConfig as MarketConfig[];
const ASSETS: Asset[] = ["BTC", "ETH", "SOL"];
const AMOUNTS = [1, 5, 10, 25];
const ACTIVITY_KEY = "fairline-activity-v1";
const REFRESH_MS = 15_000;

function pct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${(value * 100).toFixed(digits)}%`;
}

function signedPct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value >= 0 ? "+" : ""}${(value * 100).toFixed(digits)}%`;
}

function money(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

function countdown(seconds: number): string {
  if (seconds <= 0) return "expired";
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${secs}s`;
}

function shortKey(value: string): string {
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

function loadActivity(): ActivityItem[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(ACTIVITY_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const connection = useMemo(() => new Connection(DEVNET.rpc, "confirmed"), []);
  const readClient = useMemo(() => createReadOnlyClient(connection), [connection]);
  const [burner, setBurner] = useState<Keypair | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [walletStatus, setWalletStatus] = useState<"loading" | "funding" | "ready" | "error">("loading");
  const [walletError, setWalletError] = useState<string | null>(null);
  const [spots, setSpots] = useState<Partial<Record<Asset, SpotSnapshot>>>({});
  const [references, setReferences] = useState<Partial<Record<Asset, PolymarketReference>>>({});
  const [accounts, setAccounts] = useState<Record<string, MarketAccount | null>>({});
  const [amount, setAmount] = useState(10);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [tradingId, setTradingId] = useState<string | null>(null);
  const [tradeMessage, setTradeMessage] = useState<string | null>(null);
  const [activity, setActivity] = useState<ActivityItem[]>(() => loadActivity());
  const refreshInFlight = useRef(false);

  const burnerClient = useMemo(
    () => (burner ? createBurnerClient(connection, burner) : null),
    [burner, connection],
  );

  useEffect(() => {
    const keypair = loadOrCreateBurner();
    setBurner(keypair);
    setWalletStatus("funding");
    ensureFunded(connection, keypair.publicKey)
      .then(({ balances: nextBalances, fund }) => {
        setBalances(nextBalances);
        if (fund && !fund.funded && (nextBalances.sol === 0 || nextBalances.usdc === 0)) {
          setWalletError(fund.reason);
          setWalletStatus("error");
        } else {
          setWalletError(null);
          setWalletStatus("ready");
        }
      })
      .catch((error) => {
        setWalletError(error instanceof Error ? error.message : "Wallet funding failed");
        setWalletStatus("error");
      });
  }, [connection]);

  const refresh = useCallback(async () => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    try {
      const [inputs, marketAccounts] = await Promise.all([
        fetchMarketInputs(ASSETS),
        fetchMarkets(
          readClient,
          MARKETS.map((market) => new PublicKey(market.pda)),
        ),
      ]);
      setSpots(inputs.spots);
      setReferences(inputs.references);
      setAccounts(
        Object.fromEntries(MARKETS.map((market, index) => [market.id, marketAccounts[index] ?? null])),
      );
      setLastUpdated(Date.now());
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Live data refresh failed");
    } finally {
      setLoading(false);
      refreshInFlight.current = false;
    }
  }, [readClient]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const rows = useMemo<Row[]>(() => {
    return MARKETS.map((config) => {
      const account = accounts[config.id] ?? null;
      const spot = spots[config.asset] ?? null;
      const reference = references[config.asset] ?? null;
      let state: MarketState | null = null;
      let yesQuote: SwapQuote | null = null;
      let noQuote: SwapQuote | null = null;
      let error: string | null = null;

      if (account) {
        try {
          state = marketState(account, Math.floor(now / 1000));
          if (!state.expired && !state.resolved) {
            const rawAmount = Math.round(amount * 1_000_000);
            yesQuote = quoteSwap(account, "usdcToYes", rawAmount, Math.floor(now / 1000));
            noQuote = quoteSwap(account, "usdcToNo", rawAmount, Math.floor(now / 1000));
          }
        } catch (quoteError) {
          error = quoteError instanceof Error ? quoteError.message : "Quote unavailable";
        }
      }

      const sigma = spot ? sigma1mEwma(spot.candles) : null;
      const minutesLeft = Math.max((config.expiryTs * 1000 - now) / 60_000, 0);
      const fair =
        spot && sigma
          ? fairProbability({
              spot: spot.price,
              strike: config.strike,
              sigma1m: sigma,
              minutesLeft,
            })
          : null;
      const edge =
        fair && state
          ? assessEdge({
              fairProbability: fair.probability,
              poolYesPrice: state.price,
              yesTokensOut: yesQuote ? yesQuote.out / 1_000_000 : undefined,
              noTokensOut: noQuote ? noQuote.out / 1_000_000 : undefined,
              amountUsdc: amount,
            })
          : null;

      return {
        config,
        account,
        state,
        spot,
        reference,
        sigma,
        fair,
        yesQuote,
        noQuote,
        edge,
        poolValueUsdc: state ? poolValue(state.price, state.lEff) / 1_000_000 : null,
        error,
      };
    }).sort((a, b) => (b.edge?.best.netEvPerUsdc ?? -Infinity) - (a.edge?.best.netEvPerUsdc ?? -Infinity));
  }, [accounts, amount, now, references, spots]);

  const liveRows = rows.filter((row) => row.state && !row.state.expired && !row.state.resolved);
  const signals = liveRows.filter((row) => row.edge && row.edge.signal !== "WATCH");
  const bestEdge = liveRows[0]?.edge?.best.netEvPerUsdc ?? null;
  const localVolume = activity.reduce((sum, item) => sum + item.amountUsdc, 0);
  const localFees = activity.reduce((sum, item) => sum + item.feeUsdc, 0);

  async function trade(row: Row, side: "YES" | "NO") {
    if (!burner || !burnerClient) {
      setTradeMessage("Burner wallet is not ready yet.");
      return;
    }
    if (walletStatus !== "ready") {
      setTradeMessage("Burner wallet needs devnet SOL + mUSDC before trading.");
      return;
    }
    if (balances && balances.usdc < amount) {
      setTradeMessage(`Burner has ${balances.usdc.toFixed(2)} mUSDC; choose a smaller amount or wait for faucet.`);
      return;
    }

    setTradingId(`${row.config.id}:${side}`);
    setTradeMessage(null);
    try {
      const pda = new PublicKey(row.config.pda);
      const fresh = await burnerClient.fetchMarket(pda);
      if (!fresh) throw new Error("Market account not found on devnet");
      const direction: SwapDirection = side === "YES" ? "usdcToYes" : "usdcToNo";
      const rawAmount = Math.round(amount * 1_000_000);
      const quote = quoteSwap(fresh, direction, rawAmount);
      const signature = await burnerClient.send.swap(pda, direction, rawAmount, minOutput(quote, 100));
      const sideEdge = side === "YES" ? row.edge?.yes : row.edge?.no;
      const item: ActivityItem = {
        signature,
        marketId: row.config.id,
        question: row.config.question,
        side,
        amountUsdc: amount,
        quotedTokens: quote.out / 1_000_000,
        feeUsdc: quote.fee / 1_000_000,
        netEvPerUsdc: sideEdge?.netEvPerUsdc ?? null,
        ts: Date.now(),
      };
      const nextActivity = [item, ...activity].slice(0, 50);
      setActivity(nextActivity);
      localStorage.setItem(ACTIVITY_KEY, JSON.stringify(nextActivity));
      setTradeMessage(`Trade confirmed on Solana devnet: ${shortKey(signature)}`);
      setBalances(await getBalances(connection, burner.publicKey));
      await refresh();
    } catch (error) {
      setTradeMessage(error instanceof Error ? error.message : "Trade failed");
    } finally {
      setTradingId(null);
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="FairLine home">
          <span className="brand-mark">F</span>
          <span>
            <strong>FairLine</strong>
            <small>model-priced prediction markets</small>
          </span>
        </a>
        <div className="topbar-actions">
          <span className="pill pill-devnet">Solana devnet</span>
          <span className="pill">pm-AMM core</span>
          <button className="button button-ghost" onClick={() => void refresh()} type="button">
            Refresh
          </button>
        </div>
      </header>

      <main id="top">
        <section className="hero">
          <div>
            <p className="eyebrow">Solana Perps &amp; Prediction Markets Hackathon</p>
            <h1>Prediction markets, priced by a model — not vibes.</h1>
            <p className="hero-copy">
              FairLine creates short-horizon crypto binary markets on PREDICT pm-AMM, prices them with
              the GBM fair-value model from a live Polymarket bot, and only calls a trade when the
              exact pm-AMM quote still has positive expected value after the 2% fee and slippage.
            </p>
            <div className="hero-actions">
              <a className="button button-primary" href="#signals">View live signals</a>
              <a className="button button-secondary" href="#method">How the model works</a>
            </div>
          </div>
          <aside className="wallet-card" aria-label="Devnet burner wallet">
            <div className="card-label">One-tap devnet wallet</div>
            <div className="wallet-address">
              {burner ? shortKey(burner.publicKey.toBase58()) : "creating…"}
              {burner && (
                <button
                  className="copy-address"
                  onClick={() => {
                    void navigator.clipboard?.writeText(burner.publicKey.toBase58());
                    setTradeMessage("Burner address copied.");
                  }}
                  type="button"
                >
                  Copy address
                </button>
              )}
            </div>
            <div className="wallet-balances">
              <span>{balances ? `${balances.usdc.toLocaleString()} mUSDC` : "— mUSDC"}</span>
              <span>{balances ? `${balances.sol.toFixed(4)} SOL` : "— SOL"}</span>
            </div>
            <p>
              {walletStatus === "ready"
                ? "Funded by the pm-AMM faucet. No extension, no real money."
                : walletStatus === "funding"
                  ? "Funding your browser burner wallet…"
                  : balances && balances.usdc > 0 && balances.sol === 0
                    ? "Mock USDC arrived, but the faucet's devnet SOL reserve is empty, so trades can't pay network fees yet."
                    : walletError || "Preparing wallet…"}
            </p>
            {walletStatus === "error" && balances && balances.sol === 0 && burner && (
              <p className="wallet-help">
                Fix in ~1 minute: claim free devnet SOL at{" "}
                <a href="https://faucet.solana.com" target="_blank" rel="noreferrer">faucet.solana.com</a>{" "}
                to your burner address above, then reload this page.
              </p>
            )}
          </aside>
        </section>

        <section className="stats" aria-label="Live product statistics">
          <div><strong>{liveRows.length}</strong><span>live pm-AMM markets</span></div>
          <div><strong>{signals.length}</strong><span>trade signals now</span></div>
          <div><strong>{signedPct(bestEdge)}</strong><span>best net EV / $1</span></div>
          <div><strong>{lastUpdated ? new Date(lastUpdated).toLocaleTimeString() : "—"}</strong><span>last live refresh</span></div>
        </section>

        {loadError && <div className="notice notice-error">Live data issue: {loadError}</div>}
        {tradeMessage && <div className="notice">{tradeMessage}</div>}

        <section id="signals" className="section">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Live signal board</p>
              <h2>Model fair value vs pm-AMM pool price</h2>
            </div>
            <div className="amount-picker" aria-label="Trade amount in mock USDC">
              {AMOUNTS.map((value) => (
                <button
                  className={amount === value ? "amount active" : "amount"}
                  key={value}
                  onClick={() => setAmount(value)}
                  type="button"
                >
                  {value} mUSDC
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="empty">Loading live spot, Polymarket reference and pm-AMM pools…</div>
          ) : (
            <div className="market-grid">
              {rows.map((row) => {
                const signal = row.edge?.signal ?? "WATCH";
                const best = row.edge?.best;
                const quote = best?.side === "YES" ? row.yesQuote : row.noQuote;
                const expired = !row.state || row.state.expired || row.state.resolved;
                return (
                  <article className={`market-card ${signal !== "WATCH" ? "market-card-signal" : ""}`} key={row.config.id}>
                    <div className="market-card-top">
                      <span className={`asset asset-${row.config.asset.toLowerCase()}`}>{row.config.asset}</span>
                      <span className={`signal signal-${signal.toLowerCase().replace(" ", "-")}`}>{expired ? "EXPIRED" : signal}</span>
                    </div>
                    <h3>{row.config.question}</h3>
                    <p className="market-meta">
                      {row.config.source === "fairline" ? "FairLine market" : "Existing pm-AMM market"} ·{" "}
                      {row.state ? countdown(row.state.secondsLeft) : "loading"} left · pool{" "}
                      {money(row.poolValueUsdc)} ·{" "}
                      <a href={`https://solscan.io/account/${row.config.pda}?cluster=devnet`} target="_blank" rel="noreferrer">
                        {shortKey(row.config.pda)}
                      </a>
                    </p>

                    <div className="price-compare">
                      <div>
                        <span>pm-AMM YES</span>
                        <strong>{pct(row.state?.price)}</strong>
                      </div>
                      <div className="versus">vs</div>
                      <div>
                        <span>GBM fair YES</span>
                        <strong>{pct(row.fair?.probability)}</strong>
                      </div>
                      <div>
                        <span>Polymarket ref</span>
                        <strong>{pct(row.reference?.upMid)}</strong>
                      </div>
                    </div>

                    <div className="edge-bar" aria-hidden="true">
                      <span style={{ width: `${Math.min(Math.max((row.state?.price ?? 0) * 100, 0), 100)}%` }} />
                      <i style={{ left: `${Math.min(Math.max((row.fair?.probability ?? 0) * 100, 0), 100)}%` }} />
                    </div>

                    <dl className="metrics">
                      <div><dt>Spot / strike</dt><dd>{money(row.spot?.price)} / {money(row.config.strike)}</dd></div>
                      <div><dt>Distance</dt><dd>{row.fair ? `${row.fair.distancePct >= 0 ? "+" : ""}${row.fair.distancePct.toFixed(2)}%` : "—"}</dd></div>
                      <div><dt>EWMA σ 1m</dt><dd>{row.sigma ? pct(row.sigma, 3) : "—"}</dd></div>
                      <div><dt>Model z</dt><dd>{row.fair ? row.fair.z.toFixed(2) : "—"}</dd></div>
                      <div><dt>Best side</dt><dd>{best ? `${best.side} · gross ${signedPct(best.grossEdge)}` : "—"}</dd></div>
                      <div><dt>Net EV</dt><dd className={(best?.netEvPerUsdc ?? 0) > 0 ? "positive" : "negative"}>{signedPct(best?.netEvPerUsdc)}</dd></div>
                      <div><dt>Exact quote</dt><dd>{quote ? `${(quote.out / 1_000_000).toFixed(3)} tokens` : "—"}</dd></div>
                      <div><dt>Fee in quote</dt><dd>{quote ? `${(quote.fee / 1_000_000).toFixed(3)} mUSDC` : "—"}</dd></div>
                    </dl>

                    <p className="reason">{row.error || row.edge?.reason || "Waiting for live inputs…"}</p>

                    <button
                      className="button button-primary button-wide"
                      disabled={expired || signal === "WATCH" || tradingId !== null}
                      onClick={() => best && void trade(row, best.side)}
                      type="button"
                    >
                      {tradingId?.startsWith(row.config.id)
                        ? "Sending devnet trade…"
                        : signal === "WATCH"
                          ? "No trade — hurdle not cleared"
                          : `Trade ${amount} mUSDC ${best?.side}`}
                    </button>
                    <div className="manual-trades">
                      <button disabled={expired || tradingId !== null} onClick={() => void trade(row, "YES")} type="button">
                        Manual YES
                      </button>
                      <button disabled={expired || tradingId !== null} onClick={() => void trade(row, "NO")} type="button">
                        Manual NO
                      </button>
                      <span>{row.account ? decodeName(row.account.name) : "account loading"}</span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <section className="two-column">
          <article id="method" className="panel">
            <p className="eyebrow">Method</p>
            <h2>Why this is not another odds dashboard</h2>
            <ol className="steps">
              <li><strong>Live inputs:</strong> Coinbase spot + 180 one-minute candles, Polymarket 1h reference, pm-AMM pool state.</li>
              <li><strong>Fair value:</strong> EWMA(0.94) volatility and GBM probability for finishing above strike, with TWAP horizon adjustment.</li>
              <li><strong>Exact execution math:</strong> official pm-AMM quote helpers include accrual, curve slippage and the 2% USDC-leg fee.</li>
              <li><strong>Trade hurdle:</strong> signal only at ≥4 points model-vs-pool gap and ≥3% net EV per dollar.</li>
              <li><strong>One-tap settlement asset:</strong> burner wallet trades YES/NO outcome tokens on Solana devnet.</li>
            </ol>
            <code>P(YES) = Φ( ln(S/K) / (σ₁ₘ · √(T − 40s)) )</code>
          </article>

          <article className="panel">
            <p className="eyebrow">Traction in this browser</p>
            <h2>Trades you execute here</h2>
            <div className="traction">
              <div><strong>{activity.length}</strong><span>trades</span></div>
              <div><strong>{localVolume.toFixed(0)}</strong><span>mUSDC volume</span></div>
              <div><strong>{localFees.toFixed(2)}</strong><span>mUSDC fees</span></div>
            </div>
            {activity.length === 0 ? (
              <p className="muted">No local trades yet. Execute a signal or a manual YES/NO trade and the devnet transaction will appear here.</p>
            ) : (
              <ul className="activity-list">
                {activity.slice(0, 6).map((item) => (
                  <li key={item.signature}>
                    <span>{item.side} · {item.amountUsdc} mUSDC</span>
                    <a href={`https://solscan.io/tx/${item.signature}?cluster=devnet`} target="_blank" rel="noreferrer">
                      {shortKey(item.signature)}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            <p className="muted small">Local-browser metrics only — not claimed as global traction.</p>
          </article>
        </section>

        <section className="panel honesty">
          <p className="eyebrow">Real vs simulated</p>
          <div className="honesty-grid">
            <div>
              <h3>Real</h3>
              <ul>
                <li>Live Coinbase spot/candles and Polymarket reference prices.</li>
                <li>Live pm-AMM devnet market accounts, pool prices and exact quotes.</li>
                <li>Burner-wallet YES/NO swaps signed and confirmed on Solana devnet.</li>
                <li>GBM/EWMA model adapted from a live prediction-market bot.</li>
              </ul>
            </div>
            <div>
              <h3>Simulated / devnet</h3>
              <ul>
                <li>Mock USDC and devnet SOL have no monetary value.</li>
                <li>Polymarket is a reference, not the same strike/settlement contract.</li>
                <li>FairLine market resolution is keeper-operated during the hackathon; no oracle yet.</li>
                <li>Model output is an estimate, not a guarantee of profit.</li>
              </ul>
            </div>
          </div>
        </section>
      </main>

      <footer>
        <span>FairLine · Built for Solana Perps &amp; Prediction Markets · Deadline 8 Dec 2026 23:00 Cairo</span>
        <span>
          <a href="https://hackathons.solana.com/hackathons/perps-and-prediction-markets" target="_blank" rel="noreferrer">Hackathon</a>
          <a href="https://predict-pm-amm.dev/hackathon.md" target="_blank" rel="noreferrer">pm-AMM kit</a>
          <a href="https://pm-amm-devnet.vercel.app" target="_blank" rel="noreferrer">pm-AMM devnet</a>
        </span>
      </footer>
    </div>
  );
}
