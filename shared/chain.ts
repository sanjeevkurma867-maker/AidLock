// Everything the app reads comes straight from the contract through a public node.
import {
  BaseError, ContractFunctionRevertedError, createPublicClient, decodeErrorResult, defineChain, fallback, http,
  formatLog, parseEventLogs, toHex, type Address, type Hex, type Log, type PublicClient,
} from "viem";
import { batchAbi, batonAbi, testRupeeAbi } from "./abi.ts";
import { orderId, STAGE, STATE, type Call, type Net, type Terms } from "./protocol.ts";

export type BatonEvent = ReturnType<typeof readEvents>[number];
export const readEvents = (logs: Log[]) => parseEventLogs({ abi: batonAbi, logs });

export const chainOf = (net: Net) =>
  defineChain({
    id: net.chainId, name: net.name, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [net.rpcUrl] } },
  });

export class Chain {
  readonly net: Net;
  readonly client: PublicClient;

  constructor(net: Net, origin = "") {
    this.net = net;
    const node = (url: string) => http(url, { retryCount: 4, retryDelay: 400, batch: { batchSize: 20 } });
    const first = node(net.rpcUrl.startsWith("/") ? origin + net.rpcUrl : net.rpcUrl);
    this.client = createPublicClient({
      chain: chainOf(net), transport: net.backup ? fallback([first, node(net.backup)]) : first,
      pollingInterval: net.chainId === 31337 ? 500 : 1_200,
    }) as PublicClient;
  }

  async now(): Promise<number> {
    return Number((await this.client.getBlock({ blockTag: "latest" })).timestamp);
  }

  /** Waits for chain time, which can lag or lead the clock on this device. */
  async until(time: number, tick?: (left: number) => void): Promise<void> {
    for (;;) {
      const left = time - (await this.now());
      tick?.(Math.max(0, left));
      if (left <= 0) return;
      // Count down here, and ask the node again only when the time should be up.
      const end = Date.now() + left * 1000;
      while (Date.now() < end) {
        await new Promise((r) => setTimeout(r, Math.min(500, end - Date.now())));
        tick?.(Math.max(1, Math.ceil((end - Date.now()) / 1000)));
      }
    }
  }

  async order(t: Terms) {
    const o = await this.client.readContract({
      address: this.net.baton, abi: batonAbi, functionName: "getOrder", args: [orderId(this.net, t)],
    });
    return { ...o, state: STATE[o.state], stage: STAGE[o.stage] };
  }

  balance = (who: Address) =>
    this.client.readContract({ address: this.net.token, abi: testRupeeAbi, functionName: "balanceOf", args: [who] });
  /** The money behind a carrier or a seller, how much of it is covering parcels, and their public record. */
  account = (who: Address) =>
    this.client.readContract({ address: this.net.baton, abi: batonAbi, functionName: "account", args: [who] });

  /** How many times somebody has asked for their bond back. */
  asked = (who: Address) =>
    this.client.readContract({ address: this.net.baton, abi: batonAbi, functionName: "nonces", args: [who] });

  /** Asks the live contract what it would do, without sending anything. Null means it would accept. */
  async refusal(call: Call, from?: Address): Promise<string | null> {
    try {
      await this.client.call({ to: call.to, data: call.data, account: from });
      return null;
    } catch (e) {
      return explain(e);
    }
  }

  async receipt(hash: Hex) {
    const r = await this.client.waitForTransactionReceipt({ hash, timeout: 90_000 });
    if (r.status !== "success") throw new Error("The transaction was mined but failed.");
    return { hash, block: Number(r.blockNumber), gas: r.gasUsed, events: readEvents(r.logs) };
  }

  /** Every event for one order, up to the one that closes it. */
  async history(id: Hex, fromBlock: number): Promise<BatonEvent[]> {
    const last = Number(await this.client.getBlockNumber({ cacheTime: 0 }));
    const found: Log[] = [];
    // Public nodes refuse to search far in one go. Most take 2,000 blocks, and some only 200.
    let page = 2000;
    for (let from = fromBlock; from <= last && from < fromBlock + 1_000_000; ) {
      const starts = Array.from({ length: 10 }, (_, i) => from + i * page).filter((at) => at <= last);
      try {
        const pages = await Promise.all(starts.map((at) => this.client.request({
          method: "eth_getLogs",
          params: [{
            address: this.net.baton, topics: [null, id], fromBlock: toHex(at), toBlock: toHex(Math.min(at + page - 1, last)),
          }],
        })));
        found.push(...pages.flat().map((l) => formatLog(l)));
      } catch (e) {
        if (page <= 200) throw e;
        page = 200;
        continue;
      }
      if (readEvents(found).some(closes)) break;
      from += starts.length * page;
    }
    return readEvents(found);
  }
}

/** The last thing that can happen to an order. If the buyer is found responsible, a payout still follows. */
const closes = (e: BatonEvent) =>
  ["Cancelled", "Finalized", "ReturnReceived"].includes(e.eventName) ||
  (e.eventName === "Resolved" && (e.args.toBuyer > 0n || e.args.fromBond > 0n));

const said: Record<string, (a: readonly unknown[]) => string> = {
  BadSignature: ([who]) =>
    who === "seal" ? "The seal on the box did not sign this." : `The ${who} did not sign this.`,
  BadReceipt: ([why]) => `This receipt does not count: ${why}.`,
  BadTerms: ([what]) => `These terms are not allowed: ${what}.`,
  NotOnRoute: () => "That person is not on the route the seller agreed to.",
  BondTooLow: () => "There is not enough free money in that bond.",
  TooEarly: () => "It is too early for that.",
  TooLate: () => "The deadline has passed.",
  WrongState: () => "The order is not at that stage.",
  NotAllowed: () => "The contract does not allow that.",
};

/** Turns a revert into a sentence. */
export function explain(e: unknown): string {
  if (e instanceof BaseError) {
    const reverted = e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    if (reverted?.data) return sentence(reverted.data.errorName, reverted.data.args ?? []);
    const withData = e.walk((x) => typeof (x as { data?: unknown }).data === "string") as { data?: Hex } | null;
    if (withData?.data && withData.data.length >= 10) return explainData(withData.data);
    return e.shortMessage;
  }
  return e instanceof Error ? e.message : String(e);
}

export function explainData(data: Hex): string {
  try {
    const d = decodeErrorResult({ abi: [...batonAbi, ...testRupeeAbi, ...batchAbi], data });
    return sentence(d.errorName, (d.args ?? []) as readonly unknown[]);
  } catch {
    return "The contract refused.";
  }
}

const sentence = (name: string, args: readonly unknown[]) =>
  name === "Error" ? `${args[0]}.` : (said[name]?.(args) ?? `The contract refused (${name}).`);
