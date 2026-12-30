import { useEffect, useMemo, useState } from "react";
import { Chain } from "../../shared/chain.ts";
import type { Net } from "../../shared/protocol.ts";
import { getNet } from "./api.ts";
import { CasePage } from "./Case.tsx";
import { How } from "./How.tsx";
import { BatonArt } from "./marks.tsx";
import { Phones } from "./phones/Phones.tsx";
import { Play } from "./Play.tsx";

const readRoute = () => location.hash.replace(/^#\/?/, "").split("/");

export function App() {
  const [route, setRoute] = useState(readRoute);
  const [net, setNet] = useState<Net | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    const on = () => {
      setRoute(readRoute());
      window.scrollTo({ top: 0, behavior: "instant" });
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  useEffect(() => {
    setFailed(null);
    getNet().then(setNet, (e: Error) => setFailed(e.message));
  }, [tries]);

  const chain = useMemo(() => (net ? new Chain(net, location.origin) : null), [net]);
  const page = route[0];
  // A phone in the middle of a handover needs the whole screen.
  const bare = page === "p";

  return (
    <>
      {!bare && (
        <header>
          <a className="brand" href="#/"><BatonArt />Baton</a>
          <nav>
            <a href="#/" aria-current={page === "" ? "page" : undefined}>Play</a>
            <a href="#/phones" aria-current={page === "phones" ? "page" : undefined}>Use real phones</a>
            <a href="#/how" aria-current={page === "how" ? "page" : undefined}>How it works</a>
          </nav>
          {net && <Where net={net} />}
        </header>
      )}
      <main>
        {failed ? (
          <section className="wrap notice">
            <h1>Baton is not reachable</h1>
            <p>{failed}</p>
            <button className="go" onClick={() => setTries(tries + 1)}>Try again</button>
          </section>
        ) : !net || !chain ? (
          <p className="wrap loading">Connecting to the blockchain</p>
        ) : page === "case" ? (
          <CasePage key={route[1]} chain={chain} id={route[1]} block={Number(route[2]) || net.deployBlock} />
        ) : page === "phones" || page === "p" ? (
          <Phones chain={chain} route={route} />
        ) : page === "how" ? (
          <How net={net} />
        ) : (
          <Play chain={chain} />
        )}
      </main>
    </>
  );
}

const Where = ({ net }: { net: Net }) => {
  const short = `${net.baton.slice(0, 6)}…${net.baton.slice(-4)}`;
  return net.explorer ? (
    <a className="where" href={`${net.explorer}/address/${net.baton}`} target="_blank" rel="noreferrer">
      {net.name} <span>{short}</span>
    </a>
  ) : (
    <span className="where">{net.name} <span>{short}</span></span>
  );
};
