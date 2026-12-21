// Only expose bounded read requests for local network discovery. Never forward
// unlocked-account transactions, signing calls, or chain administration.
export async function reviewRpc(req, res, provider) {
  const allowed = new Set([
    "eth_chainId",
    "net_version",
    "eth_blockNumber",
    "eth_getBalance",
    "eth_getCode",
    "eth_getTransactionCount",
    "eth_getBlockByNumber",
    "eth_gasPrice",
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
