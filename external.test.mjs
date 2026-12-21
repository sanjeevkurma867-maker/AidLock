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
