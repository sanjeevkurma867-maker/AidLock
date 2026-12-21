import { readFileSync, writeFileSync } from "node:fs";
const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
writeFileSync(
  new URL("../index.html", import.meta.url),
  read("shell.html")
    .replace("/*CSS*/", () => read("theme.css"))
    .replace(
      "/*JS*/",
      () =>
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
        read("app.js"),
    ),
);
