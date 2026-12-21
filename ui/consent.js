// A separate disposable signer for the beneficiary in this tab.
let holderSigner;
function consentMessage(round, partner, until, expectedChain = 1337) {
  return {
    domain: {
      name: "AidLock Consent",
      version: "1",
      chainId: expectedChain,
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
async function signConsent(signer, round, op, expectedChain = 1337) {
  if (!signer || signer.address !== round.holderWallet)
    throw Error("Use the original holder tab.");
  if (
    round.audit.chainId !== String(expectedChain) ||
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
  const { domain, types, message } = consentMessage(
    round,
    partner,
    until,
    expectedChain,
  );
  return {
    "X-Until": String(until),
    "X-Consent": await signer.signTypedData(domain, types, message),
  };
}

async function signDelivery(
  signer,
  round,
  received,
  selected,
  expectedChain = 1337,
) {
  const partner = round.partners.find((p) => p.won);
  if (
    !signer ||
    signer.address !== round.holderWallet ||
    !partner ||
    round.reviewClosed ||
    round.audit.chainId !== String(expectedChain) ||
    !(partner.delivery === 1 || (received && partner.delivery === 2))
  )
    throw Error("Check the holder tab and delivery status.");
  if (received && (!partner.sealed || partner.receipt !== selected))
    throw Error("Select the sealed receipt before confirming delivery.");
  const domain = {
    name: "AidLock Delivery",
    version: "1",
    chainId: expectedChain,
    verifyingContract: round.contract,
  };
  const types = {
    Delivery: [
      { name: "voucher", type: "bytes32" },
      { name: "ngo", type: "address" },
      { name: "receipt", type: "bytes32" },
      { name: "received", type: "bool" },
      { name: "prior", type: "uint8" },
    ],
  };
  const message = {
    voucher: round.voucher,
    ngo: partner.address,
    receipt: received ? partner.receipt : "0x" + "0".repeat(64),
    received,
    prior: partner.delivery,
  };
  return { "X-Delivery": await signer.signTypedData(domain, types, message) };
}
