import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const milestones = new Function(
  readFileSync("ui/progress.js", "utf8") + ";return milestones",
)();
const fresh = () => ({
  wallets: [],
  partners: [{ address: "A" }, { address: "B" }],
  audit: { history: [], warnings: [], held: 100 },
  balances: [100, 0, 0, 0],
  issued: false,
  closed: false,
});
test("A solo operator can follow a claim, two distinct votes, payout and refund", () => {
  const s = fresh(),
    p = s.partners[1];
  const step = (selected = "good") => milestones(s, selected);
  const add = (event, reviewerAddress, receipt = "good") =>
    s.audit.history.push({
      event,
      hash: "tx" + s.audit.history.length,
      fields: { ngo: "B", reviewerAddress, receipt },
    });
  assert.match(step().text, /one-tab/);
  s.issued = true;
  add("Issued");
  assert.match(step().text, /Authorize/);
  p.allowed = true;
  assert.match(step().text, /Claim/);
  p.won = true;
  p.amount = "10";
  add("Redeemed");
  assert.equal(step().target, "evidence-panel");
  p.sealed = true;
  p.receipt = "good";
  add("Sealed");
  assert.match(step("changed").text, /mismatch/);
  add("Approved", "r1");
  add("Approved", "r1");
  add("Approved", "r2", "other");
  assert.equal(step().rows[3].done, false);
  assert.match(step().text, /One more/);
  add("Approved", "r2");
  assert.match(step().text, /Release 10 test wei to NGO B/);
  assert.deepEqual(step().rows[3].hashes, ["tx4", "tx6"]);
  p.settled = true;
  add("Paid");
  s.balances = [90, 0, 10, 0];
  assert.equal(step().target, "settlement");
  s.closed = true;
  assert.match(step().text, /Refund the remaining 90/);
  add("Refunded");
  s.balances = [0, 0, 10, 90];
  s.audit.held = 0;
  assert.ok(step().rows.every((r) => r.done));
  assert.match(step().text, /10 paid · 90 refunded/);
  s.audit.warnings.push("mismatch");
  assert.match(step().text, /Ledger mismatch/);
});
test("Partial registration and an unclaimed expired round never suggest a payout", () => {
  const s = fresh();
  s.wallets = ["r1"];
  assert.equal(milestones(s).target, "mode");
  s.closed = true;
  assert.equal(milestones(s).target, "reset");
  s.wallets = [];
  assert.equal(milestones(s).target, "settlement");
  s.balances = [0, 0, 0, 100];
  s.audit.held = 0;
  assert.match(milestones(s).text, /Closed without a claim/);
});

test("Busy reads retry, while a rejected action is sent exactly once", async () => {
  const app = readFileSync("ui/app.js", "utf8");
  const calls = [];
  const snapshot = new Function(
    "fetch",
    "walletHeaders",
    "setTimeout",
    `
    const state={contract:"local"}, digest="test";
    ${app.slice(app.indexOf("async function snapshot("), app.indexOf("async function request("))}
    return snapshot;
  `,
  )(
    async (url, options) => {
      calls.push(options.method);
      return calls.length === 3
        ? Response.json({ ok: true })
        : Response.json({ error: "Busy" }, { status: 409 });
    },
    async () => ({}),
    (cb) => cb(),
  );
  assert.deepEqual(await snapshot(), { ok: true });
  await assert.rejects(snapshot("Pay B"), /Busy/);
  assert.deepEqual(calls, ["GET", "GET", "GET", "POST"]);
});

test("An expired claim points to reserve release, then tracks both refunds", () => {
  const s = fresh();
  Object.assign(s, {
    issued: true,
    closed: true,
    reviewClosed: true,
    balances: [0, 10, 0, 90],
  });
  Object.assign(s.partners[1], {
    won: true,
    votes: 1,
    sealed: true,
    receipt: "good",
  });
  s.audit.history.push({ event: "Refunded", hash: "first" });
  assert.match(milestones(s).text, /Release/);
  s.partners[1].released = true;
  s.balances = [10, 0, 0, 90];
  s.audit.history.push({ event: "ReserveReleased", hash: "recovery" });
  const step = milestones(s);
  assert.equal(step.rows[4].label, "Release");
  assert.equal(step.rows[4].done, true);
  assert.equal(step.rows[5].done, false);
  assert.match(step.text, /Refund the remaining 10/);
  s.balances = [0, 0, 0, 100];
  s.audit.held = 0;
  s.audit.history.push({ event: "Refunded", hash: "last" });
  assert.deepEqual(milestones(s).rows[5].hashes, ["first", "last"]);
  assert.match(milestones(s).text, /Expired without payout/);
});

