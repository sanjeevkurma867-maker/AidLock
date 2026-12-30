import { createContext, use, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Hex, LocalAccount } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { explain, type Chain } from "../../../shared/chain.ts";
import { CONTENTS, NO_HASH } from "../../../shared/protocol.ts";
import { NoRelay, sendWith } from "../api.ts";
import { BatonArt, Mark, Tick } from "../marks.tsx";
import { NAMES } from "../Play.tsx";
import type { Place } from "../story/world.ts";
import { canScan, Scanner } from "./Code.tsx";
import { loadKeys, loadReceipts, loadTable, saveKeys, savePhotos, saveReceipts, type Keys } from "./device.ts";
import { openRoom, Shot, useRoom, useSeconds, useVerdict } from "./Phones.tsx";
import { shrink } from "./photo.ts";
import { isLate, Player, ROLES, settle, todo, type Look, type Room } from "./room.ts";
import { connect, fromWallet, hasWallet, walletAccount } from "./wallet.ts";

/** What to do when the relay is gone: let this person's own wallet send things. */
const GoAlone = createContext<(() => void) | null>(null);

const clock = (t: number) => new Date(t * 1000).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
const left = (s: number) => {
  const [min, sec] = [Math.floor(Math.max(0, s) / 60), Math.max(0, s) % 60];
  return [min && `${min} min`, (sec || !min) && `${sec} s`].filter(Boolean).join(" ");
};

