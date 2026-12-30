import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { explain, type Chain } from "../../../shared/chain.ts";
import { CONTENTS, NO_HASH } from "../../../shared/protocol.ts";
import { relay, rooms, where } from "../api.ts";
import { BatonArt, Tick } from "../marks.tsx";
import { Moves, NAMES, Scene, Trail } from "../Play.tsx";
import type { Cover, Money, Place } from "../story/world.ts";
import { readCase, type Loaded } from "../verdict.ts";
import { Code } from "./Code.tsx";
import { linkTo, loadTable, saveTable, type Table } from "./device.ts";
import { lockFor, newSecret } from "./lock.ts";
import { Phone } from "./Phone.tsx";
import { Host, isLate, newSeed, Room, ROLES } from "./room.ts";

export function Phones({ chain, route }: { chain: Chain; route: string[] }) {
  const [page, id, what, seed] = route;
  if (page === "p" && id) return <Phone key={id} chain={chain} id={id} seed={what === "s" ? seed : undefined} />;
  return <TableTop chain={chain} />;
}

export const useRoom = (room: Room) => useSyncExternalStore(room.subscribe, room.snapshot);

export function openRoom(chain: Chain, link: string) {
  const [id, secret = ""] = link.split(".");
  return new Room(chain, {
    say: (kind, body) => rooms.say(id, kind, body),
    listen: (after, signal) => rooms.listen(id, after, signal),
  }, relay, lockFor(id, secret));
}

