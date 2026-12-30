// Five separate devices, each with its own keys and its own copy of the room, hand over one parcel.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { http, type Hex, type LocalAccount } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { advanceAmount, CONTENTS, NO_HASH, pack, rupees, signPayment, text, unpack } from "../shared/protocol.ts";
import {
  fingerprint, Host, newSeed, Player, Room, ROLES, todo, type Mail, type Message, type Saved,
} from "../web/src/phones/room.ts";
import { lockFor, newSecret } from "../web/src/phones/lock.ts";
import { connect, fromWallet } from "../web/src/phones/wallet.ts";
import type { Place } from "../web/src/story/world.ts";
import { readCase } from "../web/src/verdict.ts";
import { setup } from "./setup.ts";

let env: Awaited<ReturnType<typeof setup>>;
before(async () => { env = await setup(8641); });
after(() => env.stop());

const person = () => privateKeyToAccount(generatePrivateKey());
const PHOTO = Buffer.from([0xff, 0xd8, 0xff, ...Array.from({ length: 400 }, (_, i) => i % 251)]).toString("base64");

async function table(own: Partial<Record<Place, LocalAccount>> = {}) {
  const { id } = (await (await fetch(`${env.url}/api/rooms`, { method: "POST" })).json()) as { id: string };
  const at = `${env.url}/api/rooms/${id}`;
  const mail: Mail = {
    say: (kind, body) => fetch(at, { method: "POST", body: JSON.stringify({ kind, body }) }),
    listen: async (after) => ((await (await fetch(`${at}?after=${after}`)).json()) as { messages: Message[] }).messages,
  };
  const secret = newSecret();
  const device = () => new Room(env.chain, mail, env.relay, lockFor(id, secret));
  const rooms: Room[] = [];
  const host = new Host(device(), person(), [person(), person(), person()]);
  rooms.push(host.room);
  const cast = Object.fromEntries(ROLES.map((r) => {
    const p = new Player(device(), r, own[r] ?? person());
    rooms.push(p.room);
    return [r, p];
  })) as Record<Place, Player>;
  /** Every device reads its mail and looks at the chain. */
  const sync = async () => {
    for (const r of rooms) {
      await r.catchUp(await mail.listen(0, undefined as never));
      await r.refresh();
    }
  };
  const seal = newSeed();
  const backSeal = newSeed();
  await host.open();
  for (const r of ROLES) await cast[r].join();
  await sync();

  const start = async () => {
    await cast.seller.sell("Phone, 128 GB, black", "356938035643809", 412, seal, 5);
    await sync();
    await host.tick();
    await cast.warehouse.takeJob();
    await cast.courier.takeJob();
    await sync();
    await cast.buyer.pay();
    await sync();
  };
  const hand = async (from: Place, to: Place, seed: Hex, contents: number = CONTENTS.notOpened, grams = 412, jpeg?: string) => {
    const look = await cast[to].look(seed);
    assert.ok(look.whole, "the seal answers with the right key");
    assert.ok(cast[to].weightFits(grams));
    await cast[to].receive(look, grams, contents, jpeg);
    await sync();
    assert.ok(cast[from].room.offer, `the ${from}'s phone shows what the ${to} found`);
    await cast[from].give();
    await sync();
  };
  return { ...cast, host, mail, sync, start, hand, seal, backSeal, rooms, device };
}

test("a box travels out and back between real devices", async () => {
  const t = await table();
  await t.start();
  assert.equal(t.buyer.room.order?.state, "Open");
  await t.hand("seller", "warehouse", t.seal);
  assert.ok(t.rooms.every((r) => r.holder === "warehouse"), "every device agrees who is responsible");
  await t.hand("warehouse", "courier", t.seal);
  await t.hand("courier", "buyer", t.seal, CONTENTS.match);
  assert.equal(t.seller.room.order?.state, "Delivered");
  assert.equal(await env.chain.balance(t.seller.me.address), rupees(19_600), "paid in the same transaction");

  await t.buyer.askReturn();
  await t.sync();
  assert.ok(t.courier.collecting);
  await t.hand("buyer", "courier", t.backSeal, CONTENTS.match, 430);
  assert.equal(await env.chain.balance(t.buyer.me.address), rupees(20_500), "refunded at the door");
  assert.equal(t.warehouse.weightFits(412), false, "the return is weighed afresh");
  await t.hand("courier", "warehouse", t.backSeal, CONTENTS.notOpened, 430);
  await t.hand("warehouse", "seller", t.backSeal, CONTENTS.match, 431);
  assert.equal(t.seller.room.order?.state, "Closed");
  const { cover } = (await t.host.room.money())!;
  assert.deepEqual(cover, { warehouse: 0n, courier: 0n });
});