export function Phone({ chain, id, seed }: { chain: Chain; id: string; seed?: string }) {
  const room = useMemo(() => openRoom(chain, id), [chain, id]);
  const version = useRoom(room);
  useSeconds();
  const [keys, setKeys] = useState<Keys>(() => loadKeys(id));
  const [chosen, setChosen] = useState<Place | null>(null);
  const [adding, setAdding] = useState(false);
  const [ownWallet, setOwnWallet] = useState(false);
  const [scanned, setScanned] = useState<Hex | null>(seed ? `0x${seed}` : null);

  useEffect(() => {
    room.start();
    return () => room.stop();
  }, [room]);
  // The camera app opened this page with the seal in the address. Keep the seal, drop it from the address.
  useEffect(() => { if (seed) history.replaceState(null, "", `#/p/${id}`); }, [seed, id]);
  // The receipts are this person's protection, so they stay on this phone and not only with the relay.
  const kept = `${room.receipts.length} ${room.openBlock} ${Object.keys(room.photos).length}`;
  useEffect(() => {
    const saved = room.saved();
    if (saved && Object.keys(keys).length) saveReceipts(id, saved);
    savePhotos(room.photos);
  }, [kept, room, id, keys]);
  const { closed } = room;
  useEffect(() => {
    const mine = closed && !room.terms ? loadReceipts(id) : null;
    if (mine) room.restore(mine);
  }, [closed, room, id]);

  const accounts = useMemo(() => {
    const list: [Place, LocalAccount][] = [];
    for (const r of ROLES) {
      const k = keys[r];
      if (k?.length === 66) list.push([r, privateKeyToAccount(k)]);
      else if (k && hasWallet()) list.push([r, walletAccount(chain.net, k)]);
    }
    return list;
  }, [keys, chain]);
  // If two phones asked for the same part at once, only one of them got it.
  const players = useMemo(
    () => accounts.map(([r, account]) => new Player(room, r, account)).filter((p) => p.mine || !room.people[p.role]),
    [accounts, room, version], // eslint-disable-line
  );
  const has = (...kinds: string[]) => players.find((p) => kinds.includes(todo(p).kind));
  const busy = has("give", "sell", "take", "pay", "undo", "receive", "collect", "prove");
  const signal = busy ? `${busy.role}${todo(busy).kind}` : "";
  // When someone on this phone has something to do, show them.
  useEffect(() => { if (signal) setChosen(null); }, [signal]);

  const join = async (role: Place) => {
    let secret: Hex = generatePrivateKey();
    let account: LocalAccount = privateKeyToAccount(secret);
    if (ownWallet) {
      account = await connect(chain.net);
      const other = room.roleOf(account.address);
      if (other) throw new Error(`That account is already the ${other}. Choose another one in your wallet.`);
      secret = account.address;
    }
    await new Player(room, role, account).join();
    const next = { ...keys, [role]: secret };
    saveKeys(id, next);
    setKeys(next);
    setAdding(false);
  };

  if (!id.includes(".")) {
    return <Screen chain={chain}><h1>This link is not complete</h1><p>Scan the code on the table again.</p></Screen>;
  }
  if (room.closed && !(players.length && room.terms)) {
    return <Screen chain={chain}><h1>This table has been cleared</h1><p>Ask for a new code to scan.</p></Screen>;
  }
  if (!players.length || adding) {
    return (
      <Screen chain={chain}>
        <h1>Who are you?</h1>
        <p>{ownWallet
          ? "Your wallet signs each receipt and payment. The relay pays the gas."
          : "This phone makes a key for you and keeps it. You do not need a wallet."}</p>
        <div className="roles">
          {ROLES.map((r) => (
            <Act key={r} className="role" disabled={!!room.people[r]} run={() => join(r)}>
              <Mark place={r} /><b>{NAMES[r]}</b>{room.people[r] && <span>Taken</span>}
            </Act>
          ))}
        </div>
        {hasWallet() && (
          <label className="pick"><input type="checkbox" checked={ownWallet} onChange={(e) => setOwnWallet(e.target.checked)} />Sign with my own wallet</label>
        )}
        {adding && <button className="back" onClick={() => setAdding(false)}>Go back</button>}
      </Screen>
    );
  }

  const me = players.find((p) => p.role === chosen) ?? busy ?? has("keep") ?? players[0];
  const { order } = room;
  const inCase = order?.stage === "Baton";
  const blamed = inCase ? room.roleOf(order.holder) : room.closer;
  const resting = order?.state === "Closed" || order?.stage === "Panel" || (order?.state === "Delivered" && !room.wantsReturn);
  const owner = blamed ?? (room.terms && !resting ? room.holder : null);
  return (
    <Screen chain={chain}>
      <div className="tabs">
        {players.map((p) => (
          <button key={p.role} aria-pressed={p.role === me.role} onClick={() => setChosen(p.role)}><Mark place={p.role} />{NAMES[p.role]}</button>
        ))}
        {!room.ready && <button onClick={() => setAdding(true)}>Add another</button>}
      </div>
      {(room.closed || room.alone) && (
        <p className="holding">
          {room.closed ? "The relay has forgotten this table." : "The relay is not answering."} Your receipts are still on
          this phone{hasWallet() && ", and your own wallet can send them"}.
        </p>
      )}
      {owner && (
        <p className={owner === me.role ? "holding mine" : "holding"}>
          <BatonArt />{owner === me.role ? "You are responsible" : `The ${owner} is responsible`}
        </p>
      )}
      <div className="label">
        <Task key={`${me.role}${todo(me).kind}`} me={me} room={room} scanned={scanned} used={() => setScanned(null)} />
        {room.refusal && room.holder === me.role && order?.state !== "Closed" && <p className="oops">The {room.refusal.role} did not sign: {room.refusal.why}.</p>}
        {inCase && blamed && blamed !== me.role && <CaseNote room={room} who={blamed} until={order.respondBy} />}
        {room.answer && <Act run={() => me.show()}>Show the receipts on this phone</Act>}
        {isLate(room) && (
          <div className="extra">
            <p>The time to {order!.state === "Open" ? "deliver" : "bring it back"} has run out.</p>
            <Act run={() => me.openCase()}>{me.role === "buyer" ? "It never came" : me.role === "seller" && room.goingBack ? "It never came back" : "Ask who has it"}</Act>
          </div>
        )}
      </div>
      {room.terms && room.item && <Facts room={room} />}
    </Screen>
  );
}

const Screen = ({ chain, children }: { chain: Chain; children: ReactNode }) => (
  <GoAlone value={hasWallet() ? () => sendWith(fromWallet(chain.net)) : null}>
    <section className="handset">{children}</section>
  </GoAlone>
);

