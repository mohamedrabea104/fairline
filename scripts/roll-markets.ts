import { execFileSync } from "node:child_process";
import { readMarketsConfig } from "./common";

/**
 * Keeper roll: for each configured FairLine market that is expired or within
 * the roll window, resolve it (if expired) and create the next market seeded
 * at model fair value. Run daily during the hackathon/judging window, then
 * commit + push src/markets.json so GitHub Pages redeploys the fresh board.
 *
 * Usage: npx tsx scripts/roll-markets.ts [--hours 24] [--deposit 100] [--window-hours 2]
 */
function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function run(args: string[]) {
  console.log(`\n$ npx tsx ${args.join(" ")}`);
  execFileSync("npx", ["tsx", ...args], { stdio: "inherit" });
}

function main() {
  const hours = Number(argValue("hours") || 24);
  const deposit = argValue("deposit") || "100";
  const windowSecs = Number(argValue("window-hours") || 2) * 3600;
  const now = Math.floor(Date.now() / 1000);
  const expiry = (Math.floor(now / 3600) + 1 + hours) * 3600;

  for (const market of readMarketsConfig()) {
    const asset = String(market.asset);
    const expiryTs = Number(market.expiryTs);
    const secondsLeft = expiryTs - now;
    if (market.source === "fairline" && secondsLeft > windowSecs) {
      console.log(`${asset}: ${Math.round(secondsLeft / 3600)}h left, no roll needed`);
      continue;
    }
    if (secondsLeft <= 0 && market.source === "fairline") {
      try {
        run(["scripts/resolve-market.ts", "--id", String(market.id), "--side", "auto"]);
      } catch {
        console.error(`${asset}: resolve failed (may already be resolved); continuing to roll`);
      }
    }
    run([
      "scripts/create-market.ts",
      "--asset",
      asset,
      "--deposit",
      deposit,
      "--expiry",
      String(expiry),
    ]);
  }
  console.log("\nRoll complete. Commit + push src/markets.json to redeploy the hosted demo.");
}

main();
