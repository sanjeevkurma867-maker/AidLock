// Anyone can read a case from a public node, including one that only searches a little at a time.
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, test } from "node:test";
import { Chain } from "../shared/chain.ts";
import { World } from "../web/src/story/world.ts";
import { readCase } from "../web/src/verdict.ts";
import { setup } from "./setup.ts";

type Ask = { id: number; method: string; params: { fromBlock?: string; toBlock?: string }[] };
const asked: number[] = [];
let env: Awaited<ReturnType<typeof setup>>;
let strict: Server;

before(async () => {
  env = await setup(8651);
  // A node like sepolia.base.org, which refuses to search more than 200 blocks at once.
  strict = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    const list = [JSON.parse(body)].flat() as Ask[];
    const answers = await Promise.all(list.map(async (r) => {
      if (r.method === "eth_getLogs") {
        const span = Number(r.params[0].toBlock) - Number(r.params[0].fromBlock) + 1;
        asked.push(span);
        if (span > 200) return { jsonrpc: "2.0", id: r.id, error: { code: -32614, message: "eth_getLogs is limited to a 200 range" } };
      }
      return (await fetch(env.net.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(r) })).json();
    }));
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(body.startsWith("[") ? answers : answers[0]));
  }).listen(8653);
});
after(() => {
  strict.close();
  env.stop();
});

/** The test chain slows down sharply when asked for many blocks at once. */
const mine = async (blocks: number) => {
  for (let n = 0; n < blocks; n += 250) {
    await env.chain.client.request({ method: "anvil_mine", params: ["0xfa", "0x1"] } as never);
  }
};

test("a case is read to its end, however long the order takes", async () => {
  const w = new World(env.net, env.chain, env.relay, { deliverIn: 60_000 });
  await w.open();
  await mine(2_250);
  await w.confirmDelivery(await w.hand("seller", "buyer"));
  await w.chain.until((await w.chain.order(w.terms)).until + 1);
  await w.finalize();
  await mine(250);

  const other = new World(env.net, env.chain, env.relay);
  await other.open(); // someone else's order must not appear in this one
  const wanted = ["Opened", "Delivered", "Finalized"];
  const names = async (c: Chain) => (await c.history(w.id, w.openBlock)).map((e) => e.eventName);
  assert.deepEqual(await names(env.chain), wanted);
  assert.deepEqual(await names(new Chain({ ...env.net, rpcUrl: "http://127.0.0.1:8653" })), wanted);
  assert.ok(asked.some((n) => n > 200) && asked.filter((n) => n <= 200).length > 10, "it had to take smaller steps");

  const { verdict, rows } = await readCase(env.chain, w.id, w.openBlock);
  assert.equal(verdict, "The order finished and the seller side was paid");
  assert.equal(rows.length, 3);
});
