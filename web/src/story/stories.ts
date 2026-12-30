// Nine stories. Each is a generator: it does the next thing on the contract, then yields what the
// audience should see. Pressing "next" lets it continue.
import { CONTENTS } from "../../../shared/protocol.ts";
import { PHONE_GRAMS, type Pace, type Place, type World } from "./world.ts";

/** What the audience can see and the people in the story cannot. */
export type Box = {
  at: Place;
  inside: "phone" | "brick" | "fake" | "nothing";
  seal: "whole" | "new" | "broken" | "wrong";
};
export type Check = { label: string; value: string; ok: boolean };
export type Screen = { who: Place; checks: Check[]; signed: boolean; note: string };

export type Step = {
  title: string;
  body: string;
  box: Box;
  /** Who is responsible at this moment. */
  baton: Place | "panel" | null;
  screen?: Screen;
  /** True when this step put a transaction on the chain. */
  onChain: boolean;
  /** The holder has until this chain time to show a receipt. */
  deadline?: number;
  next?: string;
  /** Set on the last step. */
  end?: { responsible: Place | null; summary: string; today: string; real?: Real };
};
/** Something that has happened or is done today, in the words of a page anyone can read. */
type Real = { text: string; source: string; url: string };

export type Story = {
  id: string;
  who: Place | "nobody";
  trick: string;
  blurb: string;
  pace?: Partial<Pace>;
  play: (w: World) => AsyncGenerator<Step, void, void>;
};

const sealed: Check[] = [
  { label: "Seal", value: "Signed", ok: true },
  { label: "Weight", value: `${PHONE_GRAMS} g`, ok: true },
];
const opened = (value: string, ok: boolean): Check[] => [...sealed, { label: "Item", value, ok }];

async function* paid(w: World, inside: Box["inside"] = "phone"): AsyncGenerator<Step> {
  await w.open();
  yield {
    title: "The buyer pays ₹20,000",
    body: inside === "brick"
      ? "The contract holds the money. The seller has closed the box with a seal that has its own key, but put a brick inside. It weighs the same as the phone."
      : "The contract holds the money, not the platform. The seller has packed the phone and closed the box with a seal that has its own key. Each carrier has locked ₹20,000 of its own.",
    box: { at: "seller", inside, seal: "whole" }, baton: "seller", onChain: true, next: "Send it to the warehouse",
  };
}

async function* toWarehouse(w: World, inside: Box["inside"] = "phone"): AsyncGenerator<Step> {
  await w.hand("seller", "warehouse");
  yield {
    title: "The warehouse signs for the box",
    body: "The seller, the warehouse and the seal all sign the same receipt. It stays on their phones, so it is free and private. The warehouse is responsible now.",
    box: { at: "warehouse", inside, seal: "whole" }, baton: "warehouse", onChain: false,
    screen: { who: "warehouse", checks: sealed, signed: true, note: "I have it, in good condition." },
    next: "Give it to the courier",
  };
}

async function* toCourier(w: World, inside: Box["inside"] = "phone"): AsyncGenerator<Step> {
  yield* toWarehouse(w, inside);
  await w.hand("warehouse", "courier");
  yield {
    title: "The courier signs for the box",
    body: "The courier checks the seal and the weight before signing. From here the warehouse can prove it passed on a good parcel.",
    box: { at: "courier", inside, seal: "whole" }, baton: "courier", onChain: false,
    screen: { who: "courier", checks: sealed, signed: true, note: "I have it, in good condition." },
    next: "Take it to the buyer",
  };
}

async function* deliveredOpen(w: World, next: string): AsyncGenerator<Step> {
  await w.confirmDelivery(await w.hand("courier", "buyer", { contents: CONTENTS.match }));
  yield {
    title: "The buyer opens it at the door and signs",
    body: "The serial number matches. The buyer's signature goes to the contract, which starts the return window.",
    box: { at: "buyer", inside: "phone", seal: "broken" }, baton: "buyer", onChain: true,
    screen: { who: "buyer", checks: opened("Serial matches", true), signed: true, note: "I have it, and it is the right phone." },
    next,
  };
}

