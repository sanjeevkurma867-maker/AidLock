let rebuiltReport;
function updateHistory(s) {
  const picker = el("history-block");
  const previous = state?.contract === s.contract ? picker.value : "";
  picker.replaceChildren(
    ...s.log.map(
      (row) =>
        new Option(
          "Block " +
            row.block +
            " · " +
            row.action +
            (row.ok ? "" : " (blocked)"),
          String(row.block),
        ),
    ),
  );
  if (previous && s.log.some((row) => String(row.block) === previous))
    picker.value = previous;
}
function clearVerification() {
  rebuiltReport = undefined;
  el("save-rebuilt").hidden = true;
  el("next-check").hidden = true;
  delete el("next-check").dataset.rebuild;
  el("verify-steps").lastElementChild.hidden = false;
  for (const item of el("verify-steps").children)
    item.removeAttribute("data-status");
  el("verified-summary").hidden = true;
  el("verified-transfers").hidden = true;
  el("verified-transfers").replaceChildren();
  el("verify-result").textContent = "Ready to check";
  el("verify-result").className = "";
  el("verify-detail").textContent =
    "Choose a settlement report from this campaign.";
  el("verify-source").textContent = isReplay ? "Recorded blocks" : "Local blockchain";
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
  detail.textContent = isReplay ? "Reading recorded responses" : "Reading the local node";
  try {
    const current = await snapshot();
    if (!current.report) throw Error("Campaign audit unavailable.");
    let report = current.report,
      reference = false,
      parent, transaction;
    if (mode === "history") {
      if (current.contract !== state?.contract)
        throw Error("Campaign changed. Refresh before rebuilding.");
      ({ report, reference, parent, transaction } = await historicalReference(
        current,
        Number(el("history-block").value),
        location.origin + "/rpc",
      ));
      el("verify-source").textContent = el("history-block").selectedOptions[0].text;
    }
    if (mode === "file") {
      if (!file.size || file.size > 262144)
        throw Error("Choose a settlement JSON file up to 256 KB.");
      try {
        report = JSON.parse(await file.text());
      } catch {
        throw Error("This file is not valid JSON.");
      }
      ({ report, reference } = readEvidence(report, current));
    }
    steps.at(-1).hidden = reference;
    if (mode === "altered") {
      report = structuredClone(report);
      report.balancesWei.paid = String(BigInt(report.balancesWei.paid) + 1n);
    }
    const verify = createVerifier(
      await walletLibrary(),
      localArtifact,
      makeReport,
    );
    const check = reference ? verify.reconstruct : verify;
    const matched = await check(report, location.origin + "/rpc", (step) => {
      steps.find((item) => item.dataset.check === step).dataset.status = "pass";
    });
    let impact;
    if (parent) {
      detail.textContent = "Checking the previous block…";
      const before = await verify.reconstruct(parent, location.origin + "/rpc");
      impact = actionImpact(before, matched, transaction);
    }
    const latest = await snapshot();
    if (latest.contract !== matched.contract || latest.report?.deployment !== matched.deployment)
      throw Error("Campaign changed. Check again.");
    title.textContent =
      (reference ? "Rebuilt from block " : "Report matches block ") +
      matched.block;
    title.className = "matched";
    detail.textContent =
      (reference
        ? (isReplay ? "Rebuilt from recorded responses." : "Rebuilt from the local node.") +
          " No report was supplied for comparison."
        : isReplay ? "All five checks passed against recorded responses. This does not authenticate the recording."
        : "All five checks passed against this local node.") +
      (latest.audit.block !== matched.block
        ? " Latest block " + latest.audit.block + "."
        : "");
    if (reference) {
      rebuiltReport = matched;
      el("save-rebuilt").hidden = false;
    }
    if (mode === "history") {
      const checkpoints = rehearsalSteps(latest);
      const index = checkpoints.findIndex((step) => step.block === matched.block);
      if (index >= 0 && index + 1 < checkpoints.length) {
        const next = checkpoints[index + 1];
        const control = el("next-check");
        control.textContent = "Next · " + next.title + " →";
        control.dataset.rebuild = String(next.block);
        control.hidden = false;
      }
    }
    const summary = el("verified-summary");
    summary.replaceChildren();
    if (transaction) {
      const proof = document.createElement("div");
      proof.className = "receipt-outcome" + (transaction.reverted ? " reverted" : "");
      const status = document.createElement("strong");
      status.textContent = transaction.reverted ? "Transaction reverted" : "Transaction confirmed";
      const info = document.createElement("span");
      info.textContent = "Receipt matched · " + BigInt(transaction.gas).toLocaleString("en-US") + " gas used";
      proof.append(status, info);
      if (impact?.message) {
        const explanation = document.createElement("p");
        explanation.textContent = impact.message;
        proof.append(explanation);
      }
      summary.append(proof);
    }
    if (impact) {
      const change = document.createElement("div");
      change.className = "block-impact";
      const caption = document.createElement("span");
      caption.textContent = "Block " + parent.block + " → " + matched.block + " · excludes network fees";
      change.append(caption, impact.delta);
      summary.append(change);
    }
    const units = document.createElement("strong");
    units.className = "balance-units";
    units.textContent = "Balances in test wei";
    summary.append(units);
    for (const [label, value] of [
      ["Available", matched.balancesWei.available],
      ["Reserved", matched.balancesWei.reserved],
      ["Paid", matched.balancesWei.paid],
      ["Refunded", matched.balancesWei.refunded],
      ["Held", matched.heldWei],
      ["Deposit", matched.depositWei],
    ]) {
      const cell = document.createElement("div"),
        amount = document.createElement("b");
      amount.textContent = value;
      cell.append(label, amount);
      summary.append(cell);
    }
    const hash = document.createElement("code");
    hash.textContent = matched.blockHash;
    const details = document.createElement("details");
    const label = document.createElement("summary");
    label.textContent = "Block hash";
    details.append(label, hash);
    if (transaction) {
      label.textContent = "Block and transaction hashes";
      const tx = document.createElement("code");
      tx.textContent = transaction.hash;
      details.append("Transaction", tx);
      hash.before("Block");
    }
    summary.append(details);
    renderTransfers(matched, latest);
    summary.hidden = false;
    if (mode !== "history" && current.log.some((row) => row.block === matched.block))
      el("history-block").value = String(matched.block);
  } catch (e) {
    const pending = steps.find((item) => !item.hidden && !item.dataset.status);
    if (pending) pending.dataset.status = "fail";
    const altered = mode === "altered" &&
      e.message === "Report differs from on-chain settlement";
    title.textContent = altered ? "Altered payout detected"
      : mode === "history" ? "Block not verified" : "Report not verified";
    title.className = "unmatched";
    detail.textContent = altered
      ? "The copy claims 1 test wei more than the recorded payout. No funds moved. Verify the current report to restore the original figures."
      : String(e.message || "Could not read this block.").slice(0, 200);
  } finally {
    if (view === "verify") {
      const panel = title.closest("section");
      const rect = panel.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > window.innerHeight)
        panel.scrollIntoView({ block: "start" });
    }
  }
}
document.getElementById("verify-file").onchange = (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (file) run(() => verifyInBrowser("file", file));
};