/** Countdowns should move every second, even when nothing else changes. */
export function useSeconds() {
  const [, beat] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => beat((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
}

/** Once an order is closed, what the chain says about it. */
export function useVerdict({ chain, id, openBlock, order }: Room): Loaded | null {
  const [end, setEnd] = useState<Loaded | null>(null);
  const closed = order?.state === "Closed";
  useEffect(() => {
    if (closed && id && openBlock) readCase(chain, id, openBlock).then(setEnd, () => {});
  }, [chain, id, openBlock, closed]);
  return end;
}

const key = privateKeyToAccount;
const and = (names: string[]) => names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
const time = (at: number) => new Date(at * 1000).toLocaleTimeString("en-IN", { hour12: false });

function TableTop({ chain }: { chain: Chain }) {
  const [table, setTable] = useState(loadTable);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const begin = async () => {
    setBusy(true);
    setFailed(null);
    try {
      const t: Table = {
        room: await rooms.create(), secret: newSecret(), funder: generatePrivateKey(),
        panel: [generatePrivateKey(), generatePrivateKey(), generatePrivateKey()], seals: [newSeed(), newSeed()],
      };
      const room = openRoom(chain, linkTo(t));
      await new Host(room, key(t.funder), [key(t.panel[0]), key(t.panel[1]), key(t.panel[2])]).open();
      saveTable(t);
      setTable(t);
    } catch (e) {
      setFailed(explain(e));
    }
    setBusy(false);
  };
  const clear = () => {
    saveTable(null);
    setTable(null);
  };

  if (table) return <Watching key={table.room} chain={chain} table={table} clear={clear} />;
  return (
    <section className="wrap intro">
      <div>
        <h1>Hand over a real box</h1>
        <p>
          Put a real box on the table. Each phone makes its own key and becomes the seller, the warehouse, the courier or
          the buyer. This screen shows who is responsible as the box changes hands.
        </p>
        <button className="go" disabled={busy} onClick={begin}>{busy ? "Setting the table" : "Start"}</button>
        {failed && <p className="oops">{failed}</p>}
      </div>
      <ul className="needs">
        <li><b>One or more phones</b><span>One phone can play more than one person.</span></li>
        <li><b>A box</b><span>Anything that can be closed with a sticker.</span></li>
        <li><b>A printer, if you have one</b><span>The seal is a sticker you can tear. You can also scan it from this screen.</span></li>
      </ul>
    </section>
  );
}

function Watching({ chain, table, clear }: { chain: Chain; table: Table; clear: () => void }) {
  const room = useMemo(() => openRoom(chain, linkTo(table)), [chain, table]);
  const host = useMemo(
    () => new Host(room, key(table.funder), [key(table.panel[0]), key(table.panel[1]), key(table.panel[2])]), [room, table],
  );
  useRoom(room);
  useSeconds();
  const end = useVerdict(room);
  const [purse, setPurse] = useState<{ money: Money; cover: Cover } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [origin, setOrigin] = useState(location.origin);
  const [voting, setVoting] = useState(false);

  useEffect(() => {
    // A phone cannot open "localhost", so point it at this computer's address on the Wi-Fi.
    if (/^(localhost|127\.)/.test(location.hostname)) where().then((url) => url && setOrigin(url), () => {});
  }, []);
  useEffect(() => {
    room.start();
    const timer = setInterval(() => host.tick().then(() => setFailed(null), (e) => setFailed(explain(e))), 1000);
    return () => {
      room.stop();
      clearInterval(timer);
    };
  }, [room, host]);
  const beat = `${room.order?.state}${room.order?.stage}${room.log.length}`;
  useEffect(() => {
    room.money().then((m) => m && setPurse(m), () => {});
  }, [room, beat]);

  const { order } = room;
  const missing = ROLES.filter((r) => !room.people[r]);
  const inCase = order?.stage === "Baton";
  const blamed = inCase ? room.roleOf(order.holder) : room.closer;
  const left = order ? Math.max(0, order.respondBy - room.now()) : 0;

  let title = "Scan this with each phone";
  let body = "Then choose who that phone is. One phone can be more than one person.";
  if (room.closed) [title, body] = ["This table has been cleared", "Start again to get a new one."];
  else if (missing.length === 0 && !room.terms) [title, body] = ["The seller is packing the box", "The seller's phone asks for the item, its weight and the seal."];
  else if (room.terms && !room.booked) [title, body] = ["The carriers are looking at the job", "Each one has to lock ₹20,000 before the buyer can pay."];
  else if (room.booked && (!order || order.state === "None")) [title, body] = ["The buyer can pay now", "The seller and both carriers have signed."];
  else if (order?.stage === "Panel") {
    title = "The panel decides";
    body = room.asker === "buyer"
      ? "The buyer opened the box alone, so no receipt can settle it. You are the reviewers."
      : `The ${room.asker} says this is not their fault, and no receipt can settle it. You are the reviewers.`;
  }
  else if (blamed && room.closer) [title, body] = ["The wrong item under a whole seal", `The ${blamed} closed this box, so the ${blamed} has to answer for it${inCase ? ` within ${left} s` : ""}.`];
  else if (blamed) [title, body] = [`The contract asks the ${blamed} who took the box`, `The ${blamed} has ${left} s to show a receipt. Without one, the ${blamed} is responsible.`];
  else if (order?.state === "Closed") [title, body] = [end?.verdict ?? "The contract has paid everyone", end?.money ?? "Reading the result from the blockchain."];
  else if (order?.state === "Delivered") [title, body] = ["The buyer has it", room.wantsReturn ? "The buyer wants to send it back. The courier has to check it and sign." : "The return window is open."];
  else if (order) {
    title = room.next ? `The ${room.holder} is responsible` : "The seller has the box back";
    body = !room.next ? "The seller can refund the buyer now. If not, the contract does it when the time runs out." : isLate(room) ? "The time has run out. Any phone can ask the contract who has the box." : `Until the ${room.next} signs for the box.`;
  }

  const opened = room.receipts.some((x) => x.h.contents !== CONTENTS.notOpened);
  const vote = async (who: Place) => {
    setVoting(true);
    await host.vote(room.people[who]!).catch((e) => setFailed(explain(e)));
    setVoting(false);
  };
  return (
    <section className="wrap stage">
      <div className="crumb">
        <button className="back" onClick={clear}>Clear the table</button>
        <p>Real phones, real signatures, play money</p>
      </div>
      <Scene
        step={room.terms ? {
          box: { at: room.holder, inside: "closed", seal: room.goingBack ? "new" : opened ? "broken" : "whole" },
          baton: order?.stage === "Panel" ? "panel" : order?.state === "Closed" ? null : blamed ?? room.holder,
        } : undefined}
      />
      <div className="desk">
        <div className="label">
          <h2>{title}</h2>
          <p>{body}</p>
          {room.refusal && order?.state !== "Closed" && <p className="oops">The {room.refusal.role} did not sign: {room.refusal.why}.</p>}
          {missing.length > 0 && !room.closed && (
            <>
              <div className="joincode"><Code text={`${origin}/#/p/${linkTo(table)}`} label="Link to join with a phone" /></div>
              {origin !== location.origin && <p className="small">The phone has to be on the same Wi-Fi as this computer.</p>}
              <p className="small">
                Still needed: {and(missing.map((r) => `the ${r}`))}. No phone?{" "}
                <a href={`${location.origin}/#/p/${linkTo(table)}`} target="_blank" rel="noreferrer">Join from this computer</a>.
              </p>
            </>
          )}
          {room.closed && <button className="go" onClick={clear}>Start again</button>}
          {order?.stage === "Panel" && (
            <>
              {room.claimPhoto && room.photos[room.claimPhoto] && <Shot src={room.photos[room.claimPhoto]} alt="The photo they sent" />}
              <div className="row">
                {choices(room).map(([who, label], i) => (
                  <button key={who} className={i ? "go quiet" : "go"} disabled={voting} onClick={() => vote(who)}>{label}</button>
                ))}
              </div>
            </>
          )}
          {order?.state === "Closed" && room.id && <a className="go" href={`#/case/${room.id}/${room.openBlock}`}>Read this case from the blockchain</a>}
          {failed && !room.closed && <p className="oops">{failed}</p>}
        </div>
        <aside>
          {room.terms && <Receipts room={room} blamed={blamed} />}
          <Seals table={table} origin={origin} open={!room.receipts.length || room.wantsReturn} />
        </aside>
        <aside>
          {purse && <Moves {...purse} />}
          {!room.ready && (
            <div className="seen">
              <h3>People</h3>
              <ul className="checks">
                {ROLES.map((r) => (
                  <li key={r}>{room.people[r] ? <Tick ok /> : <span className="tick wait" />}<span>{NAMES[r]}</span><b>{room.people[r] ? "Joined" : "Waiting"}</b></li>
                ))}
              </ul>
            </div>
          )}
          {room.log.length > 0 && (
            <Trail explorer={chain.net.explorer} txs={room.log.filter((l): l is { label: string; hash: Hex } => !!l.hash)} receipts={room.receipts.length} />
          )}
        </aside>
      </div>
    </section>
  );
}

/** Whom the reviewers may name. A buyer who gave a return back already has a signature for it. */
function choices({ asker, order }: Room): [Place, string][] {
  if (asker === "buyer") return [["seller", "The seller sent the wrong item"], ["buyer", "The buyer is not telling the truth"]];
  const names: Place[] = [asker!, "seller"];
  if (order!.state === "Open") names.push("buyer");
  return [...new Set(names)].map((who) => [who, `The ${who} is responsible`]);
}

export const Shot = ({ src, alt }: { src: string; alt: string }) => <img className="shot" src={src} alt={alt} />;

function Receipts({ room, blamed }: { room: Room; blamed: Place | null }) {
  return (
    <div className="seen">
      <h3>Signed receipts</h3>
      {!room.receipts.length && !blamed && (
        <p className="small">None yet. Each time the box changes hands, its seal and two people sign one.</p>
      )}
      <ul className="checks">
        {room.receipts.map((x) => {
          const [from, to] = [room.roleOf(x.h.from) ?? "seller", room.roleOf(x.h.to) ?? "buyer"];
          const wrong = x.h.contents === CONTENTS.wrong;
          return (
            <li key={x.h.at} className={wrong ? "gap" : undefined}>
              <Tick ok={!wrong} /><span>{NAMES[from]} to {to}</span><b>{wrong ? "Wrong item" : time(x.h.at)}</b>
              {x.h.evidence !== NO_HASH && room.photos[x.h.evidence] && <Shot src={room.photos[x.h.evidence]} alt={`Photo the ${to} took`} />}
            </li>
          );
        })}
        {blamed && !room.answer && !room.closer && <li className="gap"><Tick ok={false} /><span>{NAMES[blamed]} to anyone</span><b>No receipt</b></li>}
      </ul>
    </div>
  );
}

function Seals({ table, origin, open }: { table: Table; origin: string; open: boolean }) {
  const names = ["Seal for the box", "Seal for a return"];
  const text = (seed: Hex) => `${origin}/#/p/${linkTo(table)}/s/${seed.slice(2)}`;
  return (
    <details className="seen seals" key={String(open)} open={open}>
      <summary>The seals</summary>
      <p className="small">Stick the first one across the lid. Opening the box tears it, and a torn seal cannot be scanned.</p>
      {table.seals.map((seed, i) => (
        <figure key={seed} className="seal">
          <Code text={text(seed)} label={names[i]} />
          <figcaption><BatonArt /><b>{names[i]}</b><span>Do not accept if torn</span></figcaption>
        </figure>
      ))}
      <button className="go quiet" onClick={() => print()}>Print the seals</button>
      <p className="small">A printed code can be copied, so this only stands in for the real thing: a tag whose key never leaves its chip.</p>
    </details>
  );
}
