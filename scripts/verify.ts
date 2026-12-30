// Publishes the contract source, so anyone can read on the explorer what the addresses really run.
//   npm run verify -- base-sepolia
// Sourcify needs no account, and it passes what it verifies on to Blockscout and Etherscan's explorers.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import type { Net } from "../shared/protocol.ts";

const network = process.argv[2] ?? "base-sepolia";
const file = `deployments/${network}.json`;
if (network === "local" || !existsSync(file)) {
  console.error(`Nothing to verify: ${file} was not found. Deploy first with "npm run deploy -- ${network}".`);
  process.exit(1);
}
const { net } = JSON.parse(readFileSync(file, "utf8")) as { net: Net };
const contracts = [
  ["Baton", net.baton], ["TestRupee", net.token], ["Batch", net.batch], ["Passkeys", net.passkeys], ["Pools", net.pools],
] as const;

let failed = 0;
for (const [name, address] of contracts) {
  console.log(`\n${name} ${address}`);
  const run = spawnSync("node_modules/.bin/forge", [
    "verify-contract", address, `contracts/src/${name}.sol:${name}`, "--chain", String(net.chainId), "--verifier", "sourcify", "--watch",
  ], { stdio: "inherit" });
  if (run.status) failed++;
  console.log(`  https://repo.sourcify.dev/${net.chainId}/${address}`);
  if (net.explorer) console.log(`  ${net.explorer}/address/${address}#code`);
}
process.exit(failed ? 1 : 0);
