// Black pictograms in the spirit of the handling marks printed on cartons.
import type { Box as BoxState } from "./story/stories.ts";
import type { Place } from "./story/world.ts";

const hole = "var(--kraft)";

export function Mark({ place }: { place: Place }) {
  return (
    <svg viewBox="0 0 200 150" aria-hidden="true" className="mark">
      {place === "seller" && (
        <>
          <path d="M34 16h132l20 44H14z" />
          <path d="M14 60a14.3 14.3 0 0 0 28.6 0 14.3 14.3 0 0 0 28.6 0 14.3 14.3 0 0 0 28.6 0 14.3 14.3 0 0 0 28.6 0 14.3 14.3 0 0 0 28.6 0 14.3 14.3 0 0 0 28.6 0z" />
          <path d="M64 18 54 58M100 18v40M136 18l10 40" stroke={hole} strokeWidth="5" />
          <path d="M26 80h148v70H26z" />
          <path d="M42 94h36v56H42zM94 94h64v34H94z" fill={hole} />
          <path d="M104 128v-18h16v18zM128 128v-12h20v12z" />
        </>
      )}
      {place === "warehouse" && (
        <>
          <path d="M100 6 196 50v100H4V50z" />
          <path d="M28 68h144v82H28z" fill={hole} />
          <path d="M28 68h144v7H28zM28 104h144v6H28zM36 82h20v22H36zM62 88h26v16H62zM96 80h16v24H96zM120 86h22v18h-22zM36 122h30v28H36zM74 128h22v22H74zM104 118h26v32h-26zM138 126h26v24h-26z" />
          <path d="M148 88h16v16h-16z" />
          <path d="M80 34h40v8H80z" fill={hole} />
        </>
      )}
      {place === "courier" && (
        <>
          <path d="M8 38h112v88H8zM126 58h34l30 32v36h-64z" />
          <path d="M136 68h20l18 20h-38z" fill={hole} />
          <path d="M34 62h38V50l26 24-26 24V86H34z" fill={hole} />
          <circle cx="48" cy="128" r="22" fill={hole} /><circle cx="48" cy="128" r="16" /><circle cx="48" cy="128" r="6" fill={hole} />
          <circle cx="156" cy="128" r="22" fill={hole} /><circle cx="156" cy="128" r="16" /><circle cx="156" cy="128" r="6" fill={hole} />
        </>
      )}
      {place === "buyer" && (
        <>
          <path d="M100 8 192 78h-22v72H30V78H8z" />
          <path d="M138 14h18v34l-18-14z" />
          <path d="M78 92h44v58H78z" fill={hole} />
          <circle cx="112" cy="122" r="4" />
          <path d="M42 92h22v22H42zM136 92h22v22h-22z" fill={hole} />
          <circle cx="100" cy="58" r="10" fill={hole} />
        </>
      )}
    </svg>
  );
}

const insideName = { phone: "The phone", brick: "A brick", fake: "A fake", nothing: "Nothing", closed: "" } as const;

/** The box, with a window that only the audience can look through. A real one has no window. */
export function BoxArt({ box }: { box: Pick<BoxState, "seal"> & { inside: BoxState["inside"] | "closed" } }) {
  const torn = box.seal === "broken" || box.seal === "wrong";
  return (
    <figure className="boxart">
      <svg viewBox="0 0 160 128" role="img" aria-label={box.inside === "closed" ? "A closed box" : `Inside the box: ${insideName[box.inside].toLowerCase()}`}>
        <path d="M4 26 18 6h124l14 20z" fill="#8f5f33" />
        <path d="M4 26h152v98H4z" fill="#b27d49" />
        <path d="M118 26h38v98h-38z" fill="#a06d3b" />
        <path d="M4 26 18 6h124l14 20v98H4z" fill="none" stroke="var(--ink)" strokeWidth="4" strokeLinejoin="round" />
        <path d="M4 26h152" stroke="var(--ink)" strokeWidth="4" />
        {box.inside === "closed"
          ? <path d="M22 96V74m-7 9 7-9 7 9M40 96V74m-7 9 7-9 7 9M14 102h34" fill="none" stroke="var(--ink)" strokeWidth="4" strokeLinejoin="round" />
          : <rect x="26" y="42" width="108" height="70" rx="4" fill="#fff" stroke="var(--ink)" strokeWidth="4" />}
        {(box.inside === "phone" || box.inside === "fake") && (
          <g transform={box.inside === "fake" ? "rotate(9 80 77)" : undefined}>
            <rect x="62" y="48" width="36" height="58" rx="6" fill="var(--ink)" />
            <rect x="66" y="54" width="28" height="44" fill={box.inside === "phone" ? "#fff" : "#d8d2ca"} />
            {box.inside === "phone"
              ? <path d="m72 76 6 6 11-13" fill="none" stroke="var(--ink)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
              : <path d="M73 84c0-8 14-7 14-15 0-9-14-9-14-1m7 24v1" fill="none" stroke="var(--stop)" strokeWidth="4" strokeLinecap="round" transform="translate(0 -4)" />}
          </g>
        )}
        {box.inside === "brick" && (
          <g>
            <path d="M46 62h68v34H46z" fill="var(--stop)" stroke="var(--ink)" strokeWidth="4" strokeLinejoin="round" />
            <circle cx="64" cy="79" r="5" fill="var(--ink)" /><circle cx="80" cy="79" r="5" fill="var(--ink)" /><circle cx="96" cy="79" r="5" fill="var(--ink)" />
          </g>
        )}
        {box.inside === "nothing" && <path d="M52 77h56" stroke="#b9b1a6" strokeWidth="4" strokeDasharray="8 7" />}
        <g>
          <path d="M66 6h28v20H66z" fill="#fff" stroke="var(--ink)" strokeWidth="3" />
          {torn
            ? <path d="m64 20 6-8 6 7 6-9 6 8 8-7" fill="none" stroke="var(--stop)" strokeWidth="4" strokeLinejoin="round" />
            : <path d="m74 16 5 5 8-10" fill="none" stroke="var(--ink)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />}
        </g>
      </svg>
      {box.inside !== "closed" && <figcaption>{insideName[box.inside]}</figcaption>}
    </figure>
  );
}

export const Tick = ({ ok }: { ok: boolean }) => (
  <svg viewBox="0 0 24 24" className={ok ? "tick ok" : "tick no"} aria-hidden="true">
    {ok ? <path d="m5 12.5 4.5 4.5L19 7" /> : <path d="M6 6l12 12M18 6 6 18" />}
  </svg>
);

export const BatonArt = () => (
  <svg viewBox="0 0 120 30" className="batonart" aria-hidden="true">
    <rect x="1.5" y="1.5" width="117" height="27" rx="13.5" fill="var(--baton)" stroke="var(--ink)" strokeWidth="3" />
    <path d="M44 1.5h32v27H44z" fill="#fff" stroke="var(--ink)" strokeWidth="3" />
  </svg>
);