async function* deliveredAndPaid(w: World, next: string): AsyncGenerator<Step> {
  await w.deliverAndPay(await w.hand("courier", "buyer", { contents: CONTENTS.match }));
  yield {
    title: "The buyer signs, and the seller has ₹19,600",
    body: "Both happen in one transaction. A funder pays the seller now and takes the full ₹20,000 when the return window ends. The buyer's money has not moved, so a refund is still safe.",
    box: { at: "buyer", inside: "phone", seal: "broken" }, baton: "buyer", onChain: true,
    screen: { who: "buyer", checks: opened("Serial matches", true), signed: true, note: "I have it, and it is the right phone." },
    next,
  };
}

/** The parcel is late. Everyone shows the receipt they have, and the baton stops at whoever has none. */
async function* whoHasIt(
  w: World, holder: "warehouse" | "courier", box: Box, returning: boolean,
): AsyncGenerator<Step> {
  await w.wait(
    returning ? (await w.chain.order(w.terms)).until : w.terms.deliverBy,
    returning ? "The return is due back" : "The delivery date",
  );
  const from = returning ? 3 : 0;
  await w.openCase(...w.slips.slice(from).filter((s) => !(returning && s.from === "buyer")).map((s) => s.receipt));
  const o = await w.chain.order(w.terms);
  yield {
    title: `The contract asks who has it, and stops at the ${holder}`,
    body: `Everyone before the ${holder} shows a receipt signed by the next person. The ${holder} has none to show, and ${w.pace.response} seconds to find one. In real life it would be a day.`,
    box, baton: holder, onChain: true, deadline: o.respondBy, next: "Wait for the deadline",
  };
}

async function* holderPays(w: World, holder: Place, box: Box, end: Step["end"], title: string, body: string) {
  await w.wait((await w.chain.order(w.terms)).respondBy, "Time left to show a receipt");
  await w.expire();
  yield { title, body, box, baton: holder, onChain: true, end } satisfies Step;
}

const honest: Story = {
  id: "honest", who: "nobody", trick: "Everyone is honest", blurb: "See how fast the seller gets paid.",
  pace: { returnWindow: 20 },
  async *play(w) {
    yield* paid(w);
    yield* toCourier(w);
    yield* deliveredAndPaid(w, "Wait for the return window to end");
    await w.wait((await w.chain.order(w.terms)).until, "The return window closes");
    await w.finalize();
    yield {
      title: "The return window ends quietly",
      body: "The funder collects ₹20,000 from the contract. The carriers keep their full bonds. The handovers inside the warehouse and on the road never touched the blockchain.",
      box: { at: "buyer", inside: "phone", seal: "broken" }, baton: null, onChain: true,
      end: {
        responsible: null, summary: "Nobody cheated, and the seller did not wait for the money.",
        today: "The platform would hold the seller's money for a week or more.",
      },
    };
  },
};

const sellerBrick: Story = {
  id: "seller-brick", who: "seller", trick: "Ships a brick", blurb: "The buyer opens the box at the door.",
  async *play(w) {
    yield* paid(w, "brick");
    yield* toCourier(w, "brick");
    await w.reportWrong(await w.hand("courier", "buyer", { contents: CONTENTS.wrong }));
    const o = await w.chain.order(w.terms);
    yield {
      title: "The buyer opens it at the door and finds a brick",
      body: "The seal signed just before the box was opened, so it was still whole and nobody on the way could have swapped the item. The buyer and the courier both sign what they found. The contract gives the baton to whoever closed the box.",
      box: { at: "buyer", inside: "brick", seal: "broken" }, baton: "seller", onChain: true, deadline: o.respondBy,
      screen: { who: "buyer", checks: opened("A brick", false), signed: false, note: "Wrong item. The courier signs that too." },
      next: "Wait for the deadline",
    };
    yield* holderPays(
      w, "seller", { at: "buyer", inside: "brick", seal: "broken" },
      {
        responsible: "seller", summary: "The seller closed the box, so the seller answers for what was in it.",
        today: "The buyer would have to convince the platform. The warehouse and courier would be suspects too.",
        real: {
          text: "Flipkart's delivery partners already open phones and laptops in front of the buyer. Baton adds the signatures.",
          source: "Flipkart", url: "https://stories.flipkart.com/open-box-delivery-flipkart-customer-trust",
        },
      },
      "The buyer gets ₹20,000 back", "The seller gets nothing. The warehouse and the courier keep their full bonds.",
    );
  },
};

