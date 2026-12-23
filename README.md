# AidLock | One voucher, one payout

[Run a fresh contract](https://sanjeevkurma867-maker.github.io/AidLock/lab.html) · [Open the interactive demo](https://sanjeevkurma867-maker.github.io/AidLock/) · [Watch the 4:30 pitch](https://sanjeevkurma867-maker.github.io/AidLock/#pitch) · [Compare payouts](https://sanjeevkurma867-maker.github.io/AidLock/demo/compare.html#step-4)

**Two reviewers approved the claim. The family says the food kit never arrived. Should the centre get paid?**

Switch between delivery confirmed and dispute unresolved in the demo. Open the linked block to check how the same 100 test wei produced different payouts. **Run a campaign** deploys a new contract in a private browser EVM. Select **Deploy & claim**, then **Test both safeguards**. Select **Blocked (2)** to compare the duplicate claim and disputed withdrawal. Each receipt shows the reason, transaction hash, gas and balances. Select **All** to return to the full history. Choose a delivery outcome, save the receipt list as JSON and repeat with the other outcome. The JSON is a run log, separate from the recorded settlement reports.

The browser downloads Ganache on demand (about 8 MB). It uses generated test accounts in one tab and advances the local clock for settlement. Reloading discards the run. No extension, deposit or public network is involved. The dashboard and comparison pages replay two separate recorded campaigns. For a persistent local node and optional wallet flows, use the setup below.

## How it works

A local Solidity prototype for two NGOs sharing a food voucher programme. A voucher reserves exactly 10 test wei for one NGO. Two distinct reviewers must approve the same sealed receipt before withdrawal. A protected voucher also requires the beneficiary to sign for delivery. Inspect local transaction hashes and balances from the browser.

[Project abstract](ABSTRACT.md) · [Run the live local contract](#quick-start-for-judges) · [Compare two recorded outcomes](#compare-two-recorded-outcomes)

## Project progress

| Milestone | Evidence |
| --- | --- |
| Working local contract | [Voucher redemption, escrow and two-reviewer approval](contracts/AidLock.sol) |
| Browser interface | [Dashboard sources](ui/) and [event reconciliation](audit.mjs) |
| Duplicate claim protection | [Both transaction orders in a single block](race.mjs) |
| Browser-signed approvals | [Three-tab review demo](signing/) and [signature checks](signing.test.mjs) |
| Deployment verification | [Check the mined contract against the campaign](#verify-a-mined-test-deployment) and [isolated chain tests](network.test.mjs) |
| Failed payment recovery | [Settlement tests](settlement.test.mjs) |
| Team workflow | [Solo rehearsal](TEAM.md) and [automated verification](.github/workflows/verify.yml) |

The current build uses local test accounts. The main dashboard supports temporary wallets and MetaMask-compatible signing for beneficiaries and reviewers. The narrated pitch uses recorded local transactions and a synthetic voice. Live MetaMask validation remains unverified.

## Public deployment on Ethereum Sepolia

[Contract](https://sepolia.etherscan.io/address/0xF654f5d9288fbd3962C9999Ce2DCf7772DAB45EA) · [Creation transaction](https://sepolia.etherscan.io/tx/0xa445b12520e428721e298a7da422a5dd64cf4ab4fd12d3ee6e2384ef688cb76f) · [Deployment check](sepolia-proof.json)

The sponsor deposited 100 test wei in block 12,394,346. The deployment check matched the compiled runtime, constructor, roles and initial escrow. This deployment uses seven project-controlled test accounts. The browser demo and pitch show separate local runs. The deployment check covers funding only.

To repeat the check, set AIDLOCK_RPC to a Sepolia endpoint with historical access and run

    node network.mjs check-deployment sepolia-campaign.json 0xa445b12520e428721e298a7da422a5dd64cf4ab4fd12d3ee6e2384ef688cb76f


[Commit history](https://github.com/sanjeevkurma867-maker/AidLock/commits/main/) · [Build and test results](https://github.com/sanjeevkurma867-maker/AidLock/actions)

## Quick start for judges

Use Node 24 and npm. To start from a fresh checkout, run these commands in a terminal.

    git clone https://github.com/sanjeevkurma867-maker/AidLock.git
    cd AidLock
    npm ci --ignore-scripts --no-audit --no-fund
    npm run demo:showcase

Open the local URL printed after the settlement check passes. The rehearsal runs with generated wallets and test funds. It displays a completed campaign and accepts no new transactions. If port 4400 is busy, the server picks another free local port. Each server has its own campaign.

For a terminal-only check, use `npm run judge:check` after installation. It starts an isolated campaign, checks its settlement against the local node and exits. The two rejected actions must leave 100 test wei held. The payment leaves 90 held and the refund leaves zero. An altered report must fail verification. A failing check exits with a nonzero status.

## Inspect a payment

Open **Verify** and select **Verify current report**. Choose the NGO payout to open its transaction, then select **Check balance changes**. In the confirmed example, the centre receives 10 test wei and the sponsor later recovers 90. In **Activity**, select **View all** to leave the linked receipt. Filter by **Reverted** to inspect the blocked duplicate claim and disputed withdrawal.

## Package the judge walkthrough

After creating the recordings below, run `npm run package:demo` with Python 3 installed. This rechecks the saved campaigns before creating `judge-output/AidLock-Judge-Demo.zip`. To compare the recordings against the saved inputs from the pitch renderer as well, run `npm run package:demo -- --match-pitch`. That option checks the campaign inputs, not the video file. Avoid rebuilding the recordings between rendering and packaging because the transaction identifiers will change.

After editing the dashboard, preserve existing recordings by running `npm run build` followed by `node check-demo.mjs --refresh-ui --match-pitch`. This regenerates the three HTML pages after checking both campaigns against the saved pitch data. Omit `--match-pitch` if you have no local pitch inputs. Run `npm run package:demo` again to refresh the ZIP.

Extract the whole ZIP, keep its files together and open **START.html** in a browser. Choose **Compare outcomes** for the disputed withdrawal, then **Decision**, **Expiry** and **Settlement**. The three receipt links open the matching block in the matching campaign. Both JSON reports are included. Use **Verify → Open JSON** in the corresponding dashboard to compare the file with the embedded recording.

If the browser restricts local scripts, run `python3 -m http.server 4420 --bind 127.0.0.1` inside the extracted folder and open [START.html](http://127.0.0.1:4420/START.html). No wallet or blockchain service is needed for this read-only walkthrough.

## Compare two recorded outcomes

After installing dependencies, run the following commands. Python 3 is only used to serve the generated files locally.

    npm run build:demo
    python3 -m http.server 4412 --bind 127.0.0.1 --directory web-demo

Open [the side-by-side comparison](http://127.0.0.1:4412/compare.html). Use the arrow keys or select a stage. Start at **Dispute**, advance through **Decision** and **Expiry**, then select **Settlement**. Each column links to the corresponding receipt. Use browser Back to return to the selected stage. The stages align by business event, so the two block numbers can differ. The confirmed column keeps its closing balance while the unresolved campaign completes its second refund.

For the individual [campaign dashboards](http://127.0.0.1:4412/), switch between **Confirmed** and **Unresolved**. Both independent test campaigns start with 100 test wei, two reviewer approvals and a delivery dispute.

| Outcome | NGO payout | Sponsor refund | Final escrow |
| --- | ---: | ---: | ---: |
| Recipient confirms before the cutoff | 10 | 90 | 0 |
| Dispute remains open through review expiry | 0 | 90 + 10 | 0 |

In **Unresolved**, select **Review expired**. The 10 reserved units become available while still in escrow. Choose **Next** to see the final withdrawal, then **Verify current report** to inspect the two refund transactions.

The build deploys two disposable local contracts, records the reads needed for each action and its parent block, then checks the saved responses using the settlement verifier. Run `npm run check:demo` to recheck the existing export without starting a chain. It reads both HTML files, checks the page template and bundled ethers files, replays the recorded blocks and compares each outcome with its expected balances. It cannot establish the authenticity of the recording or prove physical delivery.

Only the generated `web-demo/` directory is intended for static hosting. It contains three HTML pages, the ethers browser module and its license. No server, account, signing key or RPC service is required to view it. Serve the files over HTTP or HTTPS.

The recording lets viewers check internal consistency against the captured data. It cannot independently authenticate the recording or prove a live public deployment. Use the live local commands above to generate new transactions. Block references and reports are specific to one run. Do not mix files across outcomes or rebuilds.

## Interactive campaign and full tests

From the directory containing package.json, run the following commands. Skip the install if dependencies are already present.

    npm ci --ignore-scripts
    npm run verify
    npm run dev

Open http://127.0.0.1:4398 in your browser. No keys, faucet or wallet needed. If Ganache reports a missing native µWS binding on Node 24 it uses its JavaScript fallback. Wait for the local URL. Stop with Control-C.

## Judge walkthrough

Run `npm run demo:showcase` and open the printed URL (normally [the read-only rehearsal](http://127.0.0.1:4400/)). No extension or account setup is required. Startup deploys a fresh local contract and runs the transactions with generated test wallets. Each restart creates a different history. Keep the process running while verifying exports.

Choose **Trace funds** to reconstruct the campaign from funding to settlement. The bars show the same deposit at successive blocks. Select a row to inspect the receipt and balances. In the unresolved example, compare the first refund, reserve release and final refund. The recorded version performs these checks against its embedded data.

On **Overview**, choose **Duplicate blocked** under **One kit, one payout**. Follow **Next** through the disputed withdrawal, the successful payment and the refund. Each checkpoint reads the block and its parent from the local node. Compare the balance changes with the final totals, then use **Verify current report** to check the full settlement.

1. Start with the 100 test wei deposit. The final balance shows 10 paid, 90 refunded and zero held. Open **Fund allocation** for definitions. Use **View evidence** on the voucher to compare the original receipt with an altered sample.
2. Choose **Inspect both blocked transactions**. NGO B had permission but tried to redeem a voucher NGO A had already claimed. The second failed transaction shows what happened when NGO A requested payment during a delivery dispute.
3. Return to **Overview**. Use the block links under **Review** and **Pay** to inspect approvals and the single payout. In **Activity**, choose **Clear filters** to see the beneficiary confirmation between the failed payment and the successful one. Search for an exact block such as `#14` or a phrase such as `blocked pay`.
4. In **Evidence**, open a reviewer’s block under **Reviewer approvals**. For a relayed approval, the sender submitted the transaction and the reviewer signed it. The addresses can differ.
5. Open **Verify** and choose **Verify current report**. The browser replays the event history, checks the deployment and compares the escrow, transfers and report fields. Expand **Test an altered payout** and choose **Check altered copy**. Adding one test wei to the copy fails the final comparison. The original campaign stays unchanged.
6. Under **Transfers through block**, choose a payout or refund to open its transaction. Earlier blocks show only transfers recorded by that point. A failed verification clears the previous results.
7. To check an earlier block, use **Save settlement report** under Ledger check in the active campaign and choose **Open JSON** under Verify. Use the compact settlement file. The full audit export includes extra fields. The file stays in the browser.

This walkthrough uses a local node and simulated participants. Matching records establish consistency with that node. They do not establish physical delivery or independent human identities. Use `npm run dev` for a separate interactive campaign.

## Resume a local campaign

Run `npm run demo:resume` and open http://127.0.0.1:4399. Look for **Saved locally** beside the campaign name. Stop with Control-C. Run the same command with the same storage directory and port to reopen the campaign. Use the RPC URL shown under **Network setup** for that port. The ordinary `npm run dev` session stays temporary on 4398.

The default directory is `~/.aidlock-local/<port>`. To select a different parent directory outside the repository, set `AIDLOCK_HOME` each time. For example, from this checkout on macOS you can run

    AIDLOCK_HOME="$PWD/../.aidlock-local" npm run demo:resume

The local node stores its blockchain and a checkpoint with the generated test account seed, voucher ID, reviewer addresses, activity and simulated clock offset. Keep that folder private. Use fictional data only. Temporary tab keys disappear when the tab closes. Reconnect the original external account and select the original receipt file again if needed.

After a completed action, the server has written the checkpoint before replying. Startup checks the checkpoint checksum, contract build, latest block, deployment and event accounting. An interruption during a write can leave a mismatch. The server refuses to resume inconsistent state. Preserve the directory and use a different port for a fresh campaign. The checksum detects accidental damage. A local operator can still modify files. **New round** replaces saved history. The audit export cannot restore it.

Run `npm run test:recovery` for an isolated forced-stop test covering reviewer enrollment, simulated expiry, a disputed claim with two votes, signed confirmation, payout and refusal of damaged state. The smoke script refuses saved sessions.

## One-tab walkthrough

Issue V07 directly to use server-controlled local accounts. Follow **Show step** to find the next control. Allow both NGOs, claim at B and try a duplicate at A. Seal the one-kit sample. Switch to the altered sample to see review pause, then restore the original. Approve as R1, try an early payout, approve as R2 and pay B. Advance the clock and refund the sponsor.

Select **2 approved** in the progress bar to inspect both reviewer transactions. Select the block under **Pay** to see the confirmed transfer. Filter Activity by **Reverted** to inspect the rejected attempts. The final accounting should show 10 paid, 90 refunded and 0 held in test wei. This mode demonstrates contract rules with one operator. Use the wallet walkthrough below to demonstrate browser signatures.

## What if a reviewer never returns?

Use a fresh local campaign. Issue V07, allow B, claim at B and seal the sample. Approve only as R1. Under Settlement, advance one hour and refund the sponsor. The sponsor receives 90 test wei and the contract keeps the remaining 10 for review.

1. Choose **Skip to review deadline** and confirm. This advances the local test clock. On chain the deadline is 24 hours after claims close.
2. Choose **Release expired reserve**. Any account can trigger this accounting change. The contract moves 10 from reserved to available and emits `ReserveReleased`. The caller receives nothing.
3. Choose **Refund sponsor** again. Inspect both refunds under Activity. The totals should be 100 refunded, 0 paid and 0 held. V07 stays used.

The 24-hour grace period is a prototype policy. Two distinct votes before the cutoff protect the standard voucher payout. Protected vouchers also require a delivery confirmation before the cutoff. An approved NGO that cannot receive a transfer still needs a working withdrawal path. A missed approval window may also leave a genuine delivery unpaid. A real programme would need an agreed review period and dispute process.

## Let the beneficiary control consent

Open **Wallet options** before issuing V07. Choose **Issue to a temporary holder wallet**. This creates a disposable key in the current tab. Keep that tab open. If you also want wallet reviewers, register all three reviewers before choosing this issuance method. The regular **Issue V07** button uses a server-controlled beneficiary.

1. Allow NGO A and NGO B from the holder tab. Each permission lasts up to ten minutes, capped at campaign closure.
2. Open the dashboard in a second tab. It can play the NGO role, but only the original holder tab can change permissions. Revoke A from the holder tab. Wait for confirmation before attempting a claim at B.
3. Redeem at B. Check Activity for the consent changes and successful redemption. Continue with the delivery walkthrough below and download the settlement report after settlement. The checker compares the claim block time with the latest permission for that voucher and NGO.

The holder signs EIP-712 data containing the voucher, NGO, expiry and a per-NGO sequence number. The domain binds the signature to the network and contract. The relay pays test gas. Both direct and signed permission changes advance the sequence. Replaying a confirmed or superseded grant fails. Revocation must reach the chain before redemption. It cannot reverse a completed claim.

The temporary wallet is lost on refresh. The server still hosts the browser code, issues vouchers and controls the local network. This demonstrates separate signing keys without proving independent people or hiding on-chain addresses.

## Demonstrate a disputed delivery

Use **Issue to a temporary holder wallet** as described above. The ordinary **Issue V07** path demonstrates reviewer-only settlement. Keep the holder tab open during the entire test.

1. After a claim, use **Report missing delivery** in the holder tab. The holder can do this even before the NGO seals a receipt. The event is public. Do not put personal information on chain.
2. Seal the sample receipt and approve it with two distinct reviewers. Payment remains locked. A signature created before the dispute cannot clear it.
3. If the fictional kit arrives, compare the receipt and select **Resolve and confirm delivery**. The holder signs the current dispute state and the sealed receipt. This is final. The NGO can now withdraw once.
4. To demonstrate the other outcome, run a separate round and leave the dispute unresolved. In Settlement, advance one hour and refund 90 test wei. Skip to the review deadline, release the expired reserve and refund the remaining 10. Inspect both refunds in Activity and verify the downloaded report.

The prototype treats silence as missing confirmation. The cutoff is 24 hours after claims close. For a batch with two approvals, only unconfirmed units become refundable. The remaining units can be paid after release. Without two approvals the entire batch expires. The dashboard shows one voucher, while the contract tests cover mixed batches.

A signature records the holder’s statement. It cannot establish physical delivery. There is no independent arbitrator, lost-key recovery or replacement voucher. Losing the holder tab before confirmation can therefore leave a legitimate delivery unpaid. Use fictional data and local test funds only.

## Reconnect as the beneficiary

1. Use a dedicated test account on AidLock Local. Follow the network setup in the next section. To use three wallet reviewers, register them first in separate tabs. Keep the beneficiary account separate from the reviewers.
2. In a fresh campaign, open **Wallet options**, choose **Connect MetaMask**, then **Issue to this MetaMask account**. Verify the full address before confirming. The ordinary **Issue V07** demo allows payout with reviewer approval alone.
3. Refresh the page and reconnect the same account. Check the voucher, NGO and contract in each signing prompt. If using a custom receipt, reselect the identical file to verify it. A different account cannot take over consent or delivery.

Reconnection works while the server keeps the same round. A reset discards the campaign. Use saved mode to retain it across server restarts. AidLock does not store the MetaMask key or recover lost accounts.

Before confirming a consent, delivery decision or vote, check the account, NGO and contract in the dialog. For a vote, compare the batch value and receipt digest. The dashboard sends the reviewed block hash and reviewer count with the action. If another tab changes the campaign during signing, the local server rejects the stale request and the dashboard refreshes. Review the new state before signing again. This check applies to dashboard requests. It does not invalidate a signature at the contract level.

All local modes use chain ID 1337. AidLock checks the wallet’s deployment receipt against the campaign address when connecting and around signature requests. Use the exact RPC URL in **Network setup** for the chosen port.

## Optional MetaMask reviewer

1. With the local server running, open the dashboard in a browser with MetaMask. Use a dedicated test account. Open **Wallet options**, choose **Network setup** and add AidLock Local with RPC URL `http://127.0.0.1:4398/rpc`, chain ID 1337 and currency ETH. The endpoint allows selected reads only.
2. Select that network and choose **Check network**. This reads the chain ID and campaign deployment receipt without requesting account access or a signature. If the deployment differs, check the exact RPC URL and port. Choose **Connect MetaMask** and **Register as reviewer** before issuing V07. Join with temporary wallets in two more tabs. Refresh the first tab and reconnect the same account to recover its reviewer seat while that round is running.
3. Follow the claim and seal steps below. Check the NGO address, sealed receipt digest, 10 wei and contract in the approval prompt. A local relay pays test gas. Activity distinguishes the reviewer from the relay. Sign with a second reviewer. Protected vouchers also require the holder’s delivery confirmation.

The tests use a simulated wallet provider with real signatures on local Ganache. Live extension testing is pending. Account changes require reconnection. Temporary mode loses the round on restart. Do not use real funds.

## Recommended demo · one contract from redemption to payment

1. Open the main dashboard in three tabs. Before issuing the voucher, open **Wallet options** and click **Join as test reviewer** once per tab. Keep tabs open without reloading. The third registration deploys the funded contract with three fixed reviewer addresses. Anyone can inspect the activity in a fourth tab.
2. Issue V07, authorize both NGOs, claim at B and try a duplicate at A. Expect 10 test wei reserved. Seal the one-kit sample under Evidence.
3. In a registered tab, try the altered receipt. Approval disappears. Restore the matching sample and sign. Try an early payout. It should revert. Use another registered tab to sign the same receipt. If using a custom file, select the identical bytes in both tabs.
4. Pay B once, verify both signers under Activity, and export the audit. Advance the clock and refund the remaining 90. No real money is used. The temporary wallet is lost on reload. A new round clears local history.
5. Run `npm run test:wallet` to repeat the HTTP flow on a separate temporary server, including blocked direct server approvals, altered receipts and duplicate signatures.

## Quick server-only demo

1. Issue V07. Allow A and B before claiming. Consent expires after ten minutes.
2. Claim at A, then at B. The second transaction reverts. Expand both receipts. Only 10 of 100 wei are reserved.
3. Seal the sample receipt for A. Choose Altered sample to see a mismatch, then restore Sample receipt. Approve R1 and test early payout. Approve R2. Pay A twice. Only the first succeeds.
4. Advance 1h on the development chain. Refund the unused 90 wei. Use New round to discard local history and try B first.

For an automated HTTP check run `node smoke.mjs` in a second terminal. It resets the local campaign before and after testing. The clock control uses development RPC and does not create a transaction.

## Scope and limits

- contracts/AidLock.sol implements one funded round with immutable roles, a single sealed batch per partner, and a fixed kit price. References are public. Use fictional data only. One voucher per eligible person depends on issuer checks.
- compile.mjs compiles Solidity 0.8.30 for Shanghai. chain.mjs deploys on local Ganache with optional disk storage. In server mode, server.mjs controls all test signers. In wallet mode, reviewers sign in a temporary browser tab or through MetaMask. Anyone using the UI can play every role. Never expose this server publicly or send real funds.
- index.html reads contract state through the server. The activity list is session-local. Receipt IDs are local transaction hashes. The browser hashes files up to 10 MB with SHA-256. File contents stay local. Matching hashes only check byte integrity. A digest does not establish delivery. Unapproved reserves can be released after review expires. Approved funds remain reserved until the NGO successfully withdraws.
- chain.test.mjs covers both execution orders, roles, consent, approvals, funds and expiry. The remaining tests cover the separate offline rehearsal. AidLock-Demo.html is an earlier simulation generated via node build.mjs, with no blockchain.
- AI-assisted development. Confirm event rules and network before submission. Public deployment, live extension testing, production review and real-world verification are pending.

## Follow a dispute through the ledger

Expand a transaction in **Activity** and select **Check balance changes**. The browser reconstructs the selected block and its parent, even when the parent has no transaction in the activity list. Changes cover all transactions in that block and exclude network fees. The funding block establishes the opening balance. In the rehearsal, compare the blocked payout with the successful payment and the refund.

For a quick comparison, open **Payment frozen** on the overview. The transaction reverted, two approvals were recorded and 10 test wei stayed reserved. Choose **Next** to see the payment after confirmation. In the unresolved recording, compare **Review expired** with **Full refund completed**. The first makes the reserve available. The second transfers it to the sponsor.

For each selected action the browser checks the transaction receipt against the block, sender, campaign, gas used and execution status. Expand **Block and transaction hashes** for the identifiers. The local demo mines one transaction per block. The action view refuses to attribute a shared block’s balance change to one transaction. Recorded responses can establish internal consistency only.

On **Verify**, choose an action in **Balances after an action** and click **Rebuild from block**. Use the action names because block numbers can vary across campaigns. The browser reads the selected block hash, replays events and checks escrow at that height. **Save rebuilt report** exports the reconstructed result for a later comparison.

| Look for this action in the rehearsal | Available | Reserved | Paid | Refunded | Held |
| --- | ---: | ---: | ---: | ---: | ---: |
| Claim at A | 90 | 10 | 0 | 0 | 100 |
| Claim at B (blocked) | 90 | 10 | 0 | 0 | 100 |
| Pay A (blocked) | 90 | 10 | 0 | 0 | 100 |
| Pay A | 90 | 0 | 10 | 0 | 90 |
| Refund | 0 | 0 | 10 | 90 | 0 |

All amounts are test wei. Held is available plus reserved. The rehearsal checks that each failed transaction was alone in its block, checks its receipt, compares balances before and after, then calls the same method against the parent block. The explanation comes from that historical call. A failed transaction receipt alone does not contain a reason.

**Open JSON** accepts either a five-field block reference or a complete settlement report from the same deployment. Rebuilding a reference performs four checks. Comparing a report adds a fifth check for the reported fields and transfers. A match at an earlier block does not describe subsequent payments.

## Rebuild the settlement from a block reference

Under **Ledger check**, choose **Save block reference**. The five fields identify a chain, contract, deployment transaction, block number and block hash. The reference contains no balances or transfer totals. An auditor can reconstruct the report without using the dashboard’s accounting. Confirm the expected contract and block with the campaign operator.

With the rehearsal still running, use the actual downloaded filename and the correct port.

    AIDLOCK_RPC=http://127.0.0.1:4400/rpc node network.mjs reconstruct ~/Downloads/AidLock-anchor-18.json > rebuilt.json
    node verify-report.mjs rebuilt.json http://127.0.0.1:4400/rpc

The replay checks the deployment against the compiled contract, reads events in groups of 512 blocks, checks the order and block transaction positions of returned events, validates consent and review deadlines, checks storage and reconciles the escrow. The maximum span is 8,192 blocks from deployment, inclusive. An endpoint must support historical reads for that range. The node is a trust dependency. Network traffic goes to the operator-supplied endpoint. The file cannot select an endpoint. Never send a local reference to an unrelated network.

## Test a different EVM network locally

Run `node --test network.test.mjs`. An isolated node with chain ID 31337 estimates the deployment, mines it, processes signed consent and two reviewer approvals, blocks premature withdrawal, then checks delivery, payout, refund and historical reports. The dashboard stays on local chain 1337. The separate Sepolia deployment is linked above.

For an unsigned preview, prepare a JSON object with these fields.

| Fields | Input |
| --- | --- |
| chainId | Expected decimal chain ID as a string |
| sponsor, ngoA, ngoB, reviewer1, reviewer2, reviewer3, issuer | Seven distinct test addresses |
| priceWei, depositWei | Positive integer strings, for example `"10"` and `"100"` |
| deadline | Unix seconds as a number, at least five minutes ahead of the latest block |

Set `AIDLOCK_RPC` to an isolated test RPC that supports gas estimates. The dashboard's restricted RPC does not offer this method. Run `node network.mjs preview campaign.json` to inspect the creation data, role mapping, kit count and estimated fee. The preview does not sign or send transactions. Gas estimates can change. Use test networks only and keep credentials outside JSON and Git. Confirm the organizer's protocol before selecting a public network.

## Verify a mined test deployment

**Try it locally.** Run `node --test network.test.mjs` from the repository root. The test starts a disposable chain, funds a campaign from a generated account, checks the mined deployment, and then runs a claim through payout and refund. It changes one byte in a copy of the node response to demonstrate that the check fails. The test closes its node on exit. No wallet extension or external endpoint is needed.

**For an existing direct deployment**, retain the original campaign JSON used for the preview. Obtain the creation transaction hash separately. Set `AIDLOCK_RPC` to the trusted test endpoint and `DEPLOYMENT_TX` to that hash. Run the following commands from the same source revision used to build the contract.

    node network.mjs check-deployment campaign.json "$DEPLOYMENT_TX" > deployment-check.json
    node -e 'const d=require("./deployment-check.json"); console.log(JSON.stringify(d.report))' > funding-report.json
    node verify-report.mjs funding-report.json "$AIDLOCK_RPC"

Stop if any command fails. The first command makes read-only requests and exits with a nonzero status on a mismatch. It checks the sponsor, transaction value, constructor input, deployed address and inclusion in the deployment block. It then compares the complete runtime code against the local build with the expected immutable values inserted at the compiler’s offsets. Historical calls check both NGOs, all three reviewers, the issuer, sponsor, unit price, deposit and deadlines.

The output includes the deployment block reference, code hashes, kit capacity, gas usage and the settlement report at the **end of that block**. The execution fee uses the receipt’s effective gas price when available and excludes any separate network charges. Later transactions require a later settlement report. The output omits the RPC URL and role list. Public transaction hashes can still reveal participants.

Use a node with historical code, call, log and balance access. These checks rely on that node and the original campaign file. They do not establish network finality, physical delivery or independent control of the accounts. The dashboard’s restricted local RPC cannot perform all of these reads.

## Check a settlement without the dashboard

1. Under **Ledger check**, choose **Save settlement report**. Keep this local campaign running. Copy the expected contract address separately so you can check that you are looking at the right campaign.
2. From the repository directory, supply the downloaded file and the RPC endpoint you trust. For example, replace the block number with the one you saved.

       npm run check:report -- ~/Downloads/AidLock-settlement-12.json http://127.0.0.1:4398/rpc

3. Compare the printed contract address and block with the expected campaign and reporting period. A match concerns that historical block only. Try changing the paid amount in a copy. The check should exit with a nonzero status.

The checker compiles the contract locally, checks the creation transaction, replays events including distinct reviewer approvals, and compares the totals with historical contract storage and escrow. It uses only node reads. It never reads the dashboard state endpoint or asks for a key. It supports direct deployments of this exact build and up to 8,192 blocks including the deployment block. The node must support historical reads.

The local server supplies the node, so an operator can still misrepresent local history. A separate trusted node for the same chain would remove this dependency. Resetting the chain or stopping a temporary session makes previous local reports unverifiable. In saved mode, restart with the same directory and port before checking a report. A report cannot establish physical delivery, distinct human identities or that the sender chose the intended campaign.

**Privacy.** V07 is a display label. The dashboard creates a random 32-byte voucher ID for each new campaign. The compact report omits user wallets, voucher IDs, file digests and individual votes. Its contract and transaction references can still lead to public records. Use fictional data. Keep the full audit export for debugging.

## Audit and evidence

Export audit downloads a JSON snapshot. Compare audit.totals with balances (available, reserved, paid, refunded in test wei). The server replays the contract events, compares them with contract storage, and checks the escrow balance on the same node. This is a consistency check. The server is still trusted. Reverted transactions appear in log but emit no accepted events. The downloaded file is unsigned.

Reviewers should actually inspect the document before approving. The contract checks that a supplied digest matches the sealed value. A person can copy a public digest without opening the original file. No document authenticity or proof of delivery is implied.

## Measure dashboard reads

Run `npm run bench:state` to start an isolated campaign, measure dashboard reads and run the wallet integration checks. Four warmups precede 30 sequential HTTP reads including JSON parsing. The script reports nearest-rank median and p95, then checks ten groups of three concurrent reads without retries. It checks the initial balances and audit warnings on each successful response.

This measures an unchanged local campaign. It excludes browser rendering, signing and transaction latency. Concurrent readers share a snapshot. The server checks the block hash before reuse and clears its cache on writes, including reviewer registration. Requests during a write can still receive a busy response.

## Frontend

Edit ui/shell.html, ui/theme.css and ui/app.js, then run `npm run build` and refresh. The server reads the assembled index.html on each page load. Activity supports filtering outcomes and searching by hash, action, sender or block. The decorative voucher stripes do not encode a credential.

The browser checks state periodically while visible and before submitting a write. These checks reduce stale actions but do not replace contract validation. The local chain clock updates on mined blocks. Consent or expiry may change at the next transaction. If a response times out, refresh and inspect Activity before retrying.

For an isolated HTTP check without losing the open campaign run `PORT=4488 npm run dev` and in another terminal `PORT=4488 node smoke.mjs`. The smoke script resets the specified server.

## Git collaboration

See [TEAM.md](TEAM.md) for branch ownership and pull requests. The generated index.html stays local. Running `npm run dev` builds it automatically. After pulling UI changes, rebuild and refresh the browser.

## Rehearse the same-block demonstration

Run `node race.mjs` from the project folder. Each run creates isolated local test chains and disposable NGO signers. It does not reset the browser dashboard. The script checks that each claim would work separately, queues both before mining, and confirms that they share a block. It tests both execution orders with controlled local fees. Read the two receipt positions and outcomes, then the payment and remaining balance.

For each order, one voucher reserves 10 test wei, the later attempt reverts, and two reviewers authorize one payment. This checks duplicate reimbursement under competing submissions. Transaction order does not establish who physically delivered a kit. The local hashes are ephemeral and cannot be verified on a public explorer.

Run `node --test settlement.test.mjs` for these cases plus a failed payment followed by a successful retry. The deliberately rejecting recipient exists only in the test fixture.

## Try reviewer signing in three tabs

Run `npm run signing` after installing dependencies. Open http://127.0.0.1:4401/ in three tabs. This isolated round does not change the dashboard on port 4398. Use **Reset demo** if a prior local round is present.

1. Choose **Join as reviewer** once in each tab. Keep the tabs open. Each has its own temporary test wallet. Only its address goes to the local server during registration.
2. The third registration starts the test chain and prepares a single food kit claim. The campaign holds 100 test wei. Gas for reviews comes from a separate local test account.
3. Compare the changed receipt. A mismatch blocks the signing button. Switch back to the original, read it and sign in one tab. Check that the payment remains locked.
4. Sign in a different tab. The NGO can now collect 10 test wei once. Compare the two reviewer addresses and the payment event. Confirm that 90 test wei remain.
5. Run `node --test signing.test.mjs` to check the allowed transaction fields, replay prevention and payment gate.

### Trust boundaries

The browser uses ethers to sign a direct Solidity approve call. The local relay checks the target, expected method, receipt digest, reviewer, chain, nonce, value and gas settings before broadcasting. It never needs the reviewer’s private key. The local server still serves the JavaScript, controls test-chain setup and other roles, and can reset the demo. One person can open several tabs. Real deployment needs independent reviewer enrollment and persistent external wallets. Never import personal keys. A digest can show that bytes match, but cannot prove that a delivery happened.