test("Rehearsal checkpoints follow actual block heights and hide ambiguous histories", () => {
  const steps = new Function(
    readFileSync("ui/progress.js", "utf8") + ";return rehearsalSteps",
  )();
  const campaign = {
    showcase: true, report: {}, audit: { block: 30, warnings: [] },
    log: [
      { action: "Refund", block: 30, ok: true },
      { action: "Pay A", block: 27, ok: true },
      { action: "Pay A", block: 25, ok: false },
      { action: "Claim at B", block: 12, ok: false },
    ],
  };
  assert.deepEqual(steps(campaign).map((s) => s.block), [12, 25, 27, 30]);
  for (const patch of [
    { showcase: false }, { report: null },
    { audit: { block: 30, warnings: ["inconsistent"] } },
    { log: campaign.log.slice(1) },
    { log: [...campaign.log, campaign.log[0]] },
    { log: [{ ...campaign.log[0], block: 26 }, ...campaign.log.slice(1)] },
  ]) assert.deepEqual(steps({ ...campaign, ...patch }), []);
});

test("A slow refresh never locks controls or replaces a newer action", async () => {
  const app = readFileSync("ui/app.js", "utf8");
  const part = (a,b) => app.slice(app.indexOf(a), app.indexOf(b, app.indexOf(a)));
  const make = new Function("snapshot", "lock", "warn", "render", `
    let actionVersion = 0, polling = false, busy = false, readTime = 0;
    const document = {hidden:false};
    ${part("async function run(", "function warn(")}
    ${part("async function request(", "function ask(")}
    ${part("async function poll(", "if (!isReplay) {")}
    return {poll, run};
  `);
  for (const fail of [false, true]) {
    let complete, calls = 0;
    const locks = [];
    const { poll, run } = make(
      () => new Promise((resolve, reject) => {
        calls++;
        complete = () => fail ? reject(Error("late")) : resolve({});
      }),
      (flag) => locks.push(flag), assert.fail, assert.fail,
    );
    const pending = poll();
    await poll();
    assert.equal(calls, 1);
    assert.deepEqual(locks, []);
    await run(async () => {});
    complete();
    await pending;
    assert.deepEqual(locks, [true, false]);
  }
});

test("Activity finds exact blocks and combines status, action and reason", () => {
  const filter = new Function(
    readFileSync("ui/progress.js", "utf8") + ";return filterTransactions",
  )();
  const paid = { block: 16, action: "Pay A", ok: true, hash: "0x914" };
  const failed = { block: 14, action: "Pay A", ok: false, replay: {reason: "holder confirmation pending"} };
  const rows = [paid, failed];
  for (const query of ["14", "Block 14", "#14", "blocked pay", "holder pending"])
    assert.deepEqual(filter(rows, query, "All outcomes"), [failed]);
  assert.deepEqual(filter(rows, "14", "Confirmed"), []);
  assert.deepEqual(filter(rows, "0x914", "All outcomes"), [paid]);
  assert.deepEqual(filter(rows, "", "Reverted"), [failed]);
  assert.deepEqual(filter(rows, "", "All outcomes"), rows);
});

test("a wallet prompt cannot silently advance the reviewed block or retry a rejected signature", async () => {
  const source = readFileSync("ui/app.js", "utf8");
  const state = { contract: "round", report: { blockHash: "old" }, wallets: ["one"] };
  const calls = [];
  const snapshot = new Function("state", "digest", "fetch", "walletHeaders",
    source.slice(source.indexOf("async function snapshot("), source.indexOf("async function request(")) +
      ";return snapshot;",
  )(state, "sealed", async (_, options) => {
    calls.push(options.headers);
    return Response.json({ conflict: true, error: "Changed" }, { status: 409 });
  }, async () => {
    state.report.blockHash = "new";
    state.wallets.push("two");
    return { "X-Approval": "signature" };
  });
  await assert.rejects(snapshot("Sign"), e => e.conflict && e.walletOnly);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]["X-Expected-Block"], "old");
  assert.equal(calls[0]["X-Expected-Seats"], "1");
});

test("Activity pages preserve order, filter before slicing and group distant proofs", () => {
  const page = new Function(readFileSync("ui/progress.js", "utf8") + ";return transactionPage")();
  const rows = Array.from({length: 13}, (_, i) => ({
    hash: "tx" + i, block: 13 - i, ok: i % 2 === 0, action: "Pay"
  }));
  const all = n => page(rows, "", "All outcomes", n);
  assert.deepEqual([1,2,3].flatMap(n => all(n).rows), rows);
  assert.equal(all(4).page, 3);
  assert.equal(all(0).page, 1);
  assert.deepEqual(page(rows, "", "Confirmed", 2).rows, [rows[12]]);
  assert.deepEqual(page(rows, "#1", "All outcomes", 3).rows, [rows[12]]);
  assert.equal(page(rows, "missing", "All outcomes", 2).total, 0);
  const linked = page(rows, "", "All outcomes", 3, ["tx12", "tx0"]);
  assert.deepEqual(linked.rows, [rows[0], rows[12]]);
  assert.equal(linked.pages, 1);
});
