// A handover between real devices. Each phone makes its own key and keeps it. Phones talk through
// a mailbox on the relay. Their messages are locked, and every phone checks every signature itself,
// so the relay is trusted with nothing. This file has no screens in it, which lets the tests play
// all the devices at once.
import { keccak256, type Address, type Hex, type LocalAccount } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { Chain } from "../../../shared/chain.ts";
import {
  advanceAmount, advanceNonce, answerCase, bondNonce, calls, claimNonce, CONTENTS, itemHash, NO_HASH, NOBODY, orderId,
  pack, randomHash, signCancel, signedHandover, signedPayment, signedTerms, signEscalate, signHandover, signOrder, signPayment,
  signTap, signTerms, signVote, tapped, text, unpack, validReceipt, type Call, type Handover, type Payment, type Receipt, type Terms,
} from "../../../shared/protocol.ts";
import { BOND, PANEL_FEE, PRICE, type Cover, type Money, type Place } from "../story/world.ts";
import type { Lock } from "./lock.ts";

export const ROLES: Place[] = ["seller", "warehouse", "courier", "buyer"];
const CARRIERS = ["warehouse", "courier"] as const;

export type Message = { n: number; kind: string; body: string };
export type Mail = {
  say(kind: string, body: string): Promise<unknown>;
  listen(after: number, signal: AbortSignal): Promise<Message[]>;
};
export type Item = { product: string; serial: string; salt: Hex };
export type Offer = { h: Handover; sealSig: Hex; toSig: Hex };
export type Onchain = Awaited<ReturnType<Chain["order"]>>;
export type Moment = { label: string; hash?: Hex };

/** The watchtower has to read terms and receipts to show them for people, and their signatures protect them. */
const IN_CLEAR = new Set(["terms", "receipt", "watchtower"]);

/** Set by the contract when the person holding the baton called the panel. */
const ESCALATED = 8;

/** The sticker on the box. A real tag keeps its key inside a chip. A printed code can only pretend to. */
export const newSeed = (): Hex => randomHash().slice(0, 34) as Hex;
export const sealFrom = (seed: Hex): LocalAccount => privateKeyToAccount(keccak256(seed));

/** Photos travel as small JPEGs. The receipt holds only the fingerprint, and both people sign that. */
const bytesOf = (jpeg: string) => Uint8Array.from(atob(jpeg), (c) => c.charCodeAt(0));
export const fingerprint = (jpeg: string): Hex => keccak256(bytesOf(jpeg));

/** What a phone keeps, so it can still defend its owner if the relay forgets everything. */
export type Saved = { terms: Terms; item: Item; receipts: Receipt[]; openBlock: number };

const swallow = <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);
const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

export class Room {
  readonly chain: Chain;
  private readonly mail: Mail;
  private readonly relay: (list: Call[]) => Promise<Hex>;
  readonly lock: Lock;

  people: Partial<Record<Place, Address>> = {};
  funder?: Address;
  panel?: Terms["panel"];
  terms?: Terms;
  item?: Item;
  id?: Hex;
  agreed: Partial<Record<Place, Hex>> = {};
  /** The funder signs before delivery, so the seller can be paid in the same transaction. */
  early?: Payment;
  receipts: Receipt[] = [];
  offer?: Offer;
  /** Why the last person would not sign. */
  refusal?: { role: Place; why: string };
  photos: Record<Hex, string> = {};
  claimPhoto?: Hex;
  wantsReturn = false;
  /** Nobody took the box, so it goes back to the seller the way it came. */
  turned = false;
  log: Moment[] = [];
  order?: Onchain;
  closed = false;
  /** The relay has not answered for a while. The chain and this phone's receipts do not need it. */
  alone = false;
  openBlock = 0;

  private seen = 0;
  private lead = 0;
  private clockRead = 0;
  private hot = 0;
  private wake = () => {};
  private version = 0;
  private stopper = new AbortController();
  private readonly listeners = new Set<() => void>();

  constructor(chain: Chain, mail: Mail, relay: (list: Call[]) => Promise<Hex>, lock: Lock) {
    this.chain = chain;
    this.mail = mail;
    this.relay = relay;
    this.lock = lock;
  }

