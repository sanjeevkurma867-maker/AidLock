import test from "node:test";
import assert from "node:assert/strict";
import * as ethers from "ethers";
import { createVerifier } from "./verification.mjs";
import { makeReport } from "./report.mjs";
import ganache from "ganache";
import { BrowserProvider, Wallet, Contract, Signature, id } from "ethers";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { artifact } from "./compile.mjs";
import { preview, reconstruct, checkDeployment } from "./network.mjs";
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
  const audited = await checkDeployment(config, url, tx.hash);
  assert.equal(audited.reference.contract, contract);
  assert.equal(audited.creationHash, plan.creationHash);
  assert.equal(audited.report.heldWei, "100");
  assert.equal(audited.gasUsed, String(receipt.gasUsed));
  assert.equal(audited.executionFeeWei, String(receipt.fee));
  assert.equal(await provider.getBlockNumber(), receipt.blockNumber);
  await verifyReport(audited.report, url);
  await t.test("deployment CLI emits reusable evidence without RPC URL or account list", async () => {
    const directory = mkdtempSync(join(tmpdir(), "aidlock-check-"));
    try {
      const file = join(directory, "campaign.json");
      writeFileSync(file, JSON.stringify(config));
      const { stdout } = await promisify(execFile)(process.execPath,
        ["network.mjs", "check-deployment", file, tx.hash],
        { env: { ...process.env, AIDLOCK_RPC: url }, timeout: 30000 });
      const evidence = JSON.parse(stdout);
      assert.deepEqual(evidence, audited);
      assert.ok(!stdout.includes(url));
      for (const value of [sponsor.address, issuer.address, r1.address, a.address])
        assert.ok(!stdout.toLowerCase().includes(value.toLowerCase()));
      assert.deepEqual(await reconstruct(evidence.reference, url), evidence.report);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  await t.test("rejects a changed runtime byte despite correct constructor and receipt", async (t) => {
    const read = globalThis.fetch;
    t.mock.method(globalThis, "fetch", async (endpoint, options) => {
      const response = await read(endpoint, options);
      if (JSON.parse(options.body).method !== "eth_getCode") return response;
      const payload = await response.json();
      const code = payload.result;
      payload.result = (code.startsWith("0x00") ? "0x01" : "0x00") + code.slice(4);
      return Response.json(payload);
    });
    await assert.rejects(checkDeployment(config, url, tx.hash), /Runtime differs/);
  });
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
  // Keep the report and storage unchanged. Corrupt only the RPC evidence.
  const topic = c.interface.getEvent("Approved").topicHash;
  const cases = [
    ["missing approval", (logs, i) => logs.splice(i, 1), /lacks authorization/],
    ["duplicated approval", (logs, i) => logs.splice(i, 0, logs[i]), /out-of-order/],
    ["reversed approvals", (logs, i) => {
      [logs[i], logs[i + 1]] = [logs[i + 1], logs[i]];
    }, /out-of-order/],
    ["wrong approval block", (logs, i) => {
      logs[i].blockHash = id("other block");
    }, /position mismatch/],
    ["wrong approval transaction", (logs, i) => {
      logs[i].transactionHash = logs[i + 1].transactionHash;
    }, /position mismatch/],
    ["out-of-range event", (logs, i) => {
      logs[i].blockNumber = ethers.toQuantity(report.block + 1);
    }, /outside requested range/],
    ["overlong consent", (logs) => {
      const consent = c.interface.getEvent("Consent").topicHash;
      logs.find((log) => log.topics[0] === consent).data = ethers.toBeHex(ethers.MaxUint256, 32);
    }, /Invalid consent expiry/],
  ];
  for (const [name, change, error] of cases) {
    await t.test("Rejects " + name, async () => {
      const altered = async (endpoint, options) => {
        const response = await fetch(endpoint, options);
        if (JSON.parse(options.body).method !== "eth_getLogs") return response;
        const payload = await response.json();
        const index = payload.result.findIndex((log) => log.topics[0] === topic);
        assert.ok(index >= 0);
        change(payload.result, index);
        return Response.json(payload);
      };
      await assert.rejects(createVerifier(ethers, artifact, makeReport, altered)(report, url), error);
    });
  }
  await verifyReport(pending, url);
  await t.test("deployment audit remains pinned after payout and expiry", async () => {
    assert.deepEqual(await checkDeployment(config, url, tx.hash), audited);
    assert.equal(await provider.getBlockNumber(), report.block);
  });
  for (const [name, patch, reason] of [
    ["wrong sponsor", { sponsor: relay.address }, /Sponsor differs/],
    ["swapped roles", { ngoA: b.address, ngoB: a.address }, /roles/],
    ["replaced reviewer", { reviewer1: relay.address }, /roles/],
    ["changed issuer", { issuer: relay.address }, /roles/],
    ["changed budget", { depositWei: "200" }, /Deposit differs/],
    ["changed unit price", { priceWei: "20" }, /price/],
    ["changed deadline", { deadline: config.deadline + 1 }, /deadline/],
  ]) {
    await t.test("deployment rejects " + name, async () => {
      await assert.rejects(checkDeployment({ ...config, ...patch }, url, tx.hash), reason);
    });
  }
  await t.test("a payout transaction is not a deployment", async () => {
    await assert.rejects(checkDeployment(config, url, report.transfers[0].transaction), /direct deployment/);
  });
  await assert.rejects(
    verifyReport({ ...report, heldWei: "1" }, url),
    /differs/,
  );
  await assert.rejects(
    reconstruct({ ...anchor, contract: b.address }, url),
    /Deployment/,
  );
});
