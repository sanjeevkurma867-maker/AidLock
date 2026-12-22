// Only read operations. The RPC URL comes from the operator, never a report.
import {
  Interface,
  getAddress,
  getCreateAddress,
  isHexString,
  ZeroAddress,
  toQuantity,
  keccak256,
} from "ethers";
import { artifact, expectedRuntime } from "./compile.mjs";
import { verifyReport } from "./verify-report.mjs";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const roleNames = [
  "ngoA",
  "ngoB",
  "reviewer1",
  "reviewer2",
  "reviewer3",
  "issuer",
];
function ensure(ok, message) {
  if (!ok) throw Error(message);
}
function address(value) {
  const a = getAddress(value);
  ensure(a !== ZeroAddress, "Empty address");
  return a;
}
function amount(value) {
  ensure(
    typeof value === "string" &&
      /^[1-9][0-9]{0,77}$/.test(value) &&
      BigInt(value) < 2n ** 256n,
    "Use a positive integer wei string",
  );
  return BigInt(value);
}
async function network(url, expected) {
  ensure(
    typeof expected === "string" && /^[1-9][0-9]*$/.test(expected),
    "Provide the expected chain ID in decimal",
  );
  const endpoint = new URL(url);
  ensure(
    endpoint.protocol === "https:" ||
      (endpoint.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)),
    "Use HTTPS or local HTTP",
  );
  let seq = 0;
  async function rpc(method, ...params) {
    const id = ++seq;
    const r = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      signal: AbortSignal.timeout(12000),
      redirect: "error",
    });
    ensure(r.ok, "RPC unavailable");
    const data = await r.json();
    ensure(
      data.id === id && !data.error && data.result != null,
      "Cannot read " + method,
    );
    return data.result;
  }
  ensure(
    BigInt(await rpc("eth_chainId")).toString() === expected,
    "Wrong chain ID",
  );
  return rpc;
}
function campaign(config) {
  const { chainId, deadline } = config;
  ensure(chainId !== "1", "Ethereum mainnet disabled");
  const sponsor = address(config.sponsor),
    roles = roleNames.map((k) => address(config[k]));
  ensure(
    new Set([...roles, sponsor]).size === 7,
    "Sponsor and six roles must be distinct",
  );
  const price = amount(config.priceWei),
    deposit = amount(config.depositWei);
  ensure(
    deposit >= price && deposit % price === 0n,
    "Fund a whole number of kits",
  );
  ensure(Number.isSafeInteger(deadline) && deadline > 0, "Invalid deadline");
  const data =
    "0x" +
    artifact.evm.bytecode.object +
    new Interface(artifact.abi).encodeDeploy([roles, price, deadline]).slice(2);
  const tx = { from: sponsor, data, value: toQuantity(deposit) };
  return { chainId, deadline, sponsor, roles, price, deposit, data, tx };
}
export async function preview(config, url) {
  const { chainId, deadline, sponsor, roles, price, deposit, data, tx } = campaign(config);
  const rpc = await network(url, chainId);
  const head = await rpc("eth_getBlockByNumber", "latest", false);
  const now = Number(BigInt(head.timestamp));
  ensure(
    Number.isSafeInteger(deadline) && deadline >= now + 300,
    "Deadline must be at least five minutes after the latest block",
  );
  const [gas, rate, balance] = await Promise.all([
    rpc("eth_estimateGas", tx),
    rpc("eth_gasPrice"),
    rpc("eth_getBalance", sponsor, head.number),
  ]);
  const cost = BigInt(gas) * BigInt(rate);
  ensure(
    BigInt(balance) >= deposit + cost,
    "Test sponsor cannot cover deposit and estimated gas",
  );
  return {
    chainId,
    block: head.number,
    gasUnits: BigInt(gas).toString(),
    estimatedFeeWei: String(cost),
    kits: String(deposit / price),
    creationHash: keccak256(data),
    deadline,
    roles: Object.fromEntries(roleNames.map((name, i) => [name, roles[i]])),
    unsigned: { ...tx, chainId: toQuantity(BigInt(chainId)) },
  };
}
// Audit the actual mined transaction against the original campaign file.
// The preview's fee estimate and submission window do not apply retroactively.
export async function checkDeployment(config, url, deployment) {
  ensure(isHexString(deployment, 32), "Invalid deployment transaction");
  const { chainId, deadline, sponsor, roles, price, deposit, data } = campaign(config);
  const rpc = await network(url, chainId);
  const [tx, receipt] = await Promise.all([
    rpc("eth_getTransactionByHash", deployment),
    rpc("eth_getTransactionReceipt", deployment),
  ]);
  ensure(tx.hash === deployment && receipt.transactionHash === deployment &&
    tx.to === null && receipt.to === null && receipt.status === "0x1",
    "Expected a successful direct deployment");
  ensure(address(tx.from) === sponsor && address(receipt.from) === sponsor,
    "Sponsor differs from campaign");
  ensure(BigInt(tx.value) === deposit, "Deposit differs from campaign");
  ensure(tx.input === data, "Code, roles, price or deadline differ from campaign");
  const contract = address(receipt.contractAddress);
  ensure(contract === getCreateAddress({ from: sponsor, nonce: tx.nonce }),
    "Unexpected deployed address");
  const tag = receipt.blockNumber;
  const block = Number(BigInt(tag));
  ensure(Number.isSafeInteger(block) && block > 0 && toQuantity(block) === tag &&
    tx.blockNumber === tag && tx.blockHash === receipt.blockHash &&
    tx.transactionIndex === receipt.transactionIndex, "Inconsistent deployment position");
  const header = await rpc("eth_getBlockByNumber", tag, false);
  ensure(header.number === tag && header.hash === receipt.blockHash &&
    isHexString(header.hash, 32) &&
    header.transactions?.[Number(BigInt(receipt.transactionIndex))] === deployment,
    "Deployment absent from selected block");
  ensure(BigInt(header.timestamp) < BigInt(deadline), "Campaign closed before deployment");
  const code = await rpc("eth_getCode", contract, tag);
  ensure(isHexString(code) && code !== "0x", "Missing deployed code");
  const reviewDeadline = BigInt(deadline) + 86400n;
  const expectedCode = expectedRuntime({
    sponsor, issuer: roles[5], price, deposit, deadline, reviewDeadline,
  });
  ensure(code.toLowerCase() === expectedCode, "Runtime differs from compiled AidLock");
  const abi = new Interface(artifact.abi);
  const checks = [
    ["sponsor", sponsor], ["issuer", roles[5]], ["price", price],
    ["deposit", deposit], ["deadline", BigInt(deadline)],
    ["reviewDeadline", reviewDeadline],
    ...roles.slice(0, 2).map(a => ["partner", true, [a]]),
    ...roles.slice(2, 5).map(a => ["reviewer", true, [a]]),
  ];
  // Keep concurrent calls bounded even when a public endpoint is slow.
  for (let i = 0; i < checks.length; i += 3) {
    await Promise.all(checks.slice(i, i + 3).map(async ([name, expected, args = []]) => {
      const call = { to: contract, data: abi.encodeFunctionData(name, args) };
      const raw = await rpc("eth_call", call, tag);
      ensure(abi.decodeFunctionResult(name, raw)[0] === expected,
        "Contract setting differs: " + name);
    }));
  }
  const reference = { chainId, contract, deployment, block, blockHash: header.hash };
  const report = await reconstruct(reference, url);
  ensure(report.depositWei === String(deposit), "Deployment accounting mismatch");
  return {
    schema: "aidlock/deployment-v1", reference,
    creationHash: keccak256(data), runtimeHash: keccak256(code),
    priceWei: String(price), kits: String(deposit / price), deadline,
    gasUsed: String(BigInt(receipt.gasUsed)),
    executionFeeWei: receipt.effectiveGasPrice == null ? null :
      String(BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice)),
    report,
  };
}
export async function reconstruct(
  { chainId, contract, deployment, block, blockHash },
  url,
) {
  ensure(isHexString(deployment, 32), "Invalid deployment transaction");
  contract = address(contract);
  ensure(
    Number.isSafeInteger(block) && block > 0,
    "Provide a positive block number",
  );
  const rpc = await network(url, chainId);
  const head = await rpc("eth_getBlockByNumber", toQuantity(block), false);
  ensure(BigInt(head.number) === BigInt(block), "Unexpected block");
  if (blockHash !== undefined)
    ensure(blockHash === head.hash, "Block hash mismatch");
  return verifyReport.reconstruct(
    {
      schema: "aidlock/settlement-v1",
      chainId,
      contract,
      deployment,
      block,
      blockHash: head.hash,
    },
    url,
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const [, , action, file] = process.argv;
    ensure(
      ["preview", "reconstruct", "check-deployment"].includes(action) &&
        file &&
        process.env.AIDLOCK_RPC,
      "Set AIDLOCK_RPC and supply preview, reconstruct or check-deployment plus a JSON filename",
    );
    const config = JSON.parse(readFileSync(file, "utf8"));
    const command = { preview, reconstruct, "check-deployment": checkDeployment }[action];
    const result = await command(config, process.env.AIDLOCK_RPC, process.argv[4]);
    console.log(JSON.stringify(result, null, 2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