  get net() { return this.chain.net; }
  /** Chain time, estimated between reads. */
  now = () => Math.floor(Date.now() / 1000 + this.lead);
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => { this.listeners.delete(f); };
  };
  snapshot = () => this.version;
  private changed() {
    this.version++;
    for (const f of this.listeners) f();
  }

  start() {
    this.stopper = new AbortController();
    const { signal } = this.stopper;
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
    // Look often just after something happened, and otherwise go easy on public nodes.
    const calm = this.net.chainId === 31337 ? 1500 : 6000;
    const rest = () => new Promise<void>((r) => {
      const timer = setTimeout(r, Date.now() < this.hot ? 1500 : calm);
      this.wake = () => {
        clearTimeout(timer);
        r();
      };
    });
    const heard = (yes: boolean) => {
      if (this.alone !== yes) return;
      this.alone = !yes;
      this.changed();
    };
    void (async () => {
      for (let misses = 0; !signal.aborted; ) {
        try {
          await this.catchUp(await this.mail.listen(this.seen, signal));
          misses = 0;
          heard(true);
        } catch (e) {
          if (signal.aborted) return;
          if (/has closed/.test((e as Error).message)) {
            this.closed = true;
            return this.changed();
          }
          if (++misses === 3) heard(false);
          await pause(1500);
        }
      }
    })();
    void (async () => {
      while (!signal.aborted) {
        await swallow(this.refresh(Date.now() - this.clockRead > 60_000));
        await rest();
      }
    })();
  }
  stop() { this.stopper.abort(); }

  async catchUp(list: Message[]) {
    for (const m of list) {
      if (m.n <= this.seen) continue;
      this.seen = m.n;
      // Anyone can post, so a message that will not unlock or makes no sense is skipped.
      await swallow(this.take(m));
    }
    if (!list.length) return;
    this.changed();
    this.hot = Date.now() + 12_000;
    this.wake();
  }

  async refresh(clock = true) {
    if (clock) {
      this.lead = (await this.chain.now()) - Date.now() / 1000;
      this.clockRead = Date.now();
    }
    if (this.terms) this.order = await this.chain.order(this.terms);
    this.changed();
  }

  say = (kind: string, value: unknown) =>
    this.mail.say(kind, IN_CLEAR.has(kind) ? pack(value) : this.lock.shut(kind, pack(value)));

  async send(label: string, ...list: Call[]): Promise<number> {
    const hash = await this.relay(list);
    // The transaction is on its way, so a full or forgotten mailbox must not look like a failure.
    if (!(await swallow(this.say("tx", { label, hash })))) this.log.push({ label, hash });
    const { block } = await this.chain.receipt(hash);
    await this.refresh();
    return block;
  }

  saved(): Saved | null {
    const { terms, item, receipts, openBlock } = this;
    return terms && item ? { terms, item, receipts, openBlock } : null;
  }

  /** Picks an order up again from what this phone kept, when the relay no longer has the room. */
  restore({ terms, item, receipts, openBlock }: Saved) {
    const [warehouse, courier] = terms.route;
    this.people = { seller: terms.seller, warehouse, courier, buyer: terms.buyer };
    this.panel = terms.panel;
    [this.terms, this.item, this.receipts, this.openBlock] = [terms, item, receipts, openBlock];
    this.id = orderId(this.net, terms);
    this.changed();
  }

  keep(x: Receipt) {
    if (x.h.at > this.lastAt) this.receipts.push(x);
    this.offer = undefined;
    this.changed();
  }

  /** The receipts that would answer the contract right now, if anyone has them. */
  get answer() {
    const { order, terms } = this;
    return order?.stage === "Baton" && terms ? answerCase(this.net, terms, order, this.receipts) : null;
  }

  roleOf(a?: Address): Place | null {
    return ROLES.find((r) => same(this.people[r], a)) ?? null;
  }

  /** Who has the box, going by the last receipt all three signed. */
  get holder(): Place {
    const good = this.receipts.findLast((x) => x.h.contents !== CONTENTS.wrong);
    return (good && this.roleOf(good.h.to)) ?? "seller";
  }

  get lastAt() { return this.receipts.at(-1)?.h.at ?? 0; }
  /** Two people signed that the item is wrong under a whole seal, so whoever closed the box has to answer for it. */
  get closer(): Place | null {
    const { state } = this.order ?? {};
    if (this.receipts.at(-1)?.h.contents !== CONTENTS.wrong || (state !== "Open" && state !== "Returning")) return null;
    return this.goingBack ? "courier" : "seller";
  }
  /** Set once a carrier has closed the box again for a return. */
  get backSeal(): Address | null {
    return this.receipts.find((x) => x.h.newSeal !== NOBODY)?.h.newSeal ?? null;
  }
  get seal(): Address | null { return this.backSeal ?? this.terms?.seal ?? null; }
  get goingBack() { return this.backSeal !== null; }
  /** Who asked the panel to decide. */
  get asker(): Place | null {
    if (this.order?.stage !== "Panel") return null;
    return this.order.flags & ESCALATED ? this.roleOf(this.order.holder) : "buyer";
  }
  get ready() { return ROLES.every((r) => this.people[r]) && !!this.panel; }
  get booked() { return !!this.terms && CARRIERS.every((r) => this.agreed[r]) && !!this.agreed.seller; }

  /** Who should take the box next. */
  get next(): Place | null {
    return ROLES[ROLES.indexOf(this.holder) + (this.goingBack || this.turned ? -1 : 1)] ?? null;
  }

  private async take(m: Message): Promise<void> {
    const v = unpack<unknown>(IN_CLEAR.has(m.kind) ? m.body : this.lock.open(m.kind, m.body));
    const { net } = this;
    switch (m.kind) {
      case "host": {
        const h = v as { funder: Address; panel: Terms["panel"] };
        if (!this.panel) [this.funder, this.panel] = [h.funder, h.panel];
        return;
      }
      case "join": {
        const { role, address } = v as { role: Place; address: Address };
        if (ROLES.includes(role) && !this.people[role]) this.people[role] = address;
        return;
      }
      case "terms": {
        const d = v as { terms: Terms; item: string; sig: Hex };
        const t = d.terms;
        const item = unpack<Item>(this.lock.open("item", d.item));
        const { seller, buyer, warehouse, courier } = this.people;
        if (this.terms || !seller || !(await signedTerms(net, t, seller, d.sig))) return;
        if (!same(t.seller, seller) || !same(t.buyer, buyer) || !same(t.route[0], warehouse) || !same(t.route[1], courier)) return;
        if (t.route.length !== 2 || t.panel.some((p, i) => !same(p, this.panel?.[i]))) return;
        if (itemHash(item.product, item.serial, item.salt) !== t.item) return;
        [this.terms, this.item, this.id, this.agreed.seller] = [t, item, orderId(net, t), d.sig];
        return;
      }
      case "agree": {
        const { role, sig } = v as { role: Place; sig: Hex };
        const who = this.people[role];
        if (this.terms && who && (await signedTerms(net, this.terms, who, sig))) this.agreed[role] = sig;
        return;
      }
      case "early": {
        const p = v as Payment;
        const { terms, id, funder } = this;
        if (!terms || !id || !funder || this.early) return;
        if (await signedPayment(net, funder, advanceAmount(terms), advanceNonce(id), p)) this.early = p;
        return;
      }
      case "photo": {
        const { jpeg } = v as { jpeg: string };
        const bytes = bytesOf(jpeg);
        if (bytes[0] === 0xff && bytes[1] === 0xd8) this.photos[keccak256(bytes)] = `data:image/jpeg;base64,${jpeg}`;
        return;
      }
      case "claim": {
        this.claimPhoto = (v as { evidence: Hex }).evidence;
        return;
      }
      case "offer": {
        const o = v as Offer;
        if (await this.goodOffer(o)) [this.offer, this.refusal] = [o, undefined];
        return;
      }
      case "receipt": {
        const x = v as Receipt;
        if (x.h.order !== this.id || x.h.at <= this.lastAt) return;
        const seal = x.h.newSeal !== NOBODY ? x.h.newSeal : this.seal;
        if (!seal || !same(x.h.from, this.people[this.holder]) || !(await validReceipt(net, x, seal))) return;
        this.receipts.push(x);
        this.offer = undefined;
        this.refusal = undefined;
        if (x.h.newSeal !== NOBODY) this.wantsReturn = false;
        return;
      }
      case "refused": {
        const { role, why } = v as { role: Place; why: string };
        if (!ROLES.includes(role)) return;
        this.offer = undefined;
        this.refusal = { role, why: String(why).slice(0, 80) };
        return;
      }
      case "return": {
        this.wantsReturn = true;
        return;
      }
      case "back": {
        this.turned = (v as { on: boolean }).on === true;
        return;
      }
      case "opened": {
        this.openBlock ||= Number((v as { block: number }).block) || 0;
        return;
      }
      case "tx": {
        const { label, hash } = v as { label: string; hash: Hex };
        if (/^0x[0-9a-f]{64}$/.test(hash)) this.log.push({ label: String(label).slice(0, 80), hash });
        return;
      }
      case "watchtower": {
        const { hash, count } = v as { hash: Hex; count: number };
        if (!/^0x[0-9a-f]{64}$/.test(hash) || !Number.isInteger(count)) return;
        this.log.push({ label: `The watchtower showed ${count === 1 ? "a receipt" : `${count} receipts`}`, hash });
        return;
      }
    }
  }

  private async goodOffer({ h, sealSig, toSig }: Offer) {
    const seal = h.newSeal !== NOBODY ? h.newSeal : this.seal;
    if (!seal || h.order !== this.id || h.at <= this.lastAt) return false;
    if (!same(h.from, this.people[this.holder]) || !this.roleOf(h.to)) return false;
    // Nobody should sign the fingerprint of a photo they have not seen.
    if (h.evidence !== NO_HASH && !this.photos[h.evidence]) return false;
    return (await tapped(this.net, h, seal, sealSig)) && (await signedHandover(this.net, h, h.to, toSig));
  }

  async money(): Promise<{ money: Money; cover: Cover } | null> {
    const { chain, people, funder, order } = this;
    if (!order || order.state === "None" || !funder) return null;
    const p = people as Record<Place, Address>;
    const [buyer, seller, funded, sellerBond, warehouse, courier] = await Promise.all([
      chain.balance(p.buyer), chain.balance(p.seller), chain.balance(funder), chain.account(p.seller),
      chain.account(p.warehouse), chain.account(p.courier),
    ]);
    return {
      money: {
        buyer, seller: seller + sellerBond.bond, warehouse: warehouse.bond, courier: courier.bond, funder: funded,
        contract: order.state === "Open" || order.state === "Delivered" ? PRICE : 0n,
      },
      cover: { warehouse: warehouse.locked, courier: courier.locked },
    };
  }
}

