import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Wallet, Signature, id, ZeroHash } from "ethers";
import { setup, mine, voucher } from "./chain.mjs";
const consentMessage = new Function(
  readFileSync("ui/consent.js", "utf8") + ";return consentMessage",
)();

test("Signed permission is bound to the beneficiary, campaign, chain, voucher, NGO and expiry", async (t) => {
  const s = await setup();
  t.after(s.close);
  const holder = Wallet.createRandom(),
    other = Wallet.createRandom(),
    ngo = s.actors[1].address;
  await mine(s.as(6).issue(voucher, holder.address));
  const until = (await s.now()) + 600;
  const { types, domain, message } = consentMessage(
    { contract: s.contract.target, voucher },
    { address: ngo, nonce: "0" },
    until,
  );
  const sign = async (wallet, d = {}, m = {}) =>
    Signature.from(
      await wallet.signTypedData({ ...domain, ...d }, types, {
        ...message,
        ...m,
      }),
    );
  const relay = async (sig) =>
    s
      .as(9)
      .authorizeSigned.staticCall(voucher, ngo, until, sig.v, sig.r, sig.s);
  for (const sig of [
    await sign(other),
    await sign(holder, { chainId: 1 }),
    await sign(holder, { verifyingContract: ngo }),
    await sign(holder, {}, { voucher: id("different") }),
    await sign(holder, {}, { ngo: s.actors[2].address }),
    await sign(holder, {}, { until: until + 1 }),
    await sign(holder, {}, { nonce: 1 }),
  ])
    await assert.rejects(relay(sig), /holder or partner/);
  await assert.rejects(
    s
      .as(9)
      .authorizeSigned.staticCall(
        id("unissued"),
        ngo,
        until,
        27,
        ZeroHash,
        ZeroHash,
      ),
    /holder or partner/,
  );
  const valid = await sign(holder);
  await relay(valid);
  await s.advance(601);
  await assert.rejects(relay(valid), /expiry/);
  assert.equal(await s.contract.consentNonce(voucher, ngo), 0n);
});

test("A direct revocation cancels a previously signed but unsubmitted grant", async (t) => {
  const s = await setup();
  t.after(s.close);
  const holder = Wallet.createRandom(),
    ngo = s.actors[1].address;
  await mine(
    s.actors[9].sendTransaction({
      to: holder.address,
      value: 10000000000000000n,
    }),
  );
  await mine(s.as(6).issue(voucher, holder.address));
  const until = (await s.now()) + 600;
  const { types, domain, message } = consentMessage(
    { contract: s.contract.target, voucher },
    { address: ngo, nonce: "0" },
    until,
  );
  const {
    v,
    r,
    s: part,
  } = Signature.from(await holder.signTypedData(domain, types, message));
  await mine(
    s.contract.connect(holder.connect(s.provider)).authorize(voucher, ngo, 0),
  );
  await assert.rejects(
    s.as(9).authorizeSigned.staticCall(voucher, ngo, until, v, r, part),
    /holder or partner/,
  );
  assert.equal(await s.contract.consentNonce(voucher, ngo), 1n);
  assert.equal(await s.contract.consentUntil(voucher, ngo), 0n);
});
