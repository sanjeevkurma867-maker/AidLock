import { artifact } from "../compile.mjs";
import { makeReport } from "../report.mjs";
import { createVerifier } from "../verification.mjs";
import { readFileSync, writeFileSync } from "node:fs";
const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
writeFileSync(
  new URL("../index.html", import.meta.url),
  read("shell.html")
    .replace("/*CSS*/", () => read("theme.css"))
    .replace(
      "/*JS*/",
      () =>
        // Embed the locally compiled contract and shared replay code. Ethers loads on demand.
        "const localArtifact=" +
        JSON.stringify(artifact).replaceAll("<", "\\u003c") +
        ";\n" +
        createVerifier.toString() +
        "\n" +
        makeReport.toString() +
        "\n" +
        read("history.js") +
        "\n" +
        read("verify.js") +
        "\n" +
        read("external.js") +
        "\n" +
        read("consent.js") +
        "\n" +
        read("wallet.js") +
        "\n" +
        read("progress.js") +
        "\n" +
        read("reviewer.js") +
        "\n" +
        read("trace.js") + "\n" + read("app.js"),
    ),
);
