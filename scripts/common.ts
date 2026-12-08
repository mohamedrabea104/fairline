import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";

export const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
export const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
export const RPC = process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
export const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";

const scriptDir = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(scriptDir, "..");
export const marketsPath = resolve(repoRoot, "src/markets.json");
const builderWalletPath = resolve(repoRoot, ".builder-wallet.json");

export function loadBuilderWallet(): Keypair {
  if (existsSync(builderWalletPath)) {
    const secret = JSON.parse(readFileSync(builderWalletPath, "utf8")) as number[];
    return Keypair.fromSecretKey(Uint8Array.from(secret));
  }
  const keypair = Keypair.generate();
  writeFileSync(builderWalletPath, `${JSON.stringify(Array.from(keypair.secretKey))}\n`, {
    mode: 0o600,
  });
  chmodSync(builderWalletPath, 0o600);
  return keypair;
}

function keypairWallet(keypair: Keypair) {
  const sign = <T extends Transaction | VersionedTransaction>(tx: T): T => {
    if (tx instanceof VersionedTransaction) tx.sign([keypair]);
    else tx.partialSign(keypair);
    return tx;
  };
  return {
    publicKey: keypair.publicKey,
    payer: keypair,
    signTransaction: async <T extends Transaction | VersionedTransaction>(tx: T) => sign(tx),
    signAllTransactions: async <T extends Transaction | VersionedTransaction>(txs: T[]) =>
      txs.map(sign),
  };
}

export function builderClient(connection: Connection, keypair: Keypair): PmAmmClient {
  const provider = new AnchorProvider(connection, keypairWallet(keypair), {
    commitment: "confirmed",
  });
  return PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
}

export async function balances(connection: Connection, owner: PublicKey) {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, owner);
  const [lamports, usdc] = await Promise.all([
    connection.getBalance(owner),
    connection
      .getTokenAccountBalance(ata)
      .then((balance) => Number(balance.value.uiAmount ?? 0))
      .catch(() => 0),
  ]);
  return { sol: lamports / LAMPORTS_PER_SOL, usdc };
}

export async function confirmByPolling(connection: Connection, signature: string) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const { value } = await connection.getSignatureStatuses([signature], {
      searchTransactionHistory: true,
    });
    const status = value[0];
    if (status?.err) throw new Error(`Transaction failed: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
      return status;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("Transaction was not confirmed within 30 seconds");
}

export async function ensureBuilderFunded(
  connection: Connection,
  owner: PublicKey,
  minUsdc = 200,
) {
  const before = await balances(connection, owner);
  if (before.sol >= 0.05 && before.usdc >= minUsdc) return before;

  const response = await fetch(FAUCET_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: owner.toBase58() }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      `pm-AMM faucet failed (${response.status}): ${body.error ?? "unknown error"}. ` +
        `Builder balances before claim: ${before.sol} devnet SOL, ${before.usdc} mUSDC. ` +
        `If SOL is 0, fund ${owner.toBase58()} from a Solana devnet faucet first.`,
    );
  }
  await confirmByPolling(connection, body.signature);
  const after = await balances(connection, owner);
  if (after.sol < 0.05) {
    throw new Error(
      `pm-AMM faucet funded ${after.usdc} mUSDC but builder still has ${after.sol} devnet SOL` +
        `${body.solSkipped ? ` (SOL drip skipped: ${body.solSkipped})` : ""}. ` +
        `Fund ${owner.toBase58()} with devnet SOL before creating markets.`,
    );
  }
  return after;
}

export function readMarketsConfig(): Array<Record<string, unknown>> {
  return JSON.parse(readFileSync(marketsPath, "utf8"));
}

export function writeMarketsConfig(markets: Array<Record<string, unknown>>) {
  writeFileSync(marketsPath, `${JSON.stringify(markets, null, 2)}\n`);
}

export function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

export function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}