/** What a phone found when it touched the seal. */
export type Look = { at: number; tap: Hex; seal: Address; whole: boolean };

/** One person in the room, on whichever phone holds their key. */
export class Player {
  readonly room: Room;
  readonly role: Place;
  readonly me: LocalAccount;

  constructor(room: Room, role: Place, me: LocalAccount) {
    this.room = room;
    this.role = role;
    this.me = me;
  }

  get mine() { return same(this.room.people[this.role], this.me.address); }
  join = () => this.room.say("join", { role: this.role, address: this.me.address });

  private async bonded(): Promise<Call[]> {
    const { net } = this.room;
    const salt = randomHash();
    return [
      calls.mint(net, this.me.address, BOND),
      calls.addBond(net, this.me.address, BOND, salt, await signPayment(net, this.me, BOND, bondNonce(salt))),
    ];
  }

  /** The seller closes the box, offers the terms and signs them. */
  async sell(product: string, serial: string, grams: number, seed: Hex, minutes: number) {
    const { room, me } = this;
    const { people, panel, chain, net } = room;
    if (!room.ready || !panel) throw new Error("Everyone has to join first.");
    const item: Item = { product, serial, salt: randomHash() };
    const now = await chain.now();
    const slow = net.chainId === 11155111;
    const terms: Terms = {
      seller: me.address, buyer: people.buyer!, seal: sealFrom(seed).address, price: PRICE, cash: false, feeBps: 200, weight: grams,
      tolerance: 5, deliverBy: now + minutes * 60, returnWindow: 600, returnTransit: minutes * 60,
      response: slow ? 90 : 40, panelTime: 900, panelFee: PANEL_FEE, item: itemHash(product, serial, item.salt),
      route: [people.warehouse!, people.courier!], panel, salt: randomHash(),
    };
    await room.send("The seller posts a bond", ...(await this.bonded()));
    await room.say("terms", { terms, item: room.lock.shut("item", pack(item)), sig: await signTerms(net, me, terms) });
  }

