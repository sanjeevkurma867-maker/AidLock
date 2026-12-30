// What this device remembers: its own keys, its copies of the receipts, and the photos it has seen.
import type { Address, Hex } from "viem";
import { pack, unpack } from "../../../shared/protocol.ts";
import type { Place } from "../story/world.ts";
import { fingerprint, type Saved } from "./room.ts";

const read = <T>(key: string): T | null => {
  try {
    return unpack<T | null>(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
};
const write = (key: string, v: unknown) => {
  try {
    localStorage.setItem(key, pack(v));
  } catch {
    // Private windows may refuse storage. The page still works until it is closed.
  }
};

/** A private key made on this phone, or the address of a wallet that holds its own. */
export type Keys = Partial<Record<Place, Hex | Address>>;
export const loadKeys = (room: string) => read<Keys>(`baton:room:${room}`) ?? {};
export const saveKeys = (room: string, keys: Keys) => write(`baton:room:${room}`, keys);

export const loadReceipts = (room: string) => read<Saved>(`baton:receipts:${room}`);
export const saveReceipts = (room: string, saved: Saved) => write(`baton:receipts:${room}`, saved);

export type Table = { room: string; secret: string; funder: Hex; panel: [Hex, Hex, Hex]; seals: [Hex, Hex] };
export const loadTable = () => {
  const t = read<Table>("baton:table");
  return t?.secret ? t : null;
};
/** What a phone needs to join: where the mailbox is, and the key to its messages. */
export const linkTo = (t: Table) => `${t.room}.${t.secret}`;
export const saveTable = (t: Table | null) => write("baton:table", t);

const album = "baton:photos";
type Album = [Hex, string][];
export function savePhotos(photos: Record<Hex, string>) {
  const old = read<Album>(album) ?? [];
  const fresh = (Object.entries(photos) as Album).filter(([hash]) => !old.some(([h]) => h === hash));
  // Storage is small, so keep the latest few.
  if (fresh.length) write(album, [...old, ...fresh].slice(-24));
}
/** Finds a photo by its fingerprint and checks that it still matches. */
export function loadPhoto(hash: Hex): string | null {
  const url = (read<Album>(album) ?? []).find(([h]) => h === hash)?.[1];
  const jpeg = url?.split(",")[1];
  return url && jpeg && fingerprint(jpeg) === hash ? url : null;
}
