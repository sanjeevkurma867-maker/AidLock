// Exercise the same read-only HTTP path and verifier that the dashboard uses.
import assert from "node:assert/strict";
import { verifyReport } from "./verify-report.mjs";
import { readFileSync } from "node:fs";

const source = (name) =>
  readFileSync(new URL("./ui/" + name + ".js", import.meta.url), "utf8");
const { historicalReference, rehearsalSteps } = new Function(
  source("history") + "\n" + source("progress") +
  "\nreturn { historicalReference, rehearsalSteps }",
)();

export async function checkRehearsal(state, origin) {
  assert.ok(state.showcase && !state.persistent, "Requires disposable rehearsal");
  const endpoint = origin + "/rpc";
  const stages = [];
  const final = await verifyReport(state.report, endpoint, (stage) => stages.push(stage));
  assert.deepEqual(stages, ["block", "deployment", "events", "escrow", "report"]);
  const steps = rehearsalSteps(state);
  assert.equal(steps.length, 4, "Incomplete judge walkthrough");
  const expected = [
    ["90", "10", "0", "0", "100"],
    ["90", "10", "0", "0", "100"],
    ["90", "0", "10", "0", "90"],
    ["0", "0", "10", "90", "0"],
  ];
  const lines = [];
  for (const [index, step] of steps.entries()) {
    const { report, parent } = await historicalReference(state, step.block, endpoint);
    const after = await verifyReport.reconstruct(report, endpoint);
    const { available, reserved, paid, refunded } = after.balancesWei;
    assert.deepEqual([available, reserved, paid, refunded, after.heldWei], expected[index]);
    assert.equal(after.transfers.length, Math.max(0, index - 1));
    if (!step.ok) {
      const before = await verifyReport.reconstruct(parent, endpoint);
      assert.deepEqual(before.balancesWei, after.balancesWei);
      assert.equal(before.heldWei, after.heldWei);
      assert.equal(state.log.find((row) => row.block === step.block).replay.blockHash,
        after.blockHash);
    }
    if (index === steps.length - 1) assert.deepEqual(after, final);
    lines.push("Block " + step.block + " · " + step.title + " · held " +
      after.heldWei + " · paid " + paid + " · refunded " + refunded);
  }
  const copy = structuredClone(final);
  copy.balancesWei.paid = String(BigInt(copy.balancesWei.paid) + 1n);
  await assert.rejects(verifyReport(copy, endpoint), /Report differs from on-chain settlement/);
  return lines;
}
