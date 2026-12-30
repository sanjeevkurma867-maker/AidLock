// What people sign, and how it becomes a contract call. The browser, the relay and the tests
// all use this file, so they cannot disagree about the format.
import {
  encodeAbiParameters, encodeFunctionData, encodePacked, hashTypedData, isAddressEqual, keccak256, recoverAddress,
  size, toHex, type Address, type Hex, type LocalAccount,
} from "viem";
import { batchAbi, batonAbi, passkeysAbi, poolAbi, poolsAbi, testRupeeAbi } from "./abi.ts";
import { checkPasskey, type Point, type Signer } from "./passkey.ts";

export type Net = {
  chainId: number;
  name: string;
  rpcUrl: string;
  /** Another public node, for when the first one is busy. */
  backup?: string;
  explorer: string | null;
  baton: Address;
  token: Address;
  batch: Address;
  /** Makes wallets that open with a fingerprint. */
  passkeys: Address;
  /** Makes pools that stand behind a carrier. */
  pools: Address;
  deployBlock: number;
};

export type Terms = {
  seller: Address; buyer: Address; seal: Address;
  price: bigint; cash: boolean; feeBps: number; weight: number; tolerance: number; deliverBy: number;
  returnWindow: number; returnTransit: number; response: number; panelTime: number; panelFee: bigint;
  item: Hex; route: readonly Address[]; panel: readonly [Address, Address, Address]; salt: Hex;
};

export type Handover = {
  order: Hex; from: Address; to: Address; at: number; weight: number; contents: number; newSeal: Address;
  /** Banknotes that changed hands: from the buyer on delivery, to the buyer on a return. */
  cash: bigint; evidence: Hex;
};

export type Receipt = { h: Handover; sealSig: Hex; fromSig: Hex; toSig: Hex };
export type Call = { to: Address; data: Hex };

export const NOBODY: Address = "0x0000000000000000000000000000000000000000";
export const NO_HASH: Hex = `0x${"0".repeat(64)}`;
export const CONTENTS = { notOpened: 0, match: 1, wrong: 2 } as const;
export const STATE = ["None", "Open", "Delivered", "Returning", "Closed"] as const;
export const STAGE = ["None", "Baton", "Panel"] as const;

const types = {
  Terms: [
    { name: "seller", type: "address" }, { name: "buyer", type: "address" }, { name: "seal", type: "address" },
    { name: "price", type: "uint96" }, { name: "cash", type: "bool" }, { name: "feeBps", type: "uint16" },
    { name: "weight", type: "uint32" }, { name: "tolerance", type: "uint32" }, { name: "deliverBy", type: "uint40" },
    { name: "returnWindow", type: "uint32" }, { name: "returnTransit", type: "uint32" },
    { name: "response", type: "uint32" }, { name: "panelTime", type: "uint32" }, { name: "panelFee", type: "uint96" },
    { name: "item", type: "bytes32" }, { name: "route", type: "address[]" }, { name: "panel", type: "address[3]" },
    { name: "salt", type: "bytes32" },
  ],
  Handover: [
    { name: "order", type: "bytes32" }, { name: "from", type: "address" }, { name: "to", type: "address" },
    { name: "at", type: "uint40" }, { name: "weight", type: "uint32" }, { name: "contents", type: "uint8" },
    { name: "newSeal", type: "address" }, { name: "cash", type: "uint96" }, { name: "evidence", type: "bytes32" },
  ],
  Tap: [
    { name: "order", type: "bytes32" }, { name: "from", type: "address" }, { name: "to", type: "address" },
    { name: "at", type: "uint40" },
  ],
  Cancel: [{ name: "order", type: "bytes32" }],
  Escalate: [
    { name: "order", type: "bytes32" }, { name: "holder", type: "address" }, { name: "evidence", type: "bytes32" },
  ],
  Vote: [
    { name: "order", type: "bytes32" }, { name: "accused", type: "address" }, { name: "closesAt", type: "uint40" },
    { name: "responsible", type: "address" },
  ],
  Device: [{ name: "operator", type: "address" }, { name: "device", type: "address" }],
  Withdraw: [{ name: "party", type: "address" }, { name: "amount", type: "uint256" }, { name: "nonce", type: "uint256" }],
} as const;

