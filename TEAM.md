# AidLock recording guide

Aim for 4 minutes 30 seconds, including pauses for the audience to read the evidence. Use the same fictional campaign throughout. The words in italics are screen directions.

## Before recording

1. Install Node 24. In a clean checkout, run `npm ci --ignore-scripts` and `npm run verify`. Look for the final recovery pass. The damaged-checkpoint message in that test is intentional.
2. Run `npm run demo:showcase`. Wait for the settlement check to pass. Keep the terminal open and load the URL it prints, normally [the rehearsal](http://127.0.0.1:4400/). If another rehearsal is running, use the new port shown in this terminal. The local server has run the transactions with generated test wallets. Describe this as a replay. Restarting creates a new deployment with different transaction hashes.
3. Set the browser zoom so that the dashboard text is readable in the recording. Close unrelated tabs and notifications. Record only the application and the contract source. Keep personal account details and secrets off screen.
4. Rehearse the two blocked transactions and the history selector once. Set Activity back to **All outcomes**, restore **Sample receipt**, then reload **Overview**.

## 0:00–0:30 · Who gets paid?

*Open Overview. Point to V07, then the payout and refund.*

Imagine a family leaves a flooded neighbourhood with one food voucher. Two relief centres can accept it. The family should be able to choose either centre. But what happens if both file a claim? And what if a centre gets two approvals for a kit the family never received?

AidLock gives both centres one shared record and gives the beneficiary a say in when payment happens.

## 0:30–1:10 · Why a shared contract?

*Choose Inspect both blocked transactions. Start with Claim at B. Point to the transaction hash and the unchanged reserve.*

This is a local Ethereum test chain running our Solidity contract. The sponsor deposited 100 test wei. One kit costs 10. The beneficiary signed permission for both centres, so either could take the voucher.

NGO A claimed first. That reserved 10. NGO B then tried the same voucher. The transaction failed. We checked its receipt and replayed the call against the previous block. The contract returned “already used.” The reserve stayed at 10. Neither centre had to trust the other centre’s spreadsheet.

## 1:10–1:55 · Why two approvals are insufficient

*Show the blocked Pay A transaction. Return to Overview and select the two approvals under Review.*

Here is the more interesting failure. Two different reviewer addresses approved the sealed receipt. The beneficiary still reported a missing kit. When NGO A tried to withdraw, the contract kept the funds locked.

These are the two approval transactions. Distinct wallet addresses establish separate signatures. In this rehearsal we generate those wallets locally. A real programme would need to verify the organisations and people behind them.

If a dispute stays open through the review deadline, the unresolved reserve can be released for a sponsor refund.

## 1:55–2:35 · Show what a receipt proves

*Open Evidence. Select Altered sample, then Sample receipt. Pause on the matching digest and delivery status.*

The browser hashes the file locally. Watch what happens when I change the sample from one kit to two. The digest no longer matches the sealed record. Restoring the original brings the match back. Changing the file here cannot change the earlier payment.

Matching bytes alone cannot prove a delivery. That is why this protected voucher also required a signature from the beneficiary confirming the sealed receipt. In this example the kit arrived, the beneficiary confirmed it, and the centre could finally withdraw.

## 2:35–3:35 · Rebuild the balances

*Open Verify. Under Balances after an action, select each row below and click Rebuild from block. Read out the changes slowly.*

| Action | What to point out |
| --- | --- |
| Pay A (blocked) | 90 available, 10 reserved, zero paid, 100 held |
| Pay A | 90 available, zero reserved, 10 paid, 90 held |
| Refund | 10 paid, 90 refunded, zero held |

We can check what happened at each point. The browser reads that block, checks the contract deployment, replays events and compares the calculated totals with contract storage and the escrow balance.

At the failed withdrawal, the entire deposit is still there. At the successful withdrawal, 10 has gone to the centre. When claims close, the sponsor takes back the remaining 90. Every unit of the original 100 is accounted for.

## 3:35–4:05 · Catch a false report

*Click Verify current report. Expand Test an altered payout and click Check altered copy. Point to the failed final check.*

Now I will change one number in a temporary copy of the report. The copy claims one extra test wei was paid. The underlying blockchain checks still pass. The final comparison fails because the claimed payout disagrees with the chain.

*Click Verify current report again. Leave the successful result visible.*

## 4:05–4:30 · Close with the limits

*Show the contract address and Ledger check on Overview.*

An auditor can take a small block reference and rebuild those totals without taking our dashboard’s word for them. The auditor still needs a trustworthy node. This prototype uses a local one. It also relies on the issuer to check eligibility and on the beneficiary to report delivery honestly.

The result is one voucher, one payout, and a record of exactly when the money moved.

## Optional 20-second comparison

*For the recorded comparison only, open the two-outcome demo from the README. Replace the last part of the balance walkthrough with this comparison to stay under five minutes.*

These are two recorded local runs. Both centres faced the same rules. In the first run the beneficiary confirmed delivery. In the second, the dispute stayed open. Watch the last 10 units move from reserved to available. The sponsor still has to withdraw them. Now the two refunds add up to 100.

## If judges ask for a live action

Use a separate terminal and run `npm run dev`. Open [the interactive campaign](http://127.0.0.1:4398/). Under **Wallet options**, issue to a temporary holder wallet. Keep the tab open. Allow both NGOs, claim at A, seal the sample receipt and dispute delivery. Show the reserve before confirming. Follow the on-screen steps for review and withdrawal. This is a different chain from the rehearsal, so use its own report files.
