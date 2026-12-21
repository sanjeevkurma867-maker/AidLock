# AidLock · first parallel session

Use VS Code. Open the aidlock folder containing package.json. The project uses plain JavaScript, HTML, CSS and Solidity. No React migration is needed.

## Chinni · 2–3 hours · frontend and demo

1. On a fresh copy use Node 24. From the integrated terminal run `npm ci --ignore-scripts`, then `npm run build`, `npm test` and `npm run dev`. Open http://127.0.0.1:4398/ on your own machine. Your round is independent of Sanju’s.
2. Own the Evidence screen. Add a visible, readable sample receipt preview for both sample buttons, with the kit quantity and V07 taken from the same sample string that is hashed. Keep arbitrary user files private. Use textContent for file names and preview text. Edit ui/shell.html, ui/theme.css and ui/app.js. Run npm run build after edits and refresh. Never edit generated index.html directly.
3. Check at 390px and laptop width. Test both NGOs, original and altered receipts, rejected early payout, and two approvals. Record any failure with steps and the block number. Check whether the mismatch is clear without colour.
4. Record a 60–90 second draft of the claim and receipt sequence using fictional data. Keep both a clean run and the rejected duplicate. The final pitch will be around five minutes.
5. Return the edited UI sources, generated index.html, test results and draft recording. Do not share node_modules, keys or account secrets.

## Sanju · 45–60 minutes · contract verification

1. Read redeem, seal, approve and withdraw in contracts/AidLock.sol. Run `node --test chain.test.mjs` and explain why one reviewer cannot cast both votes.
2. Add one local EVM regression test in chain.test.mjs. Give two vouchers to the holder, authorize A for both, redeem the first and seal A. Attempt the second redemption at A. Assert the transaction reverts, the second voucher stays unused, and balances are still [90,10,0,0]. Then authorize B for the second voucher and verify B can redeem it with [80,20,0,0]. This distinguishes batch sealing from a global freeze.
3. Run npm test. Save the new test and prepare a 30-second explanation for judges. No Solidity edits unless the test exposes a real issue.

## Together · 15 minutes

Merge the UI files into Sanju’s working copy without replacing his tests. Rebuild and run npm test. Walk through V07 and verify the ledger. Use one shared recording for the final pitch. Before public release confirm approved networks and AI usage with the organizers. The current local server controls every signer and must stay on loopback.
