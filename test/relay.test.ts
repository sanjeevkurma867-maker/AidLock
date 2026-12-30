// The relay must be useful to honest people and useless to everyone else.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { encodeFunctionData } from "viem";
import { batonAbi, testRupeeAbi } from "../shared/abi.ts";
import { calls, CONTENTS, pack } from "../shared/protocol.ts";
import { World } from "../web/src/story/world.ts";
import { setup } from "./setup.ts";

let env: Awaited<ReturnType<typeof setup>>;
before(async () => { env = await setup(8621); });
after(() => env.stop());

const post = async (path: string, body: string) => {
  const res = await fetch(env.url + path, { method: "POST", body });
  return { status: res.status, body: (await res.json()) as { error?: string; id?: string; n?: number; hash?: string } };
};
const relay = (list: unknown) => post("/api/relay", JSON.stringify({ calls: list }));

test("forwards only signed Baton actions and test money", async () => {
  const { net } = env;
  const admin = encodeFunctionData({ abi: batonAbi, functionName: "withdrawBond", args: [1n] });
  const transfer = encodeFunctionData({ abi: testRupeeAbi, functionName: "transfer", args: [net.baton, 1n] });
  const hidden = encodeFunctionData({ abi: batonAbi, functionName: "multicall", args: [[admin]] });
  for (const bad of [
    [{ to: net.baton, data: admin }], [{ to: net.token, data: transfer }], [{ to: net.baton, data: hidden }],
    [{ to: net.batch, data: hidden }], [{ to: "0x1", data: "0x" }], [null], [], "x", Array(13).fill(calls.mint(net, net.baton, 1n)),
  ]) {
    const r = await relay(bad);
    assert.equal(r.status, 400, JSON.stringify(bad).slice(0, 80));
  }
  assert.equal((await post("/api/relay", "{")).status, 400);
  assert.equal((await post("/api/relay", `{"calls":"${"x".repeat(70_000)}"}`)).status, 413);
});

test("passes on the contract's reason when it refuses", async () => {
  const w = new World(env.net, env.chain, env.relay);
  await w.open();
  const r = await relay([calls.finalize(env.net, w.terms)]);
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "The order is not at that stage.");
});

test("many people at once each get their own transaction", async () => {
  const worlds = Array.from({ length: 6 }, () => new World(env.net, env.chain, env.relay));
  await Promise.all(worlds.map((w) => w.open()));
  assert.equal(new Set(worlds.map((w) => w.txs[0].hash)).size, 6);
});

test("a waiting phone hears about a message as soon as it arrives", async () => {
  const { body } = await post("/api/rooms", "");
  const waiting = fetch(`${env.url}/api/rooms/${body.id}?after=0&wait=1`).then((r) => r.json());
  await new Promise((r) => setTimeout(r, 50));
  const began = Date.now();
  await post(`/api/rooms/${body.id}`, JSON.stringify({ kind: "hello", body: "hi" }));
  assert.deepEqual(await waiting, { messages: [{ n: 1, kind: "hello", body: "hi" }] });
  assert.ok(Date.now() - began < 1_000);
  assert.equal((await fetch(`${env.url}/api/rooms/nope`)).status, 404);
  assert.equal((await post(`/api/rooms/${body.id}`, JSON.stringify({ kind: 1, body: {} }))).status, 400);
});

/** Puts one order's terms and receipts in a room, the way phones do. */
async function room(w: World) {
  const { body } = await post("/api/rooms", "");
  const say = (kind: string, value: string) => post(`/api/rooms/${body.id}`, JSON.stringify({ kind, body: value }));
  await say("terms", pack({ terms: w.terms }));
  return say;
}

test("the watchtower answers for a courier whose phone is off", async () => {
  const w = new World(env.net, env.chain, env.relay);
  await w.open();
  const receipts = [
    await w.hand("seller", "warehouse"), await w.hand("warehouse", "courier"),
    await w.hand("courier", "buyer", { contents: CONTENTS.match }),
  ];
  const say = await room(w);
  for (const x of receipts.toReversed()) await say("receipt", pack(x));
  await w.chain.until(w.terms.deliverBy + 1);
  await w.openCase();
  assert.equal((await w.chain.order(w.terms)).stage, "Baton");
  await env.watch();
  assert.equal((await w.chain.order(w.terms)).state, "Delivered");
  assert.match(env.lines.join("\n"), /watchtower answered/);
});

test("the watchtower moves the baton to whoever really has the parcel", async () => {
  const w = new World(env.net, env.chain, env.relay);
  await w.open();
  const say = await room(w);
  for (const x of [await w.hand("seller", "warehouse"), await w.hand("warehouse", "courier")]) await say("receipt", pack(x));
  await w.chain.until(w.terms.deliverBy + 1);
  await w.openCase();
  await env.watch();
  assert.equal((await w.chain.order(w.terms)).holder, w.people.courier.address);
  await env.watch(); // nothing new to show, so it must not reset the courier's deadline
  const before = (await w.chain.order(w.terms)).respondBy;
  await env.watch();
  assert.equal((await w.chain.order(w.terms)).respondBy, before);
});

test("the watchtower closes a return the seller signed for", async () => {
  const w = new World(env.net, env.chain, env.relay);
  await w.open();
  const say = await room(w);
  for (const [a, b] of [["seller", "warehouse"], ["warehouse", "courier"]] as const) await say("receipt", pack(await w.hand(a, b)));
  const home = await w.hand("courier", "buyer", { contents: CONTENTS.match });
  await say("receipt", pack(home));
  await w.confirmDelivery(home);
  const back = await w.hand("buyer", "courier", { contents: CONTENTS.match, reseal: true });
  await say("receipt", pack(back));
  await w.collectReturn(back);
  await say("receipt", pack(await w.hand("courier", "warehouse", { returning: true })));
  await say("receipt", pack(await w.hand("warehouse", "seller", { returning: true })));
  await w.chain.until((await w.chain.order(w.terms)).until + 1);
  await w.openCase();
  await env.watch();
  assert.equal((await w.chain.order(w.terms)).state, "Closed");
  assert.equal((await w.chain.account(w.people.warehouse.address)).locked, 0n);
});

test("junk in a room cannot hide a good receipt or move the baton", async () => {
  const w = new World(env.net, env.chain, env.relay);
  await w.open();
  const x = await w.hand("seller", "warehouse");
  const say = await room(w);
  await say("receipt", pack({ ...x, toSig: x.fromSig }));
  await say("receipt", "not even json");
  await say("receipt", pack({ h: { at: 9e9 } }));
  await w.chain.until(w.terms.deliverBy + 1);
  await w.openCase();
  await env.watch();
  assert.equal((await w.chain.order(w.terms)).holder, w.people.seller.address, "junk alone changes nothing");
  await say("receipt", pack(x));
  await env.watch();
  assert.equal((await w.chain.order(w.terms)).holder, w.people.warehouse.address, "the good one still counts");
});
