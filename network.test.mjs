import test from "node:test";
import assert from "node:assert/strict";
import ganache from "ganache";
import { BrowserProvider, Wallet, Contract, Signature, id } from "ethers";
import { readFileSync } from "node:fs";
import { artifact } from "./compile.mjs";
import { preview, reconstruct } from "./network.mjs";
import { verifyReport } from "./verify-report.mjs";
const { signConsent, signDelivery, approvalMessage } = new Function(
  ["consent", "external"]
    .map((n) => readFileSync("ui/" + n + ".js", "utf8"))
    .join("\n") + "\nreturn {signConsent,signDelivery,approvalMessage}",
)();
test("Portable campaign on isolated chain 31337 with a read-only preview and historical replay", async (t) => {
  const chain = 31337,
    chainId = String(chain);
  const node = ganache.server({
    chain: { chainId: chain, hardfork: "shanghai" },
    logging: { quiet: true },
  });
  await node.listen(0, "127.0.0.1");
  const url = "http://127.0.0.1:" + node.address().port;
  const provider = new BrowserProvider(node.provider, undefined, {
    cacheTimeout: -1,
  });
  provider.pollingInterval = 25;
  t.after(async () => {
    provider.destroy();
    await node.close();
  });
  const [sponsor, a, b, issuer, relay] = await provider.listAccounts();
  const [r1, r2, r3] = Array.from({ length: 3 }, () => Wallet.createRandom());
  const holder = Wallet.createRandom();
  const head = await provider.getBlock("latest");
  const config = {
    chainId,
    sponsor: sponsor.address,
    ngoA: a.address,
    ngoB: b.address,
    reviewer1: r1.address,
    reviewer2: r2.address,
    reviewer3: r3.address,
    issuer: issuer.address,
    priceWei: "10",
    depositWei: "100",
    deadline: head.timestamp + 3600,
  };
  for (const [change, reason] of [
    [{ chainId: "1" }, /mainnet/],
    [{ issuer: a.address }, /distinct/],
    [{ chainId: "1337" }, /Wrong chain/],
    [{ deadline: head.timestamp }, /Deadline/],
    [{ depositWei: "91" }, /whole/],
    [{ priceWei: 1.1 }, /integer/],
  ]) {
    await assert.rejects(preview({ ...config, ...change }, url), reason);
  }
  const plan = await preview(config, url);
  assert.equal(plan.kits, "10");
  assert.equal(await provider.getBlockNumber(), head.number);
  const tx = await sponsor.sendTransaction(plan.unsigned);
  const receipt = await tx.wait();
  const contract = receipt.contractAddress;
  const c = new Contract(contract, artifact.abi, relay);
  assert.equal(await c.issuer(), issuer.address);
  const voucher = id("isolated-network-voucher"),
    digest = id("kit");
  const round = {
    contract,
    voucher,
    holderWallet: holder.address,
    audit: { chainId },
    chainTime: head.timestamp,
    deadline: config.deadline,
    partners: [{ address: a.address, nonce: "0" }],
  };
  const mine = async (p) => (await p).wait();
  const sig = (raw) => {
    const { v, r, s } = Signature.from(raw);
    return [v, r, s];
  };
  await mine(c.connect(issuer).issueProtected(voucher, holder.address));
  await assert.rejects(signConsent(holder, round, "Allow A"), /closed/);
  const grant = await signConsent(holder, round, "Allow A", chain);
  await mine(
    c.authorizeSigned(
      voucher,
      a.address,
      grant["X-Until"],
      ...sig(grant["X-Consent"]),
    ),
  );
  await mine(c.connect(a).redeem(voucher));
  await mine(c.connect(a).seal(digest));
  for (const person of [r1, r2]) {
    const { domain, types, message } = approvalMessage(
      contract,
      a.address,
      digest,
      "10",
      chain,
    );
    await mine(
      c.approveSigned(
        a.address,
        digest,
        ...sig(await person.signTypedData(domain, types, message)),
      ),
    );
  }
  const anchor = {
    chainId,
    contract,
    deployment: tx.hash,
    block: await provider.getBlockNumber(),
  };
  const pending = await reconstruct(anchor, url);
  assert.equal(pending.balancesWei.reserved, "10");
  await assert.rejects(
    reconstruct({ ...anchor, blockHash: id("changed") }, url),
    /Block hash mismatch/,
  );
  await assert.rejects(c.connect(a).withdraw.staticCall());
  Object.assign(round.partners[0], {
    won: true,
    delivery: 1,
    sealed: true,
    receipt: digest,
  });
  const delivery = await signDelivery(holder, round, true, digest, chain);
  await mine(c.deliverySigned(voucher, true, ...sig(delivery["X-Delivery"])));
  await mine(c.connect(a).withdraw());
  await provider.send("evm_increaseTime", [3601]);
  await provider.send("evm_mine", []);
  await mine(c.connect(sponsor).refund());
  const report = await reconstruct(
    { ...anchor, block: await provider.getBlockNumber() },
    url,
  );
  assert.deepEqual(report.balancesWei, {
    paid: "10",
    refunded: "90",
    available: "0",
    reserved: "0",
  });
  await verifyReport(report, url);
  await verifyReport(pending, url);
  await assert.rejects(
    verifyReport({ ...report, heldWei: "1" }, url),
    /differs/,
  );
  await assert.rejects(
    reconstruct({ ...anchor, contract: b.address }, url),
    /Deployment/,
  );
});
