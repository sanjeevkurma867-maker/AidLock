// Breaks the contract on purpose, one small piece at a time, and checks that a test notices.
// A test suite that stays green while the contract is broken would prove nothing.
//   npm run test:mutants            every broken contract, three to five minutes
//   npm run test:mutants -- clock   only the ones with "clock" in their name
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** One file of the contract with the text between `start` and `end` replaced. */
type Mutant = { name: string; start: number; end: number; text: string; file?: string };

const root = resolve(import.meta.dirname, "..");
const BATON = "contracts/src/Baton.sol", TYPES = "contracts/src/Types.sol";
const source = readFileSync(join(root, BATON), "utf8");
const types = readFileSync(join(root, TYPES), "utf8");
const line = (at: number) => source.slice(0, at).split("\n").length;
const short = (s: string) => s.replace(/\s+/g, " ").trim();

/** Mistakes in the ideas behind the contract, written by hand. */
const ideas: Mutant[] = [
  ["the responsible carrier pays nothing", "responsible == t.seller ? 0 : _take(responsible, t.price)", "uint256(0)"],
  ["a bond that is exactly enough is refused", "if (bond[c] - locked[c] >= t.price)", "if (bond[c] - locked[c] > t.price)"],
  ["one debt can eat the cover of another parcel", "uint256 free = bond[party] - locked[party];", "uint256 free = bond[party];"],
  ["every receipt starts the clock again", "+ t.response - o.spent[_player(t, o.holder)];", "+ t.response;"],
  ["two people share one clock", "return who == t.seller ? 0 : _seat(t, who) + 1;", "return who == t.seller ? 0 : 1;"],
  ["a scanner signs for everyone", "d.operator == party && (d.revokedAt", "(d.revokedAt"],
  ["a stolen scanner cannot be stopped", "(d.revokedAt == 0 || at <= d.revokedAt)", "true"],
  ["a company wallet accepts any signature", "return party.code.length != 0 && SignatureChecker.isValidSignatureNow(party, digest, sig);", "return party.code.length != 0;"],
  ["one vote decides", "if (i != seat && (uint256(before) >> (2 * i)) & 3 == named)", "if (i != seat)"],
  ["the buyer of a return can be named", "responsible == t.buyer && o.state != State.Returning", "responsible == t.buyer"],
  ["a buyer who returned a parcel is refunded twice", "state == State.Returning ? 0 : t.price", "t.price"],
].map(([name, from, text]) => {
  const start = source.indexOf(from);
  if (start < 0 || source.indexOf(from, start + 1) >= 0) throw new Error(`"${name}" no longer fits exactly one place in Baton.sol.`);
  return { name, start, end: start + from.length, text };
});

/** Where the bracket that opens at `at` closes. */
function closing(at: number): number {
  for (let i = at, depth = 0; ; ++i) {
    if (source[i] === "(") ++depth;
    if (source[i] === ")" && --depth === 0) return i;
  }
}

/** Splits `a || b(c || d)` into `a` and `b(c || d)`. */
function parts(text: string): string[] {
  const out = [""];
  for (let i = 0, depth = 0; i < text.length; ++i) {
    if (text[i] === "(") ++depth;
    if (text[i] === ")") --depth;
    if (depth === 0 && text.startsWith(" || ", i)) { out.push(""); i += 3; } else out[out.length - 1] += text[i];
  }
  return out;
}

/** Takes one condition out of every `if (...) revert`, and moves every limit in it by one. Any other
 *  `if` gets a wrong answer: always yes, then always no. */
