import { Connection } from "@solana/web3.js";
import { decodeName } from "@pm-amm/sdk";
import { RPC, builderClient, loadBuilderWallet } from "./common";

async function main() {
  const needle = process.argv[2] || "FAIRLINE";
  const connection = new Connection(RPC, "confirmed");
  const builder = loadBuilderWallet();
  const client = builderClient(connection, builder);
  const markets = await client.fetchAllMarkets(443);
  const now = Math.floor(Date.now() / 1000);
  const rows = markets
    .map(({ publicKey, account }) => ({
      pda: publicKey.toBase58(),
      name: decodeName(account.name),
      authority: account.authority.toBase58(),
      endTs: account.endTs.toNumber(),
      secondsLeft: account.endTs.toNumber() - now,
      resolved: account.resolved,
      initialPriceBps: account.initialPriceBps,
    }))
    .filter((r) => r.name.includes(needle) || r.authority === builder.publicKey.toBase58())
    .sort((a, b) => b.endTs - a.endTs);
  console.log(JSON.stringify({ builder: builder.publicKey.toBase58(), found: rows }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
