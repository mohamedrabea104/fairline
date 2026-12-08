import { Connection, PublicKey } from "@solana/web3.js";
import { fetchSpot, type Asset } from "../src/lib/data";
import {
  RPC,
  argValue,
  builderClient,
  hasFlag,
  loadBuilderWallet,
  readMarketsConfig,
} from "./common";

async function main() {
  const markets = readMarketsConfig();
  const id = argValue("id");
  const pdaArg = argValue("pda");
  const config = markets.find(
    (market) => (id && market.id === id) || (pdaArg && market.pda === pdaArg),
  );
  if (!config) throw new Error("Pass --id or --pda matching src/markets.json");

  const asset = String(config.asset) as Asset;
  const strike = Number(config.strike);
  const expiryTs = Number(config.expiryTs);
  const nowSecs = Math.floor(Date.now() / 1000);
  if (nowSecs < expiryTs && !hasFlag("force")) {
    throw new Error(`Market has not expired yet (${expiryTs - nowSecs}s left). Use --force only for a test.`);
  }

  let side = argValue("side")?.toLowerCase();
  let evidence: Record<string, unknown> = { method: "manual" };
  if (!side || side === "auto") {
    const spot = await fetchSpot(asset);
    const expiryCandle = [...spot.candles].reverse().find((candle) => candle.ts <= expiryTs);
    const settlementPrice = expiryCandle?.close ?? spot.price;
    side = settlementPrice > strike ? "yes" : "no";
    evidence = {
      method: expiryCandle ? "coinbase-1m-candle-close-at-or-before-expiry" : "coinbase-ticker-fallback",
      settlementPrice,
      strike,
      candleTs: expiryCandle?.ts ?? null,
    };
  }
  if (side !== "yes" && side !== "no") throw new Error("--side must be yes, no or auto");

  const connection = new Connection(RPC, "confirmed");
  const builder = loadBuilderWallet();
  const client = builderClient(connection, builder);
  const pda = new PublicKey(String(config.pda));
  const market = await client.fetchMarket(pda);
  if (!market) throw new Error("Market account not found");
  if (market.resolved) {
    console.log(JSON.stringify({ alreadyResolved: true, winningSide: market.winningSide, config }, null, 2));
    return;
  }
  if (!market.authority.equals(builder.publicKey)) {
    throw new Error(
      `Builder ${builder.publicKey.toBase58()} is not market authority ${market.authority.toBase58()}`,
    );
  }

  const signature = await client.send.resolveMarket(pda, side);
  console.log(
    JSON.stringify(
      {
        resolved: true,
        side,
        evidence,
        config,
        signature,
        tx: `https://solscan.io/tx/${signature}?cluster=devnet`,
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
