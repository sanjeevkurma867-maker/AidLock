# Baton

**When a parcel goes wrong, the company that runs the warehouse usually decides who pays. Baton gives that job to a smart contract.**

One rule settles every case:

> You are responsible for a parcel until you show that the next person signed for it in good condition.

Each time the box changes hands, three signatures make a receipt: the seal on the box, the person taking it and the person giving it. The receipts stay on people's phones. They reach the blockchain only when money has to move. Whoever cannot show the next receipt pays, from money they locked before the parcel left the shop.

Built for the Blockchain Hackathon at Elan, IIT Hyderabad. Theme: Trust in Centralized E-Commerce Fulfillment Networks. **Track 3, Returns and Disputes.**

![Baton's page when a courier has swapped the phone. The contract has asked the courier for a receipt, and the attempts to escape are refused.](docs/images/play.jpg)

## Try it

Pick who cheats: the seller, the warehouse, the courier or the buyer. Each story runs real transactions, and then lets you try to escape as the cheat. Or open **Use real phones**, put a box on the table and hand it over with your own phones. You need no wallet, no account and no test money.

<p>
  <img src="docs/images/phone.jpg" width="230" alt="The buyer's phone at the door: the seal has signed, the weight is right, and it asks what is inside before the buyer signs.">
  <img src="docs/images/table.jpg" width="580" alt="The screen on the table: the courier is responsible, two receipts are signed, and ₹20,000 is locked for each carrier.">
</p>

<!-- contracts:start -->
The contracts are not on a public test network yet. `npm run deploy -- base-sepolia` puts them there and fills in this table.
<!-- contracts:end -->

## The problem

A seller sends stock to someone else's warehouse. From then on, other people hold the goods, and one company owns the warehouse, keeps the records, holds the money and judges the claim.

- Meesho describes it on its own blog: a seller ships a bedsheet and [a bar of soap comes back](https://www.meesho.io/blog/when-the-wrong-thing-comes-back-how-meesho-stopped-putting-the-burden-on-sellers). The seller had to film the unboxing and claim within 7 days, and the money was stuck for about 15 days.
- The time to claim is short everywhere: [7 days on Meesho, 14 on Flipkart, 15 on Amazon](https://www.clickpost.ai/blog/return-fraud-statistics-india). One seller in Surat says claims are [refused even with full proof](https://www.thecore.in/business/from-turtles-to-plants-fake-returns-impacting-businesses-online-3752301).
- A police complaint in Ahmedabad, [reported in November 2026](https://deshgujarat.com/2026/11/23/mobile-phone-parcels-stolen-swapped-with-cardboard-rolls-delivery-boy-booked-in-ahmedabad/), says a delivery worker replaced four phones worth ₹3.9 lakh with other things and handed the boxes back as undelivered.
- Buyers have the same problem from the other side. In 2022 [a laptop order arrived as soap](https://www.businesstoday.in/technology/story/student-orders-laptop-from-flipkart-but-gets-soap-delivered-company-responds-348399-2022-09-28). The delivery code had been given before the box was opened, and Flipkart agreed to a refund after the buyer posted about it online.

Platforms are working on this. Meesho now photographs returns at every step, and its own system works out which company in the chain is responsible. That can work well. But the seller, the courier and the buyer all have to take the platform's word for it, and when the platform's own warehouse loses the parcel, it judges itself.

**The gap:** we did not find a service that settles these cases without one of the parties controlling it.

## How it works

| Step | What happens | On the blockchain? |
|---|---|---|
| Agree | The seller, the warehouse and the courier sign the same terms: price, weight, route, deadlines and three reviewers | No |
| Pay | The buyer's one signature pays and accepts those exact terms. The full price is locked in each carrier's bond | Yes |
| Hand over | The seal signs that it is whole. Then the receiver and the giver sign what they saw | No |
| Deliver | The buyer signs. If a funder has offered, the seller is paid at that moment | Yes |
| Return | The courier opens the box, checks the item, closes it with a new seal and signs. The buyer is refunded at the door | Yes |
| Dispute | The contract asks who has the parcel. Each holder shows the receipt that passes it on. Whoever has none pays | Yes |

If you know payment channels, this is one for responsibility. People sign updates between themselves, and the chain only ever needs to see the last one.

### Who pays when something goes wrong

| What happened | What the receipts show | Who pays |
|---|---|---|
| The box never arrives | The last signature shows who had it | That carrier, from its locked money |
| Someone opens it on the way | The seal cannot sign any more, so the next person refuses it | Whoever has it |
| The seal is whole but the item is wrong | The buyer and the courier both sign for what they saw | The seller, who closed the box |
| The buyer says it never came | The buyer's own signature | Nobody. The seller keeps the money |
| The buyer returns a brick | The courier looks first and does not sign | The buyer, who gets no refund |
| Nobody takes the box | It goes back the way it came, signed for at every step | Nobody. The seller gets the item and the buyer gets the money |
| A good return is swapped on the way | The courier signed for the right item | The courier |
| The buyer opened it alone and says it is wrong | Nothing, because only one person saw it | Three reviewers decide |

## Why this needs a blockchain

**Who does not trust whom.** The seller fears that the warehouse loses a return and then rules on its own claim. The warehouse and the courier fear being charged for a swap that somebody else made. The buyer fears a brick, and the seller fears a buyer who says there was one. A funder who pays the seller early fears all of them.

**What a database could do just as well.** It could store signed receipts. A signature is hard to forge wherever it is kept, and we do not claim otherwise. Baton does not even put most receipts on the chain.

**What it could not do, whoever hosts it:**

1. **Hold the money.** Whoever holds the money is the judge, whatever the records say. The contract has no owner, no pause button and no upgrade.
2. **Keep the time.** "Nobody showed a receipt" proves something only if everyone looks in the same place, by the same clock, and nobody can delay or drop an answer.
3. **Make a carrier pay.** The full price is locked before the box moves. No operator can quietly unlock it for a partner.
4. **Fix the deal.** The order number is the fingerprint of the terms. Change one letter and it is a different order, with no signatures on it.

None of the parties can host that, because each of them is a party. On [ONDC](https://en.wikipedia.org/wiki/Open_Network_for_Digital_Commerce), India's open commerce network, this is not a thought experiment: the buyer's app, the seller's app and the delivery company are different businesses, so there is no single platform to ask.

**What the blockchain cannot do.** It cannot look inside a box. People and seals do that, with their own money behind what they sign.

## How it fits into a real warehouse

Baton puts a signature on steps that already happen.

| Today | With Baton |
|---|---|
| Parcels are scanned as they move | The same scan signs. A company registers its scanners once, and can cancel a lost one |
| Flipkart's delivery partner [opens phones and laptops in front of the buyer](https://stories.flipkart.com/open-box-delivery-flipkart-customer-trust) | The same, and both of them sign what they saw |
| Delhivery's agents [check returns at the buyer's door](https://www.freepressjournal.in/amp/business/delhivery-partners-with-reliance-owned-ajio-to-improve-supply-chain-efficiency) | The same, and that signature refunds the buyer |
| The box is closed with tape | The box is closed with a seal that can sign |

It does not need a whole marketplace to agree. One seller, one warehouse and one courier can start, with goods that are worth protecting, such as phones and watches. An honest warehouse gains too: today it can be blamed for a swap that happened after the box left, and with Baton it has the courier's signature.

Scanners work in the contract and its tests. The demo site uses phones and has no scanner app yet.

## How the box is tied to its record

A contract cannot see a parcel, so a fact about the real world has to come in from outside. That is called an oracle, and it is usually one company's scanner. Baton's oracle is a seal and two people who want opposite things, and each of them pays for a lie.

| Who vouches | For what | If they lie or fail |
|---|---|---|
| The seal, a tamper-evident tag with a key in its chip | "I am whole, and I was at this handover" | A copied tag signs with the wrong key and is refused. A torn or dead tag cannot sign, so the next person refuses the box |
| The person taking the box | The seal, the weight, and the item if they opened it | They have just taken responsibility for a bad box, so they have every reason to look |
| The person giving the box | That they handed over that box | They cannot do it alone. Without the other signature they are still responsible |
| Three reviewers | Cases with no second witness | Everyone accepted the same three before money moved, and two must agree |

The seal has to sign **before** anyone opens the box, because afterwards it cannot. So the seal signs the moment of the handover, and the two people then sign what they found. We got this wrong in our first version, and it matters in practice.

**In this demo the seal is a printed code, and a printed code can be copied.** The real thing is an NFC tag that signs inside the chip, such as a [HaLo tag](https://arx-docs.vercel.app/HaLo/overview), which uses the same kind of key as Ethereum. The contract only checks a signature from the seal's address, so it does not change. We have not tested one yet.

## What it costs

Measured from real transactions on a local chain with `npm run gas`.

<!-- gas:start -->
| Step | Gas |
|---|---:|
| The buyer pays | 184,993 |
| The delivery is recorded | 68,242 |
| The contract pays out | 57,409 |
| **An honest order, three transactions** | **310,644** |
| Paying the seller early | + 132,897 |
| A return: refunded at the door, then signed for by the seller | + 287,563 |
| A whole dispute: opened, two receipts shown, settled | + 266,951 |
<!-- gas:end -->

On 30 December 2026, with gas at 0.006 to 0.007 gwei on Base and ETH near ₹1.5 lakh, an honest order comes to **about 35 paise**. On Ethereum itself it would have been about ₹19 that day. The relay pays it, so buyers, sellers and carriers never need gas.

A hundred thousand orders a day would use about 1.8% of Base's gas limit on that day, and a million would use about 18%. Beyond that, Baton would need its own chain or more batching.

## What stays private

**Public:** price, weight, deadlines, the addresses of the people in the order, and fingerprints of the item and the photos. **Never on the chain:** names, phone numbers, home addresses, the product, its serial number, the photos, or the receipts in between unless there is a dispute.

Phones lock the messages between them with a key that is only in the QR code. Our relay sees the terms and the receipts, which it needs in order to speak up for someone whose phone is off. It cannot read the product, the serial number or the photos.

The item is hashed with a random salt, so nobody can find the product by hashing a catalogue. Each phone makes a new key for each order, so a buyer's purchases cannot be linked, unless the buyer chooses to sign with their own wallet. Sellers and carriers who reuse one address can be watched: anyone can count their parcels and see how often they were at fault.

## What Baton cannot do

- **Stop a seller from packing a fake.** Open the box at the door, where two people see it. If you open it alone, only the reviewers can help you.
- **Stop a buyer and a courier from lying together.** They could both sign that a good item was wrong. The seller can then call the reviewers.
- **Work without money behind it.** Each carrier locks the full price while the parcel is on the road. A carrier with 1,000 parcels a day at ₹800, three days each, has about ₹24 lakh locked. If that money costs 12% a year, it adds about 80 paise to each parcel, or ₹20 to a ₹20,000 phone.
- **Take cash.** The buyer's money has to be in the contract before the box leaves. Cash on delivery is still [about 44% of orders](https://www.ibef.org/news/upi-overtakes-cash-on-delivery-on-india-s-d2c-websites-for-first-time) on Indian brands' own websites, and Baton cannot serve those.
- **Pay in real rupees yet.** The demo uses play money. The contract takes any token that can be paid by signature, as USDC can. Which rupee token could be used in India, and under which rules, is an open question.
- **Force a carrier to collect a return.** If nobody comes, the contract has nothing to judge.
- **Wait for ever.** Someone has to show the receipt in time. Any copy works, and the relay's watchtower shows the ones it has. If both are gone, silence counts against the holder.
- **Make the reviewers right.** They are people. That is why they are asked only when no signature can settle it.

More in [docs/SECURITY.md](docs/SECURITY.md), including six mistakes we found in our own design.

## Run it yourself

You need Node 24 or newer, on macOS or Linux (on Windows, use WSL).

```bash
npm install
npm run demo
```

That compiles the contracts, builds the site, starts a private chain and opens everything at http://localhost:4600. To use real phones, connect them to the same Wi-Fi and open **Use real phones**.

| Command | What it does |
|---|---|
| `npm test` | Type check, contract tests and app tests |
| `npm run test:mutants` | Breaks the contract in 335 ways, one at a time, and checks that a test notices every one. Takes a few minutes |
| `npm run gas` | Measures the gas table above and writes it into this file |
| `npm run keys` | Makes a test account in `.env` and shows where to send test ETH |
| `npm run deploy -- base-sepolia` | Puts the contracts on Base Sepolia and fills in the table in this file |
| `npm run verify -- base-sepolia` | Publishes the source code for the block explorers |
| `npm start` | Runs the relay and the site for the network named in `.env` |

## What is in here

| Folder | What it holds |
|---|---|
| [`contracts/src`](contracts/src) | `Baton.sol` holds the money and decides who pays. `Types.sol` is what people sign. `TestRupee.sol` is play money. `Batch.sol` joins several actions into one transaction |
| [`contracts/test`](contracts/test) | 95 tests: every flow, 32 attacks, every rule with the exact reason it refuses, random cheats on random routes, and random orders with a check after every step that every rupee is accounted for |
| [`shared`](shared) | What people sign and how it is checked. The site, the relay and the tests all use this one copy |
| [`server`](server) | The relay. It pays gas, passes messages between phones, and shows receipts for people whose phones are off |
| [`web`](web) | The site: the stories, the phone handover, the case page and the explanation |
| [`test`](test) | Tests that run the whole system: the stories, the relay, and up to five separate devices handing over one parcel |
| [`docs`](docs) | [Architecture](docs/ARCHITECTURE.md) and [security](docs/SECURITY.md) |

**Built with** Solidity 0.8.30, OpenZeppelin, Foundry, TypeScript, viem, React, Vite and Hono.

## What is new

Other projects have put signed pickups and drop-offs on a chain, for example [PodOnChain](https://ethglobal.com/showcase/podonchain-86smz). Baton adds the part that decides who pays:

- **Responsibility moves, not just the parcel.** There is always exactly one person who has to answer, on the way out and on the way back.
- **The seal is a witness.** It signs before the box is opened, so nobody can open it, swap the item and still pass it on.
- **Every parcel is fully covered.** A courier who disappears with a full van pays for every box in it.
- **Everyone has one clock.** In a dispute each person has a fixed time in total, as in chess. A thief can only waste their own.
- **One signature buys.** The payment's one-time number is the order number, so paying and accepting the terms are the same act.
- **Not an NFT.** An NFT can be sent to someone who never agreed to take it. The baton moves only when the next person signs, and it costs nothing until there is a dispute.
- **Fast payment and a return window at the same time.** A funder pays the seller at delivery. The buyer's money stays in the contract until the window ends.

## Licence

[MIT](LICENSE)
