import { test } from "node:test";
import assert from "node:assert/strict";
import { recordedReader } from "./recorded.mjs";
import { readFileSync } from "node:fs";
const steps = new Function(readFileSync("ui/progress.js", "utf8") + ";return rehearsalSteps")();

test("Replay has no write or unrecorded RPC fallback and returns independent copies", async () => {
  const read = recordedReader({ balances: [90, 10] }, {
    [JSON.stringify(["eth_chainId", []])]: "0x539",
  });
  const state = async () => (await read("/state", {method: "GET"})).json();
  (await state()).balances[0] = 0;
  assert.equal((await state()).balances[0], 90);
  const rpc = (method) => read("https://example.invalid/rpc", {
    method: "POST", body: JSON.stringify({method, params: [], id: 8}),
  });
  assert.deepEqual(await (await rpc("eth_chainId")).json(),
    {jsonrpc: "2.0", result: "0x539", id: 8});
  await assert.rejects(rpc("eth_accounts"), /unavailable/);
  await assert.rejects(read("/Refund", {method:"POST"}), /read-only/);
});

test("An unresolved case requires two distinct refunds bracketing reserve release", () => {
  const s = {showcase:true, outcome:"unresolved", report:{}, audit:{warnings:[],block:19},
    log: [
      {action:"Refund", ok:true, block:19},
      {action:"Release A", ok:true, block:18},
      {action:"Refund", ok:true, block:16},
      {action:"Pay A", ok:false, block:14},
      {action:"Claim at B", ok:false, block:9},
    ]};
  assert.deepEqual(steps(s).map(x => x.block), [9,14,16,18,19]);
  s.log[1].block = 15;
  assert.deepEqual(steps(s), []);
  s.log.shift();
  assert.deepEqual(steps(s), []);
});

test("dashboard template supplies all static controls used by the browser", () => {
  const shell = readFileSync("ui/shell.html", "utf8");
  const ids = [...shell.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
  for (const file of ["trace", "app", "verify"]) {
    const js = readFileSync("ui/" + file + ".js", "utf8");
    for (const [, id] of js.matchAll(/\bel\("([^"]+)"\)/g))
      assert.equal(ids.filter(key => key === id).length, 1, file + " expects #" + id);
  }
});
