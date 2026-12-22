// Milestones come from confirmed contract events. A failed attempt never advances them.
function milestones(s, selected) {
  const history = s.audit.history;
  const claimed = s.partners.find((p) => p.won);
  const ngo = s.partners[0].won ? "A" : "B";
  const approvals = new Map();
  for (const { event, fields, hash } of history) {
    if (
      event === "Approved" &&
      claimed?.sealed &&
      fields.ngo === claimed.address &&
      fields.receipt === claimed.receipt
    )
      approvals.set(fields.reviewerAddress, hash);
  }
  const waiting = [1, 2].includes(claimed?.delivery);
  const lapsed = claimed && s.reviewClosed && (waiting || claimed.votes < 2);
  const rows = [
    ["Issue", "Issued"],
    ["Claim", "Redeemed"],
    ["Seal", "Sealed"],
    ["Review", "Approved"],
    lapsed ? ["Release", "ReserveReleased"] : ["Pay", "Paid"],
    ["Refund", "Refunded"],
  ].map(([label, event]) => {
    const hashes =
      event === "Approved"
        ? [...approvals.values()]
        : history.filter((e) => e.event === event).map((e) => e.hash);
    return {
      label,
      hashes,
      done:
        hashes.length >= (event === "Approved" ? 2 : 1) &&
        (event !== "Refunded" || !s.balances[0]),
    };
  });
  const result = (text, target) => ({ rows, text, target });
  if (s.audit.warnings.length)
    return result("Ledger mismatch. Inspect the audit.", "audit");
  if (s.wallets.length && s.wallets.length < 3)
    return s.closed
      ? result("Registration expired. Start a new round.", "reset")
      : result(
          "Register three wallets before issuance. " +
            s.wallets.length +
            " of 3 joined.",
          "mode",
        );
  if (!claimed && !s.closed) {
    if (!s.issued)
      return result(
        s.wallets.length
          ? "Reviewers registered. Choose a holder wallet below to require delivery confirmation."
          : "Issue V07 for a one-tab demo, or open Wallet options to require holder confirmation.",
        "desk",
      );
    return result(
      s.partners.some((p) => p.allowed)
        ? "Claim one kit at an authorized NGO."
        : "Authorize the holder’s choice of NGO.",
      "desk",
    );
  }
  if (lapsed && !claimed.released)
    return result(
      "Payout requirements expired. Release the reserve for a sponsor refund.",
      "settlement",
    );
  if (claimed && !claimed.settled && !claimed.released) {
    if (!claimed.sealed)
      return result(
        "Check the delivery receipt before sealing it for NGO " + ngo + ".",
        "evidence-panel",
      );
    if (selected !== claimed.receipt)
      return result(
        "Receipt mismatch. Restore the sealed file to continue.",
        "evidence-panel",
      );
    if (waiting)
      return result(
        claimed.delivery === 2
          ? "Delivery disputed. Only confirm once the kit arrives."
          : "The holder must confirm delivery or report a missing kit.",
        "delivery",
      );
    if (approvals.size < 2)
      return result(
        approvals.size
          ? "One more distinct reviewer must approve."
          : "Collect two distinct approvals.",
        "review",
      );
    return result(
      "Release " + claimed.amount + " test wei to NGO " + ngo + ".",
      "review",
    );
  }
  if (s.balances[0])
    return result(
      s.closed
        ? "Refund the remaining " + s.balances[0] + " test wei."
        : "Advance the demo clock to unlock the sponsor refund.",
      "settlement",
    );
  return result(
    (claimed?.released
      ? "Expired without payout"
      : claimed
        ? "Settled"
        : "Closed without a claim") +
      " · " +
      s.balances[2] +
      " paid · " +
      s.balances[3] +
      " refunded · " +
      s.audit.held +
      " held (test wei)",
    "audit",
  );
}

// Only the scripted, read-only campaign has this sequence of outcomes.
function rehearsalSteps(s) {
  if (!s?.showcase || !s.report || s.audit.warnings.length) return [];
  const unresolved = s.outcome === "unresolved";
  const cases = [
    ["Claim at B", false, "Duplicate blocked", "NGO B tried to reuse the claimed voucher."],
    ["Pay A", false, "Payment frozen", "The recipient disputed delivery after two approvals."],
    ...(unresolved ? [
      ["Refund", true, "Unused funds returned", "The sponsor recovered 90. The disputed 10 stayed locked.", 0],
      ["Release A", true, "Review expired", "The recipient never confirmed. The reserved 10 became refundable."],
      ["Refund", true, "Full refund completed", "The sponsor recovered the final 10. The NGO received zero.", 1],
    ] : [
    ["Pay A", true, "Payment released", "The recipient confirmed delivery. NGO A was paid."],
    ["Refund", true, "Balance returned", "Unused funds went back to the sponsor."],
    ]),
  ];
  let previous = 0;
  const steps = [];
  for (const [action, ok, title, description, occurrence] of cases) {
    const matches = s.log.filter((row) => row.action === action && row.ok === ok);
    matches.sort((a, b) => a.block - b.block);
    if (matches.length !== (occurrence === undefined ? 1 : 2)) return [];
    const { block } = matches[occurrence ?? 0];
    if (!Number.isSafeInteger(block) || block <= previous || block > s.audit.block)
      return [];
    const event = !ok ? null : action === "Refund" ? "Refunded" :
      action === "Release A" ? "ReserveReleased" : "Paid";
    steps.push({ block, ok, title, description, event });
    previous = block;
  }
  return steps;
}

// A block number should never accidentally match digits inside an address.
function filterTransactions(log, query, outcome) {
  const q = query.trim().toLowerCase();
  const block = /^(?:block\s*|#)?(\d+)$/.exec(q);
  return log.filter((row) => {
    if (outcome !== "All outcomes" && outcome !== (row.ok ? "Confirmed" : "Reverted"))
      return false;
    if (block) return String(row.block) === block[1];
    const terms = [
      row.action, row.hash, row.sender, row.reviewer, row.replay?.reason,
      row.ok ? "confirmed" : "reverted blocked",
    ].join(" ").toLowerCase();
    return q.split(/\s+/).every((word) => terms.includes(word));
  });
}

// Evidence links can span several pages. Keep the linked receipts together.
function transactionPage(log, query, outcome, requested, proofs) {
  const matches = proofs
    ? log.filter(row => proofs.includes(row.hash))
    : filterTransactions(log, query, outcome);
  const size = proofs ? Math.max(1, matches.length) : 6;
  const pages = Math.max(1, Math.ceil(matches.length / size));
  const page = Math.max(1, Math.min(requested, pages));
  const offset = (page - 1) * size;
  return { page, pages, offset, total: matches.length,
    rows: matches.slice(offset, offset + size) };
}
