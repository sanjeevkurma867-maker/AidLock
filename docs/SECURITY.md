# Security

What each person could try, what stops them, and what is left. The names in the last column are tests you can run.

## Who might cheat

### The seller

| They try to | What stops them | Test |
|---|---|---|
| Ship a brick | If the buyer opens it at the door, the buyer and the courier both sign that it is wrong. The seal was whole, so the seller answers | `test_wrong_item_under_an_intact_seal_is_on_the_seller` |
| Never ship | No receipt leads away from the seller. The buyer is refunded | `test_seller_who_never_ships_refunds_the_buyer` |
| Take a return and say it never came | The seller's own signature closes the return | `test_seller_who_signed_cannot_pretend_the_return_never_came` |
| Refuse a good return | The courier calls the reviewers | `test_courier_is_cleared_when_the_seller_refuses_a_good_return` |
| Take back a box nobody wanted, and keep the money too | The seller's signature shows who has the box. The buyer is refunded when the time is up | `a seller who keeps the box and the money loses the money` |
| Take early payment and empty their bond | Withdrawals stop while an early payment is open | `test_a_seller_cannot_empty_the_bond_behind_an_early_payment` |
| Name a rival courier in fake orders to tie up its bond | Every carrier signs the terms first | `test_nobody_can_tie_up_a_carrier_without_asking` |

### The warehouse and the courier

| They try to | What stops them | Test |
|---|---|---|
| Swap the item | They have to break the seal, and then it cannot sign the next receipt | `test_courier_swaps_the_item_and_pays_for_it` |
| Lose or swap a return | The same, on the way back | `test_warehouse_swaps_a_return_and_pays_the_seller` |
| Disappear with a full van | The full price of every box is locked in advance | `test_a_thief_with_a_full_van_pays_for_every_box` |
| Withdraw the bond first | The locked part cannot be withdrawn | `test_a_carrier_cannot_run_off_with_the_bond` |
| Pass the blame to a friend with no money | Only a carrier who signed these terms and has the price locked can take the baton | `test_blame_cannot_be_passed_to_a_stranger_with_no_bond` |
| Keep a box and say that it could not be delivered | Nobody signed to take it back, so the courier still has to answer | `testFuzz_on_the_way_out` |
| Send receipts in circles to gain time | Each receipt must be newer than the last, and each person has one clock for the whole case | `test_two_friendly_carriers_cannot_stall_forever` |
| Show old receipts to use up an honest carrier's turn | They only use up the thief's own time. Showing your newest receipt means you are never asked again | `testFuzz_old_receipts_never_move_the_blame` |
| Steal the item together, and say it was wrong when they opened the box | Only the buyer can report that on the way out, and only the seller on the way back | `test_two_carriers_cannot_blame_the_contents_on_the_seller` |
| Sign for a return without looking | They are now responsible for a phone that is not there | `test_courier_who_signs_without_looking_pays_for_the_brick` |

### The buyer

| They try to | What stops them | Test |
|---|---|---|
| Say it never came | Their own signature | `test_buyer_who_signed_cannot_pretend_it_never_came` |
| Return a brick | The courier checks before signing, and the refund needs the courier's signature | `test_return_needs_a_checked_item_and_a_new_seal` |
| Check it at the door and complain later | Checking at the door gives up the later claim | `test_buyer_who_checked_at_the_door_cannot_claim_later` |
| Make a false claim to the panel | It costs ₹500, which goes to the reviewers | `test_panel_rejects_a_false_claim_and_the_seller_is_paid` |
| Refuse a good box, or never be at home | The box goes back with a receipt for every step, so no carrier is blamed. Or the courier calls the reviewers | `test_refused_parcel_goes_back_to_the_seller`, `a courier whose good box is refused can ask the panel` |

### The relay, and strangers

| They try to | What stops them | Test |
|---|---|---|
| Change or forge an action | The contract checks the signatures, not the sender | `test_every_signature_on_a_receipt_is_needed` |
| Join as the seller, or read the photos | Messages are locked with a key that is only in the scanned code | `a dishonest relay cannot read, change or add a message` |
| Drop or hide a receipt | Each phone keeps its own copies and can send them from any wallet | `with the relay gone, any wallet can send the receipts` |
| Fill a room with junk | Every phone checks every message, and the watchtower ignores what does not verify | `junk in a room cannot hide a good receipt or move the baton` |
| Use the relay to send other things | It forwards only signed Baton actions and play money | `forwards only signed Baton actions and test money` |

