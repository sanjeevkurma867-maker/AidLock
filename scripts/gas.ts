// Measures what each action really costs, from the receipts of real transactions on a local chain,
// and writes the table in the README.
//   npm run gas
// The second order is the one measured, because a carrier's first order pays extra to create its records.
import { readFileSync, writeFileSync } from "node:fs";
import type { LocalAccount } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  advanceAmount, advanceNonce, bondNonce, calls, CONTENTS, NOBODY, orderId, randomHash, rupees, signHandover,
  signOrder, signPayment, signTap, signTerms, text, type Call, type Handover, type Receipt, type Terms,
} from "../shared/protocol.ts";
import { setup } from "../test/setup.ts";

const env = await setup(8631);
const { net, chain, relay } = env;
const person = () => privateKeyToAccount(generatePrivateKey());
const [seller, warehouse, courier, funder, r1, r2, r3] = Array.from({ length: 7 }, person);
const PRICE = rupees(20_000);
const table: Record<string, number> = {};

async function send(name: string | null, ...list: Call[]) {
  const { gas } = await chain.receipt(await relay(list));
  if (name) table[name] = Number(gas);
}

for (const who of [seller, warehouse, courier]) {
  const salt = randomHash();
  await send(null, calls.mint(net, who.address, rupees(500_000)));
  await send("Post a bond", calls.addBond(net, who.address, rupees(500_000), salt, await signPayment(net, who, rupees(500_000), bondNonce(salt))));
}
await send(null, calls.mint(net, funder.address, rupees(500_000)));

let last = 0;
async function order(measure: boolean) {
  const buyer = person();
  const seal = person();
  const newSeal = person();
  const name = (n: string) => (measure ? n : null);
  const now = await chain.now();
  const t: Terms = {
    seller: seller.address, buyer: buyer.address, seal: seal.address, price: PRICE, cash: false, feeBps: 200, weight: 412,
    tolerance: 5, deliverBy: now + 100, returnWindow: 100, returnTransit: 100, response: 50, panelTime: 100,
    panelFee: rupees(500), item: randomHash(), route: [warehouse.address, courier.address],
    panel: [r1.address, r2.address, r3.address], salt: randomHash(),
  };
  const id = orderId(net, t);
  const sigs = await Promise.all([seller, warehouse, courier].map((k) => signTerms(net, k, t)));
  await send(null, calls.mint(net, buyer.address, PRICE));
  await send(name("Buyer pays into the contract"), calls.open(net, t, sigs[0], sigs.slice(1), await signOrder(net, buyer, t)));

  const hand = async (from: LocalAccount, to: LocalAccount, tag: LocalAccount, contents: number, reseal = false): Promise<Receipt> => {
    const at = Math.max(await chain.now(), last + 1);
    await chain.until(at);
    last = at;
    const h: Handover = {
      order: id, from: from.address, to: to.address, at, weight: 412, contents,
      newSeal: reseal ? newSeal.address : NOBODY, cash: 0n, evidence: text("photos"),
    };
    return { h, sealSig: await signTap(net, tag, h), fromSig: await signHandover(net, from, h), toSig: await signHandover(net, to, h) };
  };
  return { t, id, seal, newSeal, buyer, hand, name };
}

const pay = async (t: Terms, id: `0x${string}`) =>
  calls.advance(net, t, funder.address, await signPayment(net, funder, advanceAmount(t), advanceNonce(id)));

for (const measure of [false, true]) {
  // An honest order, with the seller paid at delivery.
  const a = await order(measure);
  await a.hand(seller, warehouse, a.seal, 0);
  await a.hand(warehouse, courier, a.seal, 0);
  await send(a.name("Buyer's signature is recorded"), calls.confirmDelivery(net, a.t, await a.hand(courier, a.buyer, a.seal, CONTENTS.match)));
  await send(a.name("Seller is paid early"), await pay(a.t, a.id));
  await chain.until((await chain.order(a.t)).until + 1);
  await send(a.name("Final payout after the return window"), calls.finalize(net, a.t));

  // A return.
  const b = await order(false);
  await send(null, calls.confirmDelivery(net, b.t, await b.hand(courier, b.buyer, b.seal, CONTENTS.match)));
  await send(measure ? "Return is collected and refunded" : null, calls.collectReturn(net, b.t, await b.hand(b.buyer, courier, b.newSeal, CONTENTS.match, true)));
  await send(measure ? "Seller signs for the return" : null, calls.confirmReturn(net, b.t, await b.hand(courier, seller, b.newSeal, 0)));

  // A dispute: the parcel stops at the courier.
  const c = await order(false);
  const xs = [await c.hand(seller, warehouse, c.seal, 0), await c.hand(warehouse, courier, c.seal, 0)];
  await chain.until(c.t.deliverBy + 1);
  await send(measure ? "A case is opened" : null, calls.openCase(net, c.t));
  await send(measure ? "Two receipts are shown" : null, calls.pass(net, c.t, xs));
  await chain.until((await chain.order(c.t)).respondBy + 1);
  await send(measure ? "The case is settled" : null, calls.expire(net, c.t));
}

console.table(table);
writeFileSync("docs/gas.json", `${JSON.stringify(table, null, 2)}\n`);

const sum = (...names: string[]) => names.reduce((all, n) => all + table[n], 0).toLocaleString("en-US");
const honest = ["Buyer pays into the contract", "Buyer's signature is recorded", "Final payout after the return window"];
const rows = [
  "| Step | Gas |", "|---|---:|",
  `| The buyer pays | ${sum(honest[0])} |`,
  `| The delivery is recorded | ${sum(honest[1])} |`,
  `| The contract pays out | ${sum(honest[2])} |`,
  `| **An honest order, three transactions** | **${sum(...honest)}** |`,
  `| Paying the seller early | + ${sum("Seller is paid early")} |`,
  `| A return: refunded at the door, then signed for by the seller | + ${sum("Return is collected and refunded", "Seller signs for the return")} |`,
  `| A whole dispute: opened, two receipts shown, settled | + ${sum("A case is opened", "Two receipts are shown", "The case is settled")} |`,
];
writeFileSync("README.md", readFileSync("README.md", "utf8")
  .replace(/(<!-- gas:start -->)[\s\S]*?(<!-- gas:end -->)/, (_, a, b) => `${a}\n${rows.join("\n")}\n${b}`));
console.log(`An honest order: ${sum(...honest)} gas in 3 transactions. Every handover on the way costs nothing.`);
env.stop();
process.exit(0);
