import {
  Transaction,
  getAddress,
  ZeroAddress,
  sha256,
  toUtf8Bytes,
} from "ethers";
import { setup, mine, voucher } from "../chain.mjs";
import { audit } from "../audit.mjs";

export const sample = "AidLock | Flood relief | V07 | kits=1";
export const digest = sha256(toUtf8Bytes(sample));
export async function createRound(addresses) {
  const reviewers = addresses.map(getAddress);
  if (
    reviewers.length !== 3 ||
    new Set(reviewers).size !== 3 ||
    reviewers.includes(ZeroAddress)
  )
    throw Error("Three different reviewers required");
  const chain = await setup(100n, reviewers);
  const { contract: c, provider, actors, as } = chain;
  const ngo = actors[1].address;
  try {
    await mine(as(6).issue(voucher, actors[7].address));
    await mine(as(7).authorize(voucher, ngo, (await chain.now()) + 600));
    await mine(as(1).redeem(voucher));
    await mine(as(1).seal(digest));
  } catch (e) {
    await chain.close();
    throw e;
  }
  const submit = (raw) => relayVote(chain, reviewers, ngo, digest, raw);
  async function snapshot() {
    const balances = await Promise.all(
      ["available", "reserved", "paid", "refunded"].map(async (k) =>
        Number(await c[k]()),
      ),
    );
    const report = await audit(chain, balances);
    const batch = await c.batches(ngo);
    return {
      contract: c.target,
      ngo,
      reviewers,
      receipt: batch.receipt,
      votes: Number(batch.votes),
      settled: batch.settled,
      balances,
      report,
    };
  }
  return {
    submit,
    snapshot,
    withdraw: () => mine(as(1).withdraw({ gasLimit: 300000 })),
    close: chain.close,
  };
}

// Both local applications enforce the same restricted transaction envelope.
export async function relayVote(chain, reviewers, ngo, digest, raw) {
  const { contract: c, provider } = chain;
  const data = c.interface.encodeFunctionData("approve", [ngo, digest]);

  const tx = Transaction.from(raw);
  if (!tx.isSigned() || !reviewers.includes(tx.from))
    throw Error("Unregistered reviewer");
  if (
    tx.chainId !== 1337n ||
    tx.type !== 0 ||
    tx.to !== c.target ||
    tx.value !== 0n ||
    tx.data !== data ||
    tx.gasPrice !== 3000000000n ||
    tx.gasLimit !== 200000n ||
    tx.nonce !== 0
  )
    throw Error("Unexpected approval details");
  if (await c.voted(ngo, tx.from)) throw Error("Already voted");
  if ((await c.batches(ngo)).settled) throw Error("Already settled");
  return mine(provider.broadcastTransaction(raw));
}
