// The cast, their keys and what they can do. Each run makes new people with new keys, then plays
// the story on the real contract. Nothing here is mocked except the physical box itself.
import type { Address, Hex, LocalAccount } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { BatonEvent, Chain } from "../../../shared/chain.ts";
import {
  advanceAmount, advanceNonce, bondNonce, calls, claimNonce, CONTENTS, itemHash, NOBODY, orderId, randomHash,
  rupees, signHandover, signOrder, signPayment, signTap, signTerms, signVote, signWithdraw, text,
  type Call, type Handover, type Net, type Receipt, type Terms,
} from "../../../shared/protocol.ts";

export type Place = "seller" | "warehouse" | "courier" | "buyer";
export type Tx = { hash: Hex; label: string; gas: bigint; block: number; events: BatonEvent[] };
export type Relay = (list: Call[]) => Promise<Hex>;
export type Money = Record<"buyer" | "contract" | "seller" | "warehouse" | "courier" | "funder", bigint>;
/** How much of each carrier's bond is covering this parcel. */
export type Cover = Record<"warehouse" | "courier", bigint>;
export type Slip = { from: Place; to: Place; at: number; opened: boolean; receipt: Receipt };
export type Escape = { label: string; why: string; call: Call; from?: Address };

export const PRICE = rupees(20_000);
export const BOND = rupees(50_000);
export const PANEL_FEE = rupees(500);
export const PHONE_GRAMS = 412;

const person = () => privateKeyToAccount(generatePrivateKey());

export type Pace = { deliverIn: number; returnWindow: number; returnTransit: number; response: number };
export const DEMO_PACE: Pace = { deliverIn: 25, returnWindow: 900, returnTransit: 12, response: 30 };
/** Ethereum Sepolia makes a block every 12 seconds, so everything needs more room there. */
export const SLOW_PACE: Pace = { deliverIn: 90, returnWindow: 1800, returnTransit: 36, response: 72 };

export class World {
  readonly net: Net;
  readonly chain: Chain;
  private readonly relay: Relay;
  readonly pace: Pace;

  readonly people: Record<Place, LocalAccount> = {
    seller: person(), warehouse: person(), courier: person(), buyer: person(),
  };
  readonly funder = person();
  readonly panel = [person(), person(), person()] as const;
  /** The key inside the tag that closes the box, and the one a carrier uses to close it again. */
  readonly seal = person();
  readonly newSeal = person();

  terms!: Terms;
  id!: Hex;
  openBlock = 0;
  readonly txs: Tx[] = [];
  readonly slips: Slip[] = [];
  private lastAt = 0;
  /** Tells the screen what is happening right now. */
  status: (text: string) => void = () => {};

  constructor(net: Net, chain: Chain, relay: Relay, pace: Partial<Pace> = {}) {
    this.net = net;
    this.chain = chain;
    this.relay = relay;
    this.pace = { ...DEMO_PACE, ...pace };
  }

  place(a: Address): Place | null {
    const hit = (Object.keys(this.people) as Place[]).find((p) => this.people[p].address === a);
    return hit ?? null;
  }

  async send(label: string, ...list: Call[]): Promise<Tx> {
    this.status("Sending the transaction");
    const hash = await this.relay(list);
    this.status("Waiting for the block");
    const tx: Tx = { label, ...(await this.chain.receipt(hash)) };
    this.txs.push(tx);
    return tx;
  }

  /** Waits for a moment in chain time and counts down on the way. */
  wait(time: number, what: string): Promise<void> {
    return this.chain.until(time + 1, (left) => this.status(left > 0 ? `${what}: ${left} s` : "One moment"));
  }