test("a phone refuses a torn or copied seal, and the courier ends up paying", async () => {
  const t = await table();
  await t.start();
  await t.hand("seller", "warehouse", t.seal);
  await t.hand("warehouse", "courier", t.seal);
  assert.equal((await t.buyer.look(null)).whole, false, "torn");
  const fake = await t.buyer.look(newSeed());
  assert.equal(fake.whole, false, "copied");
  // Even a buyer who signs anyway cannot make the others accept it.
  await t.buyer.receive(fake, 412, CONTENTS.notOpened);
  await t.sync();
  assert.equal(t.courier.room.offer, undefined);
  await t.buyer.refuse("the seal did not answer");
  await t.sync();

  await env.chain.until(t.buyer.room.terms!.deliverBy + 1);
  await t.buyer.openCase();
  await env.watch(); // the watchtower shows the two receipts that exist
  await t.sync();
  assert.equal(t.host.room.roleOf(t.host.room.order!.holder), "courier");
  await env.chain.until(t.host.room.order!.respondBy + 2);
  await t.sync();
  await t.host.tick();
  await t.sync();
  assert.equal(t.host.room.order?.state, "Closed");
  const { money } = (await t.host.room.money())!;
  assert.deepEqual([money.buyer, money.seller, money.courier, money.warehouse].map((n) => Number(n / 1_000_000n)), [20_500, 70_000, 30_000, 50_000]);
});

test("a brick found at the door goes back to the seller", async () => {
  const t = await table();
  await t.start();
  await t.hand("seller", "warehouse", t.seal);
  await t.hand("warehouse", "courier", t.seal);
  await t.hand("courier", "buyer", t.seal, CONTENTS.wrong);
  assert.equal(t.host.room.roleOf(t.host.room.order!.holder), "seller");
  assert.equal(t.host.room.holder, "courier", "nobody signed for a good parcel, so the box is still with the courier");
  assert.equal(todo(t.seller).kind, "prove");
  for (const p of [t.buyer, t.courier, t.warehouse]) assert.equal(todo(p).kind, "wait", `the ${p.role} has nothing more to do`);
  await t.seller.cancel(); // the seller does not argue
  await t.sync();
  const { money } = (await t.host.room.money())!;
  assert.deepEqual([money.buyer, money.seller, money.courier].map((n) => Number(n / 1_000_000n)), [20_500, 50_000, 50_000]);
});

test("a brick in a return falls on the courier who closed the box without looking", async () => {
  const t = await table();
  await t.start();
  await t.hand("seller", "warehouse", t.seal);
  await t.hand("warehouse", "courier", t.seal);
  await t.hand("courier", "buyer", t.seal, CONTENTS.match);
  await t.buyer.askReturn();
  await t.sync();
  await t.hand("buyer", "courier", t.backSeal, CONTENTS.match);
  await t.hand("courier", "warehouse", t.backSeal);
  await t.hand("warehouse", "seller", t.backSeal, CONTENTS.wrong);
  assert.equal(todo(t.courier).kind, "prove");
  for (const p of [t.buyer, t.seller, t.warehouse]) assert.equal(todo(p).kind, "wait", `the ${p.role} has nothing more to do`);
  await env.chain.until(t.host.room.order!.respondBy + 2);
  await t.sync();
  await t.host.tick();
  await t.sync();
  assert.equal(t.host.room.order?.state, "Closed");
  const { money } = (await t.host.room.money())!;
  assert.deepEqual([money.buyer, money.seller, money.courier, money.funder].map((n) => Number(n / 1_000_000n)), [20_500, 70_000, 30_000, 20_000]);
});

test("a box nobody takes goes back to the seller, who refunds the buyer", async () => {
  const t = await table();
  await t.start();
  await t.hand("seller", "warehouse", t.seal);
  await t.hand("warehouse", "courier", t.seal);
  for (const again of [true, false]) {
    await t.courier.turn(true); // nobody is home
    await t.sync();
    assert.equal(todo(t.buyer).kind, "wait");
    await t.hand("courier", "warehouse", t.seal);
    if (!again) break;
    await t.warehouse.turn(false); // the warehouse sends it out once more
    await t.sync();
    await t.hand("warehouse", "courier", t.seal);
  }
  await t.hand("warehouse", "seller", t.seal);
  assert.equal(todo(t.seller).kind, "undo");
  await t.seller.cancel();
  await t.sync();
  assert.equal(t.host.room.order?.state, "Closed");
  const { money, cover } = (await t.host.room.money())!;
  assert.deepEqual([money.buyer, money.seller, money.warehouse, money.courier].map((n) => Number(n / 1_000_000n)), [20_500, 50_000, 50_000, 50_000]);
  assert.deepEqual(cover, { warehouse: 0n, courier: 0n });
  const end = await readCase(env.chain, t.host.room.id!, t.host.room.openBlock);
  assert.equal(end.verdict, "The seller refunded the buyer");
});

