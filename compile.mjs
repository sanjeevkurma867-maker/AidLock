import solc from "solc";
import { toBeHex } from "ethers";
import { readFileSync } from "node:fs";
const content = readFileSync(
  new URL("./contracts/AidLock.sol", import.meta.url),
  "utf8",
);
const output = JSON.parse(
  solc.compile(
    JSON.stringify({
      language: "Solidity",
      sources: { "AidLock.sol": { content } },
      settings: {
        optimizer: { enabled: true, runs: 200 },
        evmVersion: "shanghai",
        outputSelection: {
          "*": {
            "": ["ast"],
            "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object",
              "evm.deployedBytecode.immutableReferences"],
          },
        },
      },
    }),
  ),
);
if (output.errors?.length)
  throw Error(output.errors.map((x) => x.formattedMessage).join("\n"));
const compiled = output.contracts["AidLock.sol"].AidLock;
// Keep the dashboard payload unchanged. Runtime templates stay in the CLI.
export const artifact = {
  abi: compiled.abi, evm: { bytecode: compiled.evm.bytecode },
};
const definition = output.sources["AidLock.sol"].ast.nodes.find(
  node => node.nodeType === "ContractDefinition" && node.name === "AidLock",
);
const immutableNames = new Map(definition.nodes
  .filter(node => node.nodeType === "VariableDeclaration" && node.mutability === "immutable")
  .map(node => [String(node.id), node.name]));

// Solidity inserts constructor values into the deployed code. Fill every
// compiler-specified byte range with its expected value, never skip a range.
export function expectedRuntime(values) {
  const { object, immutableReferences } = compiled.evm.deployedBytecode;
  const bytes = Buffer.from(object, "hex");
  for (const [id, offsets] of Object.entries(immutableReferences)) {
    const name = immutableNames.get(id);
    if (!name || !Object.hasOwn(values, name))
      throw Error("Missing immutable setting: " + (name ?? id));
    for (const { start, length } of offsets) {
      const value = Buffer.from(toBeHex(values[name], length).slice(2), "hex");
      if (value.copy(bytes, start) !== length) throw Error("Invalid immutable offset");
    }
  }
  return "0x" + bytes.toString("hex");
}
