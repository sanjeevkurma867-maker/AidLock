// A private chain, the contracts and the relay, on ports of their own.
import { spawn } from "node:child_process";
import { serve } from "@hono/node-server";
import { createPublicClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { deploy } from "../scripts/deploy.ts";
import { createApp } from "../server/app.ts";
import { Chain } from "../shared/chain.ts";
import type { Call, Net } from "../shared/protocol.ts";

const KEY: Hex = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"; // published test key

/** Jumps the test chain forward instead of waiting. The contract only ever sees block time. */
class FastChain extends Chain {
  async until(time: number): Promise<void> {
    if ((await this.now()) >= time) return;
    await this.client.request({ method: "evm_setNextBlockTimestamp", params: [time] } as never);
    await this.client.request({ method: "evm_mine", params: [] } as never);
  }
}

export async function setup(port: number) {
  const rpc = `http://127.0.0.1:${port}`;
  const anvil = spawn("node_modules/.bin/anvil", ["--port", String(port), "--silent"], { stdio: "ignore" });
  const client = createPublicClient({ transport: http(rpc) });
  for (let i = 0; ; ++i) {
    try {
      await client.getBlockNumber();
      break;
    } catch (e) {
      if (i > 60) throw e;
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  const net: Net = { ...(await deploy("local", KEY, rpc, { save: false })), rpcUrl: rpc };
  const lines: string[] = [];
  const { app, watch } = createApp({ net, publicNet: net, relayer: privateKeyToAccount(KEY), log: (l) => lines.push(l) });
  const server = serve({ fetch: app.fetch, port: port + 1 });
  const url = `http://127.0.0.1:${port + 1}`;
  const relay = async (list: Call[]): Promise<Hex> => {
    const res = await fetch(`${url}/api/relay`, { method: "POST", body: JSON.stringify({ calls: list }) });
    const body = (await res.json()) as { hash?: Hex; error?: string };
    if (!body.hash) throw new Error(body.error);
    return body.hash;
  };
  return {
    net, url, relay, lines, watch: () => watch(true), chain: new FastChain(net),
    stop: () => {
      server.close();
      anvil.kill();
    },
  };
}
