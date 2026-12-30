// The messages in a room are locked with a key that is only in the code people scan. Browsers never
// send the part of a link after "#" to a server, so the relay carries these messages without being
// able to read one, change one or add one.
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { managedNonce } from "@noble/ciphers/utils.js";
import { bytesToString, keccak256, stringToBytes } from "viem";
import { randomHash } from "../../../shared/protocol.ts";

export type Lock = { shut(kind: string, text: string): string; open(kind: string, sealed: string): string };

export const newSecret = () => randomHash().slice(2, 34);

export function lockFor(room: string, secret: string): Lock {
  const key = keccak256(stringToBytes(`${room}.${secret}`), "bytes");
  // The room and the kind of message are part of the lock, so the relay cannot move or relabel one.
  const box = (kind: string) => managedNonce(xchacha20poly1305)(key, stringToBytes(`${room} ${kind}`));
  return {
    shut: (kind, text) => {
      let raw = "";
      for (const b of box(kind).encrypt(stringToBytes(text))) raw += String.fromCharCode(b);
      return btoa(raw);
    },
    open: (kind, sealed) => bytesToString(box(kind).decrypt(Uint8Array.from(atob(sealed), (c) => c.charCodeAt(0)))),
  };
}
