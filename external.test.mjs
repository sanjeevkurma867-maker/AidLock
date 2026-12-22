import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as ethers from "ethers";
import { setup, mine, voucher, receipt } from "./chain.mjs";
const { approvalMessage, signExternal } = new Function(
  readFileSync("ui/external.js", "utf8") +
    ";return {approvalMessage,signExternal}",
)();
const user = ethers.Wallet.createRandom();
const deployment = ethers.id("fixture");
const provider = {
  async request({ method, params }) {
    if (method === "eth_accounts") return [user.address];
    if (method === "eth_chainId") return "0x539";
    if (method === "eth_getTransactionReceipt")
      return {
        transactionHash: deployment,
        status: "0x1",
        contractAddress: user.address,
      };
    assert.equal(method, "eth_signTypedData_v4");
    assert.equal(params[0], user.address);
    const data = JSON.parse(params[1]);
    return user.signTypedData(
      data.domain,
      { Approval: data.types.Approval },
      data.message,
    );
  },
};
test("External reviewer signs a receipt and cannot vote again through either method", async (t) => {
  const s = await setup(100n, [
    user.address,
    ethers.Wallet.createRandom().address,
    ethers.Wallet.createRandom().address,
  ]);
  t.after(s.close);
  const { contract: c, actors, as } = s;
  const ngo = actors[1].address;
  await mine(as(6).issue(voucher, actors[7].address));
  await mine(as(7).authorize(voucher, ngo, (await s.now()) + 600));
  await mine(as(1).redeem(voucher));
  await mine(as(1).seal(receipt));
  const submit = (raw) => {
    const sig = ethers.Signature.from(raw);
    return mine(as(9).approveSigned(ngo, receipt, sig.v, sig.r, sig.s));
  };
  const { domain, types, message } = approvalMessage(
    c.target,
    ngo,
    receipt,
    10,
  );
  for (const [d, m] of [
    [{ chainId: 1 }, {}],
    [{ verifyingContract: ngo }, {}],
    [{}, { ngo: actors[2].address }],
    [{}, { amountWei: 20 }],
    [{}, { receipt: ethers.id("other") }],
  ]) {
    const invalid = await user.signTypedData({ ...domain, ...d }, types, {
      ...message,
      ...m,
    });
    await assert.rejects(submit(invalid), (e) => e.code === "CALL_EXCEPTION");
  }
  const headers = await signExternal(
    {
      provider: {
        request: (q) =>
          q.method === "eth_getTransactionReceipt"
            ? s.provider.send(q.method, q.params)
            : provider.request(q),
      },
      address: user.address,
    },
    { contract: c.target, report: { deployment: s.deployment } },
    { address: ngo, receipt, amount: "10" },
    ethers,
  );
  const raw = headers["X-Approval"];
  await submit(raw);
  await assert.rejects(submit(raw), (e) => e.code === "CALL_EXCEPTION");
  await assert.rejects(
    mine(
      c
        .connect(user.connect(s.provider))
        .approve(ngo, receipt, { gasLimit: 200000 }),
    ),
    (e) => e.code === "CALL_EXCEPTION",
  );
  assert.equal((await c.batches(ngo)).votes, 1n);
  assert.equal(await c.voted(ngo, user.address), true);
});
test("Wallet cancellation, changed account and wrong chain stop signing", async () => {
  const run = (override) =>
    signExternal(
      {
        address: user.address,
        provider: { request: (req) => override(req) ?? provider.request(req) },
      },
      { contract: user.address, report: { deployment } },
      { address: user.address, receipt, amount: "10" },
      ethers,
    );
  await assert.rejects(
    run((q) => (q.method === "eth_accounts" ? [] : null)),
    /Account changed/,
  );
  await assert.rejects(
    run((q) => (q.method === "eth_chainId" ? "0x1" : null)),
    /1337/,
  );
  await assert.rejects(
    run((q) =>
      q.method === "eth_signTypedData_v4"
        ? Promise.reject(Object.assign(Error("Cancelled"), { code: 4001 }))
        : null,
    ),
    { code: 4001 },
  );
});

test("Same chain ID with a different deployment stops before the signature prompt", async () => {
  let prompts = 0;
  const impostor = {
    request(q) {
      if (q.method === "eth_getTransactionReceipt")
        return {
          transactionHash: deployment,
          status: "0x1",
          contractAddress: ethers.ZeroAddress,
        };
      if (q.method === "eth_signTypedData_v4") prompts++;
      return provider.request(q);
    },
  };
  await assert.rejects(
    signExternal(
      { provider: impostor, address: user.address },
      { contract: user.address, report: { deployment } },
      { address: user.address, receipt, amount: "10" },
      ethers,
    ),
    /exact RPC URL/,
  );
  assert.equal(prompts, 0);
});

function walletFixture(override = () => undefined) {
  const calls = [];
  const listeners = new Map();
  const injected = {
    isMetaMask: true,
    on: (event, fn) => listeners.set(event, fn),
    removeListener: (event, fn) => {
      if (listeners.get(event) === fn) listeners.delete(event);
    },
    request(q) {
      calls.push(q.method);
      const answer = override(q, listeners, calls);
      if (answer !== undefined) return answer;
      if (q.method === "eth_requestAccounts") return [user.address];
      return provider.request(q);
    },
  };
  const round = { contract: user.address, report: { deployment }, wallets: [] };
  const app = new Function(
    "window", "walletLibrary", "state", "notify", "render",
    readFileSync("ui/external.js", "utf8") + "\n" +
      readFileSync("ui/wallet.js", "utf8") +
      "\nlet stale = false; return {inspectNetwork,connectExternal,active:()=>!!sessionWallet,expire:()=>stale=true}",
  )({ ethereum: injected }, async () => ethers, round, () => {}, () => {});
  return { ...app, injected, round, calls, listeners };
}

