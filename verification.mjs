// The browser and CLI run the same replay. Inputs are JSON values.
export function createVerifier(
  { Interface, AbiCoder, getAddress, isHexString, toQuantity },
  artifact,
  makeReport,
  read = fetch,
) {
  function sameJson(a, b) {
    if (Object.is(a, b)) return true;
    if (
      !a ||
      !b ||
      typeof a !== "object" ||
      typeof b !== "object" ||
      Array.isArray(a) !== Array.isArray(b)
    )
      return false;
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((k) => Object.hasOwn(b, k) && sameJson(a[k], b[k]))
    );
  }
  function check(ok, message) {
    if (!ok) throw Error(message);
  }
  const abi = new Interface(artifact.abi);
  const creation = "0x" + artifact.evm.bytecode.object;
  async function replay(report, url, progress) {
    check(report && typeof report === "object", "Invalid report header");
    const { contract, deployment, block, blockHash } = report;
    check(
      report.schema === "aidlock/settlement-v1" &&
        Number.isSafeInteger(block) &&
        block >= 0 &&
        getAddress(contract) === contract &&
        isHexString(deployment, 32) &&
        isHexString(blockHash, 32),
      "Invalid report header",
    );
    // Only the operator supplies the RPC endpoint. The report cannot select one.
    let index = 0;
    async function rpc(method, ...params) {
      const id = ++index;
      const response = await read(url, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        signal: AbortSignal.timeout(12000),
      });
      check(response.ok, "RPC request failed");
      const payload = await response.json();
      check(
        payload.id === id && !payload.error && payload.result != null,
        "Node cannot confirm " + method,
      );
      return payload.result;
    }
    const tag = toQuantity(block);
    const chainId = BigInt(await rpc("eth_chainId")).toString();
    check(chainId === report.chainId, "Wrong network");
    const headers = new Map();
    async function checkPosition(row) {
      const { blockNumber, blockHash, transactionHash, transactionIndex } = row;
      if (!headers.has(blockNumber))
        headers.set(blockNumber, await rpc("eth_getBlockByNumber", blockNumber, false));
      const header = headers.get(blockNumber);
      check(
        header.number === blockNumber &&
          isHexString(blockHash, 32) && header.hash === blockHash &&
          isHexString(transactionHash, 32) &&
          Array.isArray(header.transactions) &&
          toQuantity(transactionIndex) === transactionIndex &&
          header.transactions[Number(transactionIndex)] === transactionHash,
        "Transaction position mismatch",
      );
      return BigInt(header.timestamp);
    }
    const confirmBlock = async () =>
      check(
        (await rpc("eth_getBlockByNumber", tag, false)).hash === blockHash,
        "Block hash mismatch",
      );
    await confirmBlock();
    progress("block");
    const tx = await rpc("eth_getTransactionByHash", deployment);
    const receipt = await rpc("eth_getTransactionReceipt", deployment);
    check(
      tx.hash === deployment &&
        tx.to === null &&
        receipt.transactionHash === deployment &&
        BigInt(receipt.status) === 1n &&
        getAddress(receipt.contractAddress) === contract &&
        tx.blockHash === receipt.blockHash &&
        tx.blockNumber === receipt.blockNumber &&
        tx.transactionIndex === receipt.transactionIndex &&
        tx.input.startsWith(creation),
      "Deployment does not match compiled AidLock",
    );
    const args = "0x" + tx.input.slice(creation.length);
    const [roles, price, end] = AbiCoder.defaultAbiCoder().decode(
      abi.deploy.inputs,
      args,
    );
    check(
      abi.encodeDeploy([roles, price, end]) === args,
      "Unexpected constructor data",
    );
    const start = Number(BigInt(receipt.blockNumber));
    check(start <= block && block - start < 8192, "Unsupported block range");
    check(await checkPosition(receipt) < end, "Invalid deployment deadline");
    progress("deployment");
    const deposit = BigInt(tx.value),
      history = [],
      batches = new Map(),
      claimed = new Set(),
      issued = new Map(),
      required = new Set(),
      disputed = new Set(),
      permissions = new Map();
    let previous = null;
    let available = deposit,
      reserved = 0n,
      paid = 0n,
      refunded = 0n;
    for (let from = start; from <= block; from += 512) {
      const logs = await rpc("eth_getLogs", {
        address: contract,
        fromBlock: toQuantity(from),
        toBlock: toQuantity(Math.min(block, from + 511)),
      });
      for (const log of logs) {
        check(
          !log.removed && getAddress(log.address) === contract,
          "Unexpected event source",
        );
        const height = Number(log.blockNumber);
        check(
          height >= from && height <= Math.min(block, from + 511) &&
            toQuantity(height) === log.blockNumber &&
            toQuantity(log.logIndex) === log.logIndex,
          "Event outside requested range or invalid index",
        );
        check(
          !previous || height > Number(previous.blockNumber) ||
            (height === Number(previous.blockNumber) &&
              BigInt(log.transactionIndex) >= BigInt(previous.transactionIndex) &&
              BigInt(log.logIndex) > BigInt(previous.logIndex)),
          "Duplicate or out-of-order event",
        );
        previous = log;
        const timestamp = await checkPosition(log);
        const { name: event, args: f } = abi.parseLog(log);
        if (event === "Issued" || event === "Consent")
          check(timestamp < end, "Campaign closed");
        if (["DeliveryConfirmed", "DeliveryDisputed", "Sealed", "Approved"].includes(event))
          check(timestamp < end + 86400n, "Review closed");
        const amount = f.amount;
        const b = batches.get(f.ngo) ?? {
          sum: 0n,
          votes: new Set(),
          pending: new Set(),
        };
        history.push({
          event,
          hash: log.transactionHash,
          fields: { amount: amount?.toString() },
        });
        if (event === "Issued") {
          check(!issued.has(f.voucher), "Repeated issuance");
          issued.set(f.voucher, log.transactionHash);
        } else if (event === "DeliveryRequired") {
          check(
            issued.get(f.voucher) === log.transactionHash &&
              !required.has(f.voucher) &&
              !claimed.has(f.voucher),
            "Invalid protection",
          );
          required.add(f.voucher);
        } else if (
          event === "DeliveryConfirmed" ||
          event === "DeliveryDisputed"
        ) {
          check(
            b.pending.has(f.voucher) && !b.closed && !b.released,
            "Invalid delivery state",
          );
          if (event === "DeliveryConfirmed") {
            check(b.seal === f.receipt, "Wrong delivery receipt");
            b.pending.delete(f.voucher);
          } else {
            check(!disputed.has(f.voucher), "Repeated dispute");
            disputed.add(f.voucher);
          }
        } else if (event === "Consent") {
          check(
            issued.has(f.voucher) &&
              !claimed.has(f.voucher) &&
              roles.slice(0, 2).includes(f.ngo),
            "Invalid consent",
          );
          check(
            f.until === 0n ||
              (f.until > timestamp && f.until <= end && f.until <= timestamp + 900n),
            "Invalid consent expiry",
          );
          permissions.set(f.voucher + f.ngo, f.until);
        } else if (event === "Redeemed") {
          check(
            timestamp < end &&
              (permissions.get(f.voucher + f.ngo) ?? 0n) > timestamp,
            "Claim lacks active holder consent",
          );
          check(
            roles.slice(0, 2).includes(f.ngo) &&
              !claimed.has(f.voucher) &&
              amount === price &&
              !b.seal,
            "Invalid claim",
          );
          claimed.add(f.voucher);
          if (required.has(f.voucher)) b.pending.add(f.voucher);
          b.sum += amount;
          batches.set(f.ngo, b);
          available -= amount;
          reserved += amount;
        } else if (event === "Sealed") {
          check(
            !b.seal && b.sum === amount && amount > 0n && !b.closed,
            "Invalid batch",
          );
          b.seal = f.receipt;
        } else if (event === "Approved") {
          check(
            roles.slice(2, 5).includes(f.reviewerAddress) &&
              b.seal === f.receipt &&
              !b.votes.has(f.reviewerAddress) &&
              !b.closed,
            "Invalid vote",
          );
          b.votes.add(f.reviewerAddress);
        } else if (event === "Paid") {
          check(
            !b.closed &&
              amount > 0n &&
              amount === b.sum &&
              b.votes.size >= 2 &&
              !b.pending.size,
            "Settlement lacks authorization",
          );
          b.closed = true;
          reserved -= amount;
          paid += amount;
        } else if (event === "ReserveReleased") {
          const expected =
            b.votes.size < 2 ? b.sum : BigInt(b.pending.size) * price;
          check(timestamp >= end + 86400n, "Early release");
          check(
            !b.closed && !b.released && amount > 0n && amount === expected,
            "Invalid release",
          );
          b.released = true;
          b.sum -= amount;
          b.pending.clear();
          reserved -= amount;
          available += amount;
        } else if (event === "Refunded") {
          check(timestamp >= end, "Refund before deadline");
          check(amount > 0n && amount === available, "Unexpected refund");
          available -= amount;
          refunded += amount;
        }
        check(available >= 0n && reserved >= 0n, "Negative balance");
      }
    }
    const totals = [available, reserved, paid, refunded];
    for (const [i, name] of [
      "available",
      "reserved",
      "paid",
      "refunded",
    ].entries()) {
      const raw = await rpc(
        "eth_call",
        { to: contract, data: abi.encodeFunctionData(name) },
        tag,
      );
      check(
        abi.decodeFunctionResult(name, raw)[0] === totals[i],
        "Storage mismatch for " + name,
      );
    }
    progress("events");
    const held = BigInt(await rpc("eth_getBalance", contract, tag));
    check(
      held === available + reserved && held + paid + refunded === deposit,
      "Escrow mismatch",
    );
    await confirmBlock();
    progress("escrow");
    return makeReport(contract, deployment, blockHash, {
      block,
      chainId,
      deposit,
      held,
      totals,
      history,
    });
  }
  async function verifyReport(report, url, progress = () => {}) {
    const verified = await replay(report, url, progress);
    check(
      sameJson(verified, report),
      "Report differs from on-chain settlement",
    );
    progress("report");
    return verified;
  }

  // Reconstruction never compares or certifies an uploaded report.
  verifyReport.reconstruct = (anchor, url, progress = () => {}) =>
    replay(anchor, url, progress);
  return verifyReport;
}
