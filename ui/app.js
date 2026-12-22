const walletLibrary = () => import("./ethers.js");
const el = (id) => document.getElementById(id);
const btn = (op, label = op, highlight = false) =>
  '<button data-op="' +
  op +
  '" class="' +
  (highlight ? "primary" : "") +
  '">' +
  label +
  "</button>";
const sample = "AidLock | Flood relief | V07 | kits=1";
const colors = ["#85d7f4", "#ffd17a", "#66e0b4", "#c6b6fa"];
let state,
  digest = "",
  fileName = "",
  busy = false,
  stale = true,
  view = "overview",
  timer,
  readTime = 0,
  polling = false,
  actionVersion = 0;
const tag = (s, t = "") => '<span class="tag ' + t + '">' + s + "</span>";
function notify(text, error = false) {
  clearTimeout(timer);
  el("msg").className = error ? "bad" : "";
  el("msg").textContent = text;
  timer = setTimeout(() => (el("msg").textContent = ""), 4800);
}
let historyPage = 1, linkedProofs;
function resetHistoryView() {
  historyPage = 1;
  linkedProofs = undefined;
}
function activity() {
  if (!state) return;
  const q = el("search").value.trim().toLowerCase(),
    filter = el("filter").value;
  const full = view === "activity";
  const result = full && transactionPage(state.log, q, filter, historyPage, linkedProofs);
  const list = full ? result.rows : state.log.slice(0, 5);
  el("page-controls").hidden = !full || result.pages === 1;
  if (full) {
    historyPage = result.page;
    el("page-prev").hidden = result.page === 1;
    el("page-next").hidden = result.page === result.pages;
    el("page-label").textContent = "Page " + result.page + " of " + result.pages;
    const range = result.pages > 1 ? (result.offset + 1) + "–" + (result.offset + list.length) + " of " : "";
    el("result-count").textContent = (linkedProofs ? "Linked evidence · " : "") +
      range + result.total + (result.total === 1 ? " transaction" : " transactions");
    el("clear-filters").hidden = !linkedProofs && !q && filter === "All outcomes";
    el("clear-filters").textContent = linkedProofs ? "View all" : "Clear filters";
  }
  const open = new Set(
    [...el("log").querySelectorAll("details[open]")].map((d) => d.dataset.hash),
  );
  el("log").innerHTML =
    list
      .map((x) => {
        const icon = x.ok
          ? x.action.startsWith("Pay")
            ? "↗"
            : x.action.startsWith("Claim")
              ? "↓"
              : "✓"
          : "×";
        return (
          '<details data-hash="' +
          x.hash +
          '" ' +
          (open.has(x.hash) ? "open" : "") +
          '><summary><span class="symbol ' +
          (x.ok ? "" : "bad") +
          '">' +
          icon +
          '</span><span class="desc"><b>' +
          x.action +
          '</b><span class="muted">Block ' +
          x.block +
          " · " +
          Number(x.gas).toLocaleString("en-US") +
          " gas</span></span>" +
          tag(x.ok ? "Confirmed" : "Reverted", x.ok ? "good" : "bad") +
          "</summary>" +
          (x.replay ? '<div class="replay"></div>' : "") +
          "<small>Transaction hash</small><code>" +
          x.hash +
          "</code><small>Sender</small><code>" +
          x.sender +
          (x.reviewer ? "<br>Reviewer " + x.reviewer : "") +
          '</code><button data-rebuild="' + x.block + '">Check balance changes</button></details>'
        );
      })
      .join("") || "<p>No transactions match these filters.</p>";
  const byHash = new Map(list.filter((x) => x.replay).map((x) => [x.hash, x]));
  for (const box of el("log").querySelectorAll(".replay")) {
    const entry = byHash.get(box.closest("details").dataset.hash);
    const { reason, method, before, heldWei, reservedWei, blockHash } =
      entry.replay;
    const line = (tagName, text) => {
      const node = document.createElement(tagName);
      node.textContent = text;
      box.append(node);
    };
    line(
      "strong",
      method === "redeem"
        ? "NGO A had already claimed this voucher."
        : "Payment stayed locked during the delivery dispute.",
    );
    line(
      "p",
      "Replaying " +
        method +
        " against block " +
        before +
        " returned “" +
        reason +
        "”.",
    );
    line(
      "p",
      "Blocks " +
        before +
        " → " +
        entry.block +
        " · Balances unchanged · " +
        heldWei +
        " held, " +
        reservedWei +
        " reserved (test wei).",
    );
    line("small", "Block hash");
    line("code", blockHash);
  }
}
function route() {
  resetHistoryView();
  view = ["activity", "evidence", "verify"].includes(location.hash.slice(1))
    ? location.hash.slice(1)
    : "overview";
  document.body.classList.remove("overview", "activity", "evidence", "verify");
  document.body.classList.add(view);
  const title = {
    overview: "Food kit distribution",
    evidence: "Delivery evidence",
    activity: "Campaign activity",
    verify: "Verify settlement",
  }[view];
  el("main-title").textContent = title;
  document.title = "AidLock · " + title;
  document
    .querySelectorAll("nav a")
    .forEach((a) =>
      a.hash === "#" + view
        ? a.setAttribute("aria-current", "page")
        : a.removeAttribute("aria-current"),
    );
  activity();
  window.scrollTo(0, 0);
}
window.onhashchange = route;
el("search").oninput = el("filter").onchange = () => { resetHistoryView(); activity(); };
function showProgress(s) {
  const { rows, text, target } = milestones(s, digest);
  el("journey").hidden = false;
  el("guidance").textContent = text;
  const ready = target === "desk" && !s.issued && !s.closed;
  el("issue").hidden = !ready;
  el("jump").hidden = ready;
  const toggle = el("wallet-toggle");
  toggle.hidden = !ready || !!s.wallets.length;
  if (toggle.hidden) toggle.setAttribute("aria-expanded", "false");
  el("wallet-panel").hidden =
    !s.externalHolder &&
    !s.wallets.length &&
    toggle.getAttribute("aria-expanded") !== "true";
  el("jump").dataset.target = target;
  el("jump").textContent = target === "audit" ? "View ledger ↓" : "Show step ↓";
  const expired = s.closed && !s.partners.some((p) => p.won);
  const lapsed =
    s.reviewClosed &&
    s.partners.some(
      (p) => p.won && (p.votes < 2 || [1, 2].includes(p.delivery)),
    );
  const current = rows.findIndex(
    (row, i) => !row.done && (!expired || i === 5) && (!lapsed || i >= 4),
  );
  el("steps").replaceChildren(
    ...rows.map(({ label, hashes, done }, i) => {
      const item = document.createElement("li");
      const title = document.createElement("span");
      const marker = document.createElement("span");
      marker.className = "step-marker";
      marker.setAttribute("aria-hidden", "true");
      marker.textContent = done ? "✓" : String(i + 1);
      const description = document.createElement("span");
      description.className = "sr-only";
      description.textContent = "Step " + (i + 1) + (done ? ", complete. " : ". ");
      title.append(marker, description, label);
      item.append(title);
      if (done) item.className = "done";
      if (i === current && !s.audit.warnings.length)
        item.setAttribute("aria-current", "step");
      if (hashes.length) {
        const proof = document.createElement("button");
        proof.dataset.proof = hashes.join(",");
        proof.textContent =
          hashes.length > 1 && label !== "Review"
            ? hashes.length + " transfers"
            : label === "Review"
              ? hashes.length + " approved"
              : "Block " +
                s.audit.history.find((e) => e.hash === hashes[0]).block;
        proof.setAttribute(
          "aria-label",
          label + " transactions, " + proof.textContent,
        );
        item.append(proof);
      } else if ((expired && i < 5) || (lapsed && i < 4)) {
        const status = document.createElement("small");
        status.textContent = "Skipped";
        item.append(status);
      }
      return item;
    }),
  );
}
function renderRehearsal(s) {
  const steps = rehearsalSteps(s);
  el("case-heading").textContent = s.outcome === "unresolved"
    ? "No confirmation, no payout" : "One kit, one payout";
  el("trace").hidden = !steps.length;
  el("rehearsal").hidden = !steps.length;
  const pair = el("summary-pair");
  const voucher = el("voucher");
  const parent = steps.length ? pair : el("left");
  if (voucher.parentElement !== parent) parent.prepend(voucher);
  document.body.classList.toggle("has-story", !!steps.length);
  el("case-steps").replaceChildren(...steps.map((step) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.dataset.rebuild = String(step.block);
    button.className = step.ok ? "released" : "blocked";
    const label = document.createElement("span");
    label.textContent = "Block " + step.block + " ›";
    const title = document.createElement("strong");
    title.textContent = step.title;
    const description = document.createElement("span");
    description.textContent = step.description;
    const icon = document.createElement("span");
    icon.className = "outcome-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = step.ok ? "✓" : "×";
    label.className = "block-link";
    button.append(icon, title, label, description);
    item.append(button);
    return item;
  }));
}
function render(s) {
  if (state && state.contract !== s.contract) clearVerification();
  if (
    !state ||
    state.contract !== s.contract ||
    state.audit.block !== s.audit.block
  )
    updateHistory(s);
  if (state?.contract !== s.contract) resetHistoryView();
  state = s;
  document.body.classList.toggle("showcase", !!s.showcase);
  renderWallet(s);
  showProgress(s);
  renderRehearsal(s);
  const { audit: a, partners: p } = s;
  el("address").textContent = s.contract;
  el("storage-mode").textContent = s.showcase
    ? "Read-only rehearsal"
    : s.persistent
      ? "Saved locally"
      : "Temporary session";
  el("network").textContent = (isReplay ? "Replay" : "Local EVM") + " · Block " + a.block;
  el("refresh").hidden = isReplay;
  el("held").textContent = a.held;
  el("deposit").textContent = a.deposit + " test wei deposited";
  el("allocation-bar").replaceChildren(...s.balances.flatMap((amount, i) => {
    if (!amount) return [];
    const segment = document.createElement("span");
    segment.style.flexGrow = String(amount);
    segment.style.backgroundColor = colors[i];
    return [segment];
  }));
  el("ring").hidden = !!a.warnings.length;
  el("metrics").innerHTML = ["Available", "Reserved", "Paid", "Refunded"]
    .map(
      (k, i) =>
        '<div><i style="--c:' +
        colors[i] +
        '"></i>' +
        k +
        '<div class="value">' +
        s.balances[i] +
        "</div></div>",
    )
    .join("");
  el("report-tools").hidden = !s.report;
  el("proof").textContent = a.warnings.length
    ? a.warnings.join(" · ")
    : a.history.length +
      " contract events checked. Event totals and escrow balance agree.";
  const i = p.findIndex((x) => x.won),
    w = p[i],
    ngo = "AB"[i];
  const waiting = [1, 2].includes(w?.delivery);
  const lapsed = w && s.reviewClosed && (w.votes < 2 || waiting);
  el("status").innerHTML = lapsed
    ? tag(w.released ? "Released" : "Review expired")
    : tag(
        w
          ? "Claimed by " + ngo
          : s.closed
            ? "Closed"
            : s.issued
              ? "Issued"
              : "Awaiting issue",
        w ? "good" : "",
      );
  el("guide").textContent = lapsed
    ? "Review closed without a payout. The voucher remains spent."
    : w
      ? w.settled
        ? "Payment complete. This voucher cannot be used again."
        : w.sealed
          ? "Receipt sealed. Two distinct reviewers must approve the payout."
          : "One kit reserved. Seal the delivery receipt to begin review."
      : s.closed
        ? "The redemption window has closed."
        : s.issued
          ? "Authorize either partner for ten minutes. Only one can claim the kit."
          : "Issue this voucher to let the holder authorize a partner.";
  const controlsHolder =
    !s.holderWallet ||
    connectedHolder(s) ||
    s.holderWallet === holderSigner?.address;
  if (s.holderWallet && !w && !s.closed)
    el("guide").textContent = controlsHolder
      ? s.externalHolder
        ? "Sign consent in MetaMask. Allow or revoke each NGO separately before redemption."
        : "This tab signs for the holder. Keep it open. Allow or revoke each NGO separately before redemption."
      : s.externalHolder
        ? "Reconnect the beneficiary account in MetaMask to change consent."
        : "Only the original holder tab can change consent.";
  el("desk").innerHTML = p
    .map((x, j) => {
      const n = "AB"[j];
      return (
        '<div class="partner"><div class="flex"><span class="avatar">' +
        n +
        "</span><div><b>NGO " +
        n +
        '</b><div class="muted">' +
        (x.won
          ? "1 kit claimed"
          : s.closed
            ? "Closed"
            : w
              ? "Voucher used"
              : x.allowed
                ? "Allowed until " +
                  new Date(x.until * 1000).toLocaleTimeString("en-IN", {
                    timeZone: "Asia/Kolkata",
                  }) +
                  " IST"
                : "No consent") +
        '</div></div></div><div class="buttons">' +
        (s.issued && !w && !s.closed && controlsHolder
          ? btn("Allow " + n, x.allowed ? "Renew" : "Allow") +
            (x.allowed ? btn("Revoke " + n, "Revoke") : "")
          : "") +
        (s.issued && !s.closed && x.allowed
          ? btn("Claim at " + n, w ? "Test duplicate" : "Claim kit", !w)
          : "") +
        "</div></div>"
      );
    })
    .join("");
  const matches = w?.sealed && digest === w.receipt;
  const mismatch = w?.sealed && !matches;
  el("receipt-label").textContent = mismatch
    ? "Receipt mismatch · Review evidence"
    : matches ? "Receipt matched · View evidence" : "Check receipt";
  el("receipt-link").classList.toggle("mismatch", !!mismatch);
  el("match").className = mismatch ? "bad" : matches ? "good" : "muted";
  el("match").textContent = !w
    ? "Waiting for a claim."
    : !w.sealed
      ? "Check the selected file before sealing."
      : matches
        ? "✓ Exact match with the sealed receipt."
        : w.settled
          ? "This file differs from the sealed receipt. The recorded payout is unchanged."
          : "Receipt mismatch. Select the original file to resume review.";
  el("name").textContent = fileName;
  el("digest").textContent = digest;
  el("sealed").innerHTML = w?.sealed
    ? "<small>Sealed digest</small><code>" + w.receipt + "</code>"
    : "";
  const delivery = el("delivery");
  delivery.replaceChildren();
  if (w?.delivery) {
    const status = document.createElement("p");
    status.textContent =
      w.delivery === 3
        ? "Holder confirmed delivery against the sealed receipt."
        : lapsed
          ? "No delivery confirmation before the cutoff."
          : (w.delivery === 2
              ? "Delivery disputed. "
              : "Waiting for delivery confirmation. ") +
            "Payment stays locked until the holder confirms receipt and two reviewers approve." +
            (controlsHolder
              ? ""
              : s.externalHolder
                ? " Reconnect the beneficiary account in MetaMask."
                : " Use the original holder tab.");
    delivery.append(status);
    if (controlsHolder && waiting && !lapsed) {
      const actions = document.createElement("div");
      actions.className = "buttons";
      actions.innerHTML =
        (w.delivery === 1
          ? btn("Dispute delivery", "Report missing delivery")
          : "") +
        (matches
          ? btn(
              "Confirm delivery",
              w.delivery === 2
                ? "Resolve and confirm delivery"
                : "Confirm delivery",
              true,
            )
          : "");
      delivery.append(actions);
    }
  }
  el("review").innerHTML = lapsed
    ? "Approval window closed. No payment was authorized."
    : !w
      ? ""
      : !w.sealed
        ? btn("Seal " + ngo, "Seal for NGO " + ngo, true)
        : "<b>" +
          w.votes +
          ' of 3 approved · 2 required</b><div class="buttons">' +
          (w.settled
            ? "Paid once"
            : matches
              ? s.wallets.length === 3
                ? voteControls(s, w)
                : w.reviewers
                    .map((v, j) =>
                      v
                        ? tag("R" + (j + 1) + " ✓", "good")
                        : btn(
                            "Review " + ngo + " · R" + (j + 1),
                            "Approve R" + (j + 1),
                          ),
                    )
                    .join("")
              : "Review paused") +
          "</div>" +
          ((mismatch || waiting) && !w.settled
            ? ""
            : btn(
                "Pay " + ngo,
                w.settled
                  ? "Test repeat payout"
                  : w.votes >= 2
                    ? "Pay NGO " + ngo
                    : "Test early payout",
                w.votes >= 2 && !w.settled,
              ));
  const decision = reviewDecision(s, digest);
  el("batch-title").textContent = decision.title;
  el("verdict").innerHTML = tag(
    decision.verdict,
    lapsed || decision.verdict === "Pending" ? "" : "good",
  );
  el("checks").replaceChildren(...decision.checks.map(([name, pass]) => {
    const [text, tone] = reviewStatus(name, pass, w);
    const row = document.createElement("div");
    row.className = "flex";
    const status = document.createElement("span");
    status.className = "tag " + tone;
    status.textContent = text;
    row.append(name, status);
    return row;
  }));
  const proofs = approvalProofs(s);
  el("votes").replaceChildren(...decision.votes.map((yes, index) => {
    const proof = proofs[index];
    const node = document.createElement(proof ? "button" : "span");
    const role = "R" + (index + 1);
    node.className = "tag" + (yes ? " good" : "");
    if (proof) {
      node.dataset.proof = proof.hash;
      node.textContent = role + " · Block " + proof.block + " →";
      node.setAttribute("aria-label", role + " approval at block " + proof.block);
    } else {
      node.textContent = role + (yes ? " approved" :
        w?.votes >= 2 ? " not needed" :
        lapsed ? " did not vote" : " waiting");
    }
    return node;
  }));
  el("next-review").textContent = decision.next;
  el("round").innerHTML = tag(
    s.closed ? "Closed" : "Open",
    s.closed ? "" : "good",
  );
  el("clock").textContent = s.closed
    ? s.balances[0]
      ? "Unreserved funds are ready to refund."
      : s.balances[1]
        ? s.balances[1] + " test wei still reserved. No refund available yet."
        : s.balances[2] + " test wei paid to relief centres · " +
          s.balances[3] + " test wei returned to the sponsor."
    : "Advance the local clock to close claims and test the sponsor refund.";
  const pending =
    w && !w.released && (w.votes < 2 || waiting) && s.reviewDeadline;
  const recovery = el("recovery");
  recovery.replaceChildren();
  if (pending) {
    const note = document.createElement("p");
    note.textContent = lapsed
      ? "The payout requirements were not met. Release " +
        w.amount +
        " test wei to the refundable balance before refunding the sponsor."
      : (waiting
          ? "Holder confirmation and two approvals required by "
          : "Two approvals required by ") +
        new Date(s.reviewDeadline * 1000).toLocaleString("en-IN", {
          timeZone: "Asia/Kolkata",
        }) +
        " IST (24 hours after claims close).";
    recovery.append(note);
    if (s.closed)
      recovery.insertAdjacentHTML(
        "beforeend",
        lapsed
          ? btn("Release " + ngo, "Release expired reserve", true)
          : btn("End review", "Skip to review deadline"),
      );
  }
  activity();
  lock(busy);
}
function lock(flag) {
  busy = flag;
  el("history-block").disabled = flag || !state;
  document.querySelectorAll("button,input").forEach((b) => {
    if (b.closest("dialog") || b.id === "search") return;
    b.disabled =
      flag ||
      (state?.wallets.length > 0 &&
        state.wallets.length < 3 &&
        b.dataset.op &&
        b.dataset.op !== "Join") ||
      ((stale || !state) && !!b.dataset.op) ||
      (!state && b.id === "reset") ||
      (b.dataset.op === "Refund" && (!state?.closed || !state.balances[0])) ||
      (b.dataset.op === "Advance 1h" && state?.closed);
  });
}
async function select(bytes, name, preview = "") {
  digest =
    "0x" +
    Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      (x) => x.toString(16).padStart(2, "0"),
    ).join("");
  fileName = name;
  el("receipt-preview").textContent = preview;
  el("receipt-preview").hidden = !preview;
  if (state) render(state);
}
function selectSample(altered) {
  const source = altered ? sample.replace("kits=1", "kits=2") : sample;
  const [, programme, voucher, count] = source.split(" | ");
  const kits = count.split("=")[1];
  const quantity = kits + (kits === "1" ? " kit" : " kits");
  return select(
    new TextEncoder().encode(source),
    (altered ? "Altered sample" : "Sample receipt") + " · " + quantity,
    programme + " · Voucher " + voucher + " · " + quantity,
  );
}
const original = () => selectSample(false);
async function run(fn) {
  if (busy) return;
  actionVersion++;
  lock(true);
  try {
    await fn();
  } catch (e) {
    notify(e.code === 4001 ? "Wallet connection cancelled." : e.message, true);
  } finally {
    lock(false);
  }
}
function warn(message) {
  stale = true;
  document.body.classList.add("offline");
  el("warning").textContent = message;
  el("warning").hidden = false;
  el("network").textContent = "Stale data";
  lock(busy);
}
async function snapshot(op, retries = 3) {
  // Capture the reviewed version before a wallet prompt can pause this tab.
  const reviewed = op && state?.report ? {
    "X-Expected-Block": state.report.blockHash,
    "X-Expected-Seats": String(state.wallets.length),
  } : {};
  let extras = {};
  try {
    if (op) extras = await walletHeaders(op);
  } catch (error) {
    throw Object.assign(
      new Error(
        error.code === 4001
          ? "Wallet request cancelled. No signature sent."
          : error.message,
      ),
      { walletOnly: true },
    );
  }
  const r = await fetch(op ? "/" + encodeURIComponent(op) : "/state", {
    method: op ? "POST" : "GET",
    cache: "no-store",
    signal: AbortSignal.timeout(9000),
    headers: op
      ? {
          "X-AidLock": "local",
          "X-Receipt": digest,
          "X-Round": state.contract,
          ...reviewed,
          ...extras,
        }
      : {},
  });
  if (!op && r.status === 409 && retries > 0) {
    await new Promise((resolve) =>
      setTimeout(resolve, (4 - retries) * 150 + Math.random() * 100),
    );
    return snapshot(null, retries - 1);
  }
  if (op && [400, 409].includes(r.status)) {
    const { error, conflict } = await r.json();
    throw Object.assign(Error(error || "Check the current round and retry."), {
      conflict,
      walletOnly: true,
    });
  }
  if (!r.ok) throw Error("Could not verify campaign state.");
  return r.json();
}
async function request(op, background = false) {
  const version = actionVersion;
  // A foreground action supersedes any pending refresh, including its errors.
  const superseded = () => background && version !== actionVersion;
  try {
    if (op) {
      const before = await snapshot();
      if (
        before.contract !== state?.contract ||
        before.audit.block !== state.audit.block ||
        before.closed !== state.closed ||
        before.report?.blockHash !== state.report?.blockHash ||
        JSON.stringify(before.wallets) !== JSON.stringify(state.wallets) ||
        JSON.stringify(before.partners) !== JSON.stringify(state.partners) ||
        before.audit.warnings.length > 0
      ) {
        render(before);
        if (before.audit.warnings.length)
          warn("Ledger check failed. Review audit.");
        notify("Campaign updated elsewhere. Review before retrying.", true);
        return;
      }
    }
    const s = await snapshot(op);
    if (superseded()) return;
    const changed =
      stale ||
      s.contract !== state?.contract ||
      s.audit.block !== state.audit.block ||
      JSON.stringify(s.wallets) !== JSON.stringify(state.wallets) ||
      JSON.stringify(s.partners) !== JSON.stringify(state.partners) ||
      s.closed !== state.closed;
    stale = false;
    readTime = Date.now();
    el("warning").hidden = true;
    document.body.classList.remove("offline");
    if (changed || !background) render(s);
    el("sync").textContent = isReplay ? "Recorded data · No live updates" :
      "Last checked " + new Date().toLocaleTimeString();
    if (s.audit.warnings.length)
      warn("Ledger check failed. Review the audit before continuing.");
    if (op) {
      const failed = !["Advance 1h", "End review"].includes(op) && !s.log[0].ok;
      const reason =
        op.startsWith("Claim") && s.partners.some((x) => x.won)
          ? "Voucher already used."
          : op.startsWith("Pay")
            ? s.partners.some((x) => x.settled)
              ? "Already paid."
              : s.partners.some((p) => p.won && [1, 2].includes(p.delivery))
                ? "Waiting for the beneficiary to confirm delivery."
                : "Two approvals required."
            : "Check permissions and campaign status.";
      notify(
        failed
          ? op + " reverted. " + reason + " No funds moved."
          : op + " confirmed.",
        failed,
      );
    }
  } catch (e) {
    if (superseded()) return;
    if (e.walletOnly) {
      if (e.conflict) {
        await request();
        throw Error("Another tab changed the campaign. Check the updated details before retrying.");
      }
      throw e;
    }
    warn(
      op
        ? "Outcome unknown. Refresh and check history before retrying."
        : "Connection interrupted. Balances may be stale. Refresh to reconnect.",
    );
    if (!background) throw e;
  }
}
function ask(title, body, op) {
  const d = el("confirm");
  el("question").textContent = title;
  el("consequence").textContent = body;
  const details = el("authorization");
  details.replaceChildren();
  if (op) {
    for (const [key, value] of signingDetails(state, op, sessionWallet?.address)) {
      const term = document.createElement("dt");
      const description = document.createElement("dd");
      term.textContent = key;
      description.textContent = value;
      details.append(term, description);
    }
  }
  details.hidden = !op;
  d.returnValue = "cancel";
  return new Promise((resolve) => {
    d.onclose = () => resolve(d.returnValue === "yes");
    d.showModal();
  });
}
el("file").onchange = (e) =>
  run(async () => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    if (!f.size || f.size > 10485760)
      throw Error(
        "Choose a nonempty file up to 10 MB. Previous selection retained.",
      );
    await select(await f.arrayBuffer(), f.name);
  });
