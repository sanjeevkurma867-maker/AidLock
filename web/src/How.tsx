import type { ReactNode } from "react";
import gas from "../../docs/gas.json";
import type { Net } from "../../shared/protocol.ts";
import { Tick } from "./marks.tsx";

const total = (...names: (keyof typeof gas)[]) => names.reduce((sum, n) => sum + gas[n], 0).toLocaleString("en-GB");

const cases: [string, string, string][] = [
  ["The box never arrives", "The last signature shows who had it", "That carrier, from its locked money"],
  ["Someone opens it on the way", "The seal cannot sign any more, so the next person refuses it", "Whoever has it"],
  ["The seal is whole but the item is wrong", "The buyer and the courier both sign for what they saw", "The seller, who closed the box"],
  ["The buyer says it never came", "The buyer's own signature", "Nobody. The seller keeps the money"],
  ["The buyer returns a brick", "The courier looks first, and does not sign", "The buyer, who gets no refund"],
  ["A good return is swapped on the way", "The courier signed for the right item", "The courier"],
  ["Nobody takes the box", "It goes back the way it came, signed for at every step", "Nobody. The seller gets the item, the buyer gets the money"],
  ["The buyer opened it alone and says it is wrong", "Nothing, because only one person saw it", "Three reviewers decide"],
];

