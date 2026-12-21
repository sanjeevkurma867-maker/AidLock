import solc from "solc";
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
        outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
      },
    }),
  ),
);
if (output.errors?.length)
  throw Error(output.errors.map((x) => x.formattedMessage).join("\n"));
export const artifact = output.contracts["AidLock.sol"].AidLock;
