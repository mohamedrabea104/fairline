import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient } from "@pm-amm/sdk";
import bs58 from "bs58";

/**
 * Devnet burner wallet, adapted from the official pm-AMM hackathon kit.
 * The key is generated in the visitor's browser and stored in localStorage.
 * It only ever holds devnet SOL + mock USDC from the pm-AMM faucet.
 * Never use this pattern with real funds.
 */
export const DEVNET = {
  rpc: import.meta.env.VITE_SOLANA_RPC_URL || "https://api.devnet.solana.com",
  programId: new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"),
  usdcMint: new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"),
  faucetUrl: "https://pm-amm-devnet.vercel.app/api/faucet",
};

const STORAGE_KEY = "fairline-pm-amm-burner-v1";

export function loadOrCreateBurner(): Keypair {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      return Keypair.fromSecretKey(bs58.decode(saved));
    } catch {
      // Replace a corrupted local entry.
    }
  }
  const keypair = Keypair.generate();
  localStorage.setItem(STORAGE_KEY, bs58.encode(keypair.secretKey));
  return keypair;
}

export interface Balances {
  sol: number;
  usdc: number;
}

export async function getBalances(connection: Connection, owner: PublicKey): Promise<Balances> {
  const ata = getAssociatedTokenAddressSync(DEVNET.usdcMint, owner);
  const [lamports, usdc] = await Promise.all([
    connection.getBalance(owner),
    connection
      .getTokenAccountBalance(ata)
      .then((balance) => Number(balance.value.uiAmount ?? 0))
      .catch(() => 0),
  ]);
  return { sol: lamports / LAMPORTS_PER_SOL, usdc };
}

export type FundResult =
  | { funded: true; signature: string; usdc: number; sol: number }
  | { funded: false; reason: string; retryAfterSecs?: number };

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

export async function fundBurner(connection: Connection, owner: PublicKey): Promise<FundResult> {
  try {
    const response = await fetch(DEVNET.faucetUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: owner.toBase58(), role: "player" }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        funded: false,
        reason: body.error ?? `Faucet returned ${response.status}`,
        retryAfterSecs: Number(response.headers.get("Retry-After")) || undefined,
      };
    }
    await confirmByPolling(connection, body.signature);
    return { funded: true, signature: body.signature, usdc: body.amount, sol: body.sol ?? 0 };
  } catch (error) {
    return {
      funded: false,
      reason: error instanceof Error ? error.message : "Faucet unreachable",
    };
  }
}

export async function ensureFunded(connection: Connection, owner: PublicKey) {
  const before = await getBalances(connection, owner);
  if (before.sol >= 0.003 && before.usdc >= 10) return { balances: before, fund: null };
  const fund = await fundBurner(connection, owner);
  return { balances: fund.funded ? await getBalances(connection, owner) : before, fund };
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

export function createBurnerClient(connection: Connection, keypair: Keypair): PmAmmClient {
  const provider = new AnchorProvider(connection, keypairWallet(keypair), {
    commitment: "confirmed",
  });
  return PmAmmClient.fromProvider(provider, DEVNET.programId, DEVNET.usdcMint);
}

export function createReadOnlyClient(connection: Connection): PmAmmClient {
  return PmAmmClient.readOnly(connection, DEVNET.programId, DEVNET.usdcMint);
}
