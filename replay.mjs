// For the isolated rehearsal only. Ganache mines each action in its own block.
// A receipt proves failure. A parent-block call explains the earlier state.
import assert from "node:assert/strict";
import { isError } from "ethers";

export async function explainRevert({ provider, contract }, entry) {
  const [tx, receipt, block] = await Promise.all([
    provider.getTransaction(entry.hash),
    provider.getTransactionReceipt(entry.hash),
    provider.getBlock(entry.block),
  ]);
  assert.equal(entry.ok, false);
  assert.equal(receipt.status, 0);
  assert.equal(receipt.hash, entry.hash);
  assert.equal(tx.hash, entry.hash);
  assert.equal(receipt.blockHash, block.hash);
  assert.equal(tx.blockHash, block.hash);
  assert.equal(tx.from, entry.sender);
  assert.equal(tx.to, contract.target);
  assert.equal(tx.value, 0n);
  assert.equal(String(receipt.gasUsed), entry.gas);
  assert.equal(receipt.logs.length, 0);
  assert.deepEqual(block.transactions, [entry.hash]);
  const method = contract.interface.parseTransaction({ data: tx.data }).name;
  assert.ok(["withdraw", "redeem"].includes(method));
  const before = entry.block - 1;
  const read = async (blockTag) =>
    Promise.all([
      ...["available", "reserved", "paid", "refunded"].map((k) =>
        contract[k]({ blockTag }),
      ),
      provider.getBalance(contract.target, blockTag),
    ]);
  const [prior, after] = await Promise.all([read(before), read(entry.block)]);
  assert.deepEqual(after, prior);
  let reason;
  try {
    await provider.call({
      from: tx.from,
      to: tx.to,
      data: tx.data,
      gasLimit: tx.gasLimit,
      blockTag: before,
    });
  } catch (error) {
    if (!isError(error, "CALL_EXCEPTION") || !error.reason) throw error;
    reason = error.reason;
  }
  assert.equal(
    reason,
    method === "withdraw" ? "holder confirmation pending" : "already used",
  );
  return {
    method,
    reason,
    before,
    blockHash: block.hash,
    heldWei: String(prior[4]),
    reservedWei: String(prior[1]),
  };
}
