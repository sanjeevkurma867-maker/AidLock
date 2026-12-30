// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice The part of EIP-3009 that Baton uses. USDC has the same function, so the contract can
/// run on a real stablecoin without changes. The signature may also come from a wallet contract,
/// which is how a payment can be approved with a fingerprint.
interface IERC3009 {
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        bytes calldata signature
    ) external;
}
