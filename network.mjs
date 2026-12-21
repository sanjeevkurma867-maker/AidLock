// Only read operations. The RPC URL comes from the operator, never a report.
import {
  Interface,
  getAddress,
  isHexString,
  ZeroAddress,
  toQuantity,
  keccak256,
} from "ethers";
import { artifact } from "./compile.mjs";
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
export async function preview(config, url) {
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
  const rpc = await network(url, chainId);
  const head = await rpc("eth_getBlockByNumber", "latest", false);
  const now = Number(BigInt(head.timestamp));
  ensure(
    Number.isSafeInteger(deadline) && deadline >= now + 300,
    "Deadline must be at least five minutes after the latest block",
  );
  const data =
    "0x" +
    artifact.evm.bytecode.object +
    new Interface(artifact.abi).encodeDeploy([roles, price, deadline]).slice(2);
  const tx = { from: sponsor, data, value: toQuantity(deposit) };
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
      ["preview", "reconstruct"].includes(action) &&
        file &&
        process.env.AIDLOCK_RPC,
      "Set AIDLOCK_RPC and supply preview or reconstruct plus a JSON filename",
    );
    const config = JSON.parse(readFileSync(file, "utf8"));
    const result = await (action === "preview" ? preview : reconstruct)(
      config,
      process.env.AIDLOCK_RPC,
    );
    console.log(JSON.stringify(result, null, 2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