  /** A carrier posts its bond and agrees to have the price locked. */
  async takeJob() {
    const { room, me } = this;
    if (!room.terms) throw new Error("There is no job yet.");
    await room.send(`The ${this.role} posts a bond`, ...(await this.bonded()));
    await room.say("agree", { role: this.role, sig: await signTerms(room.net, me, room.terms) });
  }

  async pay() {
    const { room, me } = this;
    const { net, terms, id, agreed } = room;
    if (!terms || !id || !room.booked) throw new Error("The carriers have not agreed yet.");
    const block = await room.send(
      "The buyer pays into the contract", calls.mint(net, me.address, PRICE + PANEL_FEE),
      calls.open(net, terms, agreed.seller!, CARRIERS.map((r) => agreed[r]!), await signOrder(net, me, terms)),
    );
    await room.say("opened", { block });
  }

  /** Touches the seal. This has to happen before anyone opens the box. */
  async look(seed: Hex | null): Promise<Look> {
    const { room, me } = this;
    if (!room.id) throw new Error("There is no order yet.");
    const at = Math.max(await room.chain.now(), room.lastAt + 1);
    await room.chain.until(at);
    if (!seed) return { at, tap: "0x", seal: NOBODY, whole: false };
    const seal = sealFrom(seed);
    const from = room.people[room.holder]!;
    const tap = await signTap(room.net, seal, { order: room.id, from, to: me.address, at });
    return { at, tap, seal: seal.address, whole: this.collecting ? !same(seal.address, room.terms?.seal) : same(seal.address, room.seal ?? "") };
  }

