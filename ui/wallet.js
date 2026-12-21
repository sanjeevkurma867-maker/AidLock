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
        : eligible
          ? "Choose approval mode"
          : "Server approvals";
  el("mode-info").textContent =
    n === 3
      ? seat < 0
        ? "Observer · Sign in the original reviewer tabs."
        : "This tab is R" + (seat + 1) + ". Keep it open to sign."
      : n
        ? "Join from separate tabs. The third wallet starts a new contract with fixed reviewers."
        : eligible
          ? "Join before issuing V07 to use three browser wallets. Issue directly for the server demo."
          : "The local server signs for all demo roles. Wallet selection is available in a new round.";
  el("wallet-actions").innerHTML =
    (eligible && seat < 0 ? btn("Join", "Join with test wallet", true) : "") +
    (eligible && n
      ? '<a href="/" rel="noopener" target="_blank">Open another tab ↗</a>'
      : "");
  if ((eligible || n) && seat < 0) {
    el("wallet-actions").innerHTML +=
      '<button id="connect">Connect MetaMask</button>';
  }
  if (sessionWallet?.provider) {
    el("mode-info").textContent =
      "MetaMask · " +
      sessionWallet.address.slice(0, 8) +
      "…" +
      sessionWallet.address.slice(-4) +
      (seat >= 0 ? " · Reviewer " + (seat + 1) : " · Observer");
    if (seat < 0 && eligible)
      el("wallet-actions").innerHTML = btn(
        "Join",
        "Register connected wallet",
        true,
      );
    el("wallet-actions").innerHTML +=
      '<button id="disconnect">Disconnect from app</button>';
  }
  if (eligible || n)
    el("wallet-actions").innerHTML +=
      '<button id="network-help">Network setup</button>';
  if (!s.issued && !s.closed && (n === 0 || n === 3))
    el("wallet-actions").innerHTML += btn(
      "Issue to holder",
      "Issue to a temporary holder wallet",
    );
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
  el("mode-footer").textContent = s.holderWallet
    ? "Local demo · Holder signs in the issuing tab. The server relays consent."
    : n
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
  if (op === "Dispute delivery" || op === "Confirm delivery")
    return signDelivery(holderSigner, state, op === "Confirm delivery", digest);
  if (op === "Issue to holder") {
    const { Wallet } = await import("/ethers.js");
    holderSigner = Wallet.createRandom();
    return { "X-Holder": holderSigner.address };
  }
  if (state.holderWallet && /^(Allow|Revoke) [AB]$/.test(op))
    return signConsent(holderSigner, state, op);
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
  if (sessionWallet.provider)
    return signExternal(
      sessionWallet,
      state,
      batch,
      await import("/ethers.js"),
    );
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

function detachExternal() {
  const provider = sessionWallet?.provider;
  if (!provider) return;
  for (const event of ["accountsChanged", "chainChanged", "disconnect"])
    provider.removeListener?.(event, detachExternal);
  sessionWallet = undefined;
  if (state) render(state);
  notify("Wallet disconnected from this tab. Reconnect to review.", true);
}
async function connectExternal() {
  const provider = window.ethereum;
  if (!provider?.isMetaMask)
    throw Error(
      "Open this page in a browser with MetaMask, or use a test wallet.",
    );
  const accounts = await provider.request({ method: "eth_requestAccounts" });
  if (!accounts.length) throw Error("Select a test account.");
  const { getAddress } = await import("/ethers.js");
  const address = getAddress(accounts[0]);
  if (BigInt(await provider.request({ method: "eth_chainId" })) !== 1337n)
    throw Error("Select local network 1337. See Network setup.");
  if (!state.wallets.includes(address) && state.wallets.length === 3)
    throw Error("Choose a registered account for this round.");
  if (sessionWallet?.provider) detachExternal();
  sessionWallet = { provider, address };
  for (const event of ["accountsChanged", "chainChanged", "disconnect"])
    provider.on?.(event, detachExternal);
  render(state);
  notify("Wallet connected. No approval signed.");
}