test("Network diagnostics only read chain and campaign, even without an account", async () => {
  const f = walletFixture();
  await assert.rejects(f.inspectNetwork(null, f.round, ethers), /unavailable/);
  await f.inspectNetwork(f.injected, f.round, ethers);
  assert.deepEqual(f.calls, ["eth_chainId", "eth_getTransactionReceipt", "eth_chainId"]);
  assert.equal(f.active(), false);
});

test("Wrong network, mid-check switch and unrelated campaign stop before account access", async () => {
  for (const fault of ["network", "switch", "campaign"]) {
    const f = walletFixture(({ method }, _, calls) => {
      if (method === "eth_chainId" &&
          (fault === "network" || (fault === "switch" && calls.length > 1)))
        return "0x1";
      if (fault === "campaign" && method === "eth_getTransactionReceipt") return null;
    });
    await assert.rejects(f.connectExternal(), /1337|exact RPC/);
    assert.equal(f.calls.includes("eth_requestAccounts"), false);
    assert.equal(f.active(), false);
  }
});

test("Switch during final wallet lookup discards the connection and listeners", async () => {
  for (const event of ["accountsChanged", "chainChanged", "disconnect"]) {
    const f = walletFixture(({ method }, listeners) => {
      if (method === "eth_getTransactionReceipt") listeners.get(event)?.();
    });
    await assert.rejects(f.connectExternal(), /disconnected|changed/);
    assert.equal(f.active(), false);
    assert.equal(f.listeners.size, 0);
    assert.equal(f.calls.includes("eth_signTypedData_v4"), false);
  }
});

test("A stalled wallet read releases the UI with retry guidance", async () => {
  const read = new Function(
    readFileSync("ui/external.js", "utf8") + ";return walletRead",
  )();
  await assert.rejects(
    read({ request: () => new Promise(() => {}) }, { method: "eth_chainId" }, 10),
    /timed out/,
  );
});

const signingDetails = new Function(
  readFileSync("ui/wallet.js", "utf8") + ";return signingDetails",
)();
const reviewRound = {
  audit: { chainId: "1337" }, contract: "campaign", holderWallet: "holder",
  wallets: ["reviewer"], voucher: "voucher",
  partners: [{ address: "first", nonce: "1" },
    { address: "second", nonce: "3", won: true, amount: "25", receipt: "sealed" }],
};
test("consent preview identifies the chosen partner, signer and nonce", () => {
  for (const op of ["Allow A", "Revoke B"]) {
    const fields = Object.fromEntries(signingDetails(reviewRound, op));
    assert.equal(fields.Beneficiary, "holder");
    assert.equal(fields["NGO " + op.at(-1)], op === "Allow A" ? "first" : "second");
    assert.equal(fields["Consent nonce"], op === "Allow A" ? "1" : "3");
    assert.equal(fields["Voucher ID"], "voucher");
    assert.equal(fields.Contract, "campaign");
  }
});
test("a dispute does not present the receipt as accepted", () => {
  const no = Object.fromEntries(signingDetails(reviewRound, "Dispute delivery"));
  const yes = Object.fromEntries(signingDetails(reviewRound, "Confirm delivery"));
  assert.equal(no.Delivery, "Not received");
  assert.equal(no["Sealed receipt"], undefined);
  assert.equal(yes["Sealed receipt"], "sealed");
  assert.equal(yes["NGO B"], "second");
});
test("review preview uses the exact batch amount and excludes holder identifiers", () => {
  assert.throws(() => signingDetails(reviewRound, "Sign", "stranger"), /signer/);
  const fields = Object.fromEntries(signingDetails(reviewRound, "Sign", "reviewer"));
  assert.equal(fields.Reviewer, "reviewer");
  assert.equal(fields["Batch value"], "25 test wei");
  assert.equal(fields["Sealed receipt"], "sealed");
  assert.equal(fields["Voucher ID"], undefined);
});

test("Campaign changes cancel wallet access before a prompt, during it or at final lookup", async () => {
  for (const phase of ["preflight", "prompt", "final"]) {
    const f = walletFixture(({ method }, _, calls) => {
      const prompted = calls.includes("eth_requestAccounts");
      if (phase === "preflight" && method === "eth_getTransactionReceipt")
        f.round.report.deployment = ethers.id("replacement");
      if (phase === "prompt" && method === "eth_requestAccounts")
        f.expire();
      if (phase === "final" && prompted && method === "eth_getTransactionReceipt")
        f.round.audit = { warnings: ["Outdated"] };
    });
    await assert.rejects(f.connectExternal(), /Refresh and reconnect/);
    assert.equal(f.calls.includes("eth_requestAccounts"), phase !== "preflight");
    assert.equal(f.active(), false);
    assert.equal(f.listeners.size, 0);
  }
});

test("Network setup copies the displayed port or selects it for manual copying", async () => {
  const copy = new Function(readFileSync("ui/external.js", "utf8") + ";return copyRpcUrl")();
  const events = [], status = {};
  const field = { value: "http://127.0.0.1:4491/rpc",
    focus: () => events.push("focus"), select: () => events.push("select") };
  await copy(field, status, { clipboard: { writeText: value => events.push(value) } });
  assert.deepEqual(events, [field.value]);
  assert.match(status.textContent, /copied/);
  for (const browser of [{}, { clipboard: { writeText: async () => { throw Error("Denied"); } } }]) {
    events.length = 0;
    await copy(field, status, browser);
    assert.deepEqual(events, ["focus", "select"]);
    assert.match(status.textContent, /selected/);
  }
});
