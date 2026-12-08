import { Connection } from "@solana/web3.js";
import { fetchSpot, type Asset } from "../src/lib/data";
import { fairProbability, sigma1mEwma } from "../src/lib/model";
import {
  RPC,
  argValue,
  builderClient,
  ensureBuilderFunded,
  hasFlag,
  loadBuilderWallet,
  readMarketsConfig,
  writeMarketsConfig,
} from "./common";

function roundStrike(asset: Asset, spot: number): number {
  const step = asset === "BTC" ? 25 : asset === "ETH" ? 5 : 0.25;
  return Math.round(spot / step) * step;
}

function defaultExpiryTs(nowSecs: number): number {
  let expiry = Math.ceil(nowSecs / 3600) * 3600;
  if (expiry - nowSecs < 65 * 60) expiry += 3600;
  return expiry;
}

function formatExpiry(expiryTs: number): string {
  const date = new Date(expiryTs * 1000);
  const month = date.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  const day = date.getUTCDate();
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  return `${month} ${day} ${hh}:${mm} UTC`;
}

async function main() {
  const asset = (argValue("asset") || "BTC").toUpperCase() as Asset;
  if (!["BTC", "ETH", "SOL"].includes(asset)) throw new Error("--asset must be BTC, ETH or SOL");
  const depositUsdc = Number(argValue("deposit") || 50);
  const dryRun = hasFlag("dry-run");
  const nowSecs = Math.floor(Date.now() / 1000);
  const expiryTs = Number(argValue("expiry") || defaultExpiryTs(nowSecs));
  if (expiryTs - nowSecs < 300) throw new Error("Expiry must be at least 300 seconds in the future");

  const spot = await fetchSpot(asset);
  const strike = Number(argValue("strike") || roundStrike(asset, spot.price));
  const sigma = sigma1mEwma(spot.candles);
  if (!sigma) throw new Error("Not enough candles to estimate volatility");
  const fair = fairProbability({
    spot: spot.price,
    strike,
    sigma1m: sigma,
    minutesLeft: (expiryTs - nowSecs) / 60,
  });
  if (!fair) throw new Error("Fair-value model failed");
  const initialPriceBps = Math.min(9900, Math.max(100, Math.round(fair.probability * 10_000)));
  const strikeLabel = strike.toLocaleString("en-US", {
    minimumFractionDigits: asset === "SOL" ? 2 : 0,
    maximumFractionDigits: asset === "SOL" ? 2 : 0,
  });
  const name = `FAIRLINE ${asset} > $${strikeLabel} @ ${formatExpiry(expiryTs)}`;
  if (Buffer.byteLength(name, "utf8") > 64) throw new Error(`Market name exceeds 64 bytes: ${name}`);

  const plan = {
    asset,
    name,
    spot: spot.price,
    strike,
    sigma1m: sigma,
    fairYes: fair.probability,
    initialPriceBps,
    expiryTs,
    expiryIso: new Date(expiryTs * 1000).toISOString(),
    durationSecs: expiryTs - nowSecs,
    depositUsdc,
    dryRun,
  };
  console.log(JSON.stringify({ plan }, null, 2));
  if (dryRun) return;

  const connection = new Connection(RPC, "confirmed");
  const builder = loadBuilderWallet();
  const funded = await ensureBuilderFunded(connection, builder.publicKey, depositUsdc);
  console.log(
    JSON.stringify({
      builder: builder.publicKey.toBase58(),
      balances: funded,
    }),
  );
  if (funded.usdc < depositUsdc) throw new Error(`Builder has ${funded.usdc} mUSDC, needs ${depositUsdc}`);
  if (funded.sol < 0.01) throw new Error(`Builder has ${funded.sol} devnet SOL; faucet did not drip enough SOL`);

  const client = builderClient(connection, builder);
  let created: { marketPda: string; signature?: string };
  try {
    created = await client.send.createMarket({
      name,
      durationSecs: expiryTs - nowSecs,
      initialPriceBps,
      depositUsdc,
    });
  } catch (error) {
    // The SDK confirms via websocket subscriptions, which fail through some
    // proxies even when the transaction lands. Recover by finding the market
    // on-chain by name + authority instead of assuming failure.
    console.error(`createMarket send error (recovering by name lookup): ${error}`);
    const { decodeName } = await import("@pm-amm/sdk");
    let found: string | undefined;
    for (let attempt = 0; attempt < 12 && !found; attempt += 1) {
      const markets = await client.fetchAllMarkets(443);
      const match = markets.find(
        ({ account }) =>
          decodeName(account.name) === name &&
          account.authority.equals(builder.publicKey),
      );
      if (match) found = match.publicKey.toBase58();
      else await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    if (!found) throw error;
    created = { marketPda: found };
  }

  const config = {
    id: `fairline-${asset.toLowerCase()}-${expiryTs}`,
    asset,
    pair: `${asset}-USD`,
    question: name.replace("FAIRLINE ", ""),
    strike,
    expiryTs,
    pda: created.marketPda,
    source: "fairline",
  };
  const markets = readMarketsConfig().filter((market) => market.asset !== asset);
  markets.push(config);
  markets.sort((a, b) => String(a.asset).localeCompare(String(b.asset)));
  writeMarketsConfig(markets);

  console.log(
    JSON.stringify(
      {
        created,
        config,
        solscan: `https://solscan.io/account/${created.marketPda}?cluster=devnet`,
        tx: `https://solscan.io/tx/${created.signature}?cluster=devnet`,
      },
      null,
      2,
    ),
  );
}

// Explicit exit: the SDK's websocket subscription otherwise keeps the
// event loop alive (and spams ws errors through the proxy) after success.
main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