  /** The carriers post bonds, the seller and the carriers sign the terms, and the buyer pays. */
  async open(): Promise<Tx> {
    const { net, people, panel, pace } = this;
    const now = await this.chain.now();
    this.terms = {
      seller: people.seller.address, buyer: people.buyer.address, seal: this.seal.address,
      price: PRICE, cash: false, feeBps: 200, weight: PHONE_GRAMS, tolerance: 5,
      deliverBy: now + pace.deliverIn, returnWindow: pace.returnWindow, returnTransit: pace.returnTransit,
      response: pace.response, panelTime: 1800, panelFee: PANEL_FEE,
      item: itemHash("Phone, 128 GB, black", "IMEI 356938035643809", randomHash()),
      route: [people.warehouse.address, people.courier.address],
      panel: [panel[0].address, panel[1].address, panel[2].address], salt: randomHash(),
    };
    this.id = orderId(net, this.terms);

    const setup: Call[] = [];
    for (const who of [people.warehouse, people.courier, people.seller]) {
      const salt = randomHash();
      setup.push(calls.mint(net, who.address, BOND));
      setup.push(calls.addBond(net, who.address, BOND, salt, await signPayment(net, who, BOND, bondNonce(salt))));
    }
    setup.push(calls.mint(net, people.buyer.address, PRICE + PANEL_FEE));
    setup.push(calls.mint(net, this.funder.address, PRICE));
    const agree = [people.seller, people.warehouse, people.courier].map((k) => signTerms(net, k, this.terms));
    const [sellerSig, ...carrierSigs] = await Promise.all(agree);
    setup.push(
      calls.open(net, this.terms, sellerSig, carrierSigs, await signOrder(net, people.buyer, this.terms)),
    );
    const tx = await this.send("The buyer pays into the contract", ...setup);
    this.openBlock = tx.block;
    return tx;
  }

  /** Signing times must rise, and none may be ahead of the chain. */
  private async stamp(): Promise<number> {
    const now = await this.chain.now();
    const at = Math.max(now, this.lastAt + 1);
    if (at > now) await this.chain.until(at);
    this.lastAt = at;
    return at;
  }

  async sign(h: Handover, seal: LocalAccount, from: LocalAccount, to: LocalAccount): Promise<Receipt> {
    const { net } = this;
    const [sealSig, fromSig, toSig] = await Promise.all([
      signTap(net, seal, h), signHandover(net, from, h), signHandover(net, to, h),
    ]);
    return { h, sealSig, fromSig, toSig };
  }

  /** One parcel changes hands and three keys sign: the seal first, then the giver and the receiver. */
  async hand(
    from: Place, to: Place, how: { contents?: number; reseal?: boolean; returning?: boolean } = {},
  ): Promise<Receipt> {
    const { contents = CONTENTS.notOpened, reseal = false, returning = false } = how;
    this.status("Signing");
    const h: Handover = {
      order: this.id, from: this.people[from].address, to: this.people[to].address, at: await this.stamp(),
      weight: PHONE_GRAMS, contents, newSeal: reseal ? this.newSeal.address : NOBODY, cash: 0n,
      evidence: text(`${from} to ${to}: photos and readings`),
    };
    const receipt = await this.sign(
      h, returning || reseal ? this.newSeal : this.seal, this.people[from], this.people[to],
    );
    this.slips.push({ from, to, at: h.at, opened: contents !== CONTENTS.notOpened, receipt });
    return receipt;
  }

  confirmDelivery = (x: Receipt) =>
    this.send("The buyer's signature reaches the contract", calls.confirmDelivery(this.net, this.terms, x));

  /** The funder signed in advance, so the seller is paid in the transaction that records the delivery. */
  async deliverAndPay(x: Receipt): Promise<Tx> {
    const pay = await signPayment(this.net, this.funder, advanceAmount(this.terms), advanceNonce(this.id));
    return this.send(
      "Delivery is recorded and the seller is paid", calls.confirmDelivery(this.net, this.terms, x),
      calls.advance(this.net, this.terms, this.funder.address, pay),
    );
  }

  finalize = () => this.send("The contract pays out", calls.finalize(this.net, this.terms));
  collectReturn = (x: Receipt) =>
    this.send("The contract refunds the buyer", calls.collectReturn(this.net, this.terms, x));
  reportWrong = (x: Receipt) =>
    this.send("Two signatures say the item is wrong", calls.reportWrongContents(this.net, this.terms, x));
  openCase = (...xs: Receipt[]) =>
    this.send(
      xs.length ? "The case opens and receipts move the baton" : "The case opens",
      calls.openCase(this.net, this.terms), ...(xs.length ? [calls.pass(this.net, this.terms, xs)] : []),
    );
  pass = (...xs: Receipt[]) => this.send("Receipts move the baton", calls.pass(this.net, this.terms, xs));
  expire = () => this.send("The contract settles the case", calls.expire(this.net, this.terms));

  async claimToPanel(): Promise<Tx> {
    const evidence = text("unboxing video");
    const fee = await signPayment(this.net, this.people.buyer, PANEL_FEE, claimNonce(this.id, evidence));
    return this.send("The buyer asks the panel", calls.claimToPanel(this.net, this.terms, evidence, fee));
  }

