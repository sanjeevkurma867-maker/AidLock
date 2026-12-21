# AidLock rehearsal

Open AidLock-Demo.html offline and follow the nine steps. The two expected rejections are a second redemption and an early payment. Try the extra buttons at any time. Reset clears all state.

Run `node --test` with Node 24. After editing ledger.mjs or demo.template run `node build.mjs` to refresh the standalone HTML. No dependencies.

This is an AI-assisted, local learning prototype. Confirm the event brief, protocol and AI rules before reusing any code. There is no authentication, durable storage, wallet, evidence verification or blockchain here. Actors, receipt labels, time and consent are simulated. Tests check sequential state transitions only. A future contract must authenticate callers, verify holder consent, enforce real deadlines, bind immutable evidence to each batch, and handle failed transfers and transaction ordering on the permitted network.