el("copy-rpc").onclick = () => copyRpcUrl(el("rpc-url"), el("copy-status"), navigator);
document.onclick = (e) => {
  if (e.target.closest("#skip")) {
    e.preventDefault();
    el("main-title").focus();
    return;
  }
  const link = e.target.closest("a");
  if (link?.hash && link.href === location.href) {
    e.preventDefault();
    window.scrollTo(0, 0);
    return;
  }
  const b = e.target.closest("button");
  if (!b || b.closest("dialog")) return;
  run(async () => {
    if (b.id === "trace") return openTrace();
    if (b.dataset.rebuild) {
      if (view !== "verify") {
        history.pushState(null, "", "#verify");
        route();
      }
      el("history-block").value = b.dataset.rebuild;
      return verifyInBrowser("history");
    }
    if (b.id === "history-run") return verifyInBrowser("history");
    if (b.id === "save-rebuilt" && rebuiltReport)
      return saveJson(
        rebuiltReport,
        "AidLock-settlement-" + rebuiltReport.block + ".json",
      );
    if (b.id === "verify-live" || b.id === "verify-altered")
      return verifyInBrowser(b.id === "verify-altered" ? "altered" : "live");
    if (b.id === "fund-help") {
      el("fund-guide").showModal();
      return;
    }
    if (b.id === "page-prev" || b.id === "page-next") {
      historyPage += b.id === "page-next" ? 1 : -1;
      activity();
      el("history-title").focus({ preventScroll: true });
      el("activity-panel").scrollIntoView({ block: "start" });
      return;
    }
    if (b.id === "clear-filters") {
      resetHistoryView();
      el("filter").value = "All outcomes";
      el("search").value = "";
      activity();
      el("search").focus();
      return;
    }
    if (b.id === "reverts") {
      el("filter").value = "Reverted";
      el("search").value = "";
      history.pushState(null, "", "#activity");
      route();
      for (const item of el("log").querySelectorAll("details"))
        item.open = true;
      el("activity-panel").scrollIntoView({ block: "start" });
      return;
    }
    if (b.id === "wallet-toggle") {
      const open = b.getAttribute("aria-expanded") !== "true";
      b.setAttribute("aria-expanded", String(open));
      el("wallet-panel").hidden = !open;
      return;
    }
    if (b.id === "jump" || b.dataset.proof) {
      const proofs = b.dataset.proof?.split(",");
      const page = proofs ? "activity" : "overview";
      if (view !== page) {
        history.pushState(null, "", "#" + page);
        route();
      }
      let target;
      if (proofs) {
        linkedProofs = proofs;
        el("filter").value = "All outcomes";
        el("search").value = "";
        activity();
        for (const entry of el("log").querySelectorAll("details")) {
          entry.open = proofs.includes(entry.dataset.hash);
          if (entry.open && !target) target = entry;
        }
      } else target = el(b.dataset.target);
      if (!target)
        return notify("Transaction unavailable. Refresh the round.", true);
      if (!target.matches("button")) target.tabIndex = -1;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "center" });
      return;
    }
    if (b.id === "inspect-network") return showNetworkCheck();
    if (b.id === "connect") {
      if (stale) throw Error("Refresh the campaign before connecting.");
      return connectExternal();
    }
    if (b.id === "disconnect") return detachExternal();
    if (b.id === "network-help") {
      el("rpc-url").value = location.origin + "/rpc";
      el("copy-status").textContent = "";
      el("help").showModal();
      return;
    }
    if (["export", "download-report", "download-anchor"].includes(b.id)) {
      const compact = b.id !== "export",
        anchor = b.id === "download-anchor";
      const expectedContract = state?.contract;
      await request();
      if (
        compact &&
        (!state.report || expectedContract !== state.contract || stale)
      )
        throw Error(
          "Report unavailable. Check the round and ledger before exporting.",
        );
      let payload = compact ? state.report : state;
      if (anchor) {
        const { chainId, contract, deployment, block, blockHash } = payload;
        payload = { chainId, contract, deployment, block, blockHash };
      }
      saveJson(
        payload,
        (anchor
          ? "AidLock-anchor-"
          : compact
            ? "AidLock-settlement-"
            : "AidLock-block-") +
          state.audit.block +
          ".json",
      );
      return;
    }
    if (b.id === "sample") return original();
    if (b.id === "edit") return selectSample(true);
    if (b.id === "reset") {
      if (
        !(await ask(
          "Start a new round?",
          state?.persistent
            ? "This permanently replaces the saved campaign. Export the audit first. An export cannot restore the chain."
            : "This discards the local chain and its history. Export the audit first if you need a copy.",
        ))
      )
        return;
      await original();
      return request("New round");
    }
    const op = b.dataset.op;
    if (
      op === "Issue V07" &&
      !el("wallet-panel").hidden &&
      !(await ask(
        "Issue without holder confirmation?",
        "This voucher can be paid with two reviewer approvals alone. Cancel and choose a holder wallet to require delivery confirmation.",
      ))
    )
      return;
    if (
      op === "Dispute delivery" &&
      !(await ask(
        "Report a missing kit?",
        "The dispute is public. Payment stays locked. You can confirm delivery later if the kit arrives before the deadline.",
          op,
      ))
    )
      return;
    if (
      op === "Confirm delivery" &&
      !(await ask(
        "Did you receive the kit?",
        "Confirm only after receiving it and checking the sealed receipt. This decision is final. Two reviewers must also approve.",
          op,
      ))
    )
      return;
    if (op === "Issue to MetaMask") {
      const wallet = sessionWallet;
      if (
        !wallet?.provider ||
        !(await ask(
          "Issue V07 to this account?",
          wallet.address +
            " will control consent and delivery. Reconnect this same test account after refreshing. No deposit is needed.",
        ))
      )
        return;
      if (wallet !== sessionWallet)
        throw Error("Wallet changed. Check the account and retry.");
    }
    if (
      op === "Issue to holder" &&
      !(await ask(
        "Issue V07 to this tab?",
        "This tab must sign consent and confirm delivery before payout. Refreshing or closing it loses access. Use fictional data only.",
      ))
    )
      return;
    if (state?.holderWallet && /^(Allow|Revoke) [AB]$/.test(op)) {
      const revoke = op.startsWith("Revoke");
      if (
        !(await ask(
          (revoke ? "Revoke consent for NGO " : "Allow NGO ") +
            op.slice(-1) +
            "?",
          revoke
            ? "Sign a revocation. It takes effect when confirmed, provided the voucher is still unused."
            : "Sign permission for one kit for up to ten minutes, ending earlier if the campaign closes.",
          op,
        ))
      )
        return;
    }
    if (
      op?.startsWith("Seal ") &&
      !(await ask(
        "Seal this receipt?",
        fileName +
          " will be locked to this batch. The digest cannot be replaced.",
      ))
    )
      return;
    if (
      op === "Advance 1h" &&
      !(await ask(
        "Close the redemption window?",
        "Advancing the test clock ends claims for both NGOs. Existing batches can still settle.",
      ))
    )
      return;
    if (
      op === "End review" &&
      !(await ask(
        "End the review period?",
        "This advances the local clock to the cutoff. Unconfirmed deliveries and batches with fewer than two approvals will no longer qualify for payment.",
      ))
    )
      return;
    if (op === "Sign") {
      const batch = state.partners.find((p) => p.won);
      if (
        !batch ||
        digest !== batch.receipt ||
        !(await ask(
          "Sign as R" + (mySeat(state) + 1) + "?",
          "Approve " + batch.amount + " test wei for NGO " +
            (state.partners[0].won ? "A" : "B") +
            " against " +
            fileName +
            " in this local round. This vote cannot be undone.",
          op,
        ))
      )
        return;
    }
    if (op) notify("Waiting for the local chain…");
    await request(op);
  });
};
async function poll() {
  if (busy || polling || document.hidden || Date.now() - readTime < 1500) return;
  polling = true;
  try {
    await request(null, true);
  } finally {
    polling = false;
  }
}
if (!isReplay) {
  setInterval(poll, 4000);
  document.addEventListener("visibilitychange", poll);
}
route();
run(async () => {
  await original();
  await request();
  if (isReplay && view === "verify") {
    const block = new URLSearchParams(location.search).get("block");
    if (block && state?.log.some(row => String(row.block) === block)) {
      el("history-block").value = block;
      await verifyInBrowser("history");
    } else if (block !== null) notify("That recorded action is unavailable.", true);
  }
});

function saveJson(payload, filename) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
  );
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
