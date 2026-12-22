// The reviewer view explains a decision. Only the Solidity contract can pay.
function reviewDecision(state, selected) {
  const index = state.partners.findIndex(p => p.won);
  const batch = state.partners[index];
  const names = ['A', 'B'];
  const checks = [
    ['Voucher claimed', Boolean(batch)],
    ['Receipt sealed', Boolean(batch?.sealed)],
    ['Selected file matches', Boolean(batch?.sealed && selected === batch.receipt)],
    ['Two distinct approvals', Boolean(batch && batch.votes >= 2)],
    ['Ledger reconciled', state.audit.warnings.length === 0]
  ];
  const waiting=[1,2].includes(batch?.delivery);
  if(batch?.delivery)checks.push(["Holder confirmed delivery",batch.delivery===3]);
  if (batch && state.reviewClosed && (waiting || batch.votes < 2)) {
    return {checks, title: 'NGO ' + names[index] + ' · V07', votes: batch.reviewers,
      verdict: batch.released ? 'Reserve released' : 'Review expired',
      next: batch.released ? 'Review closed without a payout. Check Activity for the release.' :
        'The approval deadline passed. Open Settlement to release the reserve.'};
  }
  if(waiting) return {checks,title:"NGO "+names[index]+" · V07",votes:batch.reviewers,
    verdict:"Pending",next:batch.delivery===2?"Delivery disputed. Payout is blocked.":"Waiting for the holder to confirm delivery."};
  const missing = checks.findIndex(row => !row[1]);
  const message = [
    'Return to Overview to redeem V07.',
    'Check the receipt before sealing it.',
    'Select the original receipt to resume review.',
    'Collect another approval from a different reviewer.',
    'Check the ledger warning before proceeding.'
  ];
  if (batch?.votes === 0) message[3] = 'Two reviewers still need to approve this batch.';
  return {
    checks, title: batch ? 'NGO ' + names[index] + ' · V07' : 'Voucher V07',
    verdict: batch?.settled ? 'Paid' : missing < 0 ? 'Ready for payout' : 'Pending',
    next: batch?.settled ? 'Payment complete. Check Activity for the transaction.' :
      missing < 0 ? 'The claiming NGO can now withdraw 10 test wei.' : message[missing],
    votes: batch?.reviewers ?? [false, false, false]
  };
}

// The relayer can differ from the reviewer. Attribute a vote to the signer
// recorded by the contract, and only link a matching confirmed transaction.
function approvalProofs(state) {
  const batch = state.partners.find((p) => p.won);
  const seats = [null, null, null];
  if (!batch?.sealed || state.audit.warnings.length) return seats;
  const seen = new Set();
  for (const { event, fields, hash, block } of state.audit.history) {
    if (event !== "Approved" || fields.ngo !== batch.address ||
        fields.receipt !== batch.receipt || !fields.reviewerAddress) continue;
    const row = state.log.find((tx) => tx.ok && tx.hash === hash && tx.block === block);
    if (!row || seen.has(fields.reviewerAddress)) continue;
    let seat = state.wallets.indexOf(fields.reviewerAddress);
    if (!state.wallets.length && row.sender === fields.reviewerAddress) {
      const match = /^Review [AB] · R([123])$/.exec(row.action);
      if (match) seat = Number(match[1]) - 1;
    }
    if (seat < 0 || seat >= seats.length || !batch.reviewers[seat] || seats[seat]) continue;
    seen.add(fields.reviewerAddress);
    seats[seat] = { hash, block };
  }
  return seats;
}

function reviewStatus(name, passed, batch) {
  if (passed) return ["Passed", "good"];
  if (name === "Selected file matches" && batch?.sealed) return ["Mismatch", "bad"];
  if (name === "Ledger reconciled") return ["Check ledger", "bad"];
  if (name === "Holder confirmed delivery" && batch?.delivery === 2) return ["Disputed", "bad"];
  if (batch?.released) return ["Not met", ""];
  return ["Pending", ""];
}
