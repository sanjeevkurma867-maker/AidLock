// Isolated HTTP integration test. Never reset a developer's active dashboard.
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { Wallet, Interface, id } from "ethers";
import { digest } from "./signing/round.mjs";
import { createServer } from "node:net";
const probe = createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const origin = "http://127.0.0.1:" + port;
const child = spawn(process.execPath, ["server.mjs"], {
  env: { ...process.env, PORT: String(port) },
  stdio: ["ignore", "pipe", "inherit"],
});
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Startup timed out")), 15000);
    child.once("exit", () => {
      clearTimeout(timer);
      reject(Error("Server exited"));
    });
    child.stdout.on("data", (d) => {
      if (String(d).includes(origin)) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  let state = await (await fetch(origin + "/state")).json();
  const post = async (action, extra = {}, code = 200) => {
    const response = await fetch(origin + "/" + encodeURIComponent(action), {
      method: "POST",
      headers: {
        origin,
        "x-aidlock": "local",
        "x-round": state.contract,
        "x-receipt": digest,
        ...extra,
      },
    });
    const result = await response.json();
    assert.equal(response.status, code, action + " " + (result.error || ""));
    if (code === 200) {
      state = result;
      assert.deepEqual(result.audit.warnings, []);
    }
  };
  const seats = [
    Wallet.createRandom(),
    Wallet.createRandom(),
    Wallet.createRandom(),
  ];
  const join = (i) => ({ "x-address": seats[i].address });
  await post("Join", join(0));
  await post("Join", join(0), 400);
  await post("Issue V07", {}, 409);
  await post("Join", join(1));
  const old = state.contract;
  await post("Join", join(2));
  assert.notEqual(old, state.contract);
  await post("Issue V07", { "x-round": old }, 409);
  for (const op of [
    "Issue V07",
    "Allow A",
    "Allow B",
    "Claim at B",
    "Claim at A",
    "Seal B",
  ])
    await post(op);
  assert.equal(state.log[1].ok, false);
  assert.deepEqual(state.balances, [90, 10, 0, 0]);
  await post("Review B · R1", {}, 404);
  const sign = async (i, receipt = digest) => ({
    "x-signed": await seats[i].signTransaction({
      chainId: 1337,
      type: 0,
      nonce: 0,
      gasLimit: 200000n,
      gasPrice: 3000000000n,
      to: state.contract,
      value: 0,
      data: new Interface([
        "function approve(address,bytes32)",
      ]).encodeFunctionData("approve", [state.partners[1].address, receipt]),
    }),
  });
  await post("Sign", await sign(0, id("modified")), 400);
  const vote = await sign(2);
  await post("Sign", vote);
  await post("Sign", vote, 400);
  await post("Pay B");
  assert.equal(state.log[0].ok, false);
  await post("Sign", await sign(0));
  await post("Pay B");
  assert.equal(state.log[0].ok, true);
  assert.deepEqual(state.balances, [90, 0, 10, 0]);
  assert.deepEqual(state.partners[1].reviewers, [true, false, true]);
  await post("Pay B");
  assert.equal(state.log[0].ok, false);
  await post("Advance 1h");
  await post("Refund");
  assert.deepEqual(state.balances, [0, 0, 10, 90]);
  console.log(
    "PASS: wallet register, duplicate, bypass, altered receipt, replay, threshold, payout and refund",
  );
} finally {
  child.kill();
}