export function How({ net }: { net: Net }) {
  return (
    <>
      <section className="wrap anatomy">
        <div className="intro-text">
          <h1>Three signatures each time a box changes hands</h1>
          <p>A receipt counts only if all three signed it. So the last person on a receipt is the last person who had the box.</p>
        </div>
        <div className="slip" role="img" aria-label="A receipt with the signatures of the seal, the courier and the warehouse">
          <p className="slip-head">Receipt</p>
          <dl>
            <div><dt>From</dt><dd>Warehouse</dd></div>
            <div><dt>To</dt><dd>Courier</dd></div>
            <div><dt>Weight</dt><dd>412 g</dd></div>
            <div><dt>Inside</dt><dd>Not opened</dd></div>
            <div><dt>Photo</dt><dd>0x7be1…c40a</dd></div>
          </dl>
          <ul>
            <li><Tick ok /><div><b>The seal signs first</b><span>I am still whole.</span></div></li>
            <li><Tick ok /><div><b>Then the courier</b><span>I have it, in good condition.</span></div></li>
            <li><Tick ok /><div><b>Then the warehouse</b><span>I gave it to the courier.</span></div></li>
          </ul>
        </div>
        <dl className="lies">
          <Lie who="What if the seal lies?">
            The real seal is a tag with a key inside its chip. Tearing the sticker kills the chip, and a copy signs with
            the wrong key. It has to sign before the box is opened, because afterwards it cannot.
          </Lie>
          <Lie who="What if the receiver lies?">
            Signing for a bad box makes it their problem, so they have every reason to look first.
          </Lie>
          <Lie who="What if the giver lies?">
            They cannot hand anything over alone. Without the receiver's signature they are still responsible.
          </Lie>
          <Lie who="What if two carriers lie together?">
            The blame still lands on one of them, and each of them locked the full price before the box moved.
          </Lie>
          <Lie who="What if the reviewers lie?">
            Everyone accepted the same three before any money moved, and two of them have to agree. They are people, so they
            can be wrong. That is why they are only asked when no signature can settle it.
          </Lie>
          <Lie who="What if this website lies?">
            It only pays the gas and carries locked messages. Each phone checks every signature, reads the blockchain
            itself and keeps its own receipts. If our server is gone, any wallet can send them.
          </Lie>
        </dl>
      </section>

      <section className="wrap compare">
        <h2>Who pays when something goes wrong</h2>
        <div className="scroll">
          <table className="who">
            <thead><tr><th scope="col">What happened</th><th scope="col">What the receipts show</th><th scope="col">Who pays</th></tr></thead>
            <tbody>{cases.map(([what, shows, who]) => <tr key={what}><th scope="row">{what}</th><td>{shows}</td><td>{who}</td></tr>)}</tbody>
          </table>
        </div>
      </section>

      <section className="ink">
        <div className="wrap why">
          <div>
            <h2>The company in the dispute should not run the court</h2>
            <p>
              Signed receipts could sit in an ordinary database. The trouble is who runs it. On a marketplace, the company
              that owns the warehouse also holds the money, keeps the records and judges the claim. When its own warehouse
              loses a parcel, it judges itself.
            </p>
            <p>
              The blockchain cannot look inside a box. People and seals do that, with their own money behind what they sign.
              What it can do is these four jobs, without belonging to anyone in the dispute.
            </p>
          </div>
          <dl>
            <div><dt>It holds the money</dt><dd>The contract has no owner, no pause button and no way to change its rules.</dd></div>
            <div><dt>It keeps the time</dt><dd>"Nobody showed a receipt" proves something only if everyone looks in the same place at the same clock.</dd></div>
            <div><dt>It makes the carrier pay</dt><dd>The full price is locked before the box moves. Nobody can quietly unlock it for a friend.</dd></div>
            <div><dt>It fixes the deal</dt><dd>The seller, every carrier and the buyer sign the same terms. Change one letter and it is a different order.</dd></div>
          </dl>
        </div>
      </section>

      <section className="wrap facts">
        <div>
          <h2>What it costs</h2>
          <p>An honest order takes three transactions. Everything in between is free, because the receipts stay on people's phones.</p>
          <table>
            <thead><tr><th scope="col">Step</th><th scope="col">Gas</th></tr></thead>
            <tbody>
              <tr><th scope="row">The buyer pays</th><td>{total("Buyer pays into the contract")}</td></tr>
              <tr><th scope="row">The delivery is recorded</th><td>{total("Buyer's signature is recorded")}</td></tr>
              <tr><th scope="row">The contract pays out</th><td>{total("Final payout after the return window")}</td></tr>
              <tr className="sum"><th scope="row">An honest order</th><td>{total("Buyer pays into the contract", "Buyer's signature is recorded", "Final payout after the return window")}</td></tr>
              <tr><th scope="row">Paying the seller early</th><td>+ {total("Seller is paid early")}</td></tr>
              <tr><th scope="row">A return, there and back</th><td>+ {total("Return is collected and refunded", "Seller signs for the return")}</td></tr>
              <tr><th scope="row">A whole dispute</th><td>+ {total("A case is opened", "Two receipts are shown", "The case is settled")}</td></tr>
            </tbody>
          </table>
          <p className="small">Measured by running the contract, not estimated. At the prices of 30 December 2026, an honest order on Base comes to about 35 paise. The relay pays it, so nobody needs gas to buy, sell or carry.</p>
        </div>
        <div>
          <h2>What is public</h2>
          <ul className="checks public">
            <li><Tick ok /><span>Price, weight, deadlines and who paid</span></li>
            <li><Tick ok /><span>Addresses. Each phone makes a new one for each order</span></li>
            <li><Tick ok /><span>Fingerprints of the item, the photos and the terms</span></li>
            <li><Tick ok={false} /><span>Never names, phone numbers or home addresses</span></li>
            <li><Tick ok={false} /><span>Never the product, its serial number or the photos</span></li>
            <li><Tick ok={false} /><span>Never the receipts in between, unless there is a dispute</span></li>
          </ul>
        </div>
      </section>

      <section className="wrap limits">
        <h2>What Baton cannot do</h2>
        <ul>
          <li><b>Stop a seller from packing a fake.</b> Open the box at the door, where two people see it. If you open it alone, only the panel can help you.</li>
          <li><b>Stop a buyer and a courier from lying together.</b> They could both sign that a good item was wrong. The seller can then call the panel.</li>
          <li><b>Work without money behind it.</b> A carrier with 1,000 parcels a day at ₹800, three days on the road, has about ₹24 lakh locked. If that money costs 12% a year, it adds about 80 paise to each parcel.</li>
          <li><b>Take cash.</b> The buyer's money has to be in the contract before the box leaves, so cash on delivery does not work.</li>
          <li><b>Make a printed seal safe.</b> A printed code can be copied. A chip cannot. This demo prints them so that anyone can try it.</li>
          <li><b>Force a carrier to collect a return.</b> If nobody comes, the contract has nothing to judge.</li>
          <li><b>Wait for ever.</b> Someone has to show the receipt in time. Any copy will do, and the relay shows the ones it has.</li>
        </ul>
      </section>

      <section className="wrap contracts">
        <h2>The contracts on {net.name}</h2>
        <dl>
          <Address net={net} name="Baton" at={net.baton}>Holds the money and decides who pays</Address>
          <Address net={net} name="Test rupee" at={net.token}>Play money that anyone can make</Address>
          <Address net={net} name="Batch" at={net.batch}>Sends several signed actions as one transaction</Address>
        </dl>
      </section>
    </>
  );
}

const Lie = ({ who, children }: { who: string; children: ReactNode }) => <div><dt>{who}</dt><dd>{children}</dd></div>;

const Address = ({ net, name, at, children }: { net: Net; name: string; at: string; children: ReactNode }) => (
  <div>
    <dt>{name}<span>{children}</span></dt>
    <dd>{net.explorer ? <a href={`${net.explorer}/address/${at}`} target="_blank" rel="noreferrer"><code>{at}</code></a> : <code>{at}</code>}</dd>
  </div>
);
