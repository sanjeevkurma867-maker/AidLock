import { readFileSync } from "node:fs";
import { createVerifier } from "./verification.mjs";
import { pathToFileURL } from "node:url";
import {
  Interface,
  AbiCoder,
  getAddress,
  isHexString,
  toQuantity,
} from "ethers";
import { artifact } from "./compile.mjs";
import { makeReport } from "./report.mjs";

export const verifyReport = createVerifier(
  { Interface, AbiCoder, getAddress, isHexString, toQuantity },
  artifact,
  makeReport,
);

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const [, , file, url = "http://127.0.0.1:4398/rpc"] = process.argv;
    if (!file)
      throw Error("Usage: npm run check:report -- REPORT.json [RPC_URL]");
    const r = await verifyReport(JSON.parse(readFileSync(file, "utf8")), url);
    console.log(
      "MATCH at block " +
        r.block +
        " on chain " +
        r.chainId +
        " · " +
        r.contract,
    );
    console.log(
      "Paid " +
        r.balancesWei.paid +
        " wei · refunded " +
        r.balancesWei.refunded +
        " wei · held " +
        r.heldWei +
        " wei",
    );
    console.log(
      "Verified against the selected RPC node. Physical delivery is outside this check.",
    );
  } catch (e) {
    console.error("NOT VERIFIED: " + e.message);
    process.exitCode = 1;
  }
}
