// Makes one test account for deploying and for the relay, and tells you which address needs test ETH.
//   npm run keys
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, formatEther, http, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const FILE = ".env";
const setting = (text: string, name: string) => new RegExp(`^${name}=(.*)$`, "m").exec(text)?.[1].trim();
const fill = (text: string, name: string, value: string) => text.replace(new RegExp(`^${name}=.*$`, "m"), `${name}=${value}`);

let env = readFileSync(existsSync(FILE) ? FILE : ".env.example", "utf8");
if (!setting(env, "DEPLOYER_KEY") && !setting(env, "RELAYER_KEY")) {
  const key = generatePrivateKey();
  env = fill(fill(env, "DEPLOYER_KEY", key), "RELAYER_KEY", key);
  writeFileSync(FILE, env, { mode: 0o600 });
  console.log("Made a new test account. Its key is in .env, which git ignores. Never send real money to it.\n");
}

const nodes = { "Base Sepolia": "https://base-sepolia-rpc.publicnode.com", "Ethereum Sepolia": "https://ethereum-sepolia-rpc.publicnode.com" };
for (const name of ["DEPLOYER_KEY", "RELAYER_KEY"]) {
  const key = setting(env, name);
  if (!key || !/^0x[0-9a-fA-F]{64}$/.test(key)) {
    console.log(`${name} is missing or is not a private key.`);
    continue;
  }
  const { address } = privateKeyToAccount(key as Hex);
  console.log(`${name === "DEPLOYER_KEY" ? "Deploys the contracts" : "Pays the gas"}   ${address}`);
  for (const [network, url] of Object.entries(nodes)) {
    const balance = await createPublicClient({ transport: http(url) }).getBalance({ address }).catch(() => null);
    console.log(`  ${network.padEnd(17)} ${balance === null ? "could not be reached" : `${formatEther(balance)} test ETH`}`);
  }
}
console.log("\nTest ETH is free. Paste the address above into a faucet: https://docs.base.org/chain/network-faucets");
console.log("0.0001 is enough to deploy. 0.001 also pays for about 60 stories on the site.");
console.log("Then run: npm run deploy -- base-sepolia");
