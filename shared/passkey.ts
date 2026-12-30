// Accounts that a fingerprint or a face controls. The key is made inside the phone's security chip
// and never leaves it. This file turns what a phone returns into a signature the contract accepts,
// and checks such a signature without asking anyone, so it also works with no internet.
import { p256 } from "@noble/curves/p256.js";
import {
  concatHex, decodeAbiParameters, encodeAbiParameters, getContractAddress, getCreate2Address, hashTypedData, hexToBytes,
  isAddressEqual, sha256, size, sliceHex, toHex, type Address, type Hex, type LocalAccount,
} from "viem";
import { toAccount } from "viem/accounts";

export type Point = { x: Hex; y: Hex };
/** What a phone hands back after a touch. */
export type Assertion = { authenticatorData: Uint8Array; clientDataJSON: Uint8Array; signature: Uint8Array };
/** Somebody who signs with a key in software, or with a finger. A finger's wallet has to be made once. */
export type Signer = LocalAccount & { point?: Point };

const parts = [
  { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "uint256" }, { type: "bytes" }, { type: "bytes" },
] as const;
const ascii = (b: Uint8Array) => String.fromCharCode(...b);
const word = (n: bigint) => toHex(n, { size: 32 });
const base64url = (b: Uint8Array) => btoa(ascii(b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const challenge = (digest: Hex) => `"challenge":"${base64url(hexToBytes(digest))}"`;
const TYPE = '"type":"webauthn.get"';

/** Where the wallet for a key is, or will be. The same sum as in Passkeys.sol. */
export function walletOf(factory: Address, { x, y }: Point): Address {
  const template = getContractAddress({ from: factory, nonce: 1n });
  const bytecode = concatHex([
    "0x61", toHex(64 + 45, { size: 2 }), "0x3d81600a3d39f3363d3d373d3d3d363d73", template,
    "0x5af43d82803e903d91602b57fd5bf3", x, y,
  ]);
  return getCreate2Address({ from: factory, salt: word(0n), bytecode });
}

/** The key travels at the end of its own signature, so the other phone can check it alone. */
export function wrap({ x, y }: Point, digest: Hex, { authenticatorData, clientDataJSON, signature }: Assertion): Hex {
  // Phones may return either of two equal signatures, and the contract accepts only the lower one.
  const { r, s } = p256.Signature.fromDER(signature).normalizeS();
  const text = ascii(clientDataJSON);
  return concatHex([
    encodeAbiParameters(parts, [
      word(r), word(s), BigInt(text.indexOf(challenge(digest))), BigInt(text.indexOf(TYPE)), toHex(authenticatorData),
      toHex(clientDataJSON),
    ]), x, y,
  ]);
}

export function checkPasskey(factory: Address, who: Address, digest: Hex, signature: Hex): boolean {
  const end = size(signature);
  if (end < 256) return false;
  const [x, y] = [sliceHex(signature, end - 64, end - 32), sliceHex(signature, end - 32)];
  if (!isAddressEqual(walletOf(factory, { x, y }), who)) return false;
  const [r, s, at, type, data, client] = decodeAbiParameters(parts, sliceHex(signature, 0, end - 64));
  const text = ascii(hexToBytes(client));
  const want = challenge(digest);
  const flags = hexToBytes(data)[32] ?? 0;
  if (text.slice(Number(type), Number(type) + TYPE.length) !== TYPE) return false;
  if (text.slice(Number(at), Number(at) + want.length) !== want) return false;
  // Touched, and the finger or face was checked. A key cannot be backed up if it may not be.
  if ((flags & 5) !== 5 || (flags & 24) === 16) return false;
  return p256.verify(
    { r: BigInt(r), s: BigInt(s) }, hexToBytes(sha256(concatHex([data, sha256(client)]))),
    hexToBytes(concatHex(["0x04", x, y])), { lowS: true, prehash: false },
  );
}

/** Makes an account out of a key and a way to ask for a touch. */
export function passkeyAccount(factory: Address, point: Point, ask: (digest: Hex) => Promise<Assertion>): Signer {
  const never = async (): Promise<never> => {
    throw new Error("This account only signs receipts and payments.");
  };
  const account = toAccount({
    address: walletOf(factory, point), signMessage: never, signTransaction: never,
    signTypedData: async (message) => {
      const digest = hashTypedData(message as never);
      return wrap(point, digest, await ask(digest));
    },
  });
  return Object.assign(account, { point });
}
