import { readFileSync } from "node:fs";
import { artifact } from "./compile.mjs";
import { createVerifier } from "./verification.mjs";
import { recordedReader } from "./recorded.mjs";
import { makeReport } from "./report.mjs";

const ui = name => readFileSync(new URL("./ui/" + name, import.meta.url), "utf8");

export function renderComparison(pairs) {
  const data = JSON.stringify(pairs).replaceAll("<", "\\u003c");
  const logic = [
    "const compiled=" + JSON.stringify(artifact) + ";",
    makeReport.toString(), recordedReader.toString(), createVerifier.toString(),
    ui("comparison.js"),
    `async function verifyRun(state, records) {
      const fetch = recordedReader(state, records);
      const verify = createVerifier(ethers, compiled, makeReport, fetch);
      ${ui("history.js")}
      ${ui("progress.js")}
      ${ui("trace.js")}
      return traceFunds(state, verify, "/rpc");
    }`,
    ui("comparison-view.js"),
  ].join("\n");
  return ui("comparison.html")
    .replace("/*LOGIC*/", () => logic)
    .replace("<!--DATA-->", () => data);
}