  /** True while this carrier is taking a return from the buyer and closing the box again. */
  get collecting() {
    return this.room.order?.state === "Delivered" && this.room.wantsReturn && this.role === "courier";
  }

  weightFits(grams: number) {
    const { terms, receipts, goingBack } = this.room;
    if (!terms) return false;
    if (this.collecting) return grams > 0;
    const want = goingBack ? receipts.find((x) => x.h.newSeal !== NOBODY)!.h.weight : terms.weight;
    return Math.abs(grams - want) <= terms.tolerance;
  }

  /** The receiver signs first. The giver's phone then shows what was found. */
  async receive(look: Look, grams: number, contents: number, jpeg?: string) {
    const { room, me } = this;
    const h: Handover = {
      order: room.id!, from: room.people[room.holder]!, to: me.address, at: look.at, weight: grams, contents,
      newSeal: this.collecting ? look.seal : NOBODY, cash: 0n, evidence: jpeg ? fingerprint(jpeg) : NO_HASH,
    };
    if (jpeg) await room.say("photo", { jpeg });
    await room.say("offer", { h, sealSig: look.tap, toSig: await signHandover(room.net, me, h) });
  }

  refuse = (why: string) => this.room.say("refused", { role: this.role, why });

  /** The giver signs what the receiver found. If money depends on it, the receipt goes to the contract. */
  async give() {
    const { room, me } = this;
    const { offer, terms, net } = room;
    if (!offer || !terms) throw new Error("There is nothing to sign.");
    const x: Receipt = { h: offer.h, sealSig: offer.sealSig, fromSig: await signHandover(net, me, offer.h), toSig: offer.toSig };
    const back = room.goingBack;
    // All three signatures are on this phone now, so a missing mailbox must not stop the receipt.
    if (!(await swallow(room.say("receipt", x)))) room.keep(x);
    await this.record(x, back);
  }

  /** Sends a receipt to the contract. Anyone holding one may do this, so a failure can be retried. */
  async record(x: Receipt, back: boolean) {
    const { room } = this;
    const { net, people, funder, early } = room;
    const terms = room.terms!;
    if (x.h.newSeal !== NOBODY) {
      await room.send("The return is collected and the buyer is refunded", calls.collectReturn(net, terms, x));
    } else if (x.h.contents === CONTENTS.wrong) {
      await room.send("Two people sign that the item is wrong", calls.reportWrongContents(net, terms, x));
    } else if (!back && same(x.h.to, people.buyer)) {
      const delivered = calls.confirmDelivery(net, terms, x);
      if (early && funder) {
        const paid = await swallow(room.send(
          "Delivery is recorded and the seller is paid", delivered, calls.advance(net, terms, funder, early),
        ));
        if (paid) return;
      }
      // Being paid early is a bonus. It must never stand in the way of the delivery itself.
      await room.send("Delivery is recorded", delivered);
    } else if (back && same(x.h.to, people.seller)) {
      await room.send("The seller has the return", calls.confirmReturn(net, terms, x));
    }
  }

