// Isolated HTTP integration test. Never reset a developer's active dashboard.
import { verifyReport } from "./verify-report.mjs";
import { readFileSync } from "node:fs";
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
  if (process.argv.includes("--with-smoke")) {
    const smoke = spawn(process.execPath, ["smoke.mjs"], {
      env: { ...process.env, PORT: String(port) },
      stdio: "inherit",
    });
    assert.equal(
      (await once(smoke, "exit"))[0],
      0,
      "Dashboard smoke test failed",
    );
  }
  let state = await (await fetch(origin + "/state")).json();
  const rpc = async (method, params = []) =>
    (
      await fetch(origin + "/rpc", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      })
    ).json();
  assert.equal((await rpc("eth_chainId")).result, "0x539");
  assert.equal((await rpc("eth_accounts")).error.code, -32601);
  const verify = (report) => verifyReport(report, origin + "/rpc");
  const firstReport = state.report;
  await verify(firstReport);
  assert.equal(
    (await rpc("eth_call", [{ to: state.contract, data: "0x12345678" }, "0x1"]))
      .error.code,
    -32602,
  );
  assert.equal(
    (
      await rpc("eth_getLogs", [
        { address: state.contract, fromBlock: "0x1", toBlock: "0x201" },
      ])
    ).error.code,
    -32602,
  );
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
  const holder = Wallet.createRandom();
  const signConsent = new Function(
    readFileSync("ui/consent.js", "utf8") + ";return signConsent",
  )();
  const consent = (op) => signConsent(holder, state, op);
  await post("Issue to holder", { "x-holder": seats[0].address }, 400);
  await post("Issue to holder", { "x-holder": holder.address });
  assert.equal(state.holderWallet, holder.address);
  await post("Allow A", {}, 400);
  const original = await consent("Allow A");
  await post("Allow B", original, 400);
  await post("Allow A", original);
  await post("Allow A", original, 400);
  await post("Allow B", await consent("Allow B"));
  await post("Revoke A", await consent("Revoke A"));
  await post("Allow A", original, 400);
  assert.deepEqual(
    state.partners.map((p) => p.allowed),
    [false, true],
  );
  await post("Claim at A");
  assert.equal(state.log[0].ok, false);
  assert.deepEqual(state.balances, [100, 0, 0, 0]);
  await post("Allow A", await consent("Allow A"));
  const pending = await consent("Revoke B");
  await post("Claim at B");
  await post("Revoke B", pending, 400);
  await post("Claim at A");
  await post("Seal B");
  assert.ok(!JSON.stringify(state.report).includes(holder.address));
  console.log(
    "PASS: holder signature, isolated revocation, replay prevention, claim finality",
  );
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
  const approvalMessage = new Function(
    readFileSync("ui/external.js", "utf8") + ";return approvalMessage",
  )();
  const partner = state.partners[1];
  const { domain, types, message } = approvalMessage(
    state.contract,
    partner.address,
    digest,
    partner.amount,
  );
  const typed = async (changes) => ({
    "x-approval": await seats[0].signTypedData(domain, types, {
      ...message,
      ...changes,
    }),
  });
  await post("Sign", await typed({ amountWei: 20 }), 400);
  await post("Sign", await typed({}));
  const beforePayment = state.report;
  await verify(beforePayment);
  assert.equal(state.log[0].reviewer, seats[0].address);
  assert.notEqual(state.log[0].sender, seats[0].address);
  const signDelivery = new Function(
    readFileSync("ui/consent.js", "utf8") + ";return signDelivery",
  )();
  const decision = (received) => signDelivery(holder, state, received, digest);
  const oldConfirmation = await decision(true);
  await post("Pay B");
  assert.equal(state.log[0].ok, false);
  const dispute = await decision(false);
  await post("Confirm delivery", dispute, 400);
  await post("Dispute delivery", dispute);
  await post("Dispute delivery", dispute, 400);
  await post("Confirm delivery", oldConfirmation, 400);
  await post("Pay B");
  assert.equal(state.log[0].ok, false);
  assert.deepEqual(state.balances, [90, 10, 0, 0]);
  await verify(state.report);
  await post("Confirm delivery", await decision(true));
  await post("Dispute delivery", dispute, 400);
  assert.equal(state.report.counts.DeliveryConfirmed, 1);
  assert.equal(state.report.counts.DeliveryDisputed, 1);
  console.log(
    "PASS: dispute freezes a quorum-approved payment until fresh holder confirmation",
  );
  await post("Pay B");
  assert.equal(state.log[0].ok, true);
  assert.deepEqual(state.balances, [90, 0, 10, 0]);
  assert.deepEqual(state.partners[1].reviewers, [true, false, true]);
  await post("Pay B");
  assert.equal(state.log[0].ok, false);
  await post("Advance 1h");
  await post("Refund");
  assert.deepEqual(state.balances, [0, 0, 10, 90]);
  const report = state.report;
  await verify(report);
  await verify(beforePayment);
  assert.equal(beforePayment.balancesWei.paid, "0");
  assert.equal(report.balancesWei.paid, "10");
  assert.equal(report.balancesWei.refunded, "90");
  for (const value of [
    digest,
    ...state.wallets,
    ...state.partners.map((p) => p.address),
    ...state.log.map((x) => x.sender),
  ])
    assert.ok(
      !JSON.stringify(report).toLowerCase().includes(value.toLowerCase()),
    );
  for (const change of [
    { chainId: "1" },
    { blockHash: id("wrong") },
    { contract: seats[0].address },
    { transfers: report.transfers.slice(1) },
    { counts: { ...report.counts, Approved: 1 } },
    { balancesWei: { ...report.balancesWei, paid: "20" } },
    { wallets: state.wallets },
    { transfers: report.transfers.map((x) => ({ ...x, amountWei: "999" })) },
  ])
    await assert.rejects(
      verify({ ...report, ...change }),
      /Wrong network|Block hash mismatch|Deployment does not match|Report differs/,
    );
  await assert.rejects(
    verify(firstReport),
    /Block hash mismatch|Node cannot confirm/,
  );
  console.log(
    "PASS: settlement report, historical reads, altered reports, wrong round, privacy and restricted RPC",
  );
  console.log(
    "PASS: wallet register, duplicate, bypass, altered receipt, replay, threshold, payout and refund",
  );

  // Independent second round: the beneficiary never receives the kit.
  await post("New round");
  await post("Issue to holder", {"x-holder": holder.address});
  await post("Allow A", await consent("Allow A"));
  await post("Claim at A");
  await post("Dispute delivery", await decision(false));
  await post("Seal A");
  await post("Review A · R1");
  await post("Review A · R2");
  assert.equal(state.partners[0].votes, 2);
  const lateConfirmation = await decision(true);
  await post("Pay A");
  assert.equal(state.log[0].ok, false);
  await post("Advance 1h");
  await post("Refund");
  assert.deepEqual(state.balances,[0,10,0,90]);
  await post("End review");
  await post("Confirm delivery",lateConfirmation,400);
  await post("Release A");
  assert.deepEqual(state.balances,[10,0,0,90]);
  await post("Refund");
  assert.deepEqual(state.balances,[0,0,0,100]);
  await post("Pay A");
  assert.equal(state.log[0].ok,false);
  assert.equal(state.report.counts.DeliveryConfirmed,0);
  assert.equal(state.report.counts.DeliveryDisputed,1);
  assert.equal(state.report.counts.Paid,0);
  assert.equal(state.report.counts.ReserveReleased,1);
  await verify(state.report);
  console.log("PASS: dispute before sealing, two votes, no delivery, full refund and verified report");
} finally {
  child.kill();
}
