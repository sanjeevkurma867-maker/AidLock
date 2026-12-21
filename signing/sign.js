import { Wallet, Interface, sha256, toUtf8Bytes } from "./ethers.js";
const wallet = Wallet.createRandom();
const el = (id) => document.getElementById(id);
const sample = "AidLock | Flood relief | V07 | kits=";
let state,
  busy = false,
  online = false;
el("address").textContent = wallet.address;
function render(s) {
  const index = s.reviewers.indexOf(wallet.address);
  if (s.contract !== state?.contract) el("attest").checked = false;
  state = s;
  const events = s.report?.history ?? [];
  const votes = events.filter((x) => x.event === "Approved");
  const voted = (a) => votes.some((x) => x.fields.reviewerAddress === a);
  el("seats").textContent = s.reviewers.length + " / 3";
  el("count").textContent = (s.votes || 0) + " / 2";
  el("paid").textContent = (s.balances?.[2] ?? 0) + " wei";
  el("reserved").textContent = (s.balances?.[1] ?? 0) + " wei";
  el("identity").textContent =
    index < 0
      ? "This tab’s test wallet"
      : "Reviewer " + (index + 1) + " · This tab";
  el("register").innerHTML = [0, 1, 2]
    .map((i) => {
      const a = s.reviewers[i];
      return (
        '<div class="item"><div class="row"><b>Reviewer ' +
        (i + 1) +
        '</b><span class="ok">' +
        (!a ? "Open seat" : voted(a) ? "Approved" : "Joined") +
        "</span></div><code>" +
        (a || "Waiting for a browser wallet") +
        "</code></div>"
      );
    })
    .join("");
  el("guide").textContent = !s.contract
    ? index < 0
      ? "Join with this temporary wallet. Use a different tab for each reviewer."
      : "Keep this tab open. Join the remaining seats in separate tabs."
    : index < 0
      ? "All seats taken. You can inspect this round."
      : voted(wallet.address)
        ? "Your approval is recorded."
        : s.settled
          ? "This payment is complete."
          : "Check the sample receipt before signing.";
  el("join").hidden = index >= 0 || !!s.contract;
  el("join").disabled = busy || !online;
  el("open").hidden = !!s.contract;
  el("inspect").hidden = !s.contract;
  const text = sample + (el("alter").checked ? "2" : "1");
  const digest = sha256(toUtf8Bytes(text));
  el("invoice").textContent = text;
  el("sealed").textContent = s.receipt || "";
  el("local").textContent = digest;
  const matches = s.receipt === digest;
  el("match").textContent = matches
    ? "Receipt matches the sealed record."
    : "Mismatch. Signing is blocked.";
  el("match").className = matches ? "ok" : "bad";
  const eligible =
    index >= 0 && !voted(wallet.address) && !s.settled && s.votes < 2;
  el("check").hidden = el("vote").hidden = !eligible;
  el("attest").disabled = !matches;
  const valid = online && !busy && s.report?.warnings.length === 0;
  el("vote").disabled = !(valid && matches && eligible && el("attest").checked);
  el("pay").disabled = !(valid && s.votes >= 2 && !s.settled);
  el("settle").textContent = s.settled
    ? "Paid once. 90 test wei remain in escrow."
    : s.votes >= 2
      ? "Two reviewers approved. The local NGO account can collect."
      : "Payment locked until two votes are confirmed.";
  if (s.contract) {
    el("proof").textContent =
      s.report.warnings.join(" ") ||
      "Ledger reconciled · Block " + s.report.block;
    el("history").innerHTML =
      "<code>" +
      s.contract +
      "</code>" +
      [...events]
        .reverse()
        .map(
          (e) =>
            '<div class="item"><b>' +
            e.event +
            " · Block " +
            e.block +
            "</b><code>" +
            e.hash +
            "</code></div>",
        )
        .join("");
  } else {
    el("proof").textContent =
      "The sample batch is prepared when all three seats are filled.";
    el("history").textContent = "";
  }
}
async function sync(action) {
  if (busy) return;
  busy = true;
  if (state) render(state);
  try {
    const headers = { "X-AidLock": "local" };
    if (action === "join") headers["X-Address"] = wallet.address;
    if (action === "vote") {
      const data = new Interface([
        "function approve(address,bytes32)",
      ]).encodeFunctionData("approve", [
        state.ngo,
        sha256(toUtf8Bytes(sample + "1")),
      ]);
      headers["X-Signed"] = await wallet.signTransaction({
        type: 0,
        chainId: 1337,
        nonce: 0,
        gasPrice: 3000000000n,
        gasLimit: 200000n,
        value: 0,
        to: state.contract,
        data,
      });
    }
    const response = await fetch("/" + (action || "state"), {
      method: action ? "POST" : "GET",
      headers,
      signal: AbortSignal.timeout(10000),
    });
    const s = await response.json();
    if (!response.ok) throw Error(s.error);
    online = true;
    el("message").textContent = "";
    render(s);
  } catch (e) {
    online = false;
    el("message").className = "bad";
    el("message").textContent = e.message + " Rechecking the local chain…";
  } finally {
    busy = false;
    if (state) render(state);
  }
}
for (const key of ["join", "pay", "vote"]) el(key).onclick = () => sync(key);
el("reset").onclick = () => {
  if (confirm("Clear this signing round for all tabs?")) sync("reset");
};
el("alter").onchange = () => {
  el("attest").checked = false;
  render(state);
};
el("attest").onchange = () => render(state);
sync();
setInterval(() => {
  if (!document.hidden) sync();
}, 3000);
window.addEventListener("focus", () => sync());
