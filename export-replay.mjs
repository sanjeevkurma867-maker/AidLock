import { mkdirSync, writeFileSync, readFileSync, copyFileSync } from "node:fs";
import assert from "node:assert/strict";
import * as ethers from "ethers";
import { artifact } from "./compile.mjs";
import { makeReport } from "./report.mjs";
import { createVerifier } from "./verification.mjs";
import { recordedReader } from "./recorded.mjs";

const verifier = (read) => createVerifier(ethers, artifact, makeReport, read);

export async function exportReplay(state, endpoint) {
  assert.ok(state.showcase && !state.persistent && state.externalHolder === false);
  const records = Object.create(null);
  const capture = async (url, options) => {
    assert.equal(url, endpoint);
    const { method, params } = JSON.parse(options.body);
    const response = await fetch(url, options);
    const { result, error } = await response.clone().json();
    assert.ok(response.ok && !error && result != null);
    records[JSON.stringify([method, params])] = result;
    return response;
  };
  const { historicalReference } = new Function("fetch",
    readFileSync(new URL("./ui/history.js", import.meta.url), "utf8") +
    "\nreturn {historicalReference}",
  )(capture);
  const live = verifier(capture);
  const heights = new Map();
  for (const row of state.log) {
    const { report, parent } = await historicalReference(state, row.block, endpoint);
    for (const anchor of [report, parent]) {
      if (!anchor || heights.has(anchor.block)) continue;
      heights.set(anchor.block, await live.reconstruct(anchor, endpoint));
    }
  }
  const replay = verifier(recordedReader(state, records));
  for (const report of heights.values()) await replay(report, endpoint);
  await replay(state.report, endpoint);
  // Check that a plausible-looking balance report cannot hide an early refund.
  const refund = state.audit.history.find((event) => event.event === "Refunded");
  const key = JSON.stringify(["eth_getBlockByNumber", [ethers.toQuantity(refund.block), false]]);
  const changed = { ...records, [key]: { ...records[key], timestamp: "0x0" } };
  await assert.rejects(
    verifier(recordedReader(state, changed))(state.report, endpoint),
    /Refund before deadline/,
  );
  const out = new URL("./web-demo/", import.meta.url);
  mkdirSync(out, { recursive: true });
  const source = (file) => new URL(file, import.meta.url);
  const write = (file, contents) => writeFileSync(new URL(file, out), contents);
  const expired = state.outcome === "unresolved";
  const html = renderReplay(state, records);
  copyFileSync(source("./node_modules/ethers/dist/ethers.min.js"), new URL("ethers.js", out));
  copyFileSync(source("./node_modules/ethers/LICENSE.md"), new URL("ethers-LICENSE.md", out));
  write(expired ? "unresolved.html" : "index.html", html);
  console.log("Verified recorded replay · " + state.outcome + " · " + heights.size + " blocks");
}

export const marker = '<script type="application/json" id="aidlock-recording">';
export function renderReplay(state, records) {
  const expired = state.outcome === "unresolved";
  const data = JSON.stringify([state, records]).replaceAll("<", "\\u003c");
  const html = readFileSync(new URL("./index.html", import.meta.url), "utf8")
    .replace("<!--OUTCOMES-->", () => marker + data + "</script><!--OUTCOMES-->")
    .replace("/*REPLAY*/ window.fetch.bind(window), false",
      () => "(" + recordedReader.toString() + ')(...JSON.parse(document.getElementById("aidlock-recording").textContent)), true')
    .replace("<!--OUTCOMES-->", `<aside class="outcomes">
      <div><strong>Recorded local runs</strong> · No live network</div>
      <a href="./compare.html">Compare outcomes →</a>
      <div class="outcome-links" role="group" aria-label="Delivery outcome">
        <a href="./index.html" ${expired ? "" : 'aria-current="page"'}>Confirmed</a>
        <a href="./unresolved.html" ${expired ? 'aria-current="page"' : ""}>Unresolved</a>
      </div></aside>`);
  assert.ok(html.includes(recordedReader.toString()) && !html.includes("/*REPLAY*/"));
  return html;
}
