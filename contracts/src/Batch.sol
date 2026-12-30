// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @title Batch
/// @notice Runs several calls in one transaction, or none of them. It holds nothing and has no
/// permissions. Baton accepts it like any other sender, because authority comes from signatures.
contract Batch {
    struct Call { address to; bytes data; }

    function run(Call[] calldata calls) external {
        for (uint256 i; i < calls.length; ++i) {
            (bool ok, bytes memory why) = calls[i].to.call(calls[i].data);
            if (!ok) assembly { revert(add(why, 32), mload(why)) }
        }
    }
}
