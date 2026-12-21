// Test signers are memory-only. Never accept keys from a user or the server.
let sessionWallet;
const mySeat = (s) => s.wallets.indexOf(sessionWallet?.address);
function renderWallet(s) {
  const n = s.wallets.length,
    seat = mySeat(s);
  const eligible = !s.issued && !s.closed && n < 3;
  el("mode").textContent =
    n === 3
      ? "Wallet approvals"
      : n
        ? "Register reviewers"
        : "Choose approval mode";
  el("mode-info").textContent =
    n === 3
      ? seat < 0
        ? "Observer · Sign in the original reviewer tabs."
        : "This tab is R" + (seat + 1) + ". Keep it open to sign."
      : n
        ? "Join from separate tabs. The third wallet starts a new contract with fixed reviewers."
        : eligible
          ? "Join before issuing V07 to use three browser wallets. Issue directly for the server demo."
          : "Server demo active. Start a new round to use browser wallets.";
  el("wallet-actions").innerHTML =
    (eligible && seat < 0 ? btn("Join", "Join with test wallet", true) : "") +
    (eligible && n
      ? '<a href="/" rel="noopener" target="_blank">Open another tab ↗</a>'
      : "");
  el("roster").innerHTML = s.wallets
    .map((a, i) => {
      const signed = s.partners.some((p) => p.reviewers[i]);
      return (
        '<span class="tag ' +
        (signed ? "good" : "") +
        '" title="' +
        a +
        '">R' +
        (i + 1) +
        (seat === i ? " · You" : "") +
        " · " +
        a.slice(0, 6) +
        "…" +
        a.slice(-4) +
        (signed ? " · Signed" : "") +
        "</span>"
      );
    })
    .join("");
  el("mode-footer").textContent = n
    ? "Local test · One person can open multiple tabs. The server controls the other roles."
    : "Local demo · Server-controlled roles";
}
function voteControls(s, w) {
  const seat = mySeat(s);
  if (w.votes >= 2) return tag("Threshold met", "good");
  if (seat < 0) return "Waiting for the registered reviewer tabs.";
  return w.reviewers[seat]
    ? tag("R" + (seat + 1) + " signed", "good")
    : btn("Sign", "Sign as R" + (seat + 1), true);
}
async function walletHeaders(op) {
  if (op !== "Sign" && op !== "Join") return {};
  const { Wallet, Interface } = await import("/ethers.js");
  if (op === "Join") {
    sessionWallet ??= Wallet.createRandom();
    return { "X-Address": sessionWallet.address };
  }
  const batch = state.partners.find((x) => x.won);
  if (
    !batch?.sealed ||
    batch.receipt !== digest ||
    mySeat(state) < 0 ||
    state.audit.chainId !== "1337"
  )
    throw Error("Check the active round, signer and receipt.");
  const data = new Interface([
    "function approve(address,bytes32)",
  ]).encodeFunctionData("approve", [batch.address, digest]);
  const raw = await sessionWallet.signTransaction({
    type: 0,
    chainId: 1337,
    nonce: 0,
    gasPrice: 3000000000n,
    gasLimit: 200000n,
    value: 0,
    to: state.contract,
    data,
  });
  return { "X-Signed": raw };
}
