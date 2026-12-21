// Local demo only. Keep the node's generated test seed outside the repository.
import {
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  existsSync,
  rmSync,
} from "node:fs";
import { randomBytes, createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { artifact } from "./compile.mjs";
const fingerprint = (text) => createHash("sha256").update(text).digest("hex");
const build = fingerprint(artifact.evm.bytecode.object);
export function recovery(port) {
  const root = join(
    process.env.AIDLOCK_HOME || join(homedir(), ".aidlock-local"),
    String(port),
  );
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const file = join(root, "campaign.json");
  let current;
  function read() {
    if (!existsSync(file)) {
      if (existsSync(join(root, "initialized")))
        throw Error("Missing campaign checkpoint");
      return;
    }
    const { payload, checksum } = JSON.parse(readFileSync(file, "utf8"));
    if (typeof payload !== "string" || fingerprint(payload) !== checksum)
      throw Error("Damaged campaign checkpoint");
    current = JSON.parse(payload);
    if (
      current.build !== build ||
      !/^[a-f0-9]{32}$/.test(current.id) ||
      !existsSync(join(root, current.id, "CURRENT"))
    )
      throw Error("Campaign database or contract build mismatch");
    return current;
  }
  function options(saved) {
    const id = saved?.id ?? randomBytes(16).toString("hex");
    const seed = saved?.seed ?? randomBytes(32).toString("hex");
    return { id, seed, dbPath: join(root, id), saved };
  }
  async function save(s, data) {
    const { id, seed } = s.storage;
    const head = await s.provider.getBlock("latest");
    const next = {
      build,
      id,
      seed,
      head: head.hash,
      contract: s.contract.target,
      deployment: s.deployment,
      offset: s.offset,
      ...data,
    };
    const payload = JSON.stringify(next);
    if (current && JSON.stringify(current) === payload) return;
    writeFileSync(
      file + ".tmp",
      JSON.stringify({ payload, checksum: fingerprint(payload) }),
      { mode: 0o600, flush: true },
    );
    renameSync(file + ".tmp", file);
    if (!current)
      writeFileSync(join(root, "initialized"), "1", { mode: 0o600 });
    const old = current;
    current = next;
    if (old && old.id !== id)
      rmSync(join(root, old.id), { recursive: true, force: true });
  }
  return { read, options, save };
}
