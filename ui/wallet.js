// Test signers are memory-only. Never accept keys from a user or the server.
let sessionWallet;
const mySeat = (s) => s.wallets.indexOf(sessionWallet?.address);
function connectedHolder(s) {
  return !!(
    s.externalHolder &&
    sessionWallet?.provider &&
    s.holderWallet === sessionWallet.address
  );
}
function renderWallet(s) {
  el("wallet-check").hidden = true;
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
          ? "Choose a holder wallet to require delivery confirmation. Finish reviewer registration before issuance."
          : "The local server signs for all demo roles. Wallet selection is available in a new round.";
  el("wallet-actions").innerHTML =
    (eligible && seat < 0 ? btn("Join", "Join as test reviewer") : "") +
    (eligible && n
      ? '<a href="/" rel="noopener" target="_blank">Open another tab ↗</a>'
      : "");
  if (s.externalHolder && !n) {
    el("mode").textContent = "Beneficiary wallet";
    el("mode-info").textContent =
      "Reconnect the MetaMask account that received this voucher to manage consent and delivery.";
  }
  if (
    (eligible || n || s.externalHolder) &&
    seat < 0 &&
    !sessionWallet?.provider
  ) {
    el("wallet-actions").innerHTML +=
      '<button id="connect">Connect MetaMask</button>';
  }
  if (sessionWallet?.provider) {
    el("mode-info").textContent =
      "MetaMask · " +
      sessionWallet.address.slice(0, 8) +
      "…" +
      sessionWallet.address.slice(-4) +
      (seat >= 0
        ? " · Reviewer " + (seat + 1)
        : connectedHolder(s)
          ? " · Beneficiary"
          : " · Connected");
    if (seat < 0 && eligible)
      el("wallet-actions").innerHTML = btn(
        "Join",
        "Register as reviewer",
        true,
      );
    el("wallet-actions").innerHTML +=
      '<button id="disconnect">Disconnect from app</button>';
  }
  if (eligible || n || s.externalHolder)
    el("wallet-actions").innerHTML +=
      '<button id="inspect-network">Check network</button>' +
      '<button id="network-help">Network setup</button>';
  if (!s.issued && !s.closed && (n === 0 || n === 3))
    el("wallet-actions").innerHTML += btn(
      "Issue to holder",
      "Issue to a temporary holder wallet",
    );
  if (
    !s.issued &&
    !s.closed &&
    (n === 0 || n === 3) &&
    sessionWallet?.provider &&
    seat < 0
  ) {
    el("wallet-actions").innerHTML += btn(
      "Issue to MetaMask",
      "Issue to this MetaMask account",
      true,
    );
  }
  if (eligible && n === 0 && sessionWallet?.provider) {
    el("mode-info").textContent +=
      " · Choose beneficiary or reviewer. An account can only hold one role.";
  }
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
  el("mode-footer").textContent = s.showcase
    ? "Local rehearsal · Generated test wallets signed the consent, reviews and delivery."
    : s.externalHolder
      ? "Local demo · Holder signs through MetaMask. The server relays consent."
      : s.holderWallet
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
  if (op === "Issue to MetaMask") {
    const wallet = sessionWallet;
    if (!wallet?.provider || mySeat(state) >= 0)
      throw Error("Connect a separate holder account.");
    await injectedSigner(wallet, await walletLibrary(), state).check();
    return { "X-Holder": wallet.address };
  }
  const signer = connectedHolder(state)
    ? injectedSigner(sessionWallet, await walletLibrary(), state)
    : holderSigner;
  if (op === "Dispute delivery" || op === "Confirm delivery")
    return signDelivery(signer, state, op === "Confirm delivery", digest);
  if (op === "Issue to holder") {
    const { Wallet } = await walletLibrary();
    holderSigner = Wallet.createRandom();
    return { "X-Holder": holderSigner.address };
  }
  if (state.holderWallet && /^(Allow|Revoke) [AB]$/.test(op))
    return signConsent(signer, state, op);
  if (op !== "Sign" && op !== "Join") return {};
  const { Wallet, Interface } = await walletLibrary();
  if (op === "Join") {
    if (sessionWallet?.provider)
      await injectedSigner(sessionWallet, await walletLibrary(), state).check();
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
    return signExternal(sessionWallet, state, batch, await walletLibrary());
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
  sessionWallet.detached = true;
  sessionWallet = undefined;
  if (state) render(state);
  notify("Wallet disconnected from this tab. Reconnect to sign.", true);
}
async function showNetworkCheck() {
  const status = el("wallet-check");
  status.hidden = false;
  status.className = "";
  status.textContent = "Checking the network and campaign without account access…";
  try {
    if (stale) throw Error("Refresh the campaign before checking the network.");
    await inspectNetwork(window.ethereum, state, await walletLibrary());
    status.className = "matched";
    status.textContent =
      "Network 1337 and campaign matched at check time. No account access or signature requested.";
  } catch (error) {
    status.className = "unmatched";
    status.textContent = error.message || "Network unavailable. See Network setup.";
  }
}

async function connectExternal() {
  const provider = window.ethereum;
  const contract = state.contract;
  const deployment = state.report?.deployment;
  function requireCurrentCampaign() {
    if (window.ethereum !== provider)
      throw Error("Wallet changed. Reconnect before signing.");
    if (stale || state?.contract !== contract ||
        state?.report?.deployment !== deployment || state?.audit?.warnings?.length)
      throw Error("Campaign changed or unavailable. Refresh and reconnect.");
  }
  const ethers = await walletLibrary();
  requireCurrentCampaign();
  await inspectNetwork(provider, state, ethers);
  requireCurrentCampaign();
  const accounts = await provider.request({ method: "eth_requestAccounts" });
  requireCurrentCampaign();
  if (!accounts?.length) throw Error("Select a test account.");
  const address = ethers.getAddress(accounts[0]);
  if (
    state.issued &&
    !state.wallets.includes(address) &&
    !(state.externalHolder && address === state.holderWallet)
  )
    throw Error(
      "Choose the original beneficiary or a registered reviewer account.",
    );

  // Watch for a switch during the final asynchronous deployment lookup.
  const candidate = { provider, address };
  const changed = () => { candidate.detached = true; };
  const events = ["accountsChanged", "chainChanged", "disconnect"];
  try {
    for (const event of events) provider.on?.(event, changed);
    await injectedSigner(candidate, ethers, state).check();
    requireCurrentCampaign();
    if (candidate.detached)
      throw Error("Wallet changed. Reconnect before signing.");
  } finally {
    for (const event of events) provider.removeListener?.(event, changed);
  }
  if (sessionWallet?.provider) detachExternal();
  sessionWallet = candidate;
  for (const event of events) provider.on?.(event, detachExternal);
  render(state);
  notify("Campaign deployment matched. No approval signed.");
}

// Display the scope of the requested authorization without exposing key material.
function signingDetails(round, op, reviewer) {
  const consent = /^(Allow|Revoke) [AB]$/.test(op);
  const vote = op === "Sign";
  if (!consent && !vote && !["Confirm delivery", "Dispute delivery"].includes(op))
    return [];
  const partner = consent ? round.partners["AB".indexOf(op.at(-1))] :
    round.partners.find(p => p.won);
  const signer = vote ? reviewer : round.holderWallet;
  if (!partner || !signer || (vote && !round.wallets.includes(signer)))
    throw Error("Check the signer and campaign before proceeding.");
  const fields = [
    ["Network", "Local EVM · " + round.audit.chainId],
    [vote ? "Reviewer" : "Beneficiary", signer],
    ["NGO " + (partner === round.partners[0] ? "A" : "B"), partner.address],
  ];
  if (vote) fields.push(["Batch value", partner.amount + " test wei"]);
  else fields.push(["Voucher ID", round.voucher]);
  if (consent) fields.push(["Consent nonce", partner.nonce]);
  if (vote || op === "Confirm delivery") fields.push(["Sealed receipt", partner.receipt]);
  if (op === "Dispute delivery") fields.push(["Delivery", "Not received"]);
  fields.push(["Contract", round.contract]);
  return fields;
}
