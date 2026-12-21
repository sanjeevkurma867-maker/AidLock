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
  if (batch && state.reviewClosed && batch.votes < 2) {
    return {checks, title: 'NGO ' + names[index] + ' · V07', votes: batch.reviewers,
      verdict: batch.released ? 'Reserve released' : 'Review expired',
      next: batch.released ? 'Review closed without a payout. Check Activity for the release.' :
        'The approval deadline passed. Open Settlement to release the reserve.'};
  }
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
