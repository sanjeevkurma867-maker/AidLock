# AidLock | One voucher, one payout

A family displaced by flooding can collect a food kit from either of two relief centres. How can a sponsor reimburse the centre that delivered the kit, prevent a second claim and recover funds when delivery is disputed?

AidLock uses a Solidity escrow contract. The beneficiary authorizes eligible centres. The first valid redemption reserves the kit price and prevents another claim against that voucher. Two distinct reviewers must approve the same sealed receipt. For a protected voucher, the beneficiary must also confirm delivery before the centre can withdraw.

Two local blockchain runs demonstrate the difference. With confirmation, the centre receives 10 of 100 test wei and the sponsor recovers 90. Without confirmation, the sponsor recovers all 100 in two refunds. The browser reconstructs balances at each checkpoint, links approvals to transactions and detects a report changed by one test wei.

The prototype uses generated test wallets. It checks the payment rules and recorded evidence. Eligibility and physical delivery still require real-world oversight.
