# Architecture

One sentence first: **people sign receipts between themselves, and a contract that belongs to nobody turns the missing receipt into a payment.**

## The parts

```mermaid
flowchart LR
    subgraph people["Phones and scanners"]
        S[Seller]
        W[Warehouse]
        C[Courier]
        B[Buyer]
    end
    T["Seal on the box<br/>signs with its own key"]
    R["Relay<br/>mailbox, gas, watchtower"]
    N["Public node"]
    K["Baton contract<br/>holds the money and decides"]
    T -- "I am whole" --> people
    people -- "locked messages" --> R
    R -- "signed actions" --> K
    people -. "the same actions, from any wallet" .-> K
    K --> N
    N -- "state and events" --> people
```

| Part | What it does | What it cannot do | If it disappears |
|---|---|---|---|
| **Contract** (`contracts/src/Baton.sol`) | Holds the price and the bonds, keeps the deadlines, checks every signature, pays | Look inside a box | It cannot. No owner, no pause, no upgrade |
| **Phones** (`web/src/phones`) | Make and keep their own keys, sign, check what others signed, keep the receipts | Act for anyone else | Any copy of a receipt works, from any device |
| **Seal** | Signs once per handover, while it is whole | Say what is in the box | The next person refuses the box |
| **Relay** (`server/app.ts`) | Pays gas, passes messages, shows receipts for people whose phones are off | Forge, change or read the locked messages, or decide anything | A phone sends its receipts from its own wallet |
| **Public node** | Lets anyone read the contract | Change what is there | The app switches to a second one |

## An order from start to finish

```mermaid
sequenceDiagram
    participant S as Seller
    participant W as Warehouse
    participant C as Courier
    participant B as Buyer
    participant K as Baton contract
    S->>W: the terms, signed
    S->>C: the terms, signed
    W->>S: signs the same terms
    C->>S: signs the same terms
    B->>K: open: one signature pays and accepts the terms
    Note over K: price held, and locked again in both bonds
    S->>W: box, receipt 1 (seal, warehouse, seller)
    W->>C: box, receipt 2 (seal, courier, warehouse)
    C->>B: box, receipt 3 (seal, buyer, courier)
    C->>K: confirmDelivery with receipt 3
    Note over K: bonds are free, the return window starts
    K->>S: advance: a funder's money, minus the seller's discount
    Note over K: the return window ends
    K->>S: finalize: the price, to the seller or the funder
```

Receipts 1 and 2 never touch the chain. That is why an honest order costs three transactions however many hands the box passes through.

## A dispute

```mermaid
sequenceDiagram
    participant A as Anyone
    participant K as Baton contract
    participant S as Seller
    participant W as Warehouse
    participant C as Courier
    A->>K: openCase, after the delivery date
    Note over K: the seller holds the baton
    S->>K: pass, with receipts 1 and 2
    Note over K: now the courier holds it, and the courier's clock runs
    Note over C: no receipt to show
    A->>K: expire, after the deadline
    K->>A: the buyer gets the price back
    K->>S: the price comes out of the courier's bond
```

**Everyone has one clock for the whole case, as in chess.** Showing a receipt stops yours and starts the next person's. If the baton comes back to you, your clock goes on from where it stopped. A box can go back and forth many times before it is lost, so a thief may have a pile of old receipts. Showing them one by one only uses up the thief's own time. Whoever answers with their newest receipt is never asked again.

Three things can end it sooner:

- **The final signature.** If the buyer (or, on a return, the seller) signed for the box, that one receipt settles the case by itself, even if receipts in between are lost.
- **Two people report the wrong item** under a whole seal (`reportWrongContents`). Nobody could reach inside, so the baton goes to whoever closed the box.
- **The holder asks the panel** (`escalate`), for example when the next person refuses a good box.

## When nobody takes the box

The buyer is not at home, or refuses it. The courier takes it back the way it came, and each person signs for it again, as on the way out. When the seller has it, the seller calls the order off (`cancel`), the buyer is refunded and the carriers' bonds are free. If the seller does nothing, anyone can open a case after the delivery date. The receipts lead back to the seller, and the contract refunds the buyer.

Without those signatures "it could not be delivered" is only a claim, and the courier is still responsible.

## States

```mermaid
stateDiagram-v2
    [*] --> Open: the buyer pays
    Open --> Delivered: the buyer signs
    Open --> Closed: cancelled, or a case is settled
    Delivered --> Closed: the return window ends, or the panel decides
    Delivered --> Returning: a carrier collects the return
    Returning --> Closed: the seller signs, or a case is settled
```

`Open` and `Returning` can have a case going on (stage `Baton`). Any of the three can be in front of the reviewers (stage `Panel`).

## What people sign

Everything is an EIP-712 message bound to this chain and this contract, so a signature is useless anywhere else.

