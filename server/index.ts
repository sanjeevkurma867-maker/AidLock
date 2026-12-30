import { existsSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import type { Net } from "../shared/protocol.ts";
import { createApp } from "./app.ts";

if (existsSync(".env")) process.loadEnvFile(".env");

const network = process.env.NETWORK ?? "local";
const file = `deployments/${network}.json`;
if (!existsSync(file)) {
  console.error(`No deployment found at ${file}. Run "npm run demo" for a local chain, or "npm run deploy -- ${network}".`);
  process.exit(1);
}
const publicNet = (JSON.parse(readFileSync(file, "utf8")) as { net: Net }).net;

// The first account of every local test chain. It is published and only ever holds play money.
const LOCAL_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const local = publicNet.chainId === 31337;
const key = process.env.RELAYER_KEY ?? (local ? LOCAL_KEY : undefined);
if (!key) {
  console.error("Set RELAYER_KEY in .env to a test-network account that holds a little test ETH.");
  process.exit(1);
}
const LOCAL_RPC = process.env.LOCAL_RPC ?? "http://127.0.0.1:8545";
const net: Net = { ...publicNet, rpcUrl: process.env.RPC_URL ?? (local ? LOCAL_RPC : publicNet.rpcUrl) };

const port = Number(process.env.PORT ?? 4600);
const lan = Object.values(networkInterfaces()).flat().find((a) => a?.family === "IPv4" && !a.internal)?.address;

const { app, watch, relayer } = createApp({ net, publicNet, relayer: privateKeyToAccount(key as Hex) });

if (local) {
  // A phone on the same Wi-Fi cannot reach a chain on this computer, so pass its reads through.
  const reads = new Set([
    "eth_blockNumber", "eth_call", "eth_chainId", "eth_getBlockByNumber", "eth_getBlockByHash", "eth_getCode",
    "eth_getLogs", "eth_getTransactionByHash", "eth_getTransactionReceipt", "eth_getBalance",
  ]);
  app.post("/rpc", async (c) => {
    const body = await c.req.json();
    const list = Array.isArray(body) ? body : [body];
    if (list.length > 50 || list.some((r) => !reads.has(r?.method))) return c.json({ error: "Reads only." }, 403);
    const res = await fetch(LOCAL_RPC, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    return c.json(await res.json());
  });
}

// "localhost" on a phone means the phone, so its QR code needs this computer's own address.
app.get("/api/where", (c) => c.json({ url: lan ? `http://${lan}:${port}` : null }));

app.use("/assets/*", async (c, next) => {
  await next();
  c.header("Cache-Control", "public, max-age=31536000, immutable");
});
app.use("*", serveStatic({ root: "./web/dist" }));
app.get("*", serveStatic({ path: "./web/dist/index.html" }));

const server = serve({ fetch: app.fetch, port, hostname: "0.0.0.0" }, () => {
  console.log(`Baton is running on ${publicNet.name}`);
  console.log(`  this computer  http://localhost:${port}`);
  if (lan) console.log(`  same Wi-Fi     http://${lan}:${port}`);
  console.log(`  relay account  ${relayer.address}`);
});
server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${port} is in use. Stop the other copy, or start this one with PORT=${port + 1}.` : e.message);
  process.exit(1);
});

(async function tower() {
  for (;;) {
    await watch().catch((e) => console.log(`watchtower: ${e.message}`));
    await new Promise((r) => setTimeout(r, 2_000));
  }
})();