  askReturn = () => this.room.say("return", {});
  /** Nobody is home, or the next person will not take it. The box can go back, or out again. */
  turn = (on: boolean) => this.room.say("back", { on });

  /** The seller gives the money back. The carriers' money is free again too. */
  async cancel() {
    const { room, me } = this;
    await room.send("The seller refunds the buyer", calls.cancel(room.net, room.terms!, await signCancel(room.net, me, room.id!)));
  }

  /** Shares a photo with the reviewers. If the mailbox is gone, this phone still keeps it. */
  private async evidence(jpeg: string | undefined, instead: string): Promise<Hex> {
    const { room } = this;
    const print = jpeg ? fingerprint(jpeg) : text(instead);
    if (jpeg) {
      room.photos[print] = `data:image/jpeg;base64,${jpeg}`;
      await swallow(room.say("photo", { jpeg }));
    }
    await swallow(room.say("claim", { evidence: print }));
    return print;
  }

  /** The buyer opened the box alone. No receipt can settle that, so the panel has to. */
  async claim(jpeg?: string) {
    const { room, me } = this;
    const evidence = await this.evidence(jpeg, "opened alone, no photo");
    const fee = await signPayment(room.net, me, PANEL_FEE, claimNonce(room.id!, evidence));
    await room.send("The buyer asks the panel", calls.claimToPanel(room.net, room.terms!, evidence, fee));
  }

  /** The next person would not sign for a good box, or two people lied. Only the panel can look into that. */
  async escalate(jpeg?: string) {
    const { room, me } = this;
    const evidence = await this.evidence(jpeg, "no photo");
    const sig = await signEscalate(room.net, me, room.id!, evidence);
    await room.send(`The ${this.role} asks the panel`, calls.escalate(room.net, room.terms!, evidence, sig));
  }

  openCase = () => this.room.send("The parcel is late, so a case opens", calls.openCase(this.room.net, this.room.terms!));

  /** Shows the receipts on this phone. The watchtower usually gets there first. */
  async show() {
    const { answer } = this.room;
    if (!answer) throw new Error("There is no receipt to show.");
    await this.room.send(answer.shown === 1 ? "A receipt is shown" : `${answer.shown} receipts are shown`, answer.call);
  }
}

export type Todo =
  | { kind: "wait"; title: string; body: string }
  | { kind: "sell" | "take" | "pay" | "carry" | "undo" | "give" | "keep" | "collect" | "prove" | "receive" | "done" };

