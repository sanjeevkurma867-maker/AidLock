// Replay the same actions as the browser on a disposable chain before serving it.
import { Wallet } from "ethers";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { digest } from "./signing/round.mjs";
const source = (name) =>
  readFileSync(new URL("./ui/" + name + ".js", import.meta.url), "utf8");
const { signConsent, signDelivery, approvalMessage } = new Function(
  source("consent") +
    "\n" +
    source("external") +
    "\nreturn {signConsent,signDelivery,approvalMessage}",
)();
export async function rehearse(initial, handleAction, unresolved = false) {
  let state = initial;
  const holder = Wallet.createRandom();
  const reviewers = Array.from({ length: 3 }, () => Wallet.createRandom());
  async function step(action, extra = {}, success = true) {
    const previous = state.log[0].hash;
    const [status, next] = await handleAction({
      url: "/" + encodeURIComponent(action),
      headers: {
        "x-round": state.contract,
        "x-receipt": digest,
        ...Object.fromEntries(
          Object.entries(extra).map(([key, value]) => [
            key.toLowerCase(),
            value,
          ]),
        ),
      },
    });
    assert.equal(status, 200, action);
    assert.deepEqual(next.audit.warnings, []);
    if (action !== "Join" && action !== "Advance 1h" && action !== "End review") {
      assert.notEqual(next.log[0].hash, previous, action);
      assert.equal(next.log[0].ok, success, action);
    }
    state = next;
  }
  for (const seat of reviewers)
    await step("Join", { "x-address": seat.address });
  await step("Issue to holder", { "x-holder": holder.address });
  for (const action of ["Allow A", "Allow B"])
    await step(action, await signConsent(holder, state, action));
  await step("Claim at A");
  await step("Claim at B", {}, false);
  await step("Seal A");
  const batch = state.partners[0];
  const { domain, types, message } = approvalMessage(
    state.contract,
    batch.address,
    digest,
    batch.amount,
  );
  for (const seat of reviewers.slice(0, 2))
    await step("Sign", {
      "x-approval": await seat.signTypedData(domain, types, message),
    });
  await step(
    "Dispute delivery",
    await signDelivery(holder, state, false, digest),
  );
  await step("Pay A", {}, false);
  assert.deepEqual(state.balances, [90, 10, 0, 0]);
  if (unresolved) {
    await step("Advance 1h");
    await step("Refund");
    assert.deepEqual(state.balances, [0, 10, 0, 90]);
    await step("End review");
    await step("Release A");
    assert.deepEqual(state.balances, [10, 0, 0, 90]);
    await step("Refund");
    assert.deepEqual(state.balances, [0, 0, 0, 100]);
    assert.equal(state.report.counts.Paid, 0);
    assert.equal(state.report.counts.DeliveryConfirmed, 0);
    assert.equal(state.report.counts.ReserveReleased, 1);
    return;
  }
  await step(
    "Confirm delivery",
    await signDelivery(holder, state, true, digest),
  );
  await step("Pay A");
  await step("Advance 1h");
  await step("Refund");
  assert.deepEqual(state.balances, [0, 0, 10, 90]);
  assert.equal(state.report.counts.Paid, 1);
  assert.equal(state.report.counts.DeliveryConfirmed, 1);
}
