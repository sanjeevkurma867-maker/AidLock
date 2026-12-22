import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { portable, landing } from "./package.mjs";

test("portable page uses the local script and disables network connections", () => {
  const html = portable('<title>Test</title><script>import("./ethers.js")</script>');
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /src="\.\/ethers.js"/);
  assert.match(html, /Promise.resolve\(globalThis.ethers\)/);
  assert.doesNotMatch(html, /import\(/);
  assert.throws(() => portable(html), /one ethers import/);
});

test("judge links use the current recording's actual checkpoint numbers", () => {
  const template = readFileSync(new URL("start.html", import.meta.url), "utf8");
  const timelines = [
    [null, null, {title:"Duplicate blocked", block:21}, {title:"Payment frozen", block:32}],
    [null, null, null, null, null, {event:"ReserveReleased", block:45}],
  ];
  const html = landing(template, timelines);
  for (const target of ["index.html?block=21", "index.html?block=32", "unresolved.html?block=45"])
    assert.ok(html.includes(target + "#verify"));
  assert.doesNotMatch(html, /{{/);
  timelines[1][5].block = null;
  assert.throws(() => landing(template, timelines), /Missing checkpoint/);
});
