// Both timelines are reconstructed before any comparison is displayed.
async function compareCampaigns(pairs, verifyRun) {
  if (pairs.length !== 2) throw Error("Two recordings required.");
  const timelines = await Promise.all(pairs.map(async ([state, records], index) => {
    const confirmed = index === 0;
    if (state.outcome !== (confirmed ? "confirmed" : "unresolved") ||
        state.report.depositWei !== "100" || state.report.counts.Approved !== 2 ||
        state.report.counts.DeliveryConfirmed !== Number(confirmed) ||
        state.report.counts.DeliveryDisputed !== 1 ||
        state.report.counts.ReserveReleased !== Number(!confirmed))
      throw Error("Unexpected campaign conditions.");
    const trace = await verifyRun(state, records);
    const expected = ["100,0,0,0", "90,10,0,0", "90,10,0,0", "90,10,0,0",
      ...(confirmed ? ["90,0,10,0", "0,0,10,90"] :
        ["0,10,0,90", "10,0,0,90", "0,0,0,100"])];
    if (trace.length !== expected.length ||
        trace.some((row, i) => row.values.join(",") !== expected[i]))
      throw Error("Balances differ from the rehearsal.");
    return trace;
  }));
  if (pairs[0][0].report.deployment === pairs[1][0].report.deployment)
    throw Error("Expected separate campaign deployments.");
  return timelines;
}

// Corresponding stages are business milestones, not simultaneous blocks.
const chapters = [
  ["Funding", "One voucher, two relief centres", "Each sponsor deposits 100 test wei. A family can authorize either centre to provide one kit worth 10."],
  ["Claim", "A claim reserves funds", "NGO A claims voucher V07. The contract sets aside 10 test wei. The full deposit is still in escrow."],
  ["Duplicate", "The second claim fails", "NGO B tries to reuse V07. Both transactions revert. The reserve stays at 10 in each campaign."],
  ["Dispute", "Two approvals. Zero paid.", "Two reviewers approved the receipt in each run. The recipient disputed delivery. Both withdrawal attempts failed."],
  ["Decision", "Delivery changes who gets paid", "On confirmation, the centre withdraws 10. In the unresolved run, the sponsor recovers 90 at claim expiry. The disputed 10 stays locked."],
  ["Expiry", "Available is different from refunded", "The confirmed campaign closes. After the unresolved review deadline, 10 becomes available for refund. It is still in escrow."],
  ["Settlement", "Every unit accounted for", "The last 10 returns to the sponsor in the unresolved run. Both escrows are empty. The centre was paid only in the confirmed run."],
];
function rowsAt(timelines, step) {
  return timelines.map(rows => rows[Math.min(step, rows.length - 1)]);
}