  async vote(responsible: Place, ...seats: number[]): Promise<Tx> {
    const o = await this.chain.order(this.terms);
    const name = this.people[responsible].address;
    const votes = await Promise.all(seats.map(async (seat) =>
      calls.vote(this.net, this.terms, seat, name, await signVote(this.net, this.panel[seat], {
        order: this.id, accused: o.holder, closesAt: o.respondBy, responsible: name,
      }))));
    return this.send("Two reviewers vote", ...votes);
  }

  async money(): Promise<Money> {
    const { chain, people, funder } = this;
    const [order, buyer, seller, funded, sellerBond, warehouse, courier] = await Promise.all([
      chain.order(this.terms), chain.balance(people.buyer.address), chain.balance(people.seller.address),
      chain.balance(funder.address), chain.account(people.seller.address), chain.account(people.warehouse.address),
      chain.account(people.courier.address),
    ]);
    return {
      buyer, seller: seller + sellerBond.bond, warehouse: warehouse.bond, courier: courier.bond, funder: funded,
      contract: order.state === "Open" || order.state === "Delivered" ? PRICE : 0n,
    };
  }

  async cover(): Promise<Cover> {
    const [warehouse, courier] = await Promise.all([
      this.chain.account(this.people.warehouse.address), this.chain.account(this.people.courier.address),
    ]);
    return { warehouse: warehouse.locked, courier: courier.locked };
  }

  private async takeBond(who: Place): Promise<Call> {
    const me = this.people[who];
    const { bond } = await this.chain.account(me.address);
    return calls.withdrawBond(this.net, me.address, bond, await signWithdraw(this.net, me, bond, await this.chain.asked(me.address)));
  }

  /** Ways to wriggle out while holding the baton. The live contract refuses every one. */
  async escapes(holder: Place): Promise<Escape[]> {
    const { net, terms, people } = this;
    const me = people[holder];
    const o = await this.chain.order(terms);
    const returning = o.state === "Returning";
    const seal = returning ? this.newSeal : this.seal;
    // Whoever should have signed next, and the call that would take their signature.
    const to: Place = returning ? "seller" : holder === "seller" ? "warehouse" : "buyer";
    const next = people[to];
    const show = (x: Receipt) =>
      to === "seller" ? calls.confirmReturn(net, terms, x)
        : to === "buyer" ? calls.confirmDelivery(net, terms, x)
          : calls.pass(net, terms, [x]);
    const friend = person();
    // Newer than anything the contract has seen, so an attempt is judged on what is wrong with it.
    const at = Math.max(await this.chain.now(), o.lastAt + 1);
    await this.chain.until(at);
    const h: Handover = {
      order: this.id, from: me.address, to: next.address, at, weight: PHONE_GRAMS,
      contents: CONTENTS.notOpened, newSeal: NOBODY, cash: 0n, evidence: text("trust me"),
    };
    // Better a receipt that did pass the parcel on, from before this case. Otherwise the one that took it in.
    const passed = this.slips.findLast((s) => s.from === holder);
    const old = passed ?? this.slips.findLast((s) => s.to === holder)!;
    return [
      {
        label: "Forge the next signature",
        why: `Only the ${to}'s own key can sign for the ${to}.`,
        call: show(await this.sign(h, seal, me, me)),
      },
      {
        label: "Blame a friend with no money",
        why: "The baton can only go to a carrier who agreed to this order and has the full price locked.",
        call: calls.pass(net, terms, [await this.sign({ ...h, to: friend.address }, seal, me, friend)]),
      },
      {
        label: "Use a copied seal",
        why: "The seal signs with a key that stays inside the tag. A copy signs with a different one.",
        call: show(await this.sign(h, friend, me, next)),
      },
      {
        label: "Show an old receipt again",
        why: passed
          ? "Each receipt must be newer than the last one, so nobody can use the same one twice."
          : `It says who gave the parcel to the ${holder}, not who took it away.`,
        call: calls.pass(net, terms, [old.receipt]),
      },
      // A seller has no money covering parcels. What a seller could run off with is the buyer's payment.
      holder === "seller"
        ? {
          label: "Take the buyer's money now",
          why: "It stays in the contract until this is settled.",
          call: calls.finalize(net, terms),
        }
        : {
          label: "Take the bond and run",
          why: "The full price is locked until this is settled. It was locked before the parcel left the shop.",
          call: await this.takeBond(holder),
        },
    ];
  }
}
