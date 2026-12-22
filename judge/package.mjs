import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = file => readFileSync(join(root, file), "utf8");

// Classic scripts also work when a judge opens the extracted files via file://.
// Keep all reads in recordedReader and prevent outbound connections.
export function portable(html) {
  const load = 'import("./ethers.js")';
  assert.equal(html.split(load).length, 2, "Expected one ethers import");
  const boundary = '<meta http-equiv="Content-Security-Policy" content="connect-src \'none\'; object-src \'none\'; base-uri \'none\'">';
  const result = html.replace(/<title>/, boundary + '\n<script src="./ethers.js"></script>\n<title>')
    .replace(load, "Promise.resolve(globalThis.ethers)");
  assert.ok(result.includes(boundary));
  return result;
}

export function landing(template, timelines) {
  const [confirmed, unresolved] = timelines;
  const refs = {duplicate: confirmed[2], dispute: confirmed[3], release: unresolved[5]};
  assert.equal(refs.duplicate.title, "Duplicate blocked");
  assert.equal(refs.dispute.title, "Payment frozen");
  assert.equal(refs.release.event, "ReserveReleased");
  const result = template.replace(/{{(\w+)}}/g, (_, key) => {
    assert.ok(Number.isSafeInteger(refs[key]?.block), "Missing checkpoint");
    return String(refs[key].block);
  });
  assert.ok(!result.includes("{{"));
  return result;
}

export function bundle(pairs, timelines, pages) {
  const files = new Map([
    ["START.html", landing(read("judge/start.html"), timelines)],
    ["index.html", portable(pages[0])],
    ["unresolved.html", portable(pages[1])],
    ["compare.html", portable(pages[2])],
    ["ethers.js", read("node_modules/ethers/dist/ethers.umd.min.js")],
    ["ethers-LICENSE.md", read("node_modules/ethers/LICENSE.md")],
    ["confirmed.json", JSON.stringify(pairs[0][0].report, null, 2)],
    ["unresolved.json", JSON.stringify(pairs[1][0].report, null, 2)],
  ]);
  const output = join(root, "judge-output");
  mkdirSync(output, { recursive: true });
  const staging = mkdtempSync(join(output, "build-"));
  try {
    for (const [name, content] of files) writeFileSync(join(staging, name), content);
    // Never zip the working directory, wallet state, configuration or pitch files.
    execFileSync("python3", ["-c", `
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
from pathlib import Path
import sys
names = sys.argv[1:]
with ZipFile("demo.zip","w") as archive:
    for name in names:
        archive.writestr(ZipInfo(name), Path(name).read_bytes(), compress_type=ZIP_DEFLATED)
with ZipFile("demo.zip") as archive:
    if archive.namelist() != names or archive.testzip() is not None:
        raise ValueError("Unexpected archive contents")
    for name in names:
        if archive.read(name) != Path(name).read_bytes():
            raise ValueError("Archive differs from verified inputs")
`, ...files.keys()], {cwd: staging});
    renameSync(join(staging, "demo.zip"), join(output, "AidLock-Judge-Demo.zip"));
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  console.log("PASS: judge-output/AidLock-Judge-Demo.zip · extract and open START.html");
}
