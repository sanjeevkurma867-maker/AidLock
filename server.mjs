import { recovery } from "./recovery.mjs";
import { makeReport } from "./report.mjs";
import { reviewRpc } from "./review-rpc.mjs";
import { Signature, getAddress, ZeroAddress, Transaction } from "ethers";
import { relayVote } from "./signing/round.mjs";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { audit } from "./audit.mjs";
import { randomBytes } from "node:crypto";
import { setup, mine } from "./chain.mjs";
const persistent = process.argv.includes("--resume");
const showcase = process.argv.includes("--showcase");
const pack = showcase && process.argv.includes("--pack");
const unresolved = showcase && process.argv.includes("--unresolved");
const checkOnly = showcase && (process.argv.includes("--check") || pack);
let checking = false;
if (showcase && persistent)
  throw Error("Showcase requires a disposable chain.");
let port = checkOnly ? 0 : Number(
  process.env.PORT || (showcase ? 4400 : persistent ? 4399 : 4398),
);
let host;

let store,
  ready = false;
let s,
  voucher,
  log,
  busy = false,
  reviewers = [];
const addr = (i) => s.actors[i].address;
async function reset(seats = []) {
  const prev = s;
  s = await setup(100n, seats.length === 3 ? seats : null, store?.options());
  // V07 is a display label. The on-chain ID is independent of user data.
  voucher = "0x" + randomBytes(32).toString("hex");
  reviewers = seats;
  await prev?.close();
  log = [];
  record("Campaign funded", await s.contract.deploymentTransaction().wait());
}
function record(action, tx) {
  log.unshift({
    action,
    hash: tx.hash,
    block: tx.blockNumber,
    ok: tx.status === 1,
    gas: String(tx.gasUsed),
    sender: tx.from,
  });
}
const gas = { gasLimit: 400000 };
function actions(receipt) {
  const { as } = s;
  const ops = { "Issue V07": () => as(6).issue(voucher, addr(7), gas) };
  for (const [i, name] of [
    [1, "A"],
    [2, "B"],
  ]) {
    ops["Allow " + name] = async () =>
      as(7).authorize(
        voucher,
        addr(i),
        Math.min(
          Number(await s.contract.deadline()),
          Math.max(await s.now(), Math.floor(Date.now() / 1000)) + 600,
        ),
        gas,
      );
    ops["Revoke " + name] = () => as(7).authorize(voucher, addr(i), 0, gas);
    ops["Claim at " + name] = () => as(i).redeem(voucher, gas);
    ops["Seal " + name] = () => as(i).seal(receipt, gas);
    if (!reviewers.length)
      for (const j of [1, 2, 3])
        ops["Review " + name + " · R" + j] = () =>
          as(j + 2).approve(addr(i), receipt, gas);
    ops["Release " + name] = () => as(8).releaseExpired(addr(i), gas);
    ops["Pay " + name] = () => as(i).withdraw(gas);
  }
  ops["Refund"] = () => as(0).refund(gas);
  return ops;
}
// This local chain has a single writer. Recheck the head on every group of
// reads, and invalidate on every write, including off-chain seat changes.
let cached, reading;
async function readHead() {
  const head = await s.provider.getBlock("latest");
  if (
    !cached ||
    cached.report?.blockHash !== head.hash ||
    cached.contract !== s.contract.target
  )
    cached = await snapshot();
  return cached;
}
async function snapshot() {
  const c = s.contract;
  const balances = await Promise.all(
    ["available", "reserved", "paid", "refunded"].map(async (k) =>
      Number(await c[k]()),
    ),
  );
  const [now, winner, owner, deadline, reviewDeadline] = await Promise.all([
    s.now(),
    c.redeemedBy(voucher),
    c.holder(voucher),
    c.deadline(),
    c.reviewDeadline(),
  ]);
  const partners = await Promise.all(
    [1, 2].map(async (i) => {
      const [b, expiry, nonce, delivery, votes] = await Promise.all([
        c.batches(addr(i)),
        c.consentUntil(voucher, addr(i)),
        c.consentNonce(voucher, addr(i)),
        winner === addr(i) ? c.delivery(voucher) : 0,
        Promise.all(
          (reviewers.length === 3 ? reviewers : [3, 4, 5].map(addr)).map((a) =>
            c.voted(addr(i), a),
          ),
        ),
      ]);
      const until = Number(expiry);
      return {
        address: addr(i),
        amount: String(b.amount),
        allowed: until > now,
        until,
        nonce: String(nonce),
        won: winner === addr(i),
        delivery: Number(delivery),
        receipt: b.receipt,
        sealed: BigInt(b.receipt) !== 0n,
        reviewers: votes,
        votes: Number(b.votes),
        settled: b.settled,
        released: b.released,
      };
    }),
  );
  const ledger = await audit(s, balances);
  const anchor = await s.provider.getBlock(ledger.block);
  return {
    persistent,
    showcase,
    ...(showcase ? { outcome: unresolved ? "unresolved" : "confirmed" } : {}),
    wallets: reviewers,
    audit: ledger,
    report: ledger.warnings.length
      ? null
      : makeReport(c.target, s.deployment, anchor.hash, ledger),
    contract: c.target,
    issued: owner !== ZeroAddress,
    externalHolder: log.some(
      (entry) => entry.ok && entry.action === "Issue to MetaMask",
    ),
    holderWallet: owner !== ZeroAddress && owner !== addr(7) ? owner : null,
    voucher: owner === ZeroAddress ? null : voucher,
    deadline: Number(deadline),
    chainTime: now,
    partners,
    balances,
    log,
    reviewDeadline: Number(reviewDeadline),
    reviewClosed: now >= reviewDeadline,
    closed: now >= deadline,
  };
}
async function checkpoint() {
  if (!store) return;
  try {
    await store.save(s, { voucher, log, reviewers });
  } catch (e) {
    ready = false;
    throw e;
  }
}
async function start() {
  if (persistent) store = recovery(port);
  const saved = store?.read();
  if (saved) {
    s = await setup(100n, null, store.options(saved));
    ({ voucher, log, reviewers } = saved);
    const recovered = await snapshot();
    if (recovered.audit.warnings.length)
      throw Error("Restored ledger failed reconciliation");
  } else {
    await reset();
    await checkpoint();
  }
  if (showcase) {
    const { rehearse } = await import("./showcase.mjs");
    await rehearse(await snapshot(), handleAction, unresolved);
    const { explainRevert } = await import("./replay.mjs");
    for (const entry of log.filter((row) => !row.ok))
      entry.replay = await explainRevert(s, entry);
    const { checkRehearsal } = await import("./rehearsal-check.mjs");
    checking = true;
    try {
      const results = await checkRehearsal(await snapshot(), "http://" + host);
      if (pack) {
        const { exportReplay } = await import("./export-replay.mjs");
        await exportReplay(await snapshot(), "http://" + host + "/rpc");
      }
      console.log("AidLock · local rehearsal · test wei");
      for (const line of results) console.log(line);
      console.log("PASS: settlement verified and altered payout rejected");
    } finally {
      checking = false;
    }
    if (checkOnly) {
      server.close();
      await s.close();
      return;
    }
  }
  ready = true;
  console.log("http://" + host);
  process.send?.({ type: "ready", port, contract: s.contract.target });
}
async function handleAction(req) {
  const key = decodeURIComponent(req.url.slice(1));
  if (req.headers["x-round"] && req.headers["x-round"] !== s.contract.target)
    return [409, { error: "Round changed" }];
  if (key === "New round") await reset();
  else if (key === "Join") {
    if (
      log.length !== 1 ||
      reviewers.length >= 3 ||
      (await s.now()) >= (await s.contract.deadline())
    )
      return [409, { error: "Join before issuance in a fresh round" }];
    let a;
    try {
      a = getAddress(req.headers["x-address"]);
    } catch {
      return [400, { error: "Invalid reviewer address" }];
    }
    if (a === ZeroAddress || reviewers.includes(a))
      return [400, { error: "Choose a distinct wallet" }];
    const seats = [...reviewers, a];
    if (seats.length === 3) await reset(seats);
    else reviewers = seats;
  } else if (reviewers.length > 0 && reviewers.length < 3)
    return [409, { error: "Waiting for three wallets" }];
  else if (key === "Issue to holder" || key === "Issue to MetaMask") {
    let recipient;
    try {
      recipient = getAddress(req.headers["x-holder"]);
    } catch {
      return [400, { error: "Invalid holder wallet." }];
    }
    if (
      recipient === ZeroAddress ||
      reviewers.includes(recipient) ||
      s.actors.some((a) => a.address === recipient)
    )
      return [400, { error: "Use a separate holder wallet." }];
    if (
      (await s.contract.holder(voucher)) !== ZeroAddress ||
      (await s.now()) >= (await s.contract.deadline())
    )
      return [409, { error: "Issuance is closed." }];
    record(key, await mine(s.as(6).issueProtected(voucher, recipient, gas)));
  } else if (
    /^(Allow|Revoke) [AB]$/.test(key) &&
    (await s.contract.holder(voucher)) !== addr(7)
  ) {
    const ngo = addr(key.endsWith("A") ? 1 : 2);
    const until = Number(req.headers["x-until"]);
    if (
      !Number.isSafeInteger(until) ||
      until < 0 ||
      (until === 0) !== key.startsWith("Revoke")
    )
      return [400, { error: "Invalid consent expiry." }];
    let tx;
    try {
      const { v, r, s: part } = Signature.from(req.headers["x-consent"]);
      tx = await mine(s.as(9).authorizeSigned(voucher, ngo, until, v, r, part));
    } catch {
      return [
        400,
        {
          error: "Consent rejected. Check the holder, permission and expiry.",
        },
      ];
    }
    record(key, tx);
  } else if (key === "Dispute delivery" || key === "Confirm delivery") {
    let receipt;
    try {
      const { v, r, s: part } = Signature.from(req.headers["x-delivery"]);
      receipt = await mine(
        s.as(9).deliverySigned(voucher, key === "Confirm delivery", v, r, part),
      );
    } catch {
      return [
        400,
        {
          error:
            "Delivery decision rejected. Check the holder, receipt and deadline.",
        },
      ];
    }
    record(key, receipt);
  } else if (key === "Sign") {
    if (reviewers.length !== 3) return [409, { error: "No wallet round" }];
    const ngo = await s.contract.redeemedBy(voucher);
    const batch = await s.contract.batches(ngo);
    if (BigInt(batch.receipt) === 0n || batch.votes >= 2n)
      return [409, { error: "Review is not open" }];
    if (req.headers["x-approval"]) {
      try {
        const sig = Signature.from(req.headers["x-approval"]);
        const tx = await mine(
          s.as(9).approveSigned(ngo, batch.receipt, sig.v, sig.r, sig.s),
        );
        const event = tx.logs
          .map((l) => s.contract.interface.parseLog(l))
          .find((e) => e?.name === "Approved");
        const signer = event.args.reviewerAddress;
        record(
          "Wallet review " +
            (ngo === addr(1) ? "A" : "B") +
            " · R" +
            (reviewers.indexOf(signer) + 1),
          tx,
        );
        log[0].reviewer = signer;
        return [200, await snapshot()];
      } catch {
        return [
          400,
          {
            error: "Approval rejected. Check the wallet and receipt.",
          },
        ];
      }
    }
    const raw = req.headers["x-signed"];
    try {
      const index = reviewers.indexOf(Transaction.from(raw).from);
      const tx = await relayVote(s, reviewers, ngo, batch.receipt, raw);
      record(
        "Review " + (ngo === addr(1) ? "A" : "B") + " · R" + (index + 1),
        tx,
      );
    } catch {
      return [
        400,
        {
          error: "Vote rejected. Check the signer and sealed receipt.",
        },
      ];
    }
  } else if (key === "Advance 1h") await s.advance(3601);
  else if (key === "End review") {
    const now = await s.now();
    if (
      now < (await s.contract.deadline()) ||
      now >= (await s.contract.reviewDeadline())
    )
      return [
        409,
        {
          error: "Close claims first and check the review window.",
        },
      ];
    await s.advance(Number(await s.contract.reviewDeadline()) - now);
  } else {
    const digest = req.headers["x-receipt"];
    if (/^(Seal|Review) /.test(key) && !/^0x[0-9a-f]{64}$/.test(digest || ""))
      return [400, { error: "Select a receipt first" }];
    const ops = actions(digest);
    if (!Object.hasOwn(ops, key)) return [404, {}];
    try {
      record(key, await mine(ops[key]()));
    } catch (e) {
      if (e.receipt?.status !== 0) throw e;
      record(key, e.receipt);
    }
  }
  return [200, await snapshot()];
}
let startup;
const server = createServer(async (req, res) => {
  // The verification pass must read the node while the dashboard is still gated.
  if (checking && req.url === "/rpc" && req.headers.host === host)
    return reviewRpc(req, res, s.provider, s.contract.target, s.deployment, log);
  if (!ready) await startup;
  if (!ready) {
    res.writeHead(503, { "Content-Type": "application/json" });
    return res.end(
      JSON.stringify({ error: "Campaign unavailable. Check the server log." }),
    );
  }
  res.setHeader("Cache-Control", "no-store");
  const send = (status, obj) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  if (req.headers.host !== host) return send(403, {});
  if (req.url === "/rpc")
    return reviewRpc(req, res, s.provider, s.contract.target, s.deployment, log);
  if (req.method === "GET" && req.url === "/") {
    res.writeHead(200, { "Content-Type": "text/html;charset=utf-8" });
    return res.end(readFileSync(new URL("./index.html", import.meta.url)));
  }
  if (req.method === "GET" && req.url === "/ethers.js") {
    res.writeHead(200, { "Content-Type": "text/javascript" });
    return res.end(
      readFileSync(
        new URL("./node_modules/ethers/dist/ethers.min.js", import.meta.url),
      ),
    );
  }
  if (busy)
    return send(409, { error: "Busy. Refresh to see the latest state." });
  if (req.method === "GET" && req.url === "/state") {
    try {
      reading ??= readHead().finally(() => {
        reading = undefined;
      });
      return send(200, await reading);
    } catch {
      cached = undefined;
      return send(500, { error: "Could not read the campaign block." });
    }
  }
  if (showcase)
    return send(403, {
      error:
        "Read-only rehearsal. Use a temporary campaign for new transactions.",
    });
  busy = true;
  try {
    if (reading) await reading;
    cached = undefined;
    if (
      req.method !== "POST" ||
      req.headers.origin !== "http://" + host ||
      req.headers["x-aidlock"] !== "local"
    )
      return send(404, {});
    if (persistent && req.headers["x-round"] !== s.contract.target)
      return send(409, { error: "Saved campaign requires the current round." });
    // The writer lock covers the version check and relay together. Registrations
    // append seats without mining a block until the last seat starts a new round.
    const expected = req.headers["x-expected-block"];
    const seats = req.headers["x-expected-seats"];
    if (expected !== undefined || seats !== undefined) {
      if (req.headers["x-round"] !== s.contract.target ||
          seats !== String(reviewers.length) ||
          expected !== (await s.provider.getBlock("latest")).hash)
        return send(409, { conflict: true, error: "Campaign changed. Review the latest state." });
    }
    let result;
    try {
      result = await handleAction(req);
    } finally {
      await checkpoint();
    }
    send(...result);
  } catch (e) {
    console.error(e.message);
    send(500, { error: "Local chain error. Reload to check state." });
  } finally {
    busy = false;
  }
});
server.on("error", (error) => {
  if (error.code === "EADDRINUSE" && showcase && !process.env.PORT && port === 4400) {
    console.log("Port 4400 is busy. Using another local port for this rehearsal.");
    port = 0;
    server.listen(port, "127.0.0.1");
    return;
  }
  console.error("Cannot start local server on port " + port + " (" + error.code + ")");
  process.exit(1);
});
server.once("listening", () => {
  port = server.address().port;
  host = "127.0.0.1:" + port;
  startup = start().catch((err) => {
    console.error("Cannot open campaign:", err.message);
    if (process.send)
      process.send({ type: "startup-error", message: err.message }, () =>
        process.exit(1),
      );
    else process.exit(1);
  });
});
server.listen(port, "127.0.0.1");
