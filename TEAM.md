# AidLock recording guide

Aim for 4 minutes 30 seconds, including pauses for the audience to read the evidence. Use the two recorded runs of the same fictional scenario. Each run has its own contract. The words in italics are screen directions.

## Before recording

1. Install Node 24. In a clean checkout, run `npm ci --ignore-scripts` and `npm run verify`. Look for the final recovery pass. The damaged-checkpoint message in that test is intentional.
2. Run `npm run build:demo`, then `python3 -m http.server 4412 --bind 127.0.0.1 --directory web-demo`. Open the [confirmed dashboard](http://127.0.0.1:4412/index.html) and the [comparison at Dispute](http://127.0.0.1:4412/compare.html#step-4) in separate tabs. Keep the server open. These pages replay local blockchain data. The second tab checks both recordings before it shows any balances.
3. Set the browser zoom so that the dashboard text is readable in the recording. Close unrelated tabs and notifications. Record only the application and the contract source. Keep personal account details and secrets off screen.
4. Rehearse the two blocked transactions and the history selector once. Set Activity back to **All outcomes**, restore **Sample receipt**, then reload **Overview**.

## 0:00–0:30 · Who gets paid?

*Open Overview. Point to V07, then the payout and refund.*

Imagine a family leaves a flooded neighbourhood with one food voucher. Two relief centres can accept it. The family should be able to choose either centre. But what happens if both file a claim? And what if a centre gets two approvals for a kit the family never received?

AidLock gives both centres one shared record and gives the beneficiary a say in when payment happens.

## 0:30–1:10 · Why a shared contract?

*Choose Inspect both blocked transactions. Start with Claim at B. Point to the transaction hash and the unchanged reserve.*

These are recorded transactions from a local Ethereum test chain running our Solidity contract. The sponsor deposited 100 test wei. One kit costs 10. The beneficiary signed permission for both centres, so either could take the voucher.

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

## 2:35–3:35 · Follow the disputed 10

*Switch to the comparison at Dispute. Pause for the audience to see both 100-unit balances. Press the right arrow once per stage.*

These are two separate runs of the same contract rules. At this point, NGO A has two approvals in each run. Both withdrawal attempts failed. Watch the ten reserved units.

*Decision.* On the left, the family confirms delivery and the centre gets ten. On the right, the sponsor can recover only the unused ninety. The disputed ten stays locked.

*Expiry.* The review deadline passes. Look at the available balance on the right. Ten is now refundable. It is still in escrow.

*Settlement.* The sponsor withdraws those last ten. Both escrows are empty. The same centre received ten in the first run and zero in the second. Select any receipt to check what changed at that block.

## 3:35–4:05 · Catch a false report

*Return to the confirmed dashboard, open Verify and click Verify current report. Expand Test an altered payout and click Check altered copy. Point to the failed final check.*

Now I will change one number in a temporary copy of the report. The copy claims one extra test wei was paid. The underlying blockchain checks still pass. The final comparison fails because the claimed payout disagrees with the chain.

*Click Verify current report again. Leave the successful result visible.*

## 4:05–4:30 · Close with the limits

*Show the contract address and Ledger check on Overview.*

An auditor can take a small block reference and rebuild those totals without taking our dashboard’s word for them. The auditor still needs a trustworthy node. This prototype uses a local one. It also relies on the issuer to check eligibility and on the beneficiary to report delivery honestly.

One voucher can fund at most one payout. Anyone with the records can check when the money moved.

## Backup if a judge asks about the reserve

Open [Expiry](http://127.0.0.1:4412/compare.html#step-6). Select **Check receipt** in the unresolved column. Point out that the reserve fell by 10 and available rose by 10. Choose **Next** to show the final refund. These are different transactions.

## If judges ask for a live action

Use a separate terminal and run `npm run dev`. Open [the interactive campaign](http://127.0.0.1:4398/). Under **Wallet options**, issue to a temporary holder wallet. Keep the tab open. Allow both NGOs, claim at A, seal the sample receipt and dispute delivery. Show the reserve before confirming. Follow the on-screen steps for review and withdrawal. This is a different chain from the rehearsal, so use its own report files.

## Rebuild the captioned pitch draft on macOS

This separate 4 minute 30 second cut uses 18 scenes. The captions in `pitch/scenes.json` are the narration for this cut. The live walkthrough above follows different timings. The graphics use recorded campaign data, including shortened transaction hashes, and are not a screen recording.

Use the existing recordings if you want their hashes to stay the same. If the recordings are missing, first run `npm run build:demo`. Then run the following commands with Python 3 on a Mac with Avenir Next and Menlo available.

    node check-demo.mjs --pitch-data
    python3 -m venv /tmp/aidlock-pitch-env
    /tmp/aidlock-pitch-env/bin/python -m pip install Pillow==13.0.0 imageio-ffmpeg==0.8.2
    /tmp/aidlock-pitch-env/bin/python pitch/render.py

The renderer writes `pitch-output/AidLock-draft.mp4` and `pitch-output/AidLock.srt`. The draft has embedded captions and no sound. For a narrated cut, record a separate voice track using the timed captions and pass its path as the last argument to the render command. The script pads or trims the track to the video length and creates `AidLock-narrated.mp4`. Listen to the whole result before sharing. Keep recordings and output files out of Git. Regenerating the demo creates new contracts, so rerun the checks and renderer together when updating the pitch.
