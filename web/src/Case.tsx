import { useEffect, useState } from "react";
import type { Hex } from "viem";
import type { Chain } from "../../shared/chain.ts";
import { loadPhoto } from "./phones/device.ts";
import { readCase, type Loaded } from "./verdict.ts";

export function CasePage({ chain, id, block }: { chain: Chain; id?: string; block: number }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    if (!id || !/^0x[0-9a-f]{64}$/.test(id)) return setFailed("That is not an order number.");
    let live = true;
    readCase(chain, id as Hex, block).then((d) => live && setData(d), (e: Error) => live && setFailed(e.message));
    return () => { live = false; };
  }, [chain, id, block]);

  const { explorer, name } = chain.net;
  if (failed) {
    return (
      <section className="wrap notice">
        <h1>We could not read that case</h1>
        <p>{failed}</p>
        <a className="go" href="#/">Play a story</a>
      </section>
    );
  }
  if (!data) return <p className="wrap loading">Reading the case from {name}</p>;
  return (
    <section className="wrap case">
      <h1>{data.verdict}</h1>
      <p className="lead">{data.detail}</p>
      <div className="paper">
        <div>
          <h2>What the contract recorded</h2>
          <ol className="history">
            {data.rows.map((r) => (
              <li key={r.n} className={r.strong ? "strong" : undefined}>
                <time>{r.time}</time>
                <p>{r.text}</p>
                {explorer
                  ? <a href={`${explorer}/tx/${r.hash}`} target="_blank" rel="noreferrer">See the transaction</a>
                  : <code>{r.hash.slice(0, 18)}…</code>}
                {r.evidence && <Evidence hash={r.evidence} />}
              </li>
            ))}
          </ol>
        </div>
        <div>
          <h2>Everything public about this order</h2>
          <dl>{data.facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          <p className="small">
            Your browser read this page from {name} itself. There are no names, home addresses, product details or
            photos here, because none were ever put on the chain.
          </p>
        </div>
      </div>
    </section>
  );
}

/** The chain only holds a fingerprint. Whoever kept the photo can prove it is the same one. */
function Evidence({ hash }: { hash: Hex }) {
  const [photo] = useState(() => loadPhoto(hash));
  return photo ? (
    <figure className="evidence">
      <img className="shot" src={photo} alt="The photo behind this fingerprint" />
      <figcaption>This device kept the photo. It matches the fingerprint on the chain, {hash.slice(0, 10)}…</figcaption>
    </figure>
  ) : <p className="small">Photo or note fingerprint {hash.slice(0, 10)}…</p>;
}
