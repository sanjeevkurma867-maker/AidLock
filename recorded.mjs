// Reproduce only the exact recorded reads. No network fallback or write API.
export function recordedReader(state, records) {
  return async function read(url, options = {}) {
    if (url === "/state" && options.method === "GET") return Response.json(state);
    if (options.method !== "POST" || !String(url).endsWith("/rpc"))
      throw Error("This recorded demo is read-only.");
    const { method, params, id } = JSON.parse(options.body);
    const key = JSON.stringify([method, params]);
    if (!Object.hasOwn(records, key))
      throw Error("This read is unavailable in the recording.");
    return Response.json({ jsonrpc: "2.0", id, result: records[key] });
  };
}
