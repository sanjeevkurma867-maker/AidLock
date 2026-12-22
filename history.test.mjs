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
