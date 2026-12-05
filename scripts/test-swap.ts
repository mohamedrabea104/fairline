import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountInstruction,
  createTransferInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import type { SwapDirection } from "@pm-amm/sdk";
import { minOutput, quoteSwap } from "../src/lib/pmamm-helpers";
import {
  RPC,
  USDC_MINT,
  argValue,
  balances,
  builderClient,
  confirmByPolling,
  loadBuilderWallet,
  readMarketsConfig,
} from "./common";

/**
 * One disclosed builder test swap through the same path the app uses:
 * fresh burner wallet → fresh exact quote → 1% slippage guard → send.swap.
 * The burner is funded by the builder (devnet SOL + mock USDC only) to
 * simulate a judge's first trade without depending on the faucet SOL reserve.
 */
async function main() {
  const asset = (argValue("asset") || "BTC").toUpperCase();
  const side = (argValue("side") || "YES").toUpperCase();
  const amountUsdc = Number(argValue("amount") || 5);
  if (side !== "YES" && side !== "NO") throw new Error("--side must be YES or NO");

  const config = readMarketsConfig().find((market) => market.asset === asset);
  if (!config) throw new Error(`No configured market for ${asset}`);
  const pda = new PublicKey(String(config.pda));

  const connection = new Connection(RPC, "confirmed");
  const builder = loadBuilderWallet();
  const burner = Keypair.generate();
  console.log(
    JSON.stringify({
      disclosure: "builder test swap, devnet only, mock USDC",
      market: config,
      side,
      amountUsdc,
      burner: burner.publicKey.toBase58(),
    }),
  );

  // Fund burner: 0.05 devnet SOL for fees + (amount + 5) mUSDC.
  const builderAta = getAssociatedTokenAddressSync(USDC_MINT, builder.publicKey);
  const burnerAta = getAssociatedTokenAddressSync(USDC_MINT, burner.publicKey);
  const fundTx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: builder.publicKey,
      toPubkey: burner.publicKey,
      lamports: Math.round(0.05 * LAMPORTS_PER_SOL),
    }),
    createAssociatedTokenAccountInstruction(
      builder.publicKey,
      burnerAta,
      burner.publicKey,
      USDC_MINT,
    ),
    createTransferInstruction(
      builderAta,
      burnerAta,
      builder.publicKey,
      Math.round((amountUsdc + 5) * 1_000_000),
    ),
  );
  const fundSig = await connection.sendTransaction(fundTx, [builder]);
  await confirmByPolling(connection, fundSig);
  console.log(JSON.stringify({ funded: fundSig, burnerBalances: await balances(connection, burner.publicKey) }));

  const client = builderClient(connection, burner);
  const fresh = await client.fetchMarket(pda);
  if (!fresh) throw new Error("Market account not found on devnet");
  const direction: SwapDirection = side === "YES" ? "usdcToYes" : "usdcToNo";
  const rawAmount = Math.round(amountUsdc * 1_000_000);
  const quote = quoteSwap(fresh, direction, rawAmount);
  console.log(
    JSON.stringify({
      quote: {
        tokensOut: quote.out / 1_000_000,
        feeUsdc: quote.fee / 1_000_000,
        minOutput: minOutput(quote, 100) / 1_000_000,
      },
    }),
  );

  let signature: string;
  try {
    signature = await client.send.swap(pda, direction, rawAmount, minOutput(quote, 100));
  } catch (error) {
    // SDK websocket confirmation can fail through proxies after the tx lands.
    console.error(`send.swap error (checking chain): ${error}`);
    await new Promise((resolve) => setTimeout(resolve, 5000));
    const sigs = await connection.getSignaturesForAddress(burner.publicKey, { limit: 5 });
    const landed = sigs.find((s) => !s.err && s.signature !== fundSig);
    if (!landed) throw error;
    signature = landed.signature;
  }
  await confirmByPolling(connection, signature);
  console.log(
    JSON.stringify(
      {
        swapSignature: signature,
        tx: `https://solscan.io/tx/${signature}?cluster=devnet`,
        burnerBalancesAfter: await balances(connection, burner.publicKey),
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