const sellerAlone: Story = {
  id: "seller-alone", who: "seller", trick: "Ships a brick, and nobody sees it opened",
  blurb: "No receipt can settle this one.",
  async *play(w) {
    yield* paid(w, "brick");
    yield* toCourier(w, "brick");
    await w.confirmDelivery(await w.hand("courier", "buyer"));
    yield {
      title: "The buyer signs without opening the box",
      body: "The seal and the weight are fine, so the courier has done the job. The buyer's phone warns that opening it now would be safer.",
      box: { at: "buyer", inside: "brick", seal: "whole" }, baton: "buyer", onChain: true,
      screen: { who: "buyer", checks: sealed, signed: true, note: "I have a sealed box. I did not look inside." },
      next: "Open it later, alone",
    };
    await w.claimToPanel();
    yield {
      title: "The buyer says there is a brick inside",
      body: "The seller may have cheated, or the buyer may be lying. No signature can tell us. Three reviewers decide, and both sides accepted them before any money moved. The buyer puts down ₹500 to ask.",
      box: { at: "buyer", inside: "brick", seal: "broken" }, baton: "panel", onChain: true, next: "Let the reviewers vote",
    };
    await w.vote("seller", 0, 2);
    yield {
      title: "Two of three reviewers name the seller",
      body: "The buyer gets ₹20,000 back, and the ₹500 comes out of the seller's bond. People had to judge this one. Opening the box at the door avoids it.",
      box: { at: "buyer", inside: "brick", seal: "broken" }, baton: "seller", onChain: true,
      end: {
        responsible: "seller", summary: "When signatures cannot settle it, a panel both sides chose does.",
        today: "One company's support team would decide, and nobody could check why.",
        real: {
          text: "In 2022 a laptop order arrived as soap. The delivery code had been given before the box was opened. Flipkart agreed to a refund after the buyer posted about it online.",
          source: "Business Today",
          url: "https://www.businesstoday.in/technology/story/student-orders-laptop-from-flipkart-but-gets-soap-delivered-company-responds-348399-2022-09-28",
        },
      },
    };
  },
};

const warehouseFake: Story = {
  id: "warehouse-fake", who: "warehouse", trick: "Sends a look-alike from another shelf",
  blurb: "Fakes get mixed into good stock.",
  async *play(w) {
    yield* paid(w);
    yield* toWarehouse(w);
    const box: Box = { at: "warehouse", inside: "fake", seal: "wrong" };
    yield {
      title: "The courier's phone refuses the box",
      body: "The warehouse picked a look-alike that came from another seller. The seal on it signs with a different key. The courier does not sign, so the warehouse is still responsible.",
      box, baton: "warehouse", onChain: false,
      screen: {
        who: "courier", signed: false, note: "Not this parcel. Do not sign.",
        checks: [{ label: "Seal", value: "Wrong key", ok: false }, { label: "Weight", value: "409 g", ok: true }],
      },
      next: "Let the delivery date pass",
    };
    yield* whoHasIt(w, "warehouse", box, false);
    yield* holderPays(
      w, "warehouse", box,
      {
        responsible: "warehouse", summary: "The seller's good name survives, because the fake never got out as theirs.",
        today: "The buyer would get the fake, and the seller would get the blame.",
        real: {
          text: "Amazon used to mix stock from different sellers under one barcode, so a buyer could get another seller's unit. It announced an end to that from 31 March 2026.",
          source: "PPC Land",
          url: "https://ppc.land/amazon-ends-fba-commingling-on-march-31-what-really-changes-for-sellers/",
        },
      },
      "The warehouse pays the seller ₹20,000",
      "The buyer is refunded from the contract. The seller is paid from the warehouse's bond. The courier loses nothing.",
    );
  },
};

