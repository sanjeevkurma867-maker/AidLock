// A complete Baton on this computer: a fresh chain, the contracts and the server.
import { spawn } from "node:child_process";
import { createPublicClient, http, type Hex } from "viem";
import { deploy } from "./deploy.ts";

const port = Number(process.env.CHAIN_PORT ?? 8545);
const rpc = `http://127.0.0.1:${port}`;
const KEY: Hex = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"; // published test key

const anvil = spawn(
  "node_modules/.bin/anvil", ["--port", String(port), "--block-time", "1", "--silent"], { stdio: "inherit" },
);
const stop = () => {
  anvil.kill();
  process.exit();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
process.on("exit", () => anvil.kill());
anvil.on("exit", (code) => {
  if (code) console.error(`The local chain stopped. Is port ${port} already in use?`);
  process.exit(code ?? 0);
});

const client = createPublicClient({ transport: http(rpc) });
for (let i = 0; ; ++i) {
  try {
    await client.getBlockNumber();
    break;
  } catch (e) {
    if (i > 50) throw e;
    await new Promise((r) => setTimeout(r, 200));
  }
}
await deploy("local", KEY, rpc);
process.env.NETWORK = "local";
process.env.LOCAL_RPC = rpc;
delete process.env.RPC_URL;
await import("../server/index.ts");
