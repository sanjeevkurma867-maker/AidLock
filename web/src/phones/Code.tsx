import encodeQR from "qr";
import { useEffect, useMemo, useRef, useState } from "react";

/** A QR code drawn as one crisp shape, so it prints cleanly at any size. */
export function Code({ text, label }: { text: string; label: string }) {
  const { path, size } = useMemo(() => {
    const rows = encodeQR(text, "raw", { border: 2, ecc: "medium" });
    let d = "";
    rows.forEach((row, y) => row.forEach((on, x) => { if (on) d += `M${x} ${y}h1v1h-1z`; }));
    return { path: d, size: rows.length };
  }, [text]);
  return (
    <svg className="code" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <path d={`M0 0h${size}v${size}H0z`} fill="#fff" /><path d={path} fill="#17130e" />
    </svg>
  );
}

export const sealIn = (text: string) => /\/s\/([0-9a-f]{32})$/.exec(text.trim())?.[1] ?? null;

/** Browsers only lend the camera to pages served over https. The phone's own camera app works everywhere. */
export const canScan = () => window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;

export function Scanner({ found, cancel }: { found: (seed: string) => void; cancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [note, setNote] = useState("Point the camera at the seal.");
  const done = useRef(found);
  done.current = found;

  useEffect(() => {
    let stop = () => {};
    let gone = false;
    void (async () => {
      try {
        const { QRCanvas, frameLoop, rearCamera } = await import("qr/dom.js");
        const camera = await rearCamera(video.current!);
        if (gone) return camera.stop();
        const canvas = new QRCanvas();
        const end = frameLoop(() => {
          const text = camera.readFrame(canvas);
          if (typeof text !== "string") return;
          const seed = sealIn(text);
          if (!seed) return setNote("That code is not a Baton seal.");
          stop();
          navigator.vibrate?.(60);
          done.current(seed);
        });
        stop = () => {
          end();
          camera.stop();
        };
      } catch {
        setNote("The camera is not available. Allow it in your browser, or use your phone's camera app.");
      }
    })();
    return () => {
      gone = true;
      stop();
    };
  }, []);

  return (
    <div className="scanner">
      <video ref={video} playsInline muted />
      <p>{note}</p>
      <button className="go quiet" onClick={cancel}>Stop scanning</button>
    </div>
  );
}