const warehouseReturn: Story = {
  id: "warehouse-return", who: "warehouse", trick: "Loses a return", blurb: "The buyer sends the phone back.",
  async *play(w) {
    yield* paid(w);
    yield* toCourier(w);
    yield* deliveredOpen(w, "Return the phone");
    await w.collectReturn(await w.hand("buyer", "courier", { contents: CONTENTS.match, reseal: true }));
    yield {
      title: "The buyer is refunded at the door",
      body: "The courier checks the serial number, closes the box with a new seal and signs. The buyer has passed the baton on, so the refund is immediate.",
      box: { at: "courier", inside: "phone", seal: "new" }, baton: "courier", onChain: true,
      screen: { who: "courier", checks: opened("Serial matches", true), signed: true, note: "Checked, and closed with a new seal." },
      next: "Take it to the warehouse",
    };
    await w.hand("courier", "warehouse", { returning: true });
    yield {
      title: "The warehouse signs for the return",
      body: "Seal and weight are right. The courier is clear, and the warehouse must get it back to the seller.",
      box: { at: "warehouse", inside: "phone", seal: "new" }, baton: "warehouse", onChain: false,
      screen: { who: "warehouse", checks: sealed, signed: true, note: "I have it, in good condition." },
      next: "The seller waits, and nothing comes",
    };
    const box: Box = { at: "warehouse", inside: "nothing", seal: "broken" };
    yield* whoHasIt(w, "warehouse", box, true);
    yield* holderPays(
      w, "warehouse", box,
      {
        responsible: "warehouse", summary: "The buyer was refunded, and the seller did not pay for someone else's mistake.",
        today: "The seller would file a claim and hope the platform accepts it before the window closes.",
        real: {
          text: "A seller in Surat says that claims are refused even with full proof.", source: "The Core",
          url: "https://www.thecore.in/business/from-turtles-to-plants-fake-returns-impacting-businesses-online-3752301",
        },
      },
      "The warehouse pays the seller ₹20,000", "It comes straight from the warehouse's bond. The buyer already has the refund.",
    );
  },
};

const courierSteals: Story = {
  id: "courier-steals", who: "courier", trick: "Swaps the phone on the way", blurb: "The box has been opened.",
  async *play(w) {
    yield* paid(w);
    yield* toCourier(w);
    const box: Box = { at: "courier", inside: "brick", seal: "broken" };
    yield {
      title: "The buyer's phone refuses the box",
      body: "The courier opened the box, and that broke the seal. A broken seal cannot sign. The buyer does not sign either, so the courier is still responsible.",
      box, baton: "courier", onChain: false,
      screen: {
        who: "buyer", signed: false, note: "Do not accept this parcel.",
        checks: [{ label: "Seal", value: "No answer", ok: false }, { label: "Weight", value: "431 g", ok: false }],
      },
      next: "Let the delivery date pass",
    };
    yield* whoHasIt(w, "courier", box, false);
    yield* holderPays(
      w, "courier", box,
      {
        responsible: "courier", summary: "The baton stopped with the person who could not pass it on.",
        today: "The seller, the warehouse and the courier would blame each other, and the platform would pick who to believe.",
        real: {
          text: "A police complaint in Ahmedabad says a delivery worker replaced four phones worth ₹3.9 lakh and handed the boxes back as undelivered.",
          source: "DeshGujarat, November 2026",
          url: "https://deshgujarat.com/2026/11/23/mobile-phone-parcels-stolen-swapped-with-cardboard-rolls-delivery-boy-booked-in-ahmedabad/",
        },
      },
      "The courier pays the seller ₹20,000",
      "The buyer is refunded from the contract. The seller is paid from the courier's bond. The warehouse loses nothing.",
    );
  },
};

const courierCareless: Story = {
  id: "courier-careless", who: "courier", trick: "Signs for a return without looking", blurb: "The buyer hands back a brick.",
  async *play(w) {
    yield* paid(w);
    yield* toCourier(w);
    yield* deliveredOpen(w, "Return a brick instead");
    await w.collectReturn(await w.hand("buyer", "courier", { contents: CONTENTS.match, reseal: true }));
    yield {
      title: "The courier signs without checking",
      body: "The buyer keeps the phone and hands back a brick. The courier signs that the serial matches, seals the box and leaves. The buyer is refunded, and the courier is now responsible for a phone that is not there.",
      box: { at: "courier", inside: "brick", seal: "new" }, baton: "courier", onChain: true,
      screen: { who: "courier", checks: opened("Not really checked", false), signed: true, note: "Looks fine to me." },
      next: "Take it back to the seller",
    };
    await w.hand("courier", "warehouse", { returning: true });
    await w.reportWrong(await w.hand("warehouse", "seller", { returning: true, contents: CONTENTS.wrong }));
    const o = await w.chain.order(w.terms);
    yield {
      title: "The seller opens the return and finds a brick",
      body: "The new seal was whole, so the warehouse is clear. The seller and the warehouse both sign that the item is wrong. The contract gives the baton to whoever closed the box, and that was the courier.",
      box: { at: "seller", inside: "brick", seal: "broken" }, baton: "courier", onChain: true, deadline: o.respondBy,
      screen: { who: "seller", checks: opened("A brick", false), signed: false, note: "Wrong item. The warehouse signs that too." },
      next: "Wait for the deadline",
    };
    yield* holderPays(
      w, "courier", { at: "seller", inside: "brick", seal: "broken" },
      {
        responsible: "courier", summary: "Signing without looking costs money, so carriers have a reason to look.",
        today: "The seller would lose both the phone and the money.",
      },
      "The courier pays the seller ₹20,000", "The seller is paid from the courier's bond. The warehouse loses nothing.",
    );
  },
};