/** A button that shows it is working and says so in words if it fails. */
function Act({ run, children, className = "go", disabled }: {
  run: () => Promise<unknown>; children: ReactNode; className?: string; disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [stuck, setStuck] = useState(false);
  const goAlone = use(GoAlone);
  const press = async () => {
    setBusy(true);
    setFailed(null);
    setStuck(false);
    try {
      await run();
    } catch (e) {
      setFailed(explain(e));
      setStuck(e instanceof NoRelay);
    }
    setBusy(false);
  };
  return (
    <>
      <button className={className} disabled={disabled || busy} aria-busy={busy} onClick={press}>{busy && className.startsWith("go") ? "One moment" : children}</button>
      {failed && <p className="oops">{failed}</p>}
      {stuck && goAlone && (
        <button className="go quiet" onClick={() => { goAlone(); void press(); }}>Send it from my own wallet</button>
      )}
    </>
  );
}

type TaskProps = { me: Player; room: Room; scanned: Hex | null; used: () => void };

function Task({ me, room, scanned, used }: TaskProps) {
  const t = todo(me);
  const { terms, item, offer, order } = room;
  switch (t.kind) {
    case "wait": return <><h1>{t.title}</h1><p>{t.body}</p></>;
    case "sell": return <Sell me={me} room={room} scanned={scanned} used={used} />;
    case "receive": return <Receive me={me} room={room} scanned={scanned} used={used} />;
    case "collect": return <Receive me={me} room={room} scanned={scanned} used={used} collect />;
    case "done": return <Done room={room} />;
    case "take":
      return (
        <>
          <h1>Carry a parcel worth ₹20,000?</h1>
          <p>Your phone posts a ₹50,000 bond in play money. ₹20,000 of it is locked until the parcel is delivered. If it goes missing while you have it, that money goes to the seller.</p>
          <Act run={() => me.takeJob()}>Take the job</Act>
        </>
      );
    case "pay":
      return (
        <>
          <h1>{item!.product}</h1>
          <p>₹20,000, delivered by {clock(terms!.deliverBy)}. You can return it for {left(terms!.returnWindow)} after that. A contract holds your money. The seller and the warehouse cannot touch it.</p>
          <Act run={() => me.pay()}>Pay ₹20,000</Act>
        </>
      );
    case "carry": {
      const { next, turned } = room;
      const back = ROLES[ROLES.indexOf(me.role) - 1];
      return (
        <>
          <h1>You have the box</h1>
          <p>
            Hand it to the {next}. You are responsible until the {next} signs.
            {me.role !== "seller" && !turned && " If nobody takes it, you can take it back."}
          </p>
          {me.role === "seller"
            ? <Cancel me={me} />
            : <Act className="go quiet" run={() => me.turn(!turned)}>{turned ? "Send it out again" : `Take it back to the ${back}`}</Act>}
        </>
      );
    }
    case "undo":
      return (
        <>
          <h1>The box is back</h1>
          <p>The buyer never got it, so the money goes back to them, and the money in the carriers' bonds is free again.</p>
          <Act run={() => me.cancel()}>Refund the buyer</Act>
        </>
      );
    case "give": {
      const { h } = offer!;
      const to = room.roleOf(h.to)!;
      const wrong = h.contents === CONTENTS.wrong;
      return (
        <>
          <h1>{wrong ? `The ${to} says the item is wrong` : `The ${to} checked the box`}</h1>
          <ul className="checks">
            <li><Tick ok /><span>Seal</span><b>Signed</b></li>
            <li><Tick ok /><span>Weight</span><b>{h.weight} g</b></li>
            <li>{h.contents ? <Tick ok={!wrong} /> : <span className="tick wait" />}<span>Item</span><b>{["Not opened", "Right", "Wrong"][h.contents]}</b></li>
          </ul>
          {h.evidence !== NO_HASH && <Shot src={room.photos[h.evidence]} alt={`Photo the ${to} took`} />}
          <p>{wrong ? "Sign only if you saw it too. The seal was whole, so this falls on whoever closed the box." : `Once you sign, the ${to} is responsible and you are not.`}</p>
          <Act run={() => me.give()}>{wrong ? "Sign: I saw it too" : `Sign: I gave it to the ${to}`}</Act>
        </>
      );
    }
    case "keep": {
      const opened = room.receipts.some((x) => x.h.contents === CONTENTS.match);
      return (
        <>
          <h1>It is yours</h1>
          <p>You can return it for another {left(order!.until - room.now())}.</p>
          <Act run={() => me.askReturn()}>Return it</Act>
          {!opened && (
            <AskPanel label="Photograph what you found" run={(photo) => me.claim(photo)}>
              Opened it alone and found the wrong item? The panel can decide. It costs ₹500, and you get that back if you
              are right.
            </AskPanel>
          )}
        </>
      );
    }
    case "prove": {
      const wrong = room.closer !== null;
      const cost = me.role === "seller" ? "the buyer gets the money back" : "₹20,000 moves from your bond to the seller";
      return (
        <>
          <h1>{wrong ? "The box you closed had the wrong item" : "The contract says you have the box"}</h1>
          <p className="clock"><b>{left(order!.respondBy - room.now())}</b> {wrong ? "left to answer." : "left to show who took it."}</p>
          <p>{wrong
            ? `Two people signed that the seal was whole and the item was wrong. If you do nothing, ${cost}.`
            : `If nobody signed for it after you, ${cost}.`}</p>
          <Overdue room={room} />
          {me.role === "seller" && order!.state === "Open" && <Act run={() => me.cancel()}>Refund the buyer now</Act>}
          <AskPanel label={wrong ? "Add a photo you have" : "Take a photo of the box"} run={(photo) => me.escalate(photo)}>
            {wrong ? "Did they sign for something that is not true?" : "Did the next person refuse a good box?"} The panel can
            look at it. It costs ₹500 from your bond.
          </AskPanel>
        </>
      );
    }
  }
}

function Cancel({ me }: { me: Player }) {
  const [sure, setSure] = useState(false);
  if (!sure) return <p><button className="linkish" onClick={() => setSure(true)}>Cancel the order</button></p>;
  return (
    <div className="extra">
      <p>The buyer gets everything back, and the order ends here.</p>
      <Act className="go quiet" run={() => me.cancel()}>Refund the buyer</Act>
      <button className="back" onClick={() => setSure(false)}>Keep the order</button>
    </div>
  );
}

function AskPanel({ label, run, children }: { label: string; run: (jpeg?: string) => Promise<unknown>; children: ReactNode }) {
  const [photo, setPhoto] = useState<string | null>(null);
  return (
    <div className="extra">
      <p>{children}</p>
      <PhotoInput label={label} photo={photo} set={setPhoto} alone />
      <Act className="go quiet" run={() => run(photo ?? undefined)}>Ask the panel</Act>
    </div>
  );
}

function PhotoInput({ label, photo, set, alone = false }: {
  label: string; photo: string | null; set: (jpeg: string | null) => void; alone?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const take = async (file?: File) => {
    if (!file) return;
    setFailed(null);
    await shrink(file).then(set, (e) => setFailed(explain(e)));
  };
  return (
    <div className="photo">
      {photo && <Shot src={`data:image/jpeg;base64,${photo}`} alt="The photo you took" />}
      <label className="pick">
        <input type="file" accept="image/*" capture="environment" onChange={(e) => take(e.target.files?.[0])} />
        {photo ? "Take it again" : label}
      </label>
      {photo && <p className="small">You {!alone && "both "}sign its fingerprint, so nobody can swap it later.</p>}
      {failed && <p className="oops">{failed}</p>}
    </div>
  );
}

/** The table usually settles a case on time. If it is closed, any phone can. */
const Overdue = ({ room }: { room: Room }) =>
  room.order && room.now() > room.order.respondBy + 6 ? <Act run={() => settle(room)}>Settle the case</Act> : null;

const CaseNote = ({ room, who, until }: { room: Room; who: Place; until: number }) => (
  <div className="extra">
    <p>
      {room.closer
        ? `The seal was whole and the item was wrong, so the ${who} has to answer for it.`
        : `The contract has asked the ${who} to show who took the box.`}{" "}
      {left(until - room.now())} left.
    </p>
    <Overdue room={room} />
  </div>
);

function SealInput({ label, got, torn }: { label: string; got: (seed: Hex) => void; torn?: () => void }) {
  const [scanning, setScanning] = useState(false);
  const table = loadTable();
  const here = table && location.hash.includes(table.room) ? table.seals : null;
  if (scanning) return <Scanner found={(s) => got(`0x${s}`)} cancel={() => setScanning(false)} />;
  return (
    <>
      {canScan()
        ? <button className="go" onClick={() => setScanning(true)}>{label}</button>
        : <p><b>{label}:</b> open your camera app and point it at the seal. It brings you back here.</p>}
      {torn && <button className="go quiet" onClick={torn}>It is torn</button>}
      {here && (
        <p className="small">
          This computer made the seals, so it can stand in for the camera.{" "}
          <button className="linkish" onClick={() => got(here[0])}>Use the box seal</button>{" or "}
          <button className="linkish" onClick={() => got(here[1])}>use the return seal</button>
        </p>
      )}
    </>
  );
}

function Sell({ me, room, scanned, used }: TaskProps) {
  const [product, setProduct] = useState("Phone, 128 GB, black");
  const [serial, setSerial] = useState("356938035643809");
  const [grams, setGrams] = useState("412");
  const [minutes, setMinutes] = useState(5);
  const [seal, setSeal] = useState<Hex | null>(scanned);
  useEffect(() => { if (scanned) used(); }, [scanned, used]);
  const n = Number(grams);
  const ready = product.trim() && serial.trim() && n > 0 && n < 1e6 && seal;
  return (
    <>
      <h1>Pack the box</h1>
      <label>What is it?<input value={product} maxLength={80} onChange={(e) => setProduct(e.target.value)} /></label>
      <label>Serial number<input value={serial} maxLength={60} onChange={(e) => setSerial(e.target.value)} /></label>
      <label>Weight when closed, in grams<input inputMode="numeric" value={grams} onChange={(e) => setGrams(e.target.value.replace(/\D/g, ""))} /></label>
      <label>Deliver within
        <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
          {[2, 5, 15].map((m) => <option key={m} value={m}>{m} minutes</option>)}
        </select>
      </label>
      {seal
        ? <p className="got"><Tick ok />The seal is scanned. <button className="linkish" onClick={() => setSeal(null)}>Use another</button></p>
        : <><p>Close the box, stick the seal across the lid and scan it.</p><SealInput label="Scan the seal" got={setSeal} /></>}
      <Act disabled={!ready} run={() => me.sell(product.trim(), serial.trim(), n, seal!, minutes)}>Offer it for ₹20,000</Act>
    </>
  );
}

function Receive({ me, room, scanned, used, collect = false }: TaskProps & { collect?: boolean }) {
  const { holder, item, terms } = room;
  const asksInside = me.role === "buyer" || (me.role === "seller" && room.goingBack);
  const [matches, setMatches] = useState(false);
  const [look, setLook] = useState<Look | null>(null);
  const packed = collect || !room.goingBack ? terms!.weight : room.receipts.find((x) => BigInt(x.h.newSeal) !== 0n)?.h.weight;
  const [typed, setTyped] = useState("");
  const [grams, setGrams] = useState("");
  const [contents, setContents] = useState<number | null>(collect ? CONTENTS.match : asksInside ? null : CONTENTS.notOpened);
  const [failed, setFailed] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const touch = async (seed: Hex | null) => {
    setFailed(null);
    try {
      setLook(await me.look(seed));
    } catch (e) {
      setFailed(explain(e));
    }
  };
  // Judge the weight once they stop typing, not after the first digit.
  useEffect(() => {
    const timer = setTimeout(() => setGrams(typed), typed ? 600 : 0);
    return () => clearTimeout(timer);
  }, [typed]);
  useEffect(() => {
    if (!scanned || (collect && !matches)) return;
    used();
    void touch(scanned);
    // Only a new scan should trigger this.
  }, [scanned, matches]); // eslint-disable-line

  if (collect && !matches) {
    return (
      <>
        <h1>The buyer wants to return it</h1>
        <p>Open the box and check the item before you sign. If you sign for a brick, you are responsible for a phone.</p>
        <p className="item"><b>{item!.product}</b>Serial number {item!.serial}</p>
        <button className="go" onClick={() => setMatches(true)}>It matches</button>
        <Act className="go quiet" run={() => me.refuse("the serial number does not match")}>It does not match</Act>
      </>
    );
  }
  if (!look) {
    return (
      <>
        <h1>{collect ? "Close it with a new seal" : `The ${holder} has a box for you`}</h1>
        <p>{collect
          ? "Put the item back, close the box and stick a new seal across the lid. Then scan the new seal."
          : "Scan the seal before you accept it. A whole seal can sign. A torn one cannot."}</p>
        <SealInput label={collect ? "Scan the new seal" : "Scan the seal"} got={touch} torn={collect ? undefined : () => touch(null)} />
        {failed && <p className="oops">{failed}</p>}
      </>
    );
  }

  const n = Number(grams);
  const fits = !!grams && me.weightFits(n);
  const good = look.whole && fits;
  return (
    <>
      <h1>{!look.whole ? "Do not accept this box" : good || !grams ? "The seal is whole" : "The weight is wrong"}</h1>
      <ul className="checks">
        <li><Tick ok={look.whole} /><span>Seal</span><b>{look.whole ? "Signed" : look.tap === "0x" ? "No answer" : "Wrong key"}</b></li>
        <li>
          {grams ? <Tick ok={fits} /> : <span className="tick wait" />}<span>Weight</span>
          <b><input className="grams" aria-label="Weight in grams" inputMode="numeric" value={typed} onChange={(e) => setTyped(e.target.value.replace(/\D/g, ""))} /> g</b>
        </li>
      </ul>
      {look.whole && !typed && (
        <p>
          Put the box on a scale and type what it says.{" "}
          <button className="linkish" onClick={() => { setTyped(String(packed)); setGrams(String(packed)); }}>No scale? Use the packed weight</button>
        </p>
      )}
      {good && asksInside && (
        <fieldset>
          <legend>Open it now, while the {holder} is here. What is inside?</legend>
          {([[CONTENTS.match, "The right item"], [CONTENTS.wrong, "The wrong item"], [CONTENTS.notOpened, "I will open it later"]] as const).map(([v, name]) => (
            <label key={v} className="pick"><input type="radio" name="inside" checked={contents === v} onChange={() => setContents(v)} />{name}</label>
          ))}
          {contents === CONTENTS.notOpened && <p className="small">If it turns out to be wrong later, only the panel can help you.</p>}
        </fieldset>
      )}
      {good && <PhotoInput label={asksInside ? "Add a photo of the item" : "Add a photo of the box"} photo={photo} set={setPhoto} />}
      {look.whole && !grams ? null : good
        ? <Act disabled={contents === null} run={() => me.receive(look, n, contents!, photo ?? undefined)}>{contents === CONTENTS.wrong ? "Sign: this is the wrong item" : "Sign: I have it, in good condition"}</Act>
        : <p>If you do not sign, the {holder} is still responsible.</p>}
      <Act
        className="go quiet"
        run={async () => {
          await me.refuse(!look.whole ? "the seal did not answer" : grams && !fits ? "the weight was wrong" : "changed their mind");
          setLook(null);
        }}
      >
        Do not accept
      </Act>
    </>
  );
}

function Done({ room }: { room: Room }) {
  const end = useVerdict(room);
  const { id, openBlock } = room;
  return (
    <>
      <h1>{end?.verdict ?? "This order is finished"}</h1>
      <p>{end?.money ?? "Reading the result from the blockchain."}</p>
      {id && openBlock > 0 && <a className="go" href={`#/case/${id}/${openBlock}`}>See how it was decided</a>}
    </>
  );
}

function Facts({ room }: { room: Room }) {
  const { terms, item, receipts } = room;
  const time = (t: number) => new Date(t * 1000).toLocaleTimeString("en-IN", { hour12: false });
  return (
    <details className="seen">
      <summary>{receipts.length} signed {receipts.length === 1 ? "receipt" : "receipts"} on this phone</summary>
      <dl>
        <div><dt>Item</dt><dd>{item!.product}</dd></div>
        <div><dt>Serial number</dt><dd>{item!.serial}</dd></div>
        <div><dt>Deliver by</dt><dd>{clock(terms!.deliverBy)}</dd></div>
        {receipts.map((x) => (
          <div key={x.h.at}><dt>{time(x.h.at)}</dt><dd>The {room.roleOf(x.h.to)} signed for it from the {room.roleOf(x.h.from)}, {x.h.weight} g</dd></div>
        ))}
      </dl>
    </details>
  );
}
