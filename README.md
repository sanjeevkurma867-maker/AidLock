# AidLock | One voucher, one payout

A local Solidity prototype for two NGOs sharing a food voucher programme. A voucher reserves exactly 10 test wei for one NGO. Two distinct reviewers must approve the same sealed receipt before withdrawal. Inspect local transaction hashes and balances from the browser.

## Run with Node 24 and npm

From the directory containing package.json run:

    npm ci --ignore-scripts
    npm test
    npm run dev

Open http://127.0.0.1:4397 in your browser. No keys, faucet or wallet needed. If Ganache reports a missing native µWS binding on Node 24 it uses its JavaScript fallback. Wait for the local URL. Stop with Control-C.

## Reproduce the demo

1. Issue V07. Allow A and B before claiming. Consent expires after ten minutes.
2. Claim at A, then at B. The second transaction reverts. Expand both receipts. Only 10 of 100 wei are reserved.
3. Seal A. Review A as R1, try Pay A and observe the rejection. Review A as R2. Pay A twice. Only the first succeeds.
4. Advance 1h on the development chain. Refund the unused 90 wei. Use New round to discard local history and try B first.

For an automated HTTP check run `node smoke.mjs` in a second terminal. It resets the local campaign before and after testing. The clock control uses development RPC and does not create a transaction.

## Scope and limits

- contracts/AidLock.sol implements one funded round with immutable roles, a single sealed batch per partner, and a fixed kit price. References are public. Use fictional data only. One voucher per eligible person depends on issuer checks.
- chain.mjs compiles Solidity 0.8.30 for Shanghai and deploys on in-memory Ganache. server.mjs controls all test signers on loopback. Anyone using the UI can play every role. Never expose this server publicly or send real funds.
- index.html reads contract state through the server. The activity list is session-local. Receipt IDs are local transaction hashes. The sample evidence is fixed. A digest does not establish delivery. Unresolved reserves may stay locked indefinitely.
- chain.test.mjs covers both execution orders, roles, consent, approvals, funds and expiry. The remaining tests cover the separate offline rehearsal. AidLock-Demo.html is an earlier simulation generated via node build.mjs, with no blockchain.
- AI-assisted development. Confirm event rules and network before submission. Public deployment, independent wallet signing, evidence upload, production review and real-world verification are pending.
