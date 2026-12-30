import { useCallback, useEffect, useRef, useState } from "react";
import type { Chain } from "../../shared/chain.ts";
import { rupees, showRupees } from "../../shared/protocol.ts";
import { relay } from "./api.ts";
import { BatonArt, BoxArt, Mark, Tick } from "./marks.tsx";
import { stories, type Step, type Story } from "./story/stories.ts";
import { DEMO_PACE, SLOW_PACE, World, type Cover, type Escape, type Money, type Place } from "./story/world.ts";

export const PLACES: Place[] = ["seller", "warehouse", "courier", "buyer"];
export const NAMES: Record<Place, string> = { seller: "Seller", warehouse: "Warehouse", courier: "Courier", buyer: "Buyer" };

export function Play({ chain }: { chain: Chain }) {
  const [run, setRun] = useState<{ story: Story; n: number } | null>(null);
  const start = (story: Story) => {
    setRun({ story, n: (run?.n ?? 0) + 1 });
    window.scrollTo({ top: 0, behavior: "instant" });
  };
  return run
    ? <Stage key={run.n} chain={chain} story={run.story} again={() => start(run.story)} leave={() => setRun(null)} />
    : <Choose chain={chain} pick={start} />;
}

function Choose({ chain, pick }: { chain: Chain; pick: (s: Story) => void }) {
  const honest = stories.find((s) => s.who === "nobody")!;
  return (
    <>
      <section className="wrap hero">
        <h1>Who swapped the phone?</h1>
        <p>
          Sellers send their stock to someone else's warehouse. When a parcel goes wrong, the platform that runs the
          warehouse also holds the money and decides who is to blame. Baton gives that job to a smart contract.
        </p>
      </section>
      <section className="wrap">
        <h2 className="ask">Choose who cheats</h2>
        <div className="chooser">
          {PLACES.map((p) => (
            <div key={p} className="cheat">
              <Mark place={p} />
              <h3>{NAMES[p]}</h3>
              {stories.filter((s) => s.who === p).map((s) => (
                <button key={s.id} onClick={() => pick(s)}><b>{s.trick}</b><span>{s.blurb}</span></button>
              ))}
            </div>
          ))}
        </div>
        <button className="nobody" onClick={() => pick(honest)}><b>{honest.trick}</b><span>{honest.blurb}</span></button>
        <p className="small">
          Every story runs on {chain.net.name} with new keys and play money. You do not need a wallet.
        </p>
      </section>
      <section className="ink">
        <div className="wrap rule">
          <BatonArt />
          <p>You are responsible for a parcel until the next person signs for it.</p>
          <p className="small">That is the only rule. If something goes wrong, whoever cannot show the next signature pays.</p>
        </div>
      </section>
      <section className="wrap compare">
        <h2>The warehouse should not be the judge</h2>
        <div className="scroll">
          <table>
            <thead><tr><td /><th scope="col">On a marketplace today</th><th scope="col">With Baton</th></tr></thead>
            <tbody>
              <tr><th scope="row">Who holds the money</th><td>The platform</td><td>A contract nobody controls</td></tr>
              <tr><th scope="row">Who keeps the records</th><td>The platform</td><td>Everyone who touched the parcel</td></tr>
              <tr><th scope="row">Who decides who pays</th><td>The platform, even when its own warehouse is at fault</td><td>The signatures, or a panel both sides chose</td></tr>
              <tr><th scope="row">When the seller is paid</th><td>Days or weeks after delivery</td><td>In the same transaction as the delivery</td></tr>
              <tr><th scope="row">When a return is refunded</th><td>After someone checks it</td><td>At the door, when the courier signs</td></tr>
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

type Shown = { step: Step; money: Money; cover: Cover };

function Stage({ chain, story, again, leave }: { chain: Chain; story: Story; again: () => void; leave: () => void }) {
  const world = useRef<World>(null);
  const play = useRef<AsyncGenerator<Step, void, void>>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [busy, setBusy] = useState(true);
  const [status, setStatus] = useState("Setting up");
  const [failed, setFailed] = useState<string | null>(null);
  const label = useRef<HTMLHeadingElement>(null);

  const next = useCallback(async () => {
    setBusy(true);
    setStatus("One moment");
    try {
      const { value } = await play.current!.next();
      if (value) {
        const [money, cover] = await Promise.all([world.current!.money(), world.current!.cover()]);
        setShown({ step: value, money, cover });
        requestAnimationFrame(() => label.current?.focus({ preventScroll: true }));
      }
    } catch (e) {
      setFailed((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (play.current) return;
    const slow = chain.net.chainId === 11155111;
    const w = new World(chain.net, chain, relay, { ...(slow ? SLOW_PACE : DEMO_PACE), ...(slow ? {} : story.pace) });
    w.status = setStatus;
    world.current = w;
    play.current = story.play(w);
    void next();
  }, [chain, story, next]);

  // Presenters can use the arrow key or a clicker.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.key === "ArrowRight" || e.key === "PageDown") && !busy && !failed && shown?.step.next) void next();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [busy, failed, shown, next]);

  const step = shown?.step;
  const w = world.current;
  return (
    <section className="wrap stage" aria-busy={busy}>
      <div className="crumb">
        <button className="back" onClick={leave}>Choose another</button>
        <p>{story.who === "nobody" ? story.trick : <><b>{NAMES[story.who]}</b> {story.trick.toLowerCase()}</>}</p>
      </div>
      <Scene step={step} />
      <div className="desk">
        <div className="label" aria-live="polite">
          {failed ? (
            <>
              <h2>That step did not go through</h2>
              <p>{failed}</p>
              <button className="go" onClick={again}>Start this story again</button>
            </>
          ) : !step ? (
            <>
              <h2>Everyone signs before any money moves</h2>
              <p>The seller, the warehouse, the courier and the buyer each get a new key. Each carrier brings a bond of ₹50,000.</p>
              <button className="go" disabled>{status}</button>
            </>
          ) : (
            <>
              <h2 ref={label} tabIndex={-1}>{step.title}</h2>
              <p>{step.body}</p>
              {step.deadline && w && <Escapes key={step.title} world={w} holder={step.baton as Place} deadline={step.deadline} />}
              {step.next && <button className="go" disabled={busy} onClick={next}>{busy ? status : step.next}</button>}
              {step.end && (
                <div className="end">
                  <p className="verdict">{step.end.summary}</p>
                  <p className="today"><b>On a marketplace today:</b> {step.end.today}</p>
                  {step.end.real && (
                    <p className="today">
                      <b>In real life:</b> {step.end.real.text}{" "}
                      <a href={step.end.real.url} target="_blank" rel="noreferrer">{step.end.real.source}</a>
                    </p>
                  )}
                  <div className="row">
                    <button className="go" onClick={leave}>Try another cheat</button>
                    {w && <a className="go quiet" href={`#/case/${w.id}/${w.openBlock}`}>Read this case from the blockchain</a>}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
        {step && w && <aside>{step.screen ? <Phone screen={step.screen} /> : <Seen world={w} step={step} />}</aside>}
        {shown && w && <aside><Moves money={shown.money} cover={shown.cover} /><Trail explorer={w.net.explorer} txs={w.txs} receipts={w.slips.length} /></aside>}
      </div>
    </section>
  );
}

type View = { box: Parameters<typeof BoxArt>[0]["box"] & { at: Place }; baton: Step["baton"] };

export function Scene({ step }: { step?: View }) {
  const at = step ? PLACES.indexOf(step.box.at) : 0;
  const holder = step?.baton && step.baton !== "panel" ? PLACES.indexOf(step.baton) : -1;
  return (
    <div className="scene">
      <div className="places">
        {PLACES.map((p, i) => (
          <div key={p} className={i === holder ? "place holds" : "place"}><Mark place={p} /><span>{NAMES[p]}</span></div>
        ))}
      </div>
      {step && holder >= 0 && <div className="tag" style={{ "--at": holder } as React.CSSProperties}><BatonArt /><span>Responsible</span></div>}
      {step?.baton === "panel" && <div className="tag" style={{ "--at": 1.5 } as React.CSSProperties}><BatonArt /><span>Panel decides</span></div>}
      <div className="road" />
      {step && <div className="mover" style={{ "--at": at } as React.CSSProperties}><BoxArt box={step.box} /></div>}
    </div>
  );
}

function Phone({ screen }: { screen: NonNullable<Step["screen"]> }) {
  return (
    <div className="phone">
      <h3>{NAMES[screen.who]}'s phone</h3>
      <ul className="checks">
        {screen.checks.map((c) => <li key={c.label}><Tick ok={c.ok} /><span>{c.label}</span><b>{c.value}</b></li>)}
      </ul>
      <p className={screen.signed ? "sig yes" : "sig no"}><b>{screen.signed ? "Signed" : "Not accepted"}</b>{screen.note}</p>
    </div>
  );
}

type Line = { ok: boolean | null; label: string; value: string };

/** What the contract knows at this point, taken from its own events. */
function seen(w: World, step: Step): { title: string; lines: Line[]; note?: string } {
  const events = w.txs.flatMap((t) => t.events);
  const name = (a: string) => {
    const place = w.place(a as `0x${string}`);
    return place ? NAMES[place] : "Funder";
  };
  const low = (a: string) => name(a).toLowerCase();
  const time = (at: number) => new Date(at * 1000).toLocaleTimeString("en-IN", { hour12: false });

  if (events.some((e) => e.eventName === "PanelCalled")) {
    const votes = new Map(events.flatMap((e) => (e.eventName === "Voted" ? [[e.args.reviewer, e.args.responsible] as const] : [])));
    return {
      title: "The panel",
      lines: w.panel.map((p, i) => {
        const named = votes.get(p.address);
        return { ok: named ? true : null, label: `Reviewer ${i + 1}`, value: named ? `Named the ${low(named)}` : "No vote yet" };
      }),
      note: "Two matching votes decide. The seller, both carriers and the buyer all accepted these three before any money moved.",
    };
  }

  const wrong = events.find((e) => e.eventName === "WrongContents");
  if (wrong?.eventName === "WrongContents") {
    return {
      title: "What the contract has seen",
      lines: [
        { ok: true, label: "Seal", value: "Whole before opening" },
        { ok: false, label: "Item", value: "Wrong, two people signed" },
        { ok: null, label: "Closed by", value: `The ${low(wrong.args.sealedBy)}` },
      ],
      note: "Nobody can reach inside a sealed box, so this falls on whoever closed it.",
    };
  }

  if (events.some((e) => e.eventName === "CaseOpened")) {
    const lines: Line[] = [];
    for (const e of events) {
      if (e.eventName === "Passed") lines.push({ ok: true, label: `${name(e.args.from)} to ${low(e.args.to)}`, value: time(e.args.at) });
      if (e.eventName === "Delivered") lines.push({ ok: true, label: `${name(e.args.from)} to buyer`, value: "Signed by the buyer" });
      if (e.eventName === "ReturnCollected") {
        lines.length = 0;
        lines.push({ ok: true, label: `Buyer to ${low(e.args.carrier)}`, value: "Buyer refunded" });
      }
    }
    const found = events.some((e) => e.eventName === "Delivered") && !events.some((e) => e.eventName === "ReturnCollected");
    if (!found && step.baton && step.baton !== "panel") {
      lines.push({ ok: false, label: `${NAMES[step.baton]} to anyone`, value: "No receipt" });
    }
    return { title: "Receipts shown to the contract", lines };
  }

  if (events.some((e) => e.eventName === "Finalized")) {
    return {
      title: "What the contract has seen",
      lines: [
        { ok: true, label: "Delivery", value: "Signed by the buyer" },
        { ok: true, label: "Return", value: "None was signed for" },
        { ok: true, label: "Return window", value: "Over" },
      ],
    };
  }
  return {
    title: "Signed before the money moved",
    lines: [
      { ok: true, label: "Seller", value: "Price, route and panel" },
      { ok: true, label: "Warehouse", value: "Locked ₹20,000" },
      { ok: true, label: "Courier", value: "Locked ₹20,000" },
      { ok: true, label: "Buyer", value: "Paid ₹20,000" },
    ],
    note: "Each carrier locks the full price. If one of them disappears, the money is already there.",
  };
}

function Seen({ world, step }: { world: World; step: Step }) {
  const { title, lines, note } = seen(world, step);
  return (
    <div className="seen">
      <h3>{title}</h3>
      <ul className="checks">
        {lines.map((l) => (
          <li key={l.label} className={l.ok === false ? "gap" : undefined}>
            {l.ok === null ? <span className="tick wait" /> : <Tick ok={l.ok} />}<span>{l.label}</span><b>{l.value}</b>
          </li>
        ))}
      </ul>
      {note && <p className="small">{note}</p>}
    </div>
  );
}

/** Where the money went, compared with the moment before the order. It always adds up to zero. */
const before: Money = {
  buyer: rupees(20_500), contract: 0n, seller: rupees(50_000), warehouse: rupees(50_000), courier: rupees(50_000), funder: rupees(20_000),
};
const purses: [keyof Money, string][] = [
  ["buyer", "Buyer"], ["contract", "Contract"], ["seller", "Seller"], ["warehouse", "Warehouse"], ["courier", "Courier"], ["funder", "Funder"],
];

export function Moves({ money, cover }: { money: Money; cover: Cover }) {
  const rows = purses.map(([k, name]) => ({
    name, change: money[k] - before[k], locked: k === "warehouse" || k === "courier" ? cover[k] : 0n,
  }));
  const panel = -rows.reduce((sum, r) => sum + r.change, 0n);
  if (panel) rows.push({ name: "Panel", change: panel, locked: 0n });
  return (
    <div className="moves">
      <h3>Money since the order began</h3>
      <ul>
        {rows.map(({ name, change, locked }) => {
          const width = Math.min(100, (Number(change < 0n ? -change : change) / Number(rupees(20_000))) * 100);
          return (
            <li key={name} className={change === 0n ? "none" : change > 0n ? "up" : "down"}>
              <span>{name}</span>
              <i aria-hidden="true"><em style={{ width: `${width / 2}%` }} /></i>
              <b>{change !== 0n ? `${change > 0n ? "+" : ""}${showRupees(change)}` : locked ? `${showRupees(locked)} locked` : "No change"}</b>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Trail({ explorer, txs, receipts }: { explorer: string | null; txs: { hash: string; label: string }[]; receipts: number }) {
  return (
    <details className="trail" open>
      <summary>{txs.length} {txs.length === 1 ? "transaction" : "transactions"}, {receipts} private {receipts === 1 ? "receipt" : "receipts"}</summary>
      <ol>
        {txs.map((t) => (
          <li key={t.hash}>
            {explorer
              ? <a href={`${explorer}/tx/${t.hash}`} target="_blank" rel="noreferrer">{t.label}</a>
              : <span>{t.label}</span>}
            <code>{t.hash.slice(0, 10)}</code>
          </li>
        ))}
      </ol>
    </details>
  );
}

function Escapes({ world, holder, deadline }: { world: World; holder: Place; deadline: number }) {
  const [list, setList] = useState<Escape[]>([]);
  const [left, setLeft] = useState<number | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [asking, setAsking] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    world.escapes(holder).then((l) => live && setList(l), () => {});
    let ends = 0;
    world.chain.now().then((now) => { ends = Date.now() + (deadline - now) * 1000; }, () => {});
    const timer = setInterval(() => ends && live && setLeft(Math.max(0, Math.ceil((ends - Date.now()) / 1000))), 250);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [world, holder, deadline]);

  const attempt = async (e: Escape) => {
    setAsking(e.label);
    const no = await world.chain.refusal(e.call, e.from);
    setAnswers((a) => ({ ...a, [e.label]: no ?? "The contract would accept this." }));
    setAsking(null);
  };
  const over = left === 0;
  const name = NAMES[holder].toLowerCase();
  return (
    <div className="escapes">
      <p className="clock">
        <b>{left === null ? "…" : over ? "Time is up" : `${left} s`}</b>
        {over ? ` The ${name} has no receipt to show.` : ` left. Can the ${name} get out of it?`}
      </p>
      <ul>
        {list.map((e) => (
          <li key={e.label}>
            <button disabled={over || asking !== null || !!answers[e.label]} onClick={() => attempt(e)}>{e.label}</button>
            {answers[e.label] && <p><Tick ok={false} /><span><b>{answers[e.label]}</b> {e.why}</span></p>}
          </li>
        ))}
      </ul>
    </div>
  );
}
