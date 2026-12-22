// The read-only rehearsal uses one voucher and one action per mined block.
// Resolve each checkpoint independently, including the two failed calls.
async function traceFunds(current, verify, url, progress = () => {}) {
  const steps = rehearsalSteps(current);
  const funding = current.log.find(row => row.hash === current.report?.deployment);
  const claim = current.log.find(row => row.action === "Claim at A" && row.ok);
  if (!steps.length || !funding || !claim)
    throw Error("Missing campaign checkpoints.");
  const points = [
    { title: "Campaign funded", block: funding.block, ok: true },
    { title: "Kit claimed", block: claim.block, ok: true },
    ...steps,
  ];
  const result = [];
  const reports = new Map();
  async function readBlock(anchor) {
    if (!reports.has(anchor.blockHash))
      reports.set(anchor.blockHash, await verify.reconstruct(anchor, url));
    const report = reports.get(anchor.blockHash);
    if (report.block !== anchor.block) throw Error("Conflicting block reference.");
    return report;
  }
  let last = 0;
  for (const point of points) {
    if (point.block <= last) throw Error("Unexpected checkpoint order.");
    progress(result.length, points.length);
    const { report, parent, transaction } = await historicalReference(current, point.block, url);
    const after = await readBlock(report);
    if (transaction.reverted !== !point.ok || after.depositWei !== current.report.depositWei)
      throw Error("Checkpoint disagrees with campaign.");
    const before = parent && await readBlock(parent);
    if (before) actionImpact(before, after, transaction);
    const event = point === points[1] ? "Redeemed" : point.event;
    if (before && point.ok && after.counts[event] !== before.counts[event] + 1)
      throw Error("Missing settlement event for this checkpoint.");
    const counts = after.counts;

    if (point === steps[1] && (!counts.DeliveryDisputed || counts.Approved < 2 ||
        counts.DeliveryConfirmed || counts.Paid))
      throw Error("Dispute evidence missing.");
    const values = ["available", "reserved", "paid", "refunded"].map(k => after.balancesWei[k]);
    if (values.reduce((sum, v) => sum + BigInt(v), 0n) !== BigInt(after.depositWei))
      throw Error("Checkpoint totals do not match the deposit.");
    result.push({ ...point, values });
    last = point.block;
  }
  if (last !== current.report.block) throw Error("Incomplete settlement history.");
  await verify(current.report, url);
  return result;
}

function traceRow(point) {
  const row = document.createElement("button");
  row.className = "trace-row";
  const name = document.createElement("strong");
  name.textContent = point.title;
  const block = document.createElement("span");
  block.textContent = "Block " + point.block + " ›";
  const bar = document.createElement("span");
  bar.className = "trace-bar";
  bar.setAttribute("aria-hidden", "true");
  const labels = document.createElement("span");
  labels.className = "trace-labels";
  const names = ["Available", "Reserved", "Paid", "Refunded"];
  point.values.forEach((amount, i) => {
    if (amount === "0") return;
    const segment = document.createElement("span");
    segment.style.flexGrow = amount;
    segment.style.backgroundColor = colors[i];
    bar.append(segment);
    const label = document.createElement("span");
    label.style.setProperty("--swatch", colors[i]);
    label.textContent = names[i] + " " + amount;
    labels.append(label);
  });
  row.append(name, block, bar, labels);
  row.onclick = () => {
    el("trace-dialog").close();
    el("history-block").value = String(point.block);
    run(async () => {
      if (view !== "verify") {
        history.pushState(null, "", "#verify");
        route();
      }
      await verifyInBrowser("history");
    });
  };
  return row;
}

async function openTrace() {
  const dialog = el("trace-dialog");
  const status = el("trace-status");
  const list = el("trace-list");
  const current = state;
  list.replaceChildren();
  status.textContent = "Reading campaign history…";
  dialog.showModal();
  try {
    const verify = createVerifier(await walletLibrary(), localArtifact, makeReport);
    const points = await traceFunds(current, verify, location.origin + "/rpc", (done, total) => {
      if (!dialog.open) throw Error("Closed");
      status.textContent = "Checking checkpoint " + (done + 1) + " of " + total + "…";
    });
    if (!dialog.open) return;
    list.replaceChildren(...points.map(traceRow));
    status.textContent = current.report.depositWei + " test wei · " + points.length +
      (isReplay ? " checkpoints checked against recorded data." : " checkpoints checked on the local chain.") +
      " Select a row for its receipt.";
  } catch (error) {
    list.replaceChildren();
    status.textContent = "Could not verify this timeline. " + error.message;
  }
}
