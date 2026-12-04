import { Connection, PublicKey } from "@solana/web3.js";
import { PmAmmClient, decodeName } from "@pm-amm/sdk";
import { poolValue } from "@pm-amm/sdk/math";
import marketsConfig from "../src/markets.json" with { type: "json" };
import { fetchMarketInputs, type Asset } from "../src/lib/data";
import { assessEdge, fairProbability, sigma1mEwma } from "../src/lib/model";
import { fetchMarkets, marketState, quoteSwap } from "../src/lib/pmamm-helpers";

const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const RPC = process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
const AMOUNT = Number(process.env.AMOUNT_USDC || 10);

async function main() {
  const connection = new Connection(RPC, "confirmed");
  const client = PmAmmClient.readOnly(connection, PROGRAM_ID, USDC_MINT);
  const markets = marketsConfig as Array<{
    id: string;
    asset: Asset;
    question: string;
    strike: number;
    expiryTs: number;
    pda: string;
    source: string;
  }>;
  const [inputs, accounts] = await Promise.all([
    fetchMarketInputs(["BTC", "ETH", "SOL"]),
    fetchMarkets(client, markets.map((market) => new PublicKey(market.pda))),
  ]);
  const now = Math.floor(Date.now() / 1000);

  const rows = markets.map((config, index) => {
    const account = accounts[index];
    const spot = inputs.spots[config.asset];
    const reference = inputs.references[config.asset];
    const sigma = sigma1mEwma(spot.candles);
    const fair = sigma
      ? fairProbability({
          spot: spot.price,
          strike: config.strike,
          sigma1m: sigma,
          minutesLeft: Math.max((config.expiryTs - now) / 60, 0),
        })
      : null;
    const state = account ? marketState(account, now) : null;
    const rawAmount = Math.round(AMOUNT * 1_000_000);
    const yesQuote = account && state && !state.expired ? quoteSwap(account, "usdcToYes", rawAmount, now) : null;
    const noQuote = account && state && !state.expired ? quoteSwap(account, "usdcToNo", rawAmount, now) : null;
    const edge =
      fair && state
        ? assessEdge({
            fairProbability: fair.probability,
            poolYesPrice: state.price,
            yesTokensOut: yesQuote ? yesQuote.out / 1_000_000 : undefined,
            noTokensOut: noQuote ? noQuote.out / 1_000_000 : undefined,
            amountUsdc: AMOUNT,
          })
        : null;

    return {
      id: config.id,
      question: config.question,
      onChainName: account ? decodeName(account.name) : null,
      pda: config.pda,
      source: config.source,
      spot: spot.price,
      strike: config.strike,
      sigma1m: sigma,
      fairYes: fair?.probability ?? null,
      poolYes: state?.price ?? null,
      polymarketReferenceUpMid: reference?.upMid ?? null,
      polymarketReferenceUpAsk: reference?.upAsk ?? null,
      secondsLeft: state?.secondsLeft ?? null,
      poolValueUsdc: state ? poolValue(state.price, state.lEff) / 1_000_000 : null,
      yesQuoteTokens: yesQuote ? yesQuote.out / 1_000_000 : null,
      noQuoteTokens: noQuote ? noQuote.out / 1_000_000 : null,
      signal: edge?.signal ?? null,
      bestSide: edge?.best.side ?? null,
      grossEdge: edge?.best.grossEdge ?? null,
      netEvPerUsdc: edge?.best.netEvPerUsdc ?? null,
      reason: edge?.reason ?? null,
    };
  });

  console.log(JSON.stringify({ generatedAt: new Date().toISOString(), rpc: RPC, amountUsdc: AMOUNT, rows }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