const buyerBrick: Story = {
  id: "buyer-brick", who: "buyer", trick: "Returns a brick", blurb: "The courier opens the box and checks.",
  pace: { returnWindow: 60 },
  async *play(w) {
    yield* paid(w);
    yield* toCourier(w);
    yield* deliveredAndPaid(w, "Return a brick instead");
    const box: Box = { at: "buyer", inside: "brick", seal: "broken" };
    yield {
      title: "The courier's phone refuses the return",
      body: "The serial number does not match what the seller sold. The courier does not sign, because signing would make the courier responsible. No signature means no refund.",
      box, baton: "buyer", onChain: false,
      screen: { who: "courier", checks: [{ label: "Item", value: "Serial does not match", ok: false }], signed: false, note: "Not the phone we delivered. Do not sign." },
      next: "Wait for the return window to end",
    };
    await w.wait((await w.chain.order(w.terms)).until, "The return window closes");
    await w.finalize();
    yield {
      title: "The seller keeps the money",
      body: "The return window ends and the contract pays out. The seller was paid at delivery, so the attempt changed nothing for them.",
      box, baton: "buyer", onChain: true,
      end: {
        responsible: "buyer", summary: "The buyer still holds the baton, and a brick.",
        today: "The platform would often refund first and ask the seller for proof later.",
        real: {
          text: "Meesho describes a seller who sent a bedsheet and got a bar of soap back.", source: "Meesho",
          url: "https://www.meesho.io/blog/when-the-wrong-thing-comes-back-how-meesho-stopped-putting-the-burden-on-sellers",
        },
      },
    };
  },
};

const buyerDenies: Story = {
  id: "buyer-denies", who: "buyer", trick: "Says it never came", blurb: "The buyer signed for it, then denies it.",
  pace: { returnWindow: 15, response: 300 },
  async *play(w) {
    yield* paid(w);
    yield* toCourier(w);
    await w.hand("courier", "buyer");
    yield {
      title: "The buyer signs for the box",
      body: "The courier's phone is offline, so the signature has not reached the contract yet. The receipt is safe on both phones.",
      box: { at: "buyer", inside: "phone", seal: "whole" }, baton: "buyer", onChain: false,
      screen: { who: "buyer", checks: sealed, signed: true, note: "I have it, in good condition." },
      next: "Ask for the money back",
    };
    await w.wait(w.terms.deliverBy, "The delivery date");
    await w.openCase();
    yield {
      title: "The buyer says it never came",
      body: "The delivery date has passed and the contract has seen no signature. It gives the baton to the seller and asks everyone to show what they have.",
      box: { at: "buyer", inside: "phone", seal: "whole" }, baton: "seller", onChain: true, next: "Show the receipt",
    };
    await w.confirmDelivery(w.slips[w.slips.length - 1].receipt);
    yield {
      title: "The courier shows the buyer's own signature",
      body: "One receipt ends the case. It carries three signatures, from the seal, the courier and the buyer, so nobody can say it was made up later. The contract records the delivery.",
      box: { at: "buyer", inside: "phone", seal: "whole" }, baton: "buyer", onChain: true,
      next: "Wait for the return window to end",
    };
    await w.wait((await w.chain.order(w.terms)).until, "The return window closes");
    await w.finalize();
    yield {
      title: "The seller is paid ₹20,000",
      body: "The courier did not need the platform to believe them. The buyer's own signature was enough.",
      box: { at: "buyer", inside: "phone", seal: "whole" }, baton: "buyer", onChain: true,
      end: {
        responsible: "buyer", summary: "You cannot deny a parcel you signed for.",
        today: "It would be the buyer's word against a tracking page the platform controls.",
      },
    };
  },
};

export const stories: Story[] = [
  honest, sellerBrick, sellerAlone, warehouseFake, warehouseReturn, courierSteals, courierCareless, buyerBrick, buyerDenies,
];
