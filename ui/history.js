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
  const entry = current.log.find((row) => row.block === block);
  if (!entry)
    throw Error("Select an action from the current campaign.");
  async function lookup(id, method, params) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
    if (!response.ok) throw Error("Action lookup failed.");
    const payload = await response.json();
    if (payload.id !== id || payload.error || !payload.result)
      throw Error("Missing evidence for " + method);
    return payload.result;
  }
  const height = "0x" + block.toString(16);
  const result = await lookup(1, "eth_getBlockByNumber", [height, false]);
  if (result.number !== height || !Array.isArray(result.transactions))
    throw Error("Node could not confirm this block.");
  const { chainId, contract, deployment } = current.report;
  if (!result.transactions?.includes(entry.hash))
    throw Error("This transaction is missing from the selected block.");
  // Our local chain mines one action per block. Without isolation a block
  // delta cannot be attributed to the selected transaction.
  if (result.transactions.length !== 1)
    throw Error("Multiple transactions in this block. Cannot isolate this action.");
  const receipt = await lookup(2, "eth_getTransactionReceipt", [entry.hash]);
  const sameAddress = (a, b) => typeof a === "string" &&
    /^0x[0-9a-f]{40}$/i.test(a) && a.toLowerCase() === b?.toLowerCase();
  if (
    receipt.transactionHash !== entry.hash || receipt.transactionIndex !== "0x0" ||
    receipt.blockNumber !== height || receipt.blockHash !== result.hash ||
    !sameAddress(receipt.from, entry.sender) ||
    !(entry.hash === deployment
      ? receipt.to === null && sameAddress(receipt.contractAddress, contract)
      : sameAddress(receipt.to, contract)) ||
    typeof entry.ok !== "boolean" ||
    receipt.status !== (entry.ok ? "0x1" : "0x0") ||
    !Array.isArray(receipt.logs) || (!entry.ok && receipt.logs.length) ||
    !/^0x[0-9a-f]+$/i.test(receipt.gasUsed) ||
    String(BigInt(receipt.gasUsed)) !== entry.gas
  ) throw Error("Transaction receipt disagrees with this action.");
  const selected = readEvidence(
    { chainId, contract, deployment, block, blockHash: result.hash },
    current,
  );
  selected.transaction = {
    hash: receipt.transactionHash,
    reverted: receipt.status === "0x0",
    gas: entry.gas,
  };
  // The parent may be an empty block with no entry in the activity log.
  if (entry.hash !== deployment) {
    selected.parent = readEvidence(
      { chainId, contract, deployment, block: block - 1, blockHash: result.parentHash },
      current,
    ).report;
  }
  return selected;
}

function balanceChanges(before, after) {
  if (
    before.block + 1 !== after.block ||
    before.chainId !== after.chainId ||
    before.contract !== after.contract ||
    before.deployment !== after.deployment
  ) throw Error("Cannot compare these campaign blocks.");
  return ["available", "reserved", "paid", "refunded"].flatMap((key) => {
    const delta = BigInt(after.balancesWei[key]) - BigInt(before.balancesWei[key]);
    if (!delta) return [];
    const label = key[0].toUpperCase() + key.slice(1);
    return [label + (delta > 0n ? " +" : " ") + delta];
  });
}

// The local dashboard runs a single voucher. Describe only what the two
// rebuilt reports establish, without trusting an action label or revert text.
function actionImpact(before, after, transaction) {
  const changes = balanceChanges(before, after);
  const counts = after.counts;
  const added = (key) => counts[key] > before.counts[key];
  const amount = (key) => String(BigInt(after.balancesWei[key]) - BigInt(before.balancesWei[key]));
  let message = "";
  if (transaction.reverted) {
    if (changes.length || before.heldWei !== after.heldWei ||
        Object.keys(counts).some(key => counts[key] !== before.counts[key]))
      throw Error("A reverted transaction cannot change this campaign.");
    if (counts.DeliveryDisputed && !counts.DeliveryConfirmed && counts.Approved >= 2 &&
        !counts.ReserveReleased && !counts.Paid)
      message = "Two approvals were in place. The recipient still disputed delivery, so " +
        after.balancesWei.reserved + " test wei stayed reserved.";
    else if (counts.Redeemed === 1 && !counts.Sealed)
      message = "The voucher still has one claim. No second payment was reserved.";
  } else if (added("Paid")) {
    message = (counts.DeliveryConfirmed ? "Delivery confirmed. " : "") +
      "The NGO received " + amount("paid") + " test wei.";
  } else if (added("ReserveReleased")) {
    message = amount("available") + " test wei became refundable. The sponsor has not received that amount yet.";
  } else if (added("Refunded")) {
    message = "The sponsor received " + amount("refunded") + " test wei. " +
      (after.heldWei === "0" ? "Escrow is empty." : after.heldWei + " test wei remain in escrow.");
  }
  return { message, delta: changes.length ? changes.join("  ·  ") + " test wei" : "No change to campaign balances" };
}