test("a seller who keeps the box and the money loses the money", async () => {
  const t = await table();
  await t.start();
  await t.hand("seller", "warehouse", t.seal);
  await t.hand("warehouse", "courier", t.seal);
  await t.courier.turn(true);
  await t.sync();
  await t.hand("courier", "warehouse", t.seal);
  await t.hand("warehouse", "seller", t.seal);
  await env.chain.until(t.buyer.room.terms!.deliverBy + 1);
  await t.buyer.openCase();
  await t.sync();
  assert.equal(t.host.room.answer?.shown, 2, "the newest receipt of each person is enough");
  await env.watch();
  await t.sync();
  assert.equal(t.host.room.roleOf(t.host.room.order!.holder), "seller");
  await env.chain.until(t.host.room.order!.respondBy + 2);
  await t.sync();
  await t.host.tick();
  await t.sync();
  const { money } = (await t.host.room.money())!;
  assert.deepEqual([money.buyer, money.seller, money.courier].map((n) => Number(n / 1_000_000n)), [20_500, 50_000, 50_000]);
});

test("a courier whose good box is refused can ask the panel", async () => {
  const t = await table();
  await t.start();
  await t.hand("seller", "warehouse", t.seal);
  await t.hand("warehouse", "courier", t.seal);
  await t.buyer.refuse("changed their mind");
  await env.chain.until(t.buyer.room.terms!.deliverBy + 1);
  await t.buyer.openCase();
  await env.watch();
  await t.sync();
  assert.equal(todo(t.courier).kind, "prove");
  await t.courier.escalate(PHOTO);
  await t.sync();
  assert.equal(t.host.room.asker, "courier");
  assert.ok(t.host.room.photos[t.host.room.claimPhoto!], "the reviewers see the photo");
  await t.host.vote(t.buyer.me.address);
  await t.sync();
  await env.chain.until((await env.chain.now()) + 2);
  await t.sync();
  await t.host.tick();
  await t.sync();
  assert.equal(t.host.room.order?.state, "Closed");
  const { money } = (await t.host.room.money())!;
  assert.deepEqual([money.buyer, money.seller, money.courier].map((n) => Number(n / 1_000_000n)), [500, 70_000, 49_500]);
  const end = await readCase(env.chain, t.host.room.id!, t.host.room.openBlock);
  assert.equal(end.verdict, "The buyer was responsible");
  assert.match(end.money, /paid ₹20,000 to the seller/);
});

test("strangers in the room cannot take over or forge anything", async () => {
  const t = await table();
  const thief = person();
  const shout = t.device().say; // this stranger scanned the code, so their messages do unlock
  await shout("join", { role: "seller", address: thief.address });
  await shout("host", { funder: thief.address, panel: [thief.address, thief.address, thief.address] });
  await shout("nonsense", { a: 1 });
  await t.mail.say("terms", "{broken");
  await t.mail.say("photo", "not locked at all");
  await t.start();
  assert.ok(t.rooms.every((r) => r.people.seller === t.seller.me.address && r.funder === t.host.funder.address));
  await t.hand("seller", "warehouse", t.seal);

  const real = t.host.room.receipts[0];
  await shout("receipt", { ...real, h: { ...real.h, from: real.h.to, to: t.buyer.me.address, at: real.h.at + 5 } });
  await shout("agree", { role: "courier", sig: real.toSig });
  await shout("offer", { h: { ...real.h, at: real.h.at + 9 }, sealSig: real.sealSig, toSig: real.toSig });
  await t.sync();
  assert.ok(t.rooms.every((r) => r.receipts.length === 1 && r.holder === "warehouse" && !r.offer));
});

test("a buyer who opened it alone gets a panel", async () => {
  const t = await table();
  await t.start();
  await t.hand("seller", "warehouse", t.seal);
  await t.hand("warehouse", "courier", t.seal);
  await t.hand("courier", "buyer", t.seal);
  await t.buyer.claim();
  await t.sync();
  assert.equal(t.host.room.order?.stage, "Panel");
  await t.host.vote(t.seller.me.address);
  await t.sync();
  assert.equal(t.host.room.order?.state, "Closed");
  assert.equal(await env.chain.balance(t.buyer.me.address), rupees(20_500));
  assert.equal(await env.chain.balance(t.host.funder.address), rupees(20_000), "the funder is repaid from the seller's bond");
});

