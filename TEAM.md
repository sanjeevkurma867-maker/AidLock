# AidLock solo rehearsal

One developer can run the full local demo. Three browser tabs represent different reviewer addresses. They do not establish that three independent people approved a real delivery.

## Before recording

1. Open the repository in VS Code. With Node 24 installed, run `npm ci --ignore-scripts` on a fresh checkout.
2. Run `npm run verify`. It builds the page, runs the automated tests and checks both dashboard modes on an isolated server. A successful run finishes with a wallet flow PASS.
3. Run `npm run dev`. Open http://127.0.0.1:4398 in three tabs and follow the README wallet demo. Register one temporary wallet per tab before issuing V07. Keep all three tabs open.

## Five-minute pitch rehearsal

| Time | On screen | Point to explain |
| --- | --- | --- |
| 0:00–0:35 | Show V07 and the balance | Two NGOs can accept one voucher. Which one gets paid? |
| 0:35–1:30 | Authorize both, claim at B and retry at A | The second claim fails. Only 10 of 100 test wei are reserved. |
| 1:30–2:20 | Seal the one-kit sample. Select the two-kit version. | The digest changes and review stops. Matching bytes alone cannot prove delivery. |
| 2:20–3:30 | Restore the original. Sign in two registered tabs. | Show that one vote leaves payment locked. The contract counts distinct addresses. |
| 3:30–4:30 | Pay B, inspect Activity, advance time and refund | Trace 10 paid and 90 returned. Show the transaction hashes and reconciliation. |
| 4:30–5:00 | Show the contract and verification command | Explain local Ganache, who controls enrollment, and the limits of this demo. |

Use fictional evidence. Keep recordings, keys and dependencies out of Git. Check both phone and laptop layouts before recording. Confirm organizer rules before publishing. Keep the local server on loopback.

## Optional second contributor

Review the recording independently or reproduce the README from a clean checkout. Report steps and block numbers for any discrepancy. For code changes, branch from the latest integrated commit and agree on files before editing. Edit UI sources under ui/ and rebuild the generated page. Review the diff and run verification before merging.