document.getElementById("history-block").onchange = clearVerification;

// Only reconstructed events populate these rows. An uploaded report never
// supplies labels, amounts or links to the activity log.
function renderTransfers(report, latest) {
  const panel = el("verified-transfers");
  const title = document.createElement("h3");
  title.className = "proof-heading";
  title.textContent = "Transfers through block " + report.block;
  panel.append(title);
  if (!report.transfers.length) {
    const empty = document.createElement("p");
    empty.textContent = "No payout or refund recorded yet.";
    panel.append(empty);
  }
  for (const transfer of report.transfers) {
    const tx = latest.log.find((entry) => entry.ok &&
      entry.hash === transfer.transaction && entry.block <= report.block);
    const line = document.createElement(tx ? "button" : "div");
    line.className = "transfer";
    const amount = document.createElement("strong");
    amount.textContent = transfer.amountWei + " test wei";
    const label = transfer.kind === "Paid" ? "NGO payout" : "Sponsor refund";
    line.append(label, amount);
    if (tx) {
      line.dataset.proof = transfer.transaction;
      const link = document.createElement("span");
      link.textContent = "Block " + tx.block + " →";
      line.append(link);
    } else {
      const code = document.createElement("code");
      code.textContent = transfer.transaction;
      line.append(code);
    }
    panel.append(line);
  }
  panel.hidden = false;
}