test("a photo is fixed by the receipt, and nobody signs one they have not seen", async () => {
  const t = await table();
  await t.start();
  await t.hand("seller", "warehouse", t.seal);
  await t.hand("warehouse", "courier", t.seal);
  assert.equal(t.host.room.receipts[0].h.evidence, NO_HASH, "a photo is optional");

  // An offer that names a photo nobody received is not shown to the giver.
  const look = await t.buyer.look(t.seal);
  const say = t.buyer.room.say;
  t.buyer.room.say = (kind, v) => (kind === "photo" ? Promise.resolve() : say(kind, v));
  await t.buyer.receive(look, 412, CONTENTS.match, PHOTO);
  t.buyer.room.say = say;
  await t.sync();
  assert.equal(t.courier.room.offer, undefined);

  await t.hand("courier", "buyer", t.seal, CONTENTS.match, 412, PHOTO);
  const { openBlock, id, photos } = t.host.room;
  assert.ok(photos[fingerprint(PHOTO)], "every phone in the room has the photo");
  const delivered = (await env.chain.history(id!, openBlock)).find((e) => e.eventName === "Delivered");
  assert.equal(delivered?.eventName === "Delivered" && delivered.args.evidence, fingerprint(PHOTO), "the chain has its fingerprint");
});

test("a phone can defend its owner when the relay has forgotten everything", async () => {
  const t = await table();
  await t.start();
  await t.hand("seller", "warehouse", t.seal);
  await t.hand("warehouse", "courier", t.seal);
  const saved = unpack<Saved>(pack(t.warehouse.room.saved())); // the way a phone stores it

  const dead: Mail = { say: () => Promise.reject(new Error("That room has closed.")), listen: () => Promise.reject(new Error("That room has closed.")) };
  const phone = (saved: Saved) => {
    const room = new Room(env.chain, dead, env.relay, lockFor("gone", ""));
    room.restore(saved);
    return room;
  };
  const alone = phone(saved);
  const warehouse = new Player(alone, "warehouse", t.warehouse.me);
  assert.ok(warehouse.mine);
  await env.chain.until(saved.terms.deliverBy + 1);
  await warehouse.openCase();
  assert.equal(alone.roleOf(alone.order!.holder), "seller", "the contract starts with the seller");
  await warehouse.show();
  assert.equal(alone.roleOf(alone.order!.holder), "courier");
  assert.equal(alone.answer, null, "there is nothing left to show, so the courier has to answer");

  const other = phone(unpack<Saved>(pack(t.courier.room.saved())));
  await other.refresh();
  await new Player(other, "courier", t.courier.me).escalate(PHOTO);
  assert.equal(other.asker, "courier", "the panel can be asked without the mailbox too");
});

test("a false early payment cannot stop a delivery from being recorded", async () => {
  const t = await table();
  const { net } = env;
  // A stranger posts one before the real funder does.
  const thief = person();
  const terms = { price: rupees(20_000), feeBps: 200 } as Parameters<typeof advanceAmount>[0];
  const real = t.host.tick.bind(t.host);
  const shout = t.device().say;
  t.host.tick = async () => {
    await shout("early", await signPayment(net, thief, advanceAmount(terms), text("anything")));
    await real();
  };
  await t.start();
  await t.hand("seller", "warehouse", t.seal);
  await t.hand("warehouse", "courier", t.seal);
  await t.hand("courier", "buyer", t.seal, CONTENTS.match);
  assert.equal(await env.chain.balance(t.seller.me.address), rupees(19_600));
});

test("a buyer can sign everything with their own wallet", async () => {
  // The test chain stands in for the wallet: it holds the key and signs what the page sends it.
  const rpc = http(env.net.rpcUrl)({});
  const asked: string[] = [];
  let network = "0x1";
  (globalThis as { ethereum?: unknown }).ethereum = {
    request: async ({ method, params }: { method: string; params?: never }) => {
      asked.push(method);
      if (method === "eth_requestAccounts") return ["0x70997970C51812dc3A010C7d01b50e0d17dc79C8"];
      if (method === "eth_chainId") return network;
      if (method === "wallet_switchEthereumChain") {
        network = (params as unknown as [{ chainId: string }])[0].chainId;
        return null;
      }
      assert.equal(method, "eth_signTypedData_v4", "Baton never asks a wallet for anything else");
      assert.equal(Number(network), env.net.chainId, "wallets only sign for the network they are on");
      return rpc.request({ method, params } as never);
    },
  };
  try {
    const t = await table({ buyer: await connect(env.net) });
    await t.start();
    await t.hand("seller", "warehouse", t.seal);
    await t.hand("warehouse", "courier", t.seal);
    await t.hand("courier", "buyer", t.seal, CONTENTS.match);
    assert.equal(t.seller.room.order?.state, "Delivered");
    assert.equal(asked.filter((m) => m === "eth_signTypedData_v4").length, 2, "one signature to pay and one to receive");
    assert.equal(asked.filter((m) => m === "wallet_switchEthereumChain").length, 1);
  } finally {
    delete (globalThis as { ethereum?: unknown }).ethereum;
  }
});

