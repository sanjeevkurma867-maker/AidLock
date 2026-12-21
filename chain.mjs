import ganache from "ganache";
import { BrowserProvider, ContractFactory, Contract, id } from "ethers";
import { artifact } from "./compile.mjs";
export { artifact };
export const voucher = id("demo-voucher-07"),
  receipt = id("Sample delivery receipt 07");
export async function setup(funds = 100n, reviewers = null, storage = null) {
  const saved = storage?.saved;
  const rpc = ganache.provider({
    ...(storage
      ? { database: { dbPath: storage.dbPath }, wallet: { seed: storage.seed } }
      : {}),
    logging: { quiet: true },
    chain: { hardfork: "shanghai" },
  });
  const provider = new BrowserProvider(rpc, undefined, { cacheTimeout: -1 });
  provider.pollingInterval = 25;
  const actors = await provider.listAccounts();
  let contract,
    deployment,
    offset = saved?.offset ?? 0;
  if (saved) {
    const head = await provider.getBlock("latest");
    const tx = await provider.getTransactionReceipt(saved.deployment);
    if (
      head.hash !== saved.head ||
      tx?.contractAddress !== saved.contract ||
      tx.from !== actors[0].address ||
      tx.status !== 1
    )
      throw Error("Campaign head or deployment mismatch");
    deployment = saved.deployment;
    contract = new Contract(saved.contract, artifact.abi, actors[0]);
    const correction = Math.max(
      offset,
      head.timestamp - Math.floor(Date.now() / 1000),
    );
    if (correction) await provider.send("evm_increaseTime", [correction]);
    offset = correction;
  } else {
    const roles = actors.slice(1, 7).map((a) => a.address);
    if (reviewers) {
      roles.splice(2, 3, ...reviewers);
      // Isolated test chain gas only. Campaign funds are tracked separately.
      for (const to of reviewers)
        await mine(
          actors[9].sendTransaction({ to, value: 10000000000000000n }),
        );
    }
    const deadline = (await provider.getBlock("latest")).timestamp + 3600;
    contract = await new ContractFactory(
      artifact.abi,
      artifact.evm.bytecode.object,
      actors[0],
    ).deploy(roles, 10, deadline, { value: funds });
    await contract.waitForDeployment();
    deployment = contract.deploymentTransaction().hash;
  }
  const as = (i) => contract.connect(actors[i]);
  const now = async () => (await provider.getBlock("latest")).timestamp;
  const advance = async (seconds) => {
    await provider.send("evm_increaseTime", [seconds]);
    offset += seconds;
    await provider.send("evm_mine", []);
  };
  return {
    storage,
    deployment,
    get offset() {
      return offset;
    },
    contract,
    as,
    actors,
    provider,
    now,
    advance,
    close: async () => {
      provider.destroy();
      await rpc.disconnect();
    },
  };
}
export const mine = async (tx) => (await tx).wait();
