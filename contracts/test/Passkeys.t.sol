// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Base} from "./Base.t.sol";
import {Baton} from "../src/Baton.sol";
import {Batch} from "../src/Batch.sol";
import {Passkeys, PasskeyWallet} from "../src/Passkeys.sol";
import {Terms, Handover, Receipt as Signed} from "../src/Types.sol";

/// A buyer who signs with a fingerprint and has no key in software at all.
contract PasskeysTest is Base {
    uint256 constant FINGER = 0xf1d0;
    uint256 constant HALF_N = 0x7fffffff800000007fffffffffffffffde737d56d38bcf4279dce5617e3192a8;
    uint256 constant N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551;
    bytes1 constant CHECKED = 0x05; // touched, and the finger was recognised

    Passkeys passkeys;
    bytes32 x;
    bytes32 y;
    address who;

    function setUp() public override {
        super.setUp();
        passkeys = new Passkeys();
        (uint256 px, uint256 py) = vm.publicKeyP256(FINGER);
        (x, y) = (bytes32(px), bytes32(py));
        who = passkeys.walletOf(x, y);
    }

    function _touch(bytes32 digest) internal pure returns (bytes memory) {
        return _touch(FINGER, digest, CHECKED, "webauthn.get");
    }

    /// What a phone returns when somebody touches the sensor.
    function _touch(uint256 key, bytes32 digest, bytes1 flags, string memory kind) internal pure returns (bytes memory) {
        string memory client = string.concat(
            '{"type":"', kind, '","challenge":"', Base64.encodeURL(abi.encodePacked(digest)),
            '","origin":"https://baton.example","crossOrigin":false}'
        );
        bytes memory data = abi.encodePacked(sha256("baton.example"), flags, uint32(7));
        (bytes32 r, bytes32 s) = vm.signP256(key, sha256(abi.encodePacked(data, sha256(bytes(client)))));
        if (uint256(s) > HALF_N) s = bytes32(N - uint256(s));
        return abi.encode(r, s, uint256(23), uint256(1), data, client);
    }

    function _accepts(bytes32 digest, bytes memory sig) internal view returns (bool) {
        return PasskeyWallet(who).isValidSignature(digest, sig) == IERC1271.isValidSignature.selector;
    }

    function test_only_this_finger_for_this_message() public {
        assertEq(passkeys.create(x, y), who);
        bytes32 digest = keccak256("a receipt");
        assertTrue(_accepts(digest, _touch(digest)));
        assertFalse(_accepts(digest, _touch(keccak256("another receipt"))), "another message");
        assertFalse(_accepts(digest, _touch(0xbad, digest, CHECKED, "webauthn.get")), "another finger");
        assertFalse(_accepts(digest, _touch(FINGER, digest, 0x01, "webauthn.get")), "touched, but not recognised");
        assertFalse(_accepts(digest, _touch(FINGER, digest, 0x04, "webauthn.get")), "nobody was there");
        assertFalse(_accepts(digest, _touch(FINGER, digest, 0x15, "webauthn.get")), "a copy of a key that may not be copied");
        assertFalse(_accepts(digest, _touch(FINGER, digest, CHECKED, "webauthn.new")), "not a signature");
        assertFalse(_accepts(digest, ""), "nothing");
        assertFalse(_accepts(digest, _sig(buyer, digest)), "another kind of signature");
    }

    /// The key may travel behind the signature, so another phone can check it without the internet.
    function test_the_key_may_follow_the_signature() public {
        passkeys.create(x, y);
        bytes32 digest = keccak256("a receipt");
        assertTrue(_accepts(digest, abi.encodePacked(_touch(digest), x, y)));
    }

    function test_everyone_has_one_wallet() public {
        assertEq(who.code.length, 0);
        vm.expectEmit(true, true, true, true);
        emit Passkeys.Created(who, x, y);
        assertEq(passkeys.create(x, y), who);
        vm.recordLogs();
        assertEq(passkeys.create(x, y), who, "again");
        assertEq(vm.getRecordedLogs().length, 0);
        assertNotEq(passkeys.walletOf(y, x), who);
    }

    /// The wallet is made in the same transaction as the first thing it signs.
    function test_a_whole_order_by_fingerprint() public {
        token.mint(who, PRICE);
        Terms memory t = _terms(1);
        t.buyer = who;
        bytes32 id = current = baton.orderId(t);

        // Paying.
        bytes memory paid = _touch(_payDigest(who, PRICE, id));
        bytes memory good = _sig(seller, id);
        bytes[] memory sigs = _consents(t, id);
        vm.expectRevert("bad payment signature");
        baton.open(t, good, sigs, type(uint256).max, paid);

        Batch.Call[] memory list = new Batch.Call[](2);
        list[0] = Batch.Call(address(passkeys), abi.encodeCall(passkeys.create, (x, y)));
        list[1] = Batch.Call(address(baton), abi.encodeCall(baton.open, (t, good, sigs, type(uint256).max, paid)));
        new Batch().run(list);
        assertEq(token.balanceOf(who), 0);

        // Taking the parcel.
        _skip(60);
        Handover memory h = _h(carriers[0].addr, who, GRAMS, 0);
        bytes32 d = baton.handoverDigest(h);
        baton.confirmDelivery(t, Signed(h, _sig(seal, baton.tapDigest(h)), _sig(carriers[0], d), _touch(d)));

        // Giving it back.
        _skip(60);
        h = _h(who, carriers[0].addr, GRAMS, 1);
        h.newSeal = newSeal.addr;
        d = baton.handoverDigest(h);
        baton.collectReturn(t, Signed(h, _sig(newSeal, baton.tapDigest(h)), _touch(d), _sig(carriers[0], d)));
        assertEq(token.balanceOf(who), PRICE, "refunded at the door");
    }

    /// The same for cash, where the buyer signs the order itself.
    function test_a_cash_order_by_fingerprint() public {
        passkeys.create(x, y);
        Terms memory t = _terms(1);
        (t.buyer, t.cash) = (who, true);
        bytes32 id = baton.orderId(t);
        baton.open(t, _sig(seller, id), _consents(t, id), 0, _touch(id));
        assertEq(uint8(baton.getOrder(id).state), uint8(Baton.State.Open));
    }

    function test_a_refund_can_be_spent_by_fingerprint() public {
        passkeys.create(x, y);
        token.mint(who, PRICE);
        bytes32 nonce = "once";
        bytes32 d = _tokenDigest(
            keccak256(
                abi.encode(
                    token.TRANSFER_WITH_AUTHORIZATION_TYPEHASH(), who, funder.addr, PRICE, 0, type(uint256).max, nonce
                )
            )
        );
        uint256 had = _has(funder);
        token.transferWithAuthorization(who, funder.addr, PRICE, 0, type(uint256).max, nonce, _touch(d));
        assertEq(_has(funder), had + PRICE);
        vm.expectRevert("authorization already used");
        token.transferWithAuthorization(who, funder.addr, PRICE, 0, type(uint256).max, nonce, "");
    }

    /// A carrier's staff can sign with their own fingers, each on their own phone.
    function test_a_finger_can_be_a_device() public {
        passkeys.create(x, y);
        bytes32 d = _digest(keccak256(abi.encode(keccak256("Device(address operator,address device)"), who, carriers[3].addr)));
        baton.addDevice(who, carriers[3].addr, _touch(d), _sig(carriers[3], d));
        (address operator,) = baton.devices(carriers[3].addr);
        assertEq(operator, who);
    }
}
