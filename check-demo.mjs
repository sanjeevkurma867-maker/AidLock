import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import * as ethers from "ethers";
import { artifact } from "./compile.mjs";
import { makeReport } from "./report.mjs";
import { createVerifier } from "./verification.mjs";
import { recordedReader } from "./recorded.mjs";
import { renderComparison } from "./comparison-build.mjs";
import { marker, renderReplay } from "./export-replay.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
for (const [file, source] of [
  ["ethers.js", "dist/ethers.min.js"],
  ["ethers-LICENSE.md", "LICENSE.md"],
]) {
  assert.ok(read("./web-demo/" + file) === read("./node_modules/ethers/" + source),
    "Unexpected demo dependency: " + file);
}

const refresh = process.argv.includes("--refresh-ui");
const pairs = [], timelines = [], pages = [];
for (const [file, outcome] of [
  ["index.html", "confirmed"],
  ["unresolved.html", "unresolved"],
]) {
  // Parse data only. Never execute JavaScript from the exported pages.
  const html = read("./web-demo/" + file);
  const parts = html.split(marker);
  assert.equal(parts.length, 2, "Expected one recording in " + file);
  const [state, records] = JSON.parse(parts[1].split("</script>")[0]);
  assert.equal(state.outcome, outcome);
  const rendered = renderReplay(state, records);
  assert.ok(refresh || html === rendered, "Stale or modified page: " + file);
  pages.push(rendered);
  const reader = recordedReader(state, records);
  const verify = createVerifier(ethers, artifact, makeReport, reader);
  const url = "/rpc";
  const report = await verify(state.report, url);
  const paid = outcome === "confirmed";
  const expected = paid ? [0, 0, 10, 90] : [0, 0, 0, 100];
  assert.deepEqual(state.balances, expected);
  assert.deepEqual(Object.values(report.balancesWei), expected.map(String));
  assert.equal(report.heldWei, "0");
  assert.equal(report.counts.DeliveryDisputed, 1);
  assert.equal(report.counts.Approved, 2);
  assert.equal(report.counts.DeliveryConfirmed, Number(paid));
  assert.equal(report.counts.ReserveReleased, Number(!paid));
  assert.deepEqual(state.audit.warnings, []);
  assert.deepEqual(makeReport(state.contract, report.deployment, report.blockHash, state.audit), report);
  const historicalReference = new Function("fetch",
    read("./ui/history.js") + "\nreturn historicalReference",
  )(reader);
  const traceFunds = new Function("fetch",
    ["history", "progress", "trace"].map(name => read("./ui/" + name + ".js")).join("\n") +
      "\nreturn traceFunds",
  )(reader);
  const trace = await traceFunds(state, verify, url);
  pairs.push([state, records]);
  timelines.push(trace);
  const reserved = ["90", "10", "0", "0"];
  assert.deepEqual(trace.map(p => p.values), [
    ["100", "0", "0", "0"], reserved, reserved, reserved,
    ...(paid ? [["90", "0", "10", "0"]] : [["0", "10", "0", "90"], ["10", "0", "0", "90"]]),
    expected.map(String),
  ]);
  const missing = { ...state, log: state.log.filter(row => row.action !== "Claim at A") };
  await assert.rejects(traceFunds(missing, verify, url), /Missing campaign/);
  console.log("PASS: verified " + trace.length + " fund checkpoints · " + outcome);
  const heights = new Set();
  for (const row of state.log) {
    const refs = await historicalReference(state, row.block, url);
    for (const anchor of [refs.report, refs.parent]) {
      if (!anchor || heights.has(anchor.block)) continue;
      await verify.reconstruct(anchor, url);
      heights.add(anchor.block);
    }
  }
  assert.ok(heights.has(report.block) && heights.size > 1, "Missing action history");
  console.log("PASS: " + file + " · " + heights.size + " recorded blocks · " + outcome);
}

const { compareCampaigns, rowsAt } = new Function(read("./ui/comparison.js") +
  "\nreturn {compareCampaigns, rowsAt}")();
const verified = await compareCampaigns(pairs, async state =>
  timelines[pairs.findIndex(([candidate]) => candidate === state)]);
assert.deepEqual(rowsAt(verified, 6).map(row => row.values[3]), ["90", "100"]);
const comparison = renderComparison(pairs);
if (process.argv.includes("--write-comparison"))
  writeFileSync(new URL("./web-demo/compare.html", import.meta.url), comparison);
assert.ok(refresh || read("./web-demo/compare.html") === comparison, "Stale comparison page");
console.log("PASS: both recorded outcomes aligned across seven stages");

// A local render consumes only verified checkpoints and public event references.
if (process.argv.includes("--pitch-data") || process.argv.includes("--match-pitch")) {
  const { mkdirSync } = await import("node:fs");
  const out = new URL("./pitch-output/", import.meta.url);
  mkdirSync(out, { recursive: true });
  const scenes = pairs.map(([state], i) => ({
    contract: state.contract,
    timeline: timelines[i],
    actions: state.log.map(({ action, block, hash, ok }) => ({ action, block, hash, ok })),
    receipt: state.audit.history.find(e => e.event === "Sealed").fields.receipt,
    transfers: state.report.transfers,
  }));
  const source = new URL("runs.json", out);
  if (process.argv.includes("--match-pitch")) {
    assert.deepEqual(JSON.parse(readFileSync(source, "utf8")), scenes,
      "These recordings differ from the local pitch inputs.");
    console.log("PASS: both campaigns match the saved pitch inputs");
  } else writeFileSync(source, JSON.stringify(scenes));
}

// Regenerate only the UI after both campaigns and any pitch references pass.
if (refresh) {
  const files = ["index.html", "unresolved.html", "compare.html"];
  for (const [i, html] of [...pages, comparison].entries())
    writeFileSync(new URL("./web-demo/" + files[i], import.meta.url), html);
  console.log("PASS: refreshed dashboards from verified recordings");
}

if (process.argv.includes("--package")) {
  const { bundle } = await import("./judge/package.mjs");
  bundle(pairs, timelines, [...pages, comparison]);
}
