// A reference carries no totals. Never silently discard fields from a report.
function readEvidence(value, current) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("Choose a settlement report or a block reference.");
  const keys = ["chainId", "contract", "deployment", "block", "blockHash"];
  const reference =
    Object.keys(value).length === keys.length &&
    keys.every((k) => Object.hasOwn(value, k));
  if (!reference && value.schema !== "aidlock/settlement-v1")
    throw Error("Choose a settlement report or a five-field block reference.");
  if (
    value.contract !== current.contract ||
    value.deployment !== current.report?.deployment
  )
    throw Error("This file belongs to a different campaign.");
  if (
    value.chainId !== current.audit.chainId ||
    !Number.isSafeInteger(value.block) ||
    value.block < 1 ||
    value.block > current.audit.block
  )
    throw Error("Check the network and block number.");
  return {
    reference,
    report: reference ? { ...value, schema: "aidlock/settlement-v1" } : value,
  };
}
async function historicalReference(current, block, url) {
  if (!current.log.some((entry) => entry.block === block))
    throw Error("Select an action from the current campaign.");
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_getBlockByNumber",
      params: ["0x" + block.toString(16), false],
    }),
  });
  if (!response.ok) throw Error("Block lookup failed.");
  const { result, id } = await response.json();
  if (id !== 1 || !result || Number(BigInt(result.number)) !== block)
    throw Error("Node could not confirm this block.");
  const { chainId, contract, deployment } = current.report;
  return readEvidence(
    { chainId, contract, deployment, block, blockHash: result.hash },
    current,
  );
}