## Mistakes we found in our own design

We think these are worth reading, because each one looked fine until we attacked it.

1. **The seal signed too late.** At first the seal signed the whole receipt, including what was in the box. But opening the box breaks the seal, so it could never have signed that. Now it signs only the moment, before the box is opened.
2. **One bond could back any number of parcels.** A courier with ₹20,000 could carry a hundred phones and pay for one. Now the full price of every parcel is locked.
3. **An empty answer bought time.** Showing the contract an empty list of receipts restarted the clock, so a thief could wait for ever. Now an answer without a receipt leaves the clock running.
4. **A stranger could block a delivery.** A fake early payment, posted in the room, made the real delivery fail along with it. Now phones check the payment first, and the delivery is recorded even if the payment is not.
5. **The relay could take someone's place.** Phones used to announce who they were in the open. A dishonest relay could have put its own address there. Now those messages are locked.
6. **A limit could trap an honest carrier.** To stop endless loops, a case took ten receipts at most. A box that had gone back and forth a few times leaves more than ten. A courier who lost it could show the ten oldest, and then the contract had no room for the one receipt that cleared the warehouse. Now there is no limit. Each person has one clock for the whole case, as in chess, so a pile of old receipts only costs the thief their own time.

## The contract itself

- **Re-entry.** Every function that moves money is `nonReentrant`, and the state changes before the money does. `test_reentering_during_a_payment_gets_nothing`
- **A blocked recipient.** If a payment cannot be delivered, it becomes a credit to collect later, so one bad address cannot freeze an order. `test_a_blocked_recipient_cannot_freeze_the_order`
- **Replay.** Signatures are bound to the chain, the contract and the order. Payments use one-time numbers. A vote is bound to one sitting of the panel. `test_one_receipt_never_counts_for_two_orders`
- **Limits.** Windows are at most 90 days and routes at most 4 carriers. A case takes any number of receipts, but it cannot last longer than one answer time for the seller and for each carrier, plus the reviewers' time if they are asked.
- **Money.** After every step of random play across several orders, the contract holds exactly what it owes, every parcel on the road is fully covered, and no buyer has paid for nothing. `invariant_every_rupee_is_accounted_for` and two others.
- **Do the tests work?** `npm run test:mutants` takes the contract apart. It drops each condition, moves each time limit by one second, skips each step and leaves each field out of the signatures, one at a time. That makes 335 broken contracts, and a test fails for every one of them. The first time we did this, more than half of the checks had no test of their own, and a few lines turned out to do nothing. Now every one has a test, and those lines are gone.

## What is left

These are real, and we would rather say so.

- **A buyer who opens the box and then signs nothing.** The courier is left with an open box. The seal's signature shows it was whole at the door, and the courier can call the reviewers, but that is a person's judgement and not a proof. A careful courier can ask for a signature on the closed box first.
- **A buyer and a courier who lie together** can report a good item as wrong. The seller's way out is the panel.
- **Two dishonest reviewers** can decide a panel case wrongly. They only see cases that no signature can settle.
- **Silence.** If a holder, the watchtower and everyone else with a copy all miss the deadline, the holder pays.
- **The funder** takes the risk that a return costs more than the seller's free bond.
- **Printed seals can be copied.** They stand in for a chip in this demo.
- **The network.** Base has one sequencer. If it delays an answer, someone could miss a deadline, so real windows should be a day or more. The demo uses seconds.
- **The website.** Whoever serves a page can serve a different one. People with something to lose should use their own wallet, or run the page themselves.
- **Keys on phones** sit in the browser's storage. That is fine for a demo and not for a business, which should use registered scanners or a proper wallet.
- **Business privacy.** A carrier that keeps one address shows everyone how many parcels it carries and how often it was at fault.
- **The money.** The demo uses a play token. The contract works with any token that takes payment by signature, as USDC does. Which rupee token could be used in India, and under which rules, is an open question we have not answered.
- **No outside audit.** Nobody but us has reviewed this code. It should not hold real money.
