// Only expose bounded read requests for local network discovery. Never forward
// unlocked-account transactions, signing calls, or chain administration.
import { id } from "ethers";
const getters = new Set(
  ["available", "reserved", "paid", "refunded"].map((k) =>
    id(k + "()").slice(0, 10),
  ),
);
export async function reviewRpc(req, res, provider, contract, deployment, log = []) {
  const allowed = new Set([
    "eth_chainId",
    "net_version",
    "eth_blockNumber",
    "eth_getBalance",
    "eth_getCode",
    "eth_getTransactionCount",
    "eth_getBlockByNumber",
    "eth_gasPrice",
    "eth_call",
    "eth_getLogs",
    "eth_getTransactionByHash",
    "eth_getTransactionReceipt",
  ]);
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }
  if (req.method !== "POST") {
    res.writeHead(405);
    return res.end();
  }
  res.setHeader("Content-Type", "application/json");
  try {
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 16384) throw Error();
    }
    const input = JSON.parse(body);
    async function handle({ method, id, params = [] }) {
      const base = { jsonrpc: "2.0", id };
      if (!allowed.has(method) || !Array.isArray(params))
        return {
          ...base,
          error: { code: -32601, message: "Read-only test network" },
        };
      try {
        const [arg, tag] = params;
        const height = (x) =>
          typeof x === "string" && /^0x[0-9a-f]{1,12}$/i.test(x);
        if (method === "eth_call") {
          if (arg.to !== contract || !getters.has(arg.data) || !height(tag))
            throw Error();
          params = [{ to: contract, data: arg.data, gas: "0x186a0" }, tag];
        }
        if (method === "eth_getLogs") {
          const { address, fromBlock, toBlock } = arg;
          if (
            address !== contract ||
            !height(fromBlock) ||
            !height(toBlock) ||
            BigInt(toBlock) < BigInt(fromBlock) ||
            BigInt(toBlock) - BigInt(fromBlock) >= 512n
          )
            throw Error();
          params = [{ address, fromBlock, toBlock }];
        }
        if (
          method === "eth_getTransactionByHash" ||
          method === "eth_getTransactionReceipt"
        ) {
          // Receipt lookups are limited to the current campaign. Only the
          // deployment transaction needs its full input returned.
          if (arg !== deployment &&
              (method !== "eth_getTransactionReceipt" || !log.some(row => row.hash === arg)))
            throw Error();
          params = [arg];
        }
        return { ...base, result: await provider.send(method, params) };
      } catch {
        return { ...base, error: { code: -32602, message: "Invalid request" } };
      }
    }
    if (Array.isArray(input) && input.length > 20) throw Error();
    res.end(
      JSON.stringify(
        Array.isArray(input)
          ? await Promise.all(input.map(handle))
          : await handle(input),
      ),
    );
  } catch {
    res.end(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid request" },
      }),
    );
  }
}
