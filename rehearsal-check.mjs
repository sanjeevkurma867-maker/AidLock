// Exercise the same read-only HTTP path and verifier that the dashboard uses.
import assert from "node:assert/strict";
import { verifyReport } from "./verify-report.mjs";
import { readFileSync } from "node:fs";

const source = (name) =>
  readFileSync(new URL("./ui/" + name + ".js", import.meta.url), "utf8");
const { historicalReference, rehearsalSteps, actionImpact } = new Function(
  source("history") + "\n" + source("progress") +
  "\nreturn { historicalReference, rehearsalSteps, actionImpact }",
)();

export async function checkRehearsal(state, origin) {
  assert.ok(state.showcase && !state.persistent, "Requires disposable rehearsal");
  const endpoint = origin + "/rpc";
  const stages = [];
  const final = await verifyReport(state.report, endpoint, (stage) => stages.push(stage));
  assert.deepEqual(stages, ["block", "deployment", "events", "escrow", "report"]);
  const steps = rehearsalSteps(state);
  const unresolved = state.outcome === "unresolved";
  assert.equal(steps.length, unresolved ? 5 : 4, "Incomplete judge walkthrough");
  const expected = [
    ["90", "10", "0", "0", "100"],
    ["90", "10", "0", "0", "100"],
    ...(unresolved ? [
      ["0", "10", "0", "90", "10"],
      ["10", "0", "0", "90", "10"],
      ["0", "0", "0", "100", "0"],
    ] : [
    ["90", "0", "10", "0", "90"],
    ["0", "0", "10", "90", "0"],
    ]),
  ];
  const lines = [];
  for (const [index, step] of steps.entries()) {
    const { report, parent, transaction } = await historicalReference(state, step.block, endpoint);
    const after = await verifyReport.reconstruct(report, endpoint);
    const { available, reserved, paid, refunded } = after.balancesWei;
    assert.deepEqual([available, reserved, paid, refunded, after.heldWei], expected[index]);
    assert.equal(after.transfers.length, (unresolved ? [0, 0, 1, 1, 2] : [0, 0, 1, 2])[index]);
    assert.equal(transaction.reverted, !step.ok);
    const before = await verifyReport.reconstruct(parent, endpoint);
    const impact = actionImpact(before, after, transaction);
    const expectedText = [/one claim/, /disputed/, ...(unresolved
      ? [/received 90/, /became refundable/, /received 10/]
      : [/NGO received 10/, /received 90/])];
    assert.match(impact.message, expectedText[index]);
    if (!step.ok) {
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