function* questions(): Generator<Mutant> {
  const seen = new Set<number>();
  for (const m of source.matchAll(/\bif \(/g)) {
    const start = m.index + 4, end = closing(m.index + 3);
    const no = /^\s*(\{\s*)?(revert [^;]+);/.exec(source.slice(end + 1));
    if (!no) {
      const name = (answer: string) => `line ${line(start)}, always ${answer}: ${short(source.slice(start, end))}`;
      yield { name: name("yes"), start, end, text: "true" };
      yield { name: name("no"), start, end, text: "false" };
      continue;
    }
    seen.add(end + 1 + no[0].indexOf("revert"));
    const all = parts(source.slice(start, end));
    for (const [i, one] of all.entries()) {
      // Taking money is part of this check. Leave the taking in, and ignore how much there was.
      const rest = one.includes("_take(") ? all.map((p) => (p === one ? p.replace("!=", ">") : p)) : all.filter((_, j) => j !== i);
      yield { name: `line ${line(start)}, never checks: ${short(one)}`, start, end, text: rest.join(" || ") || "false" };
      for (const c of one.matchAll(/ (<=|>=|<|>) /g)) {
        const at = start + all.slice(0, i).join(" || ").length + (i ? 4 : 0) + c.index + 1;
        const text = { "<=": "<", ">=": ">", "<": "<=", ">": ">=" }[c[1]]!;
        yield { name: `line ${line(at)}, ${text} in place of ${c[1]}: ${short(one)}`, start: at, end: at + c[1].length, text };
      }
    }
  }
  for (const m of source.matchAll(/revert [^;]+;/g)) {
    if (!seen.has(m.index)) yield { name: `line ${line(m.index)}, lets it pass: ${m[0]}`, start: m.index, end: m.index + m[0].length, text: "{}" };
  }
}

/** Leaves out one step: something written down, a payment, a check in a function of its own. */
function* steps(): Generator<Mutant> {
  const body = source.indexOf("function open(");
  const step = /(?<=\n\s+(?:if \(.*\) |else |for \(.*\) )*)(?:(?:\([\w.]+(?:, [\w.]+)*\)|[\w.]+(?:\[.*?\])*(?:\.\w+)?) (?:[-+|&]?=) [^;]+|(?:\+\+|--)\w[^;]*|delete [^;]+|_\w+\([^;]*\)|token\.\w+\([^;]*\)|return);/g;
  for (const m of source.matchAll(step)) {
    if (m[0].startsWith("o = ")) continue; // the compiler does not allow this one
    if (m.index > body) yield { name: `line ${line(m.index)}, leaves out: ${short(m[0])}`, start: m.index, end: m.index + m[0].length, text: "{}" };
  }
}

/** Leaves one field out of what people sign, so that it could be changed afterwards. */
function* fields(): Generator<Mutant> {
  const from = types.indexOf("function hash(Terms");
  for (const m of types.matchAll(/keccak256\(abi\.encodePacked\(t\.\w+\)\)|(?<=[ ,])[th]\.\w+(?=[,)\n])/g)) {
    if (m.index < from) continue;
    const what = types.lastIndexOf("function ", m.index);
    const of = /function (\w+)\((\w+)/.exec(types.slice(what))!;
    const name = `not signed in the ${of[1] === "tap" ? "seal's tap" : of[2]}: ${/\.(\w+)\)*$/.exec(m[0])![1]}`;
    yield { name, start: m.index, end: m.index + m[0].length, text: "0", file: TYPES };
  }
}

const only = process.argv[2];
const list = [...ideas, ...questions(), ...steps(), ...fields()].filter((m) => !only || m.name.includes(only));
const work = mkdtempSync(join(tmpdir(), "baton-mutants-"));

function test(dir: string, suites: string): Promise<{ ran: boolean; failed: string[] }> {
  return new Promise((done) => {
    let out = "";
    const p = spawn(join(root, "node_modules/.bin/forge"), ["test", "--root", dir, "--match-contract", suites], {
      // Without the optimizer the contract does the same and compiles several times faster.
      env: { ...process.env, FOUNDRY_OPTIMIZER: "false", FOUNDRY_VIA_IR: "false", FOUNDRY_FUZZ_RUNS: "100", FOUNDRY_INVARIANT_RUNS: "10" },
    });
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("exit", () => {
      done({ ran: /Suite result/.test(out), failed: [...new Set([...out.matchAll(/^\[FAIL.*?\] ?(\w+)\(/gm)].map((x) => x[1]))] });
    });
  });
}

let missed = 0;
let next = 0;
async function worker(_: unknown, i: number) {
  const dir = join(work, String(i));
  mkdirSync(join(dir, "contracts"), { recursive: true });
  for (const f of ["contracts/src", "contracts/test", "foundry.toml"]) cpSync(join(root, f), join(dir, f), { recursive: true });
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
  while (next < list.length) {
    const m = list[next++];
    const file = m.file ?? BATON, whole = m.file ? types : source;
    writeFileSync(join(dir, file), whole.slice(0, m.start) + m.text + whole.slice(m.end));
    // Random play takes longest, so it only runs when nothing else has noticed.
    let r = await test(dir, "^(Rules|Attack|Flow)Test$");
    if (r.ran && !r.failed.length) r = await test(dir, "^(Blame|Solvency)Test$");
    writeFileSync(join(dir, file), whole);
    if (r.failed.length) console.log(`caught  ${m.name}  (${r.failed[0]})`);
    else { ++missed; console.log(`${r.ran ? "MISSED" : "DID NOT COMPILE"}  ${m.name}`); }
  }
}
await Promise.all(Array.from({ length: Math.max(2, Math.min(8, availableParallelism() - 2)) }, worker));
rmSync(work, { recursive: true });
console.log(missed ? `\n${missed} of ${list.length} broken contracts were not caught.` : `\nAll ${list.length} broken contracts were caught.`);
process.exit(missed ? 1 : 0);
