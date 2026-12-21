function clearVerification() {
  for (const item of el("verify-steps").children)
    item.removeAttribute("data-status");
  el("verified-summary").hidden = true;
  el("verify-result").textContent = "Ready to check";
  el("verify-result").className = "";
  el("verify-detail").textContent =
    "Choose a settlement report from this campaign.";
  el("verify-source").textContent = "Local blockchain";
}
async function verifyInBrowser(mode, file) {
  clearVerification();
  const title = el("verify-result"),
    detail = el("verify-detail");
  const steps = [...el("verify-steps").children];
  title.textContent = "Checking the ledger…";
  el("verify-source").textContent =
    mode === "file"
      ? file.name
      : mode === "altered"
        ? "Altered copy · payout +1"
        : "Current report";
  detail.textContent = "Reading the local node";
  try {
    const current = await snapshot();
    if (!current.report) throw Error("Campaign audit unavailable.");
    let report = current.report;
    if (mode === "file") {
      if (!file.size || file.size > 262144)
        throw Error("Choose a settlement JSON file up to 256 KB.");
      try {
        report = JSON.parse(await file.text());
      } catch {
        throw Error("This file is not valid JSON.");
      }
      if (report?.schema !== "aidlock/settlement-v1")
        throw Error("Choose a settlement report, not a full audit export.");
      if (
        report.contract !== current.contract ||
        report.deployment !== current.report.deployment
      )
        throw Error("This report belongs to a different campaign.");
    }
    if (mode === "altered") {
      report = structuredClone(report);
      report.balancesWei.paid = String(BigInt(report.balancesWei.paid) + 1n);
    }
    const verify = createVerifier(
      await walletLibrary(),
      localArtifact,
      makeReport,
    );
    const matched = await verify(report, location.origin + "/rpc", (step) => {
      steps.find((item) => item.dataset.check === step).dataset.status = "pass";
    });
    const latest = await snapshot();
    if (latest.contract !== matched.contract)
      throw Error("Campaign changed. Check again.");
    title.textContent = "Report matches block " + matched.block;
    title.className = "matched";
    detail.textContent =
      latest.audit.block === matched.block
        ? "All five checks passed against this local node."
        : "Historical match. The campaign is now at block " +
          latest.audit.block +
          ".";
    const summary = el("verified-summary");
    summary.replaceChildren();
    for (const [label, value] of [
      ["Paid", matched.balancesWei.paid],
      ["Refunded", matched.balancesWei.refunded],
      ["Held", matched.heldWei],
    ]) {
      const cell = document.createElement("div"),
        amount = document.createElement("b");
      amount.textContent = value;
      cell.append(label, amount, "test wei");
      summary.append(cell);
    }
    const hash = document.createElement("code");
    hash.textContent = matched.blockHash;
    summary.append(hash);
    summary.hidden = false;
  } catch (e) {
    const pending = steps.find((item) => !item.dataset.status);
    if (pending) pending.dataset.status = "fail";
    title.textContent =
      mode === "altered" &&
      e.message === "Report differs from on-chain settlement"
        ? "Altered payout detected"
        : "Report not verified";
    title.className = "unmatched";
    detail.textContent = e.message.slice(0, 200);
  }
}
document.getElementById("verify-file").onchange = (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (file) run(() => verifyInBrowser("file", file));
};