test("with the relay gone, any wallet can send the receipts", async () => {
  // This account belongs to nobody in the order. It only has a little gas money.
  const passer = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
  const rpc = http(env.net.rpcUrl)({});
  const sent: string[] = [];
  (globalThis as { ethereum?: unknown }).ethereum = {
    request: async ({ method, params }: { method: string; params?: never }) => {
      if (method === "eth_requestAccounts") return [passer];
      if (method === "eth_sendTransaction") sent.push((params as unknown as [{ from: string }])[0].from.toLowerCase());
      return rpc.request({ method, params } as never);
    },
  };
  try {
    const t = await table();
    await t.start();
    await t.hand("seller", "warehouse", t.seal);
    await t.hand("warehouse", "courier", t.seal);
    const look = await t.buyer.look(t.seal);
    await t.buyer.receive(look, 412, CONTENTS.match);
    await t.sync();

    // The relay disappears after the buyer signs and before the courier does.
    const gone = () => Promise.reject(new Error("The relay did not answer."));
    const alone = new Room(env.chain, { say: gone, listen: gone }, fromWallet(env.net), lockFor("gone", ""));
    const { offer } = t.courier.room;
    alone.restore(unpack<Saved>(pack(t.courier.room.saved())));
    alone.offer = offer;
    const courier = new Player(alone, "courier", t.courier.me);
    await courier.give();
    assert.equal(alone.order?.state, "Delivered", "the delivery is on the chain without the relay");
    assert.equal(alone.receipts.length, 3, "and the courier keeps the receipt");
    assert.deepEqual(sent, [passer.toLowerCase()]);
  } finally {
    delete (globalThis as { ethereum?: unknown }).ethereum;
  }
});

test("a dishonest relay cannot read, change or add a message", async () => {
  const { id } = (await (await fetch(`${env.url}/api/rooms`, { method: "POST" })).json()) as { id: string };
  const secret = newSecret();
  // This mailbox is the relay itself, so it sees and rewrites whatever it likes.
  const seen: Message[] = [];
  const post = (kind: string, body: string) => seen.push({ n: seen.length + 1, kind, body });
  const mail: Mail = { say: async (kind, body) => post(kind, body), listen: async (after) => seen.slice(after) };
  const device = (s = secret) => new Room(env.chain, mail, env.relay, lockFor(id, s));
  const thief = person().address;
  const seller = new Player(device(), "seller", person());

  post("join", pack({ role: "seller", address: thief })); // in the clear
  post("join", lockFor(id, newSecret()).shut("join", pack({ role: "seller", address: thief }))); // with a guessed key
  await seller.join();
  await seller.room.say("photo", { jpeg: PHOTO });
  const { body } = seen.at(-2)!;
  post("host", body); // a real message under another label
  post("watchtower", JSON.stringify({ hash: 7, count: {} })); // the one line it may write, but broken
  const other = new Room(env.chain, mail, env.relay, lockFor("anotherroom", secret));

  for (const r of [seller.room, other]) await r.catchUp(seen);
  assert.equal(seller.room.people.seller, seller.me.address, "nobody took the seller's place");
  assert.equal(seller.room.panel, undefined, "a relabelled message does not open");
  assert.deepEqual(seller.room.log, [], "a broken line is not shown");
  assert.deepEqual(other.people, {}, "a message does not open in another room");
  assert.ok(seller.room.photos[fingerprint(PHOTO)]);
  const wire = JSON.stringify(seen.slice(2));
  assert.ok(!wire.includes(seller.me.address) && !wire.includes(PHOTO.slice(0, 40)), "the relay sees neither the address nor the photo");
});

test("the relay never sees what is in the box", async () => {
  const t = await table();
  await t.start();
  const wire = JSON.stringify(await t.mail.listen(0, undefined as never));
  assert.ok(wire.includes("terms"), "it carries the terms");
  assert.ok(!/Phone, 128 GB|356938035643809/.test(wire), "but not the product or its serial number");
});
