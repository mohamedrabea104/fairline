const { Connection, PublicKey } = require("@solana/web3.js");
const { PmAmmClient, decodeName } = require("@pm-amm/sdk");

const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const RPC = process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";

async function main() {
  const client = PmAmmClient.readOnly(new Connection(RPC, "confirmed"), PROGRAM_ID, USDC_MINT);
  const markets = await client.fetchAllMarkets(443);
  const now = Math.floor(Date.now() / 1000);
  const rows = markets.map(({ publicKey, account }) => ({
    pda: publicKey.toBase58(),
    id: account.marketId.toString(),
    name: decodeName(account.name),
    authority: account.authority.toBase58(),
    startTs: account.startTs.toNumber(),
    endTs: account.endTs.toNumber(),
    secondsLeft: account.endTs.toNumber() - now,
    resolved: account.resolved,
    winningSide: account.winningSide,
    initialPriceBps: account.initialPriceBps,
    totalLpShares: account.totalLpShares.toString(),
  })).sort((a, b) => b.endTs - a.endTs);
  console.log(JSON.stringify({ rpc: RPC, now, count: rows.length, live: rows.filter(r => r.secondsLeft > 0 && !r.resolved).length, markets: rows }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
