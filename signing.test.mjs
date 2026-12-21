import { test } from "node:test";
import assert from "node:assert/strict";
import { Wallet, Interface, id } from "ethers";
import { createRound } from "./signing/round.mjs";
const wallets = Array.from({ length: 4 }, () => Wallet.createRandom());
const addresses = wallets.slice(0, 3).map((w) => w.address);
test("Signing round requires three distinct test addresses", async () => {
  await assert.rejects(
    createRound([...addresses.slice(0, 2), addresses[0]]),
    /different/,
  );
});
test("Wallet approvals bind the reviewer to a receipt, NGO, network and campaign", async (t) => {
  const round = await createRound(addresses);
  t.after(round.close);
  const { contract, ngo, receipt } = await round.snapshot();
  const data = (target, hash) =>
    new Interface(["function approve(address,bytes32)"]).encodeFunctionData(
      "approve",
      [target, hash],
    );
  const sign = (i, overrides = {}) =>
    wallets[i].signTransaction({
      type: 0,
      nonce: 0,
      chainId: 1337,
      gasPrice: 3000000000n,
      gasLimit: 200000n,
      to: contract,
      value: 0,
      data: data(ngo, receipt),
      ...overrides,
    });
  await assert.rejects(round.submit(await sign(3)), /Unregistered/);
  for (const change of [
    { chainId: 1 },
    { value: 1 },
    { to: ngo },
    { data: data(contract, receipt) },
    { data: data(ngo, id("changed")) },
  ]) {
    await assert.rejects(round.submit(await sign(0, change)), /Unexpected/);
  }
  const raw = await sign(0);
  await round.submit(raw);
  await assert.rejects(round.submit(raw), /Already voted/);
  await assert.rejects(round.withdraw(), (e) => e.receipt?.status === 0);
  assert.deepEqual((await round.snapshot()).balances, [90, 10, 0, 0]);
  await round.submit(await sign(2));
  await round.withdraw();
  await assert.rejects(round.submit(await sign(1)), /settled/);
  const result = await round.snapshot();
  assert.deepEqual(result.balances, [90, 0, 10, 0]);
  assert.deepEqual(result.report.warnings, []);
  assert.deepEqual(
    result.report.history
      .filter((x) => x.event === "Approved")
      .map((x) => x.fields.reviewerAddress),
    [addresses[0], addresses[2]],
  );
});
