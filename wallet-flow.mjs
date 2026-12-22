// Isolated HTTP integration test. Never reset a developer's active dashboard.
import { verifyReport } from "./verify-report.mjs";
import { tmpdir } from "node:os";
import { join as pathJoin } from "node:path";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import * as ethers from "ethers";
import { Wallet, Interface, id } from "ethers";
import { digest } from "./signing/round.mjs";
// Bind an OS-selected port directly, then reuse it across recovery checks.
let port = 0,
  origin;
const resume = process.argv.includes("--recovery");
const home = mkdtempSync(pathJoin(tmpdir(), "aidlock-round-"));
let child;
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const stopped = once(child, "exit");
  child.kill("SIGKILL");
  await stopped;
}
async function launch(options = []) {
  child = spawn(
    process.execPath,
    ["server.mjs", ...(resume ? ["--resume"] : []), ...options],
    {
      env: { ...process.env, PORT: String(port), AIDLOCK_HOME: home },
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    },
  );
  const server = child;
  const label = options[0] || (resume ? "saved" : "local");
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () =>
        finish(
          new Error(
            label + " server did not signal readiness within 45 seconds",
          ),
        ),
      45000,
    );
    function finish(error, result) {
      clearTimeout(timer);
      server.off("error", finish);
      server.off("exit", onExit);
      server.off("message", onMessage);
      if (error) reject(error);
      else resolve(result);
    }
    function onExit(code, signal) {
      finish(
        new Error(
          label + " server exited before readiness (" + (signal || code) + ")",
        ),
      );
    }
    function onMessage(message) {
      if (message?.type === "startup-error") finish(new Error(message.message));
      if (message?.type === "ready") finish(null, message);
    }
    server.once("error", finish);
    server.once("exit", onExit);
    server.on("message", onMessage);
  });
  assert.ok(Number.isInteger(ready.port) && ready.port > 0);
  if (port) assert.equal(ready.port, port);
  port = ready.port;
  origin = "http://127.0.0.1:" + port;
  const response = await fetch(origin + "/state", {
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, 200);
  const initial = await response.json();
  assert.equal(initial.contract, ready.contract);
  assert.equal(initial.persistent, resume);
  assert.deepEqual(initial.audit.warnings, []);
}
try {
  await launch();
  if (process.argv.includes("--benchmark")) {
    const { benchmark } = await import("./benchmark.mjs");
    await benchmark(origin);
  }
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
  assert.equal(state.persistent, resume);
  const inspectNetwork = new Function(
    readFileSync("ui/external.js", "utf8") + ";return inspectNetwork",
  )();
  const readOnlyProvider = {
    isMetaMask: true,
    async request({ method, params }) {
      assert.ok(["eth_chainId", "eth_getTransactionReceipt"].includes(method));
      return (await rpc(method, params)).result;
    },
  };
  const firstReport = state.report;
  await inspectNetwork(readOnlyProvider, state, ethers);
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
    if (code === 409 && extra["x-expected-block"])
      assert.equal(result.conflict, true);
    if (code === 200) {
      state = result;
      assert.deepEqual(result.audit.warnings, []);
    }
  };
  async function checkReaders() {
    const copies = await Promise.all(
      Array.from({ length: 6 }, async () => {
        const res = await fetch(origin + "/state");
        assert.equal(res.status, 200);
        return res.json();
      }),
    );
    for (const copy of copies) assert.deepEqual(copy, state);
  }
  async function restart() {
    if (!resume) return;
    await stop();
    await launch();
    await checkReaders();
    await verify(state.report);
  }
  await checkReaders();
  if (resume) await post("New round", { "x-round": "" }, 409);
  const seats = [
    Wallet.createRandom(),
    Wallet.createRandom(),
    Wallet.createRandom(),
  ];
  const join = (i) => ({ "x-address": seats[i].address });
  const version = () => ({
    "x-expected-block": state.report.blockHash,
    "x-expected-seats": String(state.wallets.length),
  });
  const emptySeats = version();
  await post("Join", { ...join(0), ...emptySeats });
  assert.equal(state.report.blockHash, emptySeats["x-expected-block"]);
  await post("Join", { ...join(1), ...emptySeats }, 409);
  await checkReaders();
  await restart();
  await checkReaders();
  await post("Join", join(0), 400);
  await post("Issue V07", {}, 409);
  await post("Join", join(1));
  const old = state.contract;
  await post("Join", join(2));
  assert.notEqual(old, state.contract);
  await checkReaders();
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
  const reviewed = version();
  const pendingB = await consent("Allow B");
  await post("Allow A", { ...original, ...reviewed });
  await post("Allow B", { ...pendingB, ...reviewed }, 409);
  await checkReaders();
  console.log("PASS: stale reviewer registration and delayed signed consent rejected before mining");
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
  await checkReaders();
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
  await post("Issue to holder", { "x-holder": holder.address });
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
  await restart();
  await post("Refund");
  assert.equal(state.closed, true);
  assert.deepEqual(state.balances, [0, 10, 0, 90]);
  await post("End review");
  await checkReaders();
  await post("Confirm delivery", lateConfirmation, 400);
  await post("Release A");
  assert.deepEqual(state.balances, [10, 0, 0, 90]);
  await post("Refund");
  assert.deepEqual(state.balances, [0, 0, 0, 100]);
  await post("Pay A");
  assert.equal(state.log[0].ok, false);
  assert.equal(state.report.counts.DeliveryConfirmed, 0);
  assert.equal(state.report.counts.DeliveryDisputed, 1);
  assert.equal(state.report.counts.Paid, 0);
  assert.equal(state.report.counts.ReserveReleased, 1);
  await verify(state.report);
  await checkReaders();
  console.log(
    "PASS: dispute before sealing, two votes, no delivery, full refund and verified report",
  );

  // Run the actual wallet handlers with a new tab context on each reconnect.
  // Only the extension, UI notifications and browser library loader are simulated.
  await post("New round");
  const beneficiary = Wallet.createRandom();
  const simulateTab = () => {
    const listeners = new Map();
    let account = beneficiary,
      network = "0x539",
      afterPrompt = () => {};
    const provider = {
      isMetaMask: true,
      on: (name, fn) => listeners.set(name, fn),
      removeListener: (name) => listeners.delete(name),
      async request({ method, params }) {
        if (method === "eth_accounts" || method === "eth_requestAccounts")
          return [account.address];
        if (method === "eth_chainId") return network;
        if (method === "eth_getTransactionReceipt")
          return (await rpc(method, params)).result;
        assert.equal(method, "eth_signTypedData_v4");
        assert.equal(params[0], account.address);
        const { domain, types, message, primaryType } = JSON.parse(params[1]);
        const sig = await account.signTypedData(
          domain,
          { [primaryType]: types[primaryType] },
          message,
        );
        afterPrompt();
        return sig;
      },
    };
    const source = ["external", "consent", "wallet"]
      .map((name) => readFileSync("ui/" + name + ".js", "utf8"))
      .join("\n");
    const app = new Function(
      "window",
      "walletLibrary",
      "digest",
      source +
        `
let state, stale = false;
    function render(){}
    function notify(){}
    return {connectExternal,walletHeaders,detachExternal,set:s=>state=s,active:()=>connectedHolder(state)};`,
    )({ ethereum: provider }, async () => ethers, digest);
    app.set(state);
    return {
      ...app,
      select: (a) => (account = a),
      switchDuringSign: () =>
        (afterPrompt = () => {
          network = "0x1";
          listeners.get("chainChanged")?.(network);
        }),
    };
  };
  let tab = simulateTab();
  await tab.connectExternal();
  await post("Issue to MetaMask", await tab.walletHeaders("Issue to MetaMask"));
  assert.equal(state.externalHolder, true);
  assert.equal(state.holderWallet, beneficiary.address);
  tab = simulateTab();
  assert.equal(tab.active(), false);
  tab.select(seats[0]);
  await assert.rejects(tab.connectExternal(), /original beneficiary/);
  tab.select(beneficiary);
  await tab.connectExternal();
  assert.equal(tab.active(), true);
  tab.switchDuringSign();
  await assert.rejects(tab.walletHeaders("Allow A"), /disconnected|1337/);
  assert.equal(tab.active(), false);
  tab = simulateTab();
  await tab.connectExternal();
  await post("Allow A", await tab.walletHeaders("Allow A"));
  await post("Claim at A");
  await post("Seal A");
  await post("Review A · R1");
  await post("Review A · R2");
  tab = simulateTab();
  await tab.connectExternal();
  await post("Dispute delivery", await tab.walletHeaders("Dispute delivery"));
  await restart();
  await post("Pay A");
  assert.equal(state.log[0].ok, false);
  tab = simulateTab();
  await tab.connectExternal();
  await post("Confirm delivery", await tab.walletHeaders("Confirm delivery"));
  await post("Pay A");
  assert.deepEqual(state.balances, [90, 0, 10, 0]);
  await verify(state.report);
  await checkReaders();
  await post("New round");
  await checkReaders();
  assert.equal(state.externalHolder, false);
  await inspectNetwork(readOnlyProvider, state, ethers);
  await assert.rejects(
    inspectNetwork(readOnlyProvider, { contract: firstReport.contract, report: firstReport }, ethers),
    /exact RPC URL/,
  );
  console.log("PASS: wallet network check accepts current deployment and rejects previous campaign");
  console.log(
    "PASS: simulated MetaMask holder reconnect, wrong account, network switch, dispute and settlement",
  );
  if (!resume && !process.argv.includes("--benchmark")) {
    await stop();
    await launch(["--showcase"]);
    state = await (await fetch(origin + "/state")).json();
    assert.equal(state.showcase, true);
    const approvalProofs = new Function(
      readFileSync("ui/reviewer.js", "utf8") + ";return approvalProofs",
    )();
    const approvals = approvalProofs(state);
    assert.equal(approvals[2], null);
    for (const seat of [0, 1]) {
      const vote = state.log.find((tx) => tx.reviewer === state.wallets[seat]);
      assert.deepEqual(approvals[seat], { hash: vote.hash, block: vote.block });
    }
    assert.equal(state.persistent, false);
    assert.deepEqual(
      state.log.filter((t) => !t.ok).map((t) => t.action),
      ["Pay A", "Claim at B"],
    );
    const failed = state.log.filter((t) => !t.ok);
    assert.deepEqual(
      failed.map((t) => t.replay.reason),
      ["holder confirmation pending", "already used"],
    );
    for (const row of failed) {
      const proof = row.replay;
      assert.equal(proof.before, row.block - 1);
      assert.equal(proof.heldWei, "100");
      assert.equal(proof.reservedWei, "10");
      const header = await rpc("eth_getBlockByNumber", [
        ethers.toQuantity(row.block),
        false,
      ]);
      assert.equal(header.result.hash, proof.blockHash);
      assert.deepEqual(header.result.transactions, [row.hash]);
    }
    assert.deepEqual(state.balances, [0, 0, 10, 90]);
    assert.deepEqual(
      state.report.transfers.map((t) => t.amountWei),
      ["10", "90"],
    );
    const { readEvidence, historicalReference, balanceChanges } = new Function(
      readFileSync("ui/history.js", "utf8") +
        "\nreturn {readEvidence,historicalReference,balanceChanges}",
    )();
    const { chainId, contract, deployment, block, blockHash } = state.report;
    const anchor = { chainId, contract, deployment, block, blockHash };
    assert.equal(readEvidence(anchor, state).reference, true);
    assert.equal(readEvidence(state.report, state).reference, false);
    assert.throws(
      () => readEvidence({ ...anchor, paid: 99 }, state),
      /five-field/,
    );
    assert.throws(
      () => readEvidence({ ...anchor, chainId: "1" }, state),
      /network/,
    );
    assert.throws(
      () => readEvidence({ ...anchor, deployment: id("other") }, state),
      /campaign/,
    );
    const endpoint = origin + "/rpc";
    await assert.rejects(
      historicalReference(state, 0, endpoint),
      /Select an action/,
    );
    for (const row of state.log) {
      const { report, parent } = await historicalReference(state, row.block, endpoint);
      const stages = [];
      const reconstructed = await verifyReport.reconstruct(
        report,
        endpoint,
        (k) => stages.push(k),
      );
      assert.deepEqual(stages, ["block", "deployment", "events", "escrow"]);
      if (row.hash === deployment) assert.equal(parent, undefined);
      else {
        const before = await verifyReport.reconstruct(parent, endpoint);
        const expectedChanges = {
          "Claim at A": ["Available -10", "Reserved +10"],
          "Pay A": ["Reserved -10", "Paid +10"],
          Refund: ["Available -90", "Refunded +90"],
        };
        assert.deepEqual(
          balanceChanges(before, reconstructed),
          row.ok ? expectedChanges[row.action] ?? [] : [],
        );
        assert.throws(() => balanceChanges(reconstructed, before), /compare/);
      }
      const paid = state.log.find((x) => x.action === "Pay A" && x.ok).block;
      const claim = state.log.find(
        (x) => x.action === "Claim at A" && x.ok,
      ).block;
      const expected =
        row.block < claim
          ? [100, 0, 0, 0]
          : row.block < paid
            ? [90, 10, 0, 0]
            : row.block < block
              ? [90, 0, 10, 0]
              : [0, 0, 10, 90];
      assert.deepEqual(
        Object.values(reconstructed.balancesWei).map(Number),
        expected,
      );
      assert.equal(Number(reconstructed.heldWei), expected[0] + expected[1]);
      if (row.block === block) assert.deepEqual(reconstructed, state.report);
    }
    console.log(
      "PASS: rebuilt escrow at all " +
        state.log.length +
        " rehearsal actions, rejected mixed and foreign references",
    );
    const progress = [];
    await verifyReport(state.report, origin + "/rpc", (stage) =>
      progress.push(stage),
    );
    assert.deepEqual(progress, [
      "block",
      "deployment",
      "events",
      "escrow",
      "report",
    ]);
    await post("New round", {}, 403);
    await post("Refund", {}, 403);
    await checkReaders();
    console.log(
      "PASS: read-only rehearsal, two blocked transactions and five verification stages",
    );
    const confirmed = state.report;
    await stop();
    await launch(["--showcase", "--unresolved"]);
    state = await (await fetch(origin + "/state")).json();
    assert.equal(state.outcome, "unresolved");
    assert.deepEqual(state.balances, [0, 0, 0, 100]);
    assert.deepEqual(state.report.transfers.map((t) => [t.kind, t.amountWei]),
      [["Refunded", "90"], ["Refunded", "10"]]);
    assert.throws(() => readEvidence(confirmed, state), /different campaign/);
    await verify(state.report);
    await post("Refund", {}, 403);
    console.log("PASS: disputed delivery never paid, two refunds verified, foreign report rejected");
  }
  if (resume) {
    await stop();
    const checkpoint = pathJoin(home, String(port), "campaign.json");
    writeFileSync(checkpoint, "{}");
    await assert.rejects(launch(), /Damaged campaign checkpoint/);
    assert.equal(readFileSync(checkpoint, "utf8"), "{}");
    console.log(
      "PASS: abrupt restart preserves registration, expiry and dispute. Damaged checkpoint refused.",
    );
  }
} finally {
  await stop();
  rmSync(home, { recursive: true, force: true });
}
