import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Wallet, Signature, id } from "ethers";
import { setup, mine, receipt } from "./chain.mjs";
import { audit } from "./audit.mjs";
const signDelivery = new Function(
  readFileSync("ui/consent.js", "utf8") + ";return signDelivery",
)();
async function fixture(t, count) {
  const s = await setup();
  t.after(s.close);
  const { actors, contract: c, as, provider } = s;
  const ngo = actors[1].address;
  const users = [];
  for (let i = 0; i < count; i++) {
    const signer = Wallet.createRandom(),
      voucher = id("protected" + i);
    await mine(
      actors[9].sendTransaction({
        to: signer.address,
        value: 10000000000000000n,
      }),
    );
    await mine(as(6).issueProtected(voucher, signer.address));
    await mine(
      c
        .connect(signer.connect(provider))
        .authorize(voucher, ngo, (await s.now()) + 600),
    );
    await mine(as(1).redeem(voucher));
    users.push({ signer, voucher });
  }
  const decision = async (i, received, overrides = {}) => {
    const { signer, voucher } = users[i];
    const round = {
      contract: c.target,
      voucher,
      holderWallet: signer.address,
      audit: { chainId: "1337" },
      partners: [
        {
          won: true,
          delivery: Number(await c.delivery(voucher)),
          address: ngo,
          sealed: true,
          receipt,
        },
      ],
      ...overrides,
    };
    const signed = await signDelivery(
      signer,
      round,
      received,
      round.partners[0].receipt,
    );
    const sig = Signature.from(signed["X-Delivery"]);
    return [voucher, received, sig.v, sig.r, sig.s];
  };
  const approve = async () => {
    await mine(as(1).seal(receipt));
    for (const i of [3, 4]) await mine(as(i).approve(ngo, receipt));
  };
  const check = async (expected) => {
    const values = await Promise.all(
      ["available", "reserved", "paid", "refunded"].map(async (key) =>
        Number(await c[key]()),
      ),
    );
    assert.deepEqual(values, expected);
    assert.deepEqual((await audit(s, values)).warnings, []);
  };
  return { ...s, c, users, ngo, decision, approve, check };
}
test("A disputed kit releases separately while the confirmed kit remains payable", async (t) => {
  const { as, c, ngo, users, decision, approve, advance, check } =
    await fixture(t, 2);
  await mine(as(9).deliverySigned(...(await decision(0, false))));
  await approve();
  const signed = await decision(1, true);
  await assert.rejects(
    c.deliverySigned.staticCall(users[0].voucher, ...signed.slice(1)),
    /holder only/,
  );
  await mine(as(9).deliverySigned(...signed));
  await check([80, 20, 0, 0]);
  await assert.rejects(
    as(1).withdraw.staticCall(),
    /holder confirmation pending/,
  );
  await assert.rejects(c.releaseExpired.staticCall(ngo), /review open/);
  await advance(90001);
  await mine(as(8).releaseExpired(ngo));
  await check([90, 10, 0, 0]);
  await assert.rejects(c.releaseExpired.staticCall(ngo), /not releasable/);
  await mine(as(1).withdraw());
  await mine(as(0).refund());
  await check([0, 0, 10, 90]);
  await assert.rejects(as(1).withdraw.staticCall(), /not payable/);
});
test("Silence cannot authorize payout, including at the exact delivery cutoff", async (t) => {
  const { as, c, provider, ngo, decision, approve, check } = await fixture(
    t,
    1,
  );
  const valid = await decision(0, true);
  await assert.rejects(c.deliverySigned.staticCall(...valid), /seal first/);
  await approve();
  const altered = await decision(0, true, {
    partners: [
      {
        won: true,
        delivery: 1,
        address: ngo,
        sealed: true,
        receipt: id("other"),
      },
    ],
  });
  await assert.rejects(c.deliverySigned.staticCall(...altered), /holder only/);
  const end = Number(await c.reviewDeadline());
  await provider.send("evm_mine", [end - 1]);
  await c.deliverySigned.staticCall(...valid);
  await provider.send("evm_mine", [end]);
  await assert.rejects(
    c.deliverySigned.staticCall(...valid),
    /delivery closed/,
  );
  await mine(as(8).releaseExpired(ngo));
  await assert.rejects(as(1).withdraw.staticCall(), /no confirmed funds/);
  await mine(as(0).refund());
  await check([0, 0, 0, 100]);
});
