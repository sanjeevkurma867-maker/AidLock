import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { getAddress, ZeroAddress } from "ethers";
import { createRound } from "./round.mjs";
const port = Number(process.env.PORT || 4401),
  host = "127.0.0.1:" + port;
let round,
  reviewers = [],
  busy = false;
const state = () => (round ? round.snapshot() : { reviewers });
const files = {
  "/": ["index.html", "text/html"],
  "/sign.js": ["sign.js", "text/javascript"],
  "/ethers.js": [
    "../node_modules/ethers/dist/ethers.min.js",
    "text/javascript",
  ],
};
createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  );
  const send = (status, obj) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  if (req.headers.host !== host) return send(403, {});
  if (req.method === "GET" && Object.hasOwn(files, req.url)) {
    const [path, type] = files[req.url];
    res.writeHead(200, { "Content-Type": type + ";charset=utf-8" });
    return res.end(readFileSync(new URL(path, import.meta.url)));
  }
  if (busy) return send(409, { error: "Updating the round. Refresh shortly." });
  busy = true;
  try {
    if (
      req.method === "POST" &&
      req.headers.origin === "http://" + host &&
      req.headers["x-aidlock"] === "local"
    ) {
      if (req.url === "/join") {
        const address = getAddress(req.headers["x-address"]);
        if (
          address === ZeroAddress ||
          reviewers.includes(address) ||
          reviewers.length >= 3
        )
          return send(400, { error: "Seat unavailable" });
        const next = [...reviewers, address];
        if (next.length === 3) round = await createRound(next);
        reviewers = next;
      } else if (req.url === "/reset") {
        await round?.close();
        round = null;
        reviewers = [];
      } else if (round && req.url === "/vote") {
        await round.submit(req.headers["x-signed"]);
      } else if (round && req.url === "/pay") {
        const s = await state();
        if (s.votes < 2 || s.settled || s.report.warnings.length)
          return send(400, { error: "Payment locked" });
        await round.withdraw();
      } else return send(400, { error: "Check the round and refresh." });
    } else if (req.method !== "GET" || req.url !== "/state")
      return send(403, {});
    send(200, await state());
  } catch (e) {
    send(400, {
      error: [
        "Already voted",
        "Unregistered reviewer",
        "Unexpected approval details",
        "Already settled",
      ].includes(e.message)
        ? e.message
        : "Action failed. Refresh before retrying.",
    });
  } finally {
    busy = false;
  }
}).listen(port, "127.0.0.1", () => console.log("http://" + host));
