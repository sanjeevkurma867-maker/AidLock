// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {WebAuthn} from "@openzeppelin/contracts/utils/cryptography/WebAuthn.sol";

/// @title PasskeyWallet
/// @notice An account controlled by a fingerprint, a face or a screen lock. The key is made inside the
/// phone's security chip and never leaves it, so there is no secret phrase to lose or to steal.
///
/// It does one thing: it says whether a signature is good. It cannot call anything, so nothing can
/// be done through it by mistake. Money leaves it only when the token itself asks whether a payment
/// was signed, which is how USDC works too.
contract PasskeyWallet is IERC1271 {
    function isValidSignature(bytes32 digest, bytes calldata signature) external view returns (bytes4) {
        (bytes32 x, bytes32 y) = abi.decode(Clones.fetchCloneArgs(address(this)), (bytes32, bytes32));
        (bool readable, WebAuthn.WebAuthnAuth calldata auth) = WebAuthn.tryDecodeAuth(signature);
        // This also insists that the phone checked the finger or the face, not only that it was touched.
        bool good = readable && WebAuthn.verify(abi.encodePacked(digest), auth, x, y);
        return good ? IERC1271.isValidSignature.selector : bytes4(0xffffffff);
    }
}

/// @title Passkeys
/// @notice Makes the wallet for a key. Its address follows from the key, so it is known, and can be
/// paid, before the wallet exists. Anyone may create it, and whoever does gains nothing by it.
contract Passkeys {
    address public immutable template = address(new PasskeyWallet());

    event Created(address indexed wallet, bytes32 x, bytes32 y);

    function create(bytes32 x, bytes32 y) external returns (address wallet) {
        wallet = walletOf(x, y);
        if (wallet.code.length != 0) return wallet;
        Clones.cloneDeterministicWithImmutableArgs(template, abi.encode(x, y), 0);
        emit Created(wallet, x, y);
    }

    function walletOf(bytes32 x, bytes32 y) public view returns (address) {
        return Clones.predictDeterministicAddressWithImmutableArgs(template, abi.encode(x, y), 0);
    }
}
