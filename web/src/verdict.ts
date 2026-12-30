// Reads one order back from the chain and says in words what happened to it.
import type { Address, Hex } from "viem";
import type { BatonEvent, Chain } from "../../shared/chain.ts";
import { NO_HASH, showRupees } from "../../shared/protocol.ts";

export type Row = { n: number; time: string; hash: Hex; text: string; strong?: boolean; evidence?: Hex };
export type Loaded = { rows: Row[]; verdict: string; detail: string; money: string; facts: [string, string][] };

const paidBy = ({ toBuyer, fromBond }: { toBuyer: bigint; fromBond: bigint }) => [
  toBuyer && `${showRupees(toBuyer)} went back to the buyer.`,
  fromBond && `${showRupees(fromBond)} came out of their bond for the seller.`,
].filter(Boolean).join(" ");

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const clock = (t: number) => new Date(t * 1000).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "medium", hour12: false });
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export async function readCase(chain: Chain, id: Hex, block: number): Promise<Loaded> {
  const events = await chain.history(id, block);
  const first = events[0];
  if (!first || first.eventName !== "Opened") throw new Error(`${chain.net.name} has no record of that order.`);
  const t = first.args.terms;
  const names = new Map<string, string>([[t.seller, "the seller"], [t.buyer, "the buyer"]]);
  t.route.forEach((a, i) => names.set(a, i === 0 ? "the warehouse" : i === 1 ? "the courier" : `carrier ${i + 1}`));
  t.panel.forEach((a, i) => names.set(a, `reviewer ${i + 1}`));
  const who = (a: Address) => names.get(a) ?? "a funder";

  const blocks = [...new Set(events.map((e) => e.blockNumber))];
  const times = new Map(await Promise.all(
    blocks.map(async (b) => [b, Number((await chain.client.getBlock({ blockNumber: b })).timestamp)] as const),
  ));

  const tell = (e: BatonEvent): [string, boolean?] | null => {
    switch (e.eventName) {
      case "Opened": return [`The buyer paid ${showRupees(t.price)} into the contract. Each carrier locked the same amount from its bond.`];
      case "Cancelled": return ["The seller cancelled, and the buyer got everything back.", true];
      case "Delivered": return [e.args.openedAtDoor
        ? "The buyer opened the box at the door and signed for the item."
        : "The buyer signed for the sealed box."];
      case "Advanced": return [`A funder paid the seller ${showRupees(e.args.amount)}.`];
      case "ReturnCollected": return [`${cap(who(e.args.carrier))} signed for the return and closed the box again. The buyer was refunded ${showRupees(t.price)}.`];
      case "ReturnReceived": return ["The seller signed for the return.", true];
      case "CaseOpened": return [`The contract asked ${who(e.args.holder)} to show a receipt.`];
      case "Passed": return [`${cap(who(e.args.from))} showed a receipt that ${who(e.args.to)} signed at ${new Date(e.args.at * 1000).toLocaleTimeString("en-IN", { hour12: false })}.`];
      case "WrongContents": return [`${cap(who(e.args.reportedBy))} and a carrier signed that the item was wrong and the seal was whole. ${cap(who(e.args.sealedBy))} had closed the box.`];
      case "PanelCalled": return [`${cap(who(e.args.by))} asked the panel to decide.`];
      case "Voted": return [`${cap(who(e.args.reviewer))} named ${who(e.args.responsible)}.`];
      case "Resolved": {
        return [`${cap(who(e.args.responsible))} is responsible. ${paidBy(e.args)}`.trim(), true];
      }
      case "Finalized": return [`The contract paid ${showRupees(e.args.amount)} to ${who(e.args.paidTo)}.`, true];
      default: return null;
    }
  };
  const rows: Row[] = [];
  for (const e of events) {
    const said = tell(e);
    if (!said) continue;
    const evidence = "evidence" in e.args && e.args.evidence !== NO_HASH ? e.args.evidence : undefined;
    rows.push({ n: rows.length, time: clock(times.get(e.blockNumber)!), hash: e.transactionHash, text: said[0], strong: said[1], evidence });
  }

  const settled = events.findLast((e) => e.eventName === "Resolved");
  const returned = events.some((e) => e.eventName === "ReturnReceived");
  const cancelled = events.some((e) => e.eventName === "Cancelled");
  const paid = events.findLast((e) => e.eventName === "Finalized");
  const order = await chain.order(t);
  let verdict = `This order is ${order.state.toLowerCase()}`;
  let detail = order.state === "Closed"
    ? "It ended long after it began, and this page did not read that far. The explorer has the rest."
    : "It has not finished yet. Reload the page to see what has changed.";
  let money = rows.at(-1)?.text ?? "";
  if (settled?.eventName === "Resolved") {
    verdict = `${cap(who(settled.args.responsible))} was responsible`;
    detail = "The contract reached this from the signatures below. Anyone can check it.";
    money = paidBy(settled.args) || (paid && rows.at(-1)?.text) || "No money had to move.";
  } else if (cancelled) {
    verdict = "The seller refunded the buyer";
    detail = "The order was called off before it was delivered, and nobody had to pay.";
  } else if (returned) {
    verdict = "The item went back to the seller";
    detail = "Every handover was signed, so nobody had to pay.";
  } else if (paid) {
    verdict = "The order finished and the seller side was paid";
    detail = "Nobody could show that anyone else was at fault.";
  }
  return {
    rows, verdict, detail, money,
    facts: [
      ["Order", short(id)], ["Price", showRupees(t.price)], ["Sealed weight", `${t.weight} g, give or take ${t.tolerance} g`],
      ["Item", `${short(t.item)}, a salted hash`], ["Seal", short(t.seal)], ["Seller", short(t.seller)],
      ["Buyer", short(t.buyer)], ["Warehouse", short(t.route[0])],
      ...(t.route[1] ? [["Courier", short(t.route[1])] as [string, string]] : []),
      ["Status", order.state],
    ],
  };
}