const payTypes = {
  ReceiveWithAuthorization: [
    { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" },
  ],
} as const;

const domain = (net: Net) =>
  ({ name: "Baton", version: "1", chainId: net.chainId, verifyingContract: net.baton }) as const;
const tokenDomain = (net: Net) =>
  ({ name: "Test Rupee", version: "1", chainId: net.chainId, verifyingContract: net.token }) as const;

export const randomHash = (): Hex => toHex(crypto.getRandomValues(new Uint8Array(32)));
export const text = (s: string): Hex => keccak256(toHex(s));

/** Salted, so nobody can guess the product by hashing a catalogue. */
export const itemHash = (product: string, serial: string, salt: Hex): Hex =>
  keccak256(encodePacked(["string", "string", "bytes32"], [product, serial, salt]));

export const orderId = (net: Net, t: Terms): Hex =>
  hashTypedData({ domain: domain(net), types, primaryType: "Terms", message: t });

export const handoverDigest = (net: Net, h: Handover): Hex =>
  hashTypedData({ domain: domain(net), types, primaryType: "Handover", message: h });

/** The seller offers these terms and each carrier takes them on, all with this signature. */
export const signTerms = (net: Net, who: LocalAccount, t: Terms) =>
  who.signTypedData({ domain: domain(net), types, primaryType: "Terms", message: t });

/** What the giver and the receiver sign: everything they saw. */
export const signHandover = (net: Net, who: LocalAccount, h: Handover) =>
  who.signTypedData({ domain: domain(net), types, primaryType: "Handover", message: h });

const tapOf = ({ order, from, to, at }: Pick<Handover, "order" | "from" | "to" | "at">) => ({ order, from, to, at });

/** What the tag signs. It leaves out the contents, because the tag has to sign before the box is opened. */
export const signTap = (net: Net, seal: LocalAccount, h: Pick<Handover, "order" | "from" | "to" | "at">) =>
  seal.signTypedData({ domain: domain(net), types, primaryType: "Tap", message: tapOf(h) });

/** Checks a signature on this device: 65 bytes from a key in software, or a longer one from a fingerprint. */
export async function signedBy(net: Net, who: Address, digest: Hex, signature: Hex): Promise<boolean> {
  try {
    if (size(signature) !== 65) return checkPasskey(net.passkeys, who, digest, signature);
    return isAddressEqual(await recoverAddress({ hash: digest, signature }), who);
  } catch {
    return false;
  }
}

/** Whether this person offered, or took on, exactly these terms. */
export const signedTerms = (net: Net, t: Terms, who: Address, signature: Hex) => signedBy(net, who, orderId(net, t), signature);

/** Checks one person's signature on a handover, on this device, without asking anyone. */
export const signedHandover = (net: Net, h: Handover, who: Address, signature: Hex) =>
  signedBy(net, who, handoverDigest(net, h), signature);

export const tapped = (net: Net, h: Pick<Handover, "order" | "from" | "to" | "at">, seal: Address, signature: Hex) =>
  signedBy(net, seal, hashTypedData({ domain: domain(net), types, primaryType: "Tap", message: tapOf(h) }), signature);

export async function validReceipt(net: Net, x: Receipt, seal: Address): Promise<boolean> {
  const all = await Promise.all([
    tapped(net, x.h, seal, x.sealSig), signedHandover(net, x.h, x.h.from, x.fromSig),
    signedHandover(net, x.h, x.h.to, x.toSig),
  ]);
  return all.every(Boolean);
}

export const signCancel = (net: Net, who: LocalAccount, order: Hex) =>
  who.signTypedData({ domain: domain(net), types, primaryType: "Cancel", message: { order } });

export const signEscalate = (net: Net, who: LocalAccount, order: Hex, evidence: Hex) =>
  who.signTypedData({ domain: domain(net), types, primaryType: "Escalate", message: { order, holder: who.address, evidence } });

/** Asks for a bond back. It can only ever go to its owner. `used` is how many times they asked before. */
export const signWithdraw = (net: Net, who: LocalAccount, amount: bigint, used: bigint) =>
  who.signTypedData({
    domain: domain(net), types, primaryType: "Withdraw", message: { party: who.address, amount, nonce: used },
  });

export const signVote = (
  net: Net, who: LocalAccount, vote: { order: Hex; accused: Address; closesAt: number; responsible: Address },
) => who.signTypedData({ domain: domain(net), types, primaryType: "Vote", message: vote });

const nonce = (kind: string, ...rest: Hex[]): Hex =>
  keccak256(encodeAbiParameters(
    [{ type: "string" }, ...rest.map(() => ({ type: "bytes32" }) as const)], [kind, ...rest] as never,
  ));
export const advanceNonce = (id: Hex) => nonce("advance", id);
export const claimNonce = (id: Hex, evidence: Hex) => nonce("claim", id, evidence);
export const bondNonce = (salt: Hex) => nonce("bond", salt);

export type Payment = { validBefore: bigint; sig: Hex };

const payment = (net: Net, from: Address, to: Address, value: bigint, validBefore: bigint, forNonce: Hex) => ({
  domain: tokenDomain(net), types: payTypes, primaryType: "ReceiveWithAuthorization" as const,
  message: { from, to, value, validAfter: 0n, validBefore, nonce: forNonce },
});

/** One signature moves the money, and only into Baton or a pool, and only for the purpose in the nonce. */
export async function signPayment(
  net: Net, who: LocalAccount, value: bigint, forNonce: Hex, to: Address = net.baton,
): Promise<Payment> {
  const validBefore = BigInt(Math.floor(Date.now() / 1000) + 86_400);
  return { validBefore, sig: await who.signTypedData(payment(net, who.address, to, value, validBefore, forNonce)) };
}

export const signedPayment = (net: Net, who: Address, value: bigint, forNonce: Hex, p: Payment) =>
  signedBy(net, who, hashTypedData(payment(net, who, net.baton, value, p.validBefore, forNonce)), p.sig);

/** How the buyer says yes: by paying now, or by signing the order and paying at the door. */
export const signOrder = async (net: Net, buyer: LocalAccount, t: Terms): Promise<Payment> =>
  t.cash ? { validBefore: 0n, sig: await signTerms(net, buyer, t) } : signPayment(net, buyer, t.price, orderId(net, t));

export const advanceAmount = (t: Terms): bigint => t.price - (t.price * BigInt(t.feeBps)) / 10_000n;

const baton = (net: Net, functionName: string, args: readonly unknown[]): Call => ({
  to: net.baton,
  data: encodeFunctionData({ abi: batonAbi, functionName, args } as never),
});

export const calls = {
  mint: (net: Net, to: Address, amount: bigint): Call => ({
    to: net.token, data: encodeFunctionData({ abi: testRupeeAbi, functionName: "mint", args: [to, amount] }),
  }),
  addBond: (net: Net, party: Address, amount: bigint, salt: Hex, p: Payment) =>
    baton(net, "addBond", [party, amount, p.validBefore, salt, p.sig]),
  open: (net: Net, t: Terms, sellerSig: Hex, carrierSigs: Hex[], yes: Payment) =>
    baton(net, "open", [t, sellerSig, carrierSigs, yes.validBefore, yes.sig]),
  cancel: (net: Net, t: Terms, sig: Hex) => baton(net, "cancel", [t, sig]),
  confirmDelivery: (net: Net, t: Terms, x: Receipt) => baton(net, "confirmDelivery", [t, x]),
  advance: (net: Net, t: Terms, funder: Address, p: Payment) =>
    baton(net, "advance", [t, funder, p.validBefore, p.sig]),
  finalize: (net: Net, t: Terms) => baton(net, "finalize", [t]),
  collectReturn: (net: Net, t: Terms, x: Receipt) => baton(net, "collectReturn", [t, x]),
  confirmReturn: (net: Net, t: Terms, x: Receipt) => baton(net, "confirmReturn", [t, x]),
  openCase: (net: Net, t: Terms) => baton(net, "openCase", [t]),
  pass: (net: Net, t: Terms, xs: Receipt[]) => baton(net, "pass", [t, xs]),
  reportWrongContents: (net: Net, t: Terms, x: Receipt) => baton(net, "reportWrongContents", [t, x]),
  claimToPanel: (net: Net, t: Terms, evidence: Hex, p: Payment) =>
    baton(net, "claimToPanel", [t, evidence, p.validBefore, p.sig]),
  escalate: (net: Net, t: Terms, evidence: Hex, sig: Hex) => baton(net, "escalate", [t, evidence, sig]),
  vote: (net: Net, t: Terms, seat: number, responsible: Address, sig: Hex) =>
    baton(net, "vote", [t, BigInt(seat), responsible, sig]),
  expire: (net: Net, t: Terms) => baton(net, "expire", [t]),
  withdrawBond: (net: Net, owner: Address, amount: bigint, sig: Hex) => baton(net, "withdrawBond", [owner, amount, sig]),
  /** The wallet for a fingerprint. Making it twice does nothing. */
  createWallet: (net: Net, { x, y }: Point): Call => ({
    to: net.passkeys, data: encodeFunctionData({ abi: passkeysAbi, functionName: "create", args: [x, y] }),
  }),
};

/** A fingerprint's wallet has to exist before the contract can ask it anything. */
export const walletFirst = (net: Net, who: Signer): Call[] => (who.point ? [calls.createWallet(net, who.point)] : []);

const pool = (to: Address, functionName: string, args: readonly unknown[]): Call => ({
  to, data: encodeFunctionData({ abi: poolAbi, functionName, args } as never),
});

/** Standing behind a carrier. */
export const pools = {
  start: (net: Net, carrier: Address, rate: number): Call => ({
    to: net.pools, data: encodeFunctionData({ abi: poolsAbi, functionName: "start", args: [carrier, BigInt(rate)] }),
  }),
  back: (at: Address, from: Address, amount: bigint, salt: Hex, p: Payment) =>
    pool(at, "back", [from, amount, p.validBefore, salt, p.sig]),
  stake: (at: Address, from: Address, amount: bigint, salt: Hex, p: Payment) =>
    pool(at, "stake", [from, amount, p.validBefore, salt, p.sig]),
  leave: (at: Address, who: Address, sig: Hex) => pool(at, "leave", [who, sig]),
  takeOut: (at: Address, who: Address) => pool(at, "takeOut", [who]),
  tidy: (at: Address) => pool(at, "tidy", []),
};
export const backNonce = (salt: Hex) => nonce("back", salt);
export const stakeNonce = (salt: Hex) => nonce("stake", salt);
export const signLeave = (net: Net, who: LocalAccount, at: Address, used: bigint) =>
  who.signTypedData({
    domain: { name: "Baton pool", version: "1", chainId: net.chainId, verifyingContract: at },
    types: { Leave: [{ name: "who", type: "address" }, { name: "nonce", type: "uint256" }] }, primaryType: "Leave",
    message: { who: who.address, nonce: used },
  });

/** Several signed calls as one transaction. Whoever sends it pays the gas and can change nothing. */
export const asOne = (net: Net, list: Call[]): Call =>
  list.length === 1
    ? list[0]
    : { to: net.batch, data: encodeFunctionData({ abi: batchAbi, functionName: "run", args: [list] }) };

/**
 * What to show the contract when it asks who has the parcel. The signature at the end of the trip
 * settles it alone. Without that one, the receipts that lead away from the holder move the baton on.
 */
export function answerCase(
  net: Net, t: Terms, o: { state: string; holder: Address; lastAt: number }, receipts: Receipt[],
): { call: Call; shown: number } | null {
  const forward = o.state === "Open";
  const fresh = receipts
    .filter((x) => x.h.at > o.lastAt && x.h.contents !== CONTENTS.wrong && x.h.newSeal === NOBODY)
    .sort((a, b) => a.h.at - b.h.at);
  const last = fresh.findLast((x) => isAddressEqual(x.h.to, forward ? t.buyer : t.seller));
  if (last) return { call: forward ? calls.confirmDelivery(net, t, last) : calls.confirmReturn(net, t, last), shown: 1 };
  // Each holder's newest receipt is enough. A box that went back and forth leaves older ones too,
  // and whoever shows only the newest can never be asked again.
  const hands: Receipt[] = [];
  for (let who = o.holder; ; who = hands.at(-1)!.h.to) {
    const x = fresh.findLast((x) => isAddressEqual(x.h.from, who) && x.h.at > (hands.at(-1)?.h.at ?? 0));
    if (!x) break;
    hands.push(x);
  }
  return hands.length ? { call: calls.pass(net, t, hands), shown: hands.length } : null;
}

/** JSON cannot carry bigints, so tag them. */
export const pack = (value: unknown): string =>
  JSON.stringify(value, (_, v) => (typeof v === "bigint" ? { $n: v.toString() } : v));
export const unpack = <T>(json: string): T =>
  JSON.parse(json, (_, v) => (v && typeof v === "object" && typeof v.$n === "string" ? BigInt(v.$n) : v));

/** Rupees with six decimals, the way USDC counts dollars. */
export const rupees = (n: number): bigint => BigInt(Math.round(n * 1e6));
export const showRupees = (n: bigint): string => {
  const sign = n < 0n ? "-" : "";
  const abs = n < 0n ? -n : n;
  return `${sign}₹${(Number(abs) / 1e6).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
};
