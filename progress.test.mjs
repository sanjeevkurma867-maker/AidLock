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