| Message | Signed by | What it says |
|---|---|---|
| `Terms` | Seller, every carrier | Price, weight, tolerance, deadlines, route, reviewers, item fingerprint, seal address. **Its hash is the order number** |
| `ReceiveWithAuthorization` (EIP-3009) | Buyer, funder, anyone posting a bond | "Take this much from me." The one-time number is the order number, so the buyer accepts the terms and pays with one signature |
| `Tap` | The seal | Order, from, to, moment. Nothing about the contents, because it signs before the box is open |
| `Handover` | Receiver, then giver | Order, from, to, moment, weight, contents (not opened, right, wrong), new seal, fingerprint of a photo |
| `Escalate`, `Vote`, `Cancel`, `Device` | Holder, reviewer, seller, operator and scanner | Ask the panel, decide, call it off, let a scanner sign for a company |

A receipt is a `Handover` with three signatures: seal, receiver, giver. The contract accepts a person's own key, a registered scanner (`addDevice`), and a wallet contract that several people control (ERC-1271), which is how a company would hold a large bond.

## The contract

| Function | Who must have signed | What it does |
|---|---|---|
| `open` | Seller, every carrier, buyer | Takes the price, locks it in each carrier's bond |
| `confirmDelivery` | Seal, buyer, whoever handed it over | Frees the bonds, starts the return window, ends any case |
| `advance` | Funder | Pays the seller now. Escrow is not touched |
| `finalize` | Nobody | After the window, pays the seller or the funder |
| `collectReturn` | New seal, carrier, buyer | Refunds the buyer at the door, covers the way back |
| `confirmReturn` | Return seal, seller, carrier | Closes the return |
| `openCase` | Nobody | After a deadline, gives the baton to whoever first had the box |
| `pass` | Three per receipt | Moves the baton along a chain of receipts, and with it the clock |
| `reportWrongContents` | Seal, receiver, giver | Gives the baton to whoever closed the box |
| `claimToPanel`, `escalate`, `vote` | Buyer, holder, reviewers | The human path |
| `expire` | Nobody | Time is up, so the holder is responsible |
| `cancel` | Seller | Refunds the buyer, at any time before delivery |

**Anyone may send any of these.** Authority comes from the signatures inside, never from the sender. Bonds and scanners have their own functions. `addBond` and `addDevice` also go by signature. Only `depositBond`, `withdrawBond` and `revokeDevice` act for whoever sends them.

### Bonds

```text
bond    = everything a carrier has put in
locked  = the sum of the prices of the parcels it may be carrying now
free    = bond - locked      (can be withdrawn at any moment)
```

`open` fails unless every carrier has the full price free. On a return only the carrier who collects needs it; the others are skipped, so one empty bond cannot stop a buyer from returning, and a skipped carrier cannot be handed the baton. Debts are only ever taken from the free part, so one order can never eat the cover of another. A person posts a bond with one signature (`addBond`). A company whose money sits in a shared wallet contract sends it itself (`depositBond`).

### Choices

- **Terms are not stored.** They go in as data and their hash is the key. That keeps `open` cheap and makes "change one letter" impossible.
- **No upgrade path.** A contract that decides disputes should not have someone who can change the rules during one. A new version is a new address, and orders choose which one they use.
- **EIP-3009 and not approvals.** The buyer signs once, needs no gas, and leaves no open allowance behind. USDC works the same way.
- **An L2.** An honest order costs about 35 paise on Base. On the same day it would have cost about ₹19 on Ethereum itself. What we give up is that Base has one sequencer, so real deadlines should be a day or more.

## The relay

It is a small Node server. It holds one key. That key has no rights in the contract, and all it does is pay gas.

- **Forwarding.** It accepts Baton actions and play-money minting, checks each with a dry run, limits how many each visitor can send, and sends them one at a time so two never clash.
- **Rooms.** A room is a mailbox. Phones lock what they say with XChaCha20-Poly1305, using a key that is only in the scanned link after the `#`, which browsers never send. The room and the kind of message are bound into the lock, so the relay cannot read, change, relabel or invent a message. Terms and receipts are readable, because the watchtower needs them, and they are protected by their signatures.
- **Watchtower.** When a case opens, it shows the receipts in the room, so a courier whose phone is off is not blamed for silence. It can repeat a receipt. It cannot make one.

Rooms live in memory. If the relay restarts, they are gone, and each phone still has its receipts.

## The phones

Each phone makes a key the first time it takes a part, or uses its owner's wallet. It checks every signature it is shown before it signs anything, and refuses to sign for a photo it has not seen. Its screens are drawn from one function, `todo()` in [`room.ts`](../web/src/phones/room.ts), which has no screens in it. That is how the tests can play a table of separate devices in a few seconds.

## Reading a case

The case page asks a public node for the order's events, starting from the block it was opened in and stopping at the event that closed it. Public nodes limit how far one search may go, so it takes 2,000 blocks at a time, and drops to 200 if the node insists. Nothing on that page comes from our server.
