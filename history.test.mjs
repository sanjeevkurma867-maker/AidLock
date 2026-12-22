import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const helpers = new Function(
  "fetch",
  readFileSync(new URL("./ui/history.js", import.meta.url), "utf8") +
    "\nreturn {balanceChanges,historicalReference}",
);
const { balanceChanges } = helpers();
const start = {
  chainId: "1337",
  contract: "campaign",
  deployment: "funding",
  block: 8,
  balancesWei: {
    available: "9007199254740993",
    reserved: "0",
    paid: "0",
    refunded: "0",
  },
};
const end = {
  ...start,
  block: 9,
  balancesWei: { ...start.balancesWei, available: "9007199254740992", reserved: "1" },
};

test("reports a single wei even above the safe integer range", () => {
  assert.deepEqual(balanceChanges(start, end), ["Available -1", "Reserved +1"]);
});

test("rejects nonadjacent blocks and unrelated campaigns", () => {
  for (const patch of [
    { block: 10 },
    { chainId: "1" },
    { contract: "other" },
    { deployment: "other" },
  ]) {
    assert.throws(() => balanceChanges(start, { ...end, ...patch }), /compare/);
  }
});

test("a matching height alone cannot establish transaction inclusion", async () => {
  const { historicalReference } = helpers(async () => ({
    ok: true,
    json: async () => ({
      id: 1,
      result: { number: "0x9", transactions: ["different transaction"] },
    }),
  }));
  await assert.rejects(
    historicalReference({ log: [{ block: 9, hash: "selected" }], report: end }, 9, "/rpc"),
    /transaction is missing/,
  );
});

const sender = "0x" + "a".repeat(40);
const campaign = "0x" + "b".repeat(40);
const row = { block: 9, hash: "tx", ok: false, sender, gas: "123" };
const lookup = (patch, transactions = ["tx"]) => {
  const { historicalReference } = helpers(async (_, options) => {
    const { id } = JSON.parse(options.body);
    return Response.json({ id, result: id === 1 ?
      { number: "0x9", transactions, hash: "current", parentHash: "previous" } :
      { transactionHash: "tx", transactionIndex: "0x0", blockNumber: "0x9",
        blockHash: "current", from: sender, to: campaign, status: "0x0",
        gasUsed: "0x7b", logs: [], ...patch } });
  });
  return historicalReference({
    contract: campaign, log: [row], report: { ...end, contract: campaign },
    audit: { block: 9, chainId: "1337" },
  }, 9, "/rpc");
};

test("receipt binds a reverted action to its campaign and mined block", async () => {
  const evidence = await lookup({});
  assert.deepEqual(evidence.transaction, { hash: "tx", reverted: true, gas: "123" });
  assert.equal(evidence.parent.blockHash, "previous");
});
for (const [field, value] of Object.entries({
  status: "0x1", transactionHash: "other", transactionIndex: "0x1",
  blockNumber: "0x8", blockHash: "other", gasUsed: "0x7c",
  logs: [{}], from: campaign, to: sender,
})) {
  test("rejects conflicting receipt field " + field, async () => {
    await assert.rejects(lookup({ [field]: value }), /receipt disagrees/);
  });
}
test("does not attribute an entire shared block to one action", async () => {
  await assert.rejects(lookup({}, ["tx", "other"]), /Cannot isolate/);
});

const impact = new Function(readFileSync("ui/history.js", "utf8") + ";return actionImpact")();
test("a revert cannot explain changed balances or extra approvals", () => {
  const prior = { ...start, counts: { Approved: 2, DeliveryDisputed: 1 } };
  const next = { ...prior, block: 9 };
  const tx = { reverted: true };
  assert.throws(() => impact(prior, { ...next, balancesWei: end.balancesWei }, tx), /cannot change/);
  assert.throws(() => impact(prior, { ...next, counts: { Approved: 3 } }, tx), /cannot change/);
  assert.match(impact(prior, next, tx).message, /disputed/);
});

test("the read-only endpoint limits receipts to this round and transaction input to deployment", async () => {
  const { reviewRpc } = await import("./review-rpc.mjs");
  const calls = [];
  const provider = {
    async send(method, params) {
      calls.push([method, ...params]);
      return { hash: params[0] };
    },
  };
  const batch = [
    ["eth_getTransactionReceipt", "funding"],
    ["eth_getTransactionReceipt", "tx"],
    ["eth_getTransactionReceipt", "other"],
    ["eth_getTransactionByHash", "tx"],
    ["eth_getTransactionByHash", "funding"],
  ].map(([method, hash], id) => ({ jsonrpc: "2.0", id, method, params: [hash] }));
  const request = Object.assign([JSON.stringify(batch)], { method: "POST" });
  let replies;
  await reviewRpc(request, {
    setHeader() {},
    end(body) { replies = JSON.parse(body); },
  }, provider, campaign, "funding", [row]);
  assert.deepEqual(replies.map(r => r.error?.code ?? r.result.hash),
    ["funding", "tx", -32602, -32602, "funding"]);
  assert.deepEqual(calls, [
    ["eth_getTransactionReceipt", "funding"],
    ["eth_getTransactionReceipt", "tx"],
    ["eth_getTransactionByHash", "funding"],
  ]);
});
