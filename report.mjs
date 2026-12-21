// Explicit allowlist. Participant identities, voucher identifiers, receipt digests,
// role lists and activity log entries stay outside the shareable report.
export function makeReport(contract, deployment, blockHash, ledger) {
  const { block, chainId, history, deposit, held, totals } = ledger;
  return {
    schema: "aidlock/settlement-v1",
    chainId,
    contract,
    deployment,
    block,
    blockHash,
    depositWei: String(deposit),
    heldWei: String(held),
    balancesWei: Object.fromEntries(
      ["available", "reserved", "paid", "refunded"].map((key, i) => [
        key,
        String(totals[i]),
      ]),
    ),
    counts: Object.fromEntries(
      [
        "Issued",
        "Redeemed",
        "DeliveryRequired",
        "DeliveryDisputed",
        "DeliveryConfirmed",
        "Sealed",
        "Approved",
        "Paid",
        "ReserveReleased",
        "Refunded",
      ].map((name) => [name, history.filter((x) => x.event === name).length]),
    ),
    transfers: history
      .filter((x) => ["Paid", "Refunded"].includes(x.event))
      .map((x) => ({
        kind: x.event,
        amountWei: x.fields.amount,
        transaction: x.hash,
      })),
  };
}