/** What this person should do now. The screens only draw the answer. */
export function todo({ room, role }: Player): Todo {
  const { order, terms, offer, holder, next, asker } = room;
  const wait = (title: string, body: string): Todo => ({ kind: "wait", title, body });
  if (!room.ready) return wait(`You are the ${role}`, "Waiting for everyone else to join.");
  if (!terms) return role === "seller" ? { kind: "sell" } : wait(`You are the ${role}`, "The seller is packing the box.");
  if (!order || order.state === "None") {
    if (role === "buyer") return room.booked ? { kind: "pay" } : wait("Your order is almost ready", "Both carriers have to agree before you can pay.");
    if (role === "seller") return wait("Your offer is out", "The carriers have to agree, and then the buyer pays.");
    return room.agreed[role] ? wait("You took the job", "The price is locked in your bond when the buyer pays.") : { kind: "take" };
  }
  if (order.state === "Closed") return { kind: "done" };
  if (order.stage === "Panel") {
    return wait("The panel is deciding", asker === "buyer"
      ? "The buyer opened the box alone, so three reviewers have to judge it."
      : `The ${asker} asked for it, because no receipt can settle this. Two of the three reviewers have to agree.`);
  }
  if (offer && holder === role) return { kind: "give" };
  if (offer && room.roleOf(offer.h.to) === role) return wait("You have signed", `Now the ${holder} has to sign too.`);
  if (order.stage === "Baton" && room.roleOf(order.holder) === role) return { kind: "prove" };
  if (room.closer === role) return wait("The item was wrong", "You closed this box, so the contract is about to ask you.");
  if (room.closer) {
    return wait("The item was wrong", role !== (room.goingBack ? "seller" : "buyer") ? "You are not responsible for it."
      : `${room.goingBack ? `You get ₹20,000 from the ${room.closer}'s bond` : "You get your money back"}, unless the panel decides otherwise.`);
  }
  if (order.state === "Delivered") {
    if (role === "buyer" && room.now() > order.until) {
      return wait("It is yours", "The time to return it is over, so the contract pays the seller.");
    }
    if (role === "buyer") return room.wantsReturn ? wait("Give the box to the courier", "The courier checks the item, closes the box with a new seal and signs. Then you are refunded.") : { kind: "keep" };
    if (role === "courier" && room.wantsReturn) return { kind: "collect" };
    if (role === "seller") return wait(order.owed ? "You have been paid ₹19,600" : "The buyer has it", order.owed ? "A funder paid you now and takes ₹20,000 when the return window ends." : "You are paid when the return window ends.");
    return wait("Your part is done", "The money in your bond is free again.");
  }
  if (holder === role && !room.goingBack) return { kind: room.turned && role === "seller" ? "undo" : "carry" };
  if (room.turned && role === "buyer") {
    return wait("Your order is going back", "The seller refunds you when the box is back. If that does not happen in time, the contract does it.");
  }
  if (holder === role) return wait("You have the box", next ? `Hand it to the ${next}. You are responsible until the ${next} signs.` : "");
  if (next === role) return { kind: "receive" };
  return wait(`The ${holder} has the box`, next ? `It goes to the ${next} next.` : "");
}

/** The time to deliver, or to bring a return back, has run out and nobody has asked about it yet. */
export function isLate({ order, terms, now }: Room): boolean {
  if (!order || !terms || order.stage !== "None") return false;
  return (order.state === "Open" && now() > terms.deliverBy) || (order.state === "Returning" && now() > order.until);
}

export const settle = (room: Room) => room.send("The contract settles the case", calls.expire(room.net, room.terms!));
export const payOut = (room: Room) => room.send("The contract pays out", calls.finalize(room.net, room.terms!));

/** The computer on the table. It plays the funder and the reviewers, and wakes the contract on time. */
export class Host {
  readonly room: Room;
  readonly funder: LocalAccount;
  readonly panel: readonly [LocalAccount, LocalAccount, LocalAccount];
  private busy = false;
  private after = 0;

  constructor(room: Room, funder: LocalAccount, panel: Host["panel"]) {
    this.room = room;
    this.funder = funder;
    this.panel = panel;
  }

  async open() {
    await this.room.say("host", { funder: this.funder.address, panel: this.panel.map((p) => p.address) });
    await this.room.send("The funder gets test money", calls.mint(this.room.net, this.funder.address, PRICE));
  }

  /** Does whatever is due. Anyone could send these, and the contract checks them all the same. */
  async tick() {
    const { room } = this;
    const { terms, id, order } = room;
    if (this.busy || !terms || !id || Date.now() < this.after) return;
    this.busy = true;
    try {
      if (!room.early) await room.say("early", await signPayment(room.net, this.funder, advanceAmount(terms), advanceNonce(id)));
      if (!order) return;
      if (order.stage !== "None" && room.now() > order.respondBy + 1) await settle(room);
      else if (order.state === "Delivered" && order.stage === "None" && room.now() > order.until + 1) await payOut(room);
    } catch (e) {
      // Someone else may have got there first, so look again before trying again.
      this.after = Date.now() + 6_000;
      throw e;
    } finally {
      this.busy = false;
    }
  }

  async vote(who: Address) {
    const { room } = this;
    const o = await room.chain.order(room.terms!);
    const votes = await Promise.all([0, 1].map(async (seat) =>
      calls.vote(room.net, room.terms!, seat, who, await signVote(room.net, this.panel[seat], {
        order: room.id!, accused: o.holder, closesAt: o.respondBy, responsible: who,
      }))));
    await room.send("Two reviewers vote", ...votes);
  }
}
