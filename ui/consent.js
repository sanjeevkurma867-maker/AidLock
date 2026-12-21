// A separate disposable signer for the beneficiary in this tab.
let holderSigner;
function consentMessage(round, partner, until) {
  return {
    domain: {
      name: "AidLock Consent",
      version: "1",
      chainId: 1337,
      verifyingContract: round.contract,
    },
    types: {
      Consent: [
        { name: "voucher", type: "bytes32" },
        { name: "ngo", type: "address" },
        { name: "until", type: "uint256" },
        { name: "nonce", type: "uint256" },
      ],
    },
    message: {
      voucher: round.voucher,
      ngo: partner.address,
      until,
      nonce: partner.nonce,
    },
  };
}
async function signConsent(signer, round, op) {
  if (!signer || signer.address !== round.holderWallet)
    throw Error("Use the original holder tab.");
  if (
    round.audit.chainId !== "1337" ||
    round.closed ||
    round.partners.some((p) => p.won)
  )
    throw Error("Consent is closed.");
  const index = ["A", "B"].indexOf(op.slice(-1));
  const partner = round.partners[index];
  const now = Math.max(round.chainTime, Math.floor(Date.now() / 1000));
  const until = op.startsWith("Revoke")
    ? 0
    : Math.min(round.deadline, now + 600);
  if (now >= round.deadline) throw Error("Campaign deadline reached.");
  const { domain, types, message } = consentMessage(round, partner, until);
  return {
    "X-Until": String(until),
    "X-Consent": await signer.signTypedData(domain, types, message),
  };
}
