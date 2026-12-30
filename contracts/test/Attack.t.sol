// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {Base} from "./Base.t.sol";
import {Baton} from "../src/Baton.sol";
import {TestRupee} from "../src/TestRupee.sol";
import {Terms, Handover, Receipt as Signed, Hashes} from "../src/Types.sol";

/// A token that can refuse a recipient, as USDC can, and that calls back during transfers.
contract AwkwardRupee is TestRupee {
    address public blocked;
    address public target;
    bytes public callback;
    bool public reentered;

    function block_(address who) external { blocked = who; }

    function onTransfer(address target_, bytes calldata data) external { (target, callback) = (target_, data); }

    function _update(address from, address to, uint256 value) internal override {
        require(to != blocked || to == address(0), "blocked");
        if (target != address(0) && from == target) {
            (bool ok,) = target.call(callback);
            if (ok) reentered = true;
        }
        super._update(from, to, value);
    }
}

contract AttackTest is Base {
    // ── Forged and altered receipts ──

    function test_every_signature_on_a_receipt_is_needed() public {
        Terms memory t = _stuckAtCourier();
        Handover memory h = _h(carriers[1].addr, buyer.addr, GRAMS, 0);
        _rejectsDelivery(t, _sign(h, carriers[1], carriers[1], buyer), _badSig("seal"));
        _rejectsDelivery(t, _sign(h, seal, buyer, buyer), _badSig("giver"));
        _rejectsDelivery(t, _sign(h, seal, carriers[1], carriers[1]), _badSig("receiver"));
        Signed memory x = _sign(h, seal, carriers[1], buyer);
        x.toSig = "";
        _rejectsDelivery(t, x, _badSig("receiver"));
        x = _sign(h, seal, carriers[1], buyer);
        x.h.evidence = keccak256("different photos");
        _rejectsDelivery(t, x, _badSig("giver"));

        h = _h(carriers[1].addr, carriers[0].addr, GRAMS, 0);
        _rejects(t, _sign(h, carriers[1], carriers[1], carriers[0]), _badSig("seal"));
        _rejects(t, _sign(h, seal, carriers[0], carriers[0]), _badSig("giver"));
        _rejects(t, _sign(h, seal, carriers[1], carriers[1]), _badSig("receiver"));
    }

    /// A tag dies when the box is opened, so it must sign before anyone knows what is inside.
    function test_one_tap_before_opening_serves_whatever_is_found() public {
        Terms memory t = _terms(1);
        _open(t);
        _hand(seller, carriers[0]);
        _skip(60);
        Handover memory h = _h(carriers[0].addr, buyer.addr, GRAMS, 0);
        bytes memory tap = _sig(seal, baton.tapDigest(h));

        // The box is open now. The tag cannot sign again, and the two people write down what they saw.
        h.contents = 2;
        h.evidence = keccak256("photos of a brick");
        bytes32 d = baton.handoverDigest(h);
        Signed memory x = Signed(h, tap, _sig(carriers[0], d), _sig(buyer, d));
        baton.reportWrongContents(t, x);
        assertEq(baton.getOrder(current).holder, seller.addr);
    }

    function test_a_tap_from_another_moment_does_not_count() public {
        Terms memory t = _stuckAtCourier();
        Handover memory h = _h(carriers[1].addr, buyer.addr, GRAMS, 0);
        h.at -= 1;
        bytes memory early = _sig(seal, baton.tapDigest(h));
        h.at += 1;
        Signed memory x = _sign(h, seal, carriers[1], buyer);
        x.sealSig = early;
        _rejectsDelivery(t, x, _badSig("seal"));
    }

    function test_a_parcel_with_the_wrong_weight_cannot_be_signed_through() public {
        Terms memory t = _stuckAtCourier();
        _rejectsDelivery(
            t, _sign(_h(carriers[1].addr, buyer.addr, GRAMS + 6, 0), seal, carriers[1], buyer),
            _bad("weight does not match")
        );
        baton.confirmDelivery(t, _sign(_h(carriers[1].addr, buyer.addr, GRAMS + 5, 0), seal, carriers[1], buyer));
    }

    function test_receipts_cannot_come_from_the_future() public {
        Terms memory t = _stuckAtCourier();
        Handover memory h = _h(carriers[1].addr, buyer.addr, GRAMS, 0);
        h.at += 1;
        _rejectsDelivery(t, _sign(h, seal, carriers[1], buyer), _bad("signed in the future"));
    }

    /// Same people, same tag, same price. A receipt still counts only for the order it names.
    function test_one_receipt_never_counts_for_two_orders() public {
        Terms memory a = _terms(1);
        _open(a);
        Signed memory x = _hand(seller, buyer);
        Terms memory b = _terms(1);
        b.salt = "again";
        token.mint(buyer.addr, PRICE);
        _open(b);
        _rejectsDelivery(b, x, _bad("wrong parcel"));
        baton.confirmDelivery(a, x);
    }

    function test_a_receipt_from_an_earlier_return_is_useless() public {
        Terms memory first = _terms(1);
        _open(first);
        baton.confirmDelivery(first, _hand(seller, buyer));
        baton.collectReturn(first, _collect(carriers[0]));
        Signed memory old = _handBack(carriers[0], seller);
        baton.confirmReturn(first, old);

        Terms memory t = _terms(1);
        t.salt = "second order, same tags";
        _open(t);
        baton.confirmDelivery(t, _hand(seller, buyer));
        baton.collectReturn(t, _collect(carriers[0]));
        vm.expectRevert(_bad("wrong parcel"));
        baton.confirmReturn(t, old);
    }

    // ── Dodging the blame ──

    function test_blame_cannot_be_passed_to_a_stranger_with_no_bond() public {
        Terms memory t = _stuckAtCourier();
        Vm.Wallet memory friend = vm.createWallet("friend");
        _rejects(
            t, _sign(_h(carriers[1].addr, friend.addr, GRAMS, 0), seal, carriers[1], friend),
            abi.encodeWithSelector(Baton.NotOnRoute.selector, friend.addr)
        );
    }

    /// Two carriers steal the item together, and say that it was wrong when they opened the box.
    function test_two_carriers_cannot_blame_the_contents_on_the_seller() public {
        Terms memory t = _terms(2);
        _open(t);
        _hand(seller, carriers[0]);
        _skip(60);
        Signed memory lie = _sign(_h(carriers[0].addr, carriers[1].addr, GRAMS, 2), seal, carriers[0], carriers[1]);
        vm.expectRevert(_bad("not signed by the buyer"));
        baton.reportWrongContents(t, lie);

        // On the way back, only the seller can say so.
        baton.confirmDelivery(t, _hand(carriers[1], buyer));
        baton.collectReturn(t, _collect(carriers[1]));
        _skip(60);
        lie = _sign(_h(carriers[1].addr, carriers[0].addr, GRAMS, 2), newSeal, carriers[1], carriers[0]);
        vm.expectRevert(_bad("not signed by the seller"));
        baton.reportWrongContents(t, lie);
    }

    /// Two failed deliveries bring the box back to an honest warehouse, which sends it out again.
    /// Then the courier loses it, and shows every old receipt to use up the warehouse's turn.
    function test_a_pile_of_old_receipts_cannot_trap_an_honest_carrier() public {
        Terms memory t = _terms(3);
        _open(t);
        Signed[] memory old = new Signed[](10);
        old[0] = _hand(seller, carriers[0]);
        old[1] = _hand(carriers[0], carriers[1]);
        for (uint256 i = 2; i < 9; ++i) old[i] = _hand(carriers[1 + i % 2], carriers[2 - i % 2]);
        old[9] = _hand(carriers[2], carriers[0]);
        Signed memory newest = _hand(carriers[0], carriers[1]);

        _skip(5 days);
        baton.openCase(t);
        baton.pass(t, old);
        assertEq(baton.getOrder(current).holder, carriers[0].addr);
        baton.pass(t, _one(newest));
        _skip(12 hours + 1);
        baton.expire(t);
        assertEq(_bondOf(carriers[0].addr), BOND, "the honest warehouse keeps its bond");
        assertEq(_bondOf(carriers[1].addr), BOND - PRICE, "the courier who lost it pays");
    }

    function test_old_receipts_cannot_send_the_baton_in_circles() public {
        Terms memory t = _terms(2);
        _open(t);
        Signed memory early = _hand(carriers[1], carriers[0]);
        Signed[] memory xs = new Signed[](2);
        xs[0] = _hand(seller, carriers[0]);
        xs[1] = _hand(carriers[0], carriers[1]);
        _skip(5 days);
        baton.openCase(t);
        baton.pass(t, xs);
        _rejects(t, early, _bad("older than the last receipt"));
        _rejects(t, xs[0], _bad("not from the holder"));
    }

    /// The courier and a friend signed for the box thirty times while the seal was still whole. In
    /// the case they show one receipt at a time, each as late as they can.
    function test_two_friendly_carriers_cannot_stall_forever() public {
        Terms memory t = _terms(3);
        _open(t);
        Signed[] memory way = new Signed[](2);
        way[0] = _hand(seller, carriers[0]);
        way[1] = _hand(carriers[0], carriers[1]);
        Signed[] memory loops = new Signed[](30);
        for (uint256 i; i < 30; ++i) loops[i] = _hand(carriers[1 + i % 2], carriers[2 - i % 2]);

        _skip(5 days);
        baton.openCase(t);
        baton.pass(t, way);
        uint256 began = clock;
        for (uint256 i; i < 30; ++i) {
            _skip(baton.getOrder(current).respondBy - clock);
            baton.pass(t, _one(loops[i]));
        }
        _skip(1);
        baton.expire(t);
        assertEq(clock - began, 2 * uint256(t.response) + 1, "each of them has one clock, however many receipts they have");
        assertEq(_faultsOf(carriers[1].addr), 1);
    }

    function test_an_empty_answer_buys_no_time() public {
        Terms memory t = _stuckAtCourier();
        uint40 until = baton.getOrder(current).respondBy;
        _skip(6 hours);
        baton.pass(t, new Signed[](0));
        assertEq(baton.getOrder(current).respondBy, until);
    }

    function test_answers_after_the_deadline_do_not_count() public {
        Terms memory t = _stuckAtCourier();
        Signed memory x = _hand(carriers[1], carriers[0]);
        _skip(12 hours);
        _rejects(t, x, abi.encodeWithSelector(Baton.TooLate.selector));
    }

    /// One lost receipt in the middle must not cost an honest carrier money when the buyer signed.
    function test_the_buyers_signature_covers_a_lost_receipt() public {
        Terms memory t = _terms(3);
        _open(t);
        Signed memory first = _hand(seller, carriers[0]);
        _hand(carriers[0], carriers[1]); // lost
        _hand(carriers[1], carriers[2]);
        Signed memory last = _hand(carriers[2], buyer);
        _skip(5 days);
        baton.openCase(t);
        baton.pass(t, _one(first));
        assertEq(baton.getOrder(current).holder, carriers[0].addr, "stuck at the gap");
        baton.confirmDelivery(t, last);
        assertEq(uint8(_state(t)), uint8(Baton.State.Delivered));
        assertEq(_lockedOf(carriers[0].addr), 0);
    }

    /// The buyer and the courier report a brick on the way out, then change their minds. That must
    /// not use up the seller's right to report a brick on the way back.
    function test_an_old_accusation_does_not_shield_a_bad_return() public {
        Terms memory t = _terms(2);
        _open(t);
        _hand(seller, carriers[0]);
        _hand(carriers[0], carriers[1]);
        _skip(60);
        baton.reportWrongContents(t, _sign(_h(carriers[1].addr, buyer.addr, GRAMS, 2), seal, carriers[1], buyer));
        baton.confirmDelivery(t, _hand(carriers[1], buyer));
        baton.collectReturn(t, _collect(carriers[1]));
        _handBack(carriers[1], carriers[0]);
        _skip(60);
        baton.reportWrongContents(
            t, _sign(_h(carriers[0].addr, seller.addr, GRAMS, 2), newSeal, carriers[0], seller)
        );
        assertEq(baton.getOrder(current).holder, carriers[1].addr, "whoever closed the box");
    }

    // ── Cover: every parcel on the road is backed by money that cannot leave ──

    function _unique(uint256 n, uint256 hops) internal view returns (Terms memory t) {
        t = _terms(hops);
        t.salt = bytes32(n + 1);
    }

    function test_a_thief_with_a_full_van_pays_for_every_box() public {
        // The bond covers exactly five parcels at this price.
        Terms[] memory ts = new Terms[](5);
        Signed[] memory taken = new Signed[](5);
        token.mint(buyer.addr, 5 * PRICE);
        for (uint256 i; i < 5; ++i) {
            ts[i] = _unique(i, 1);
            _open(ts[i]);
            taken[i] = _hand(seller, carriers[0]);
        }
        vm.expectRevert(abi.encodeWithSelector(Baton.BondTooLow.selector, carriers[0].addr));
        this.openIt(_unique(5, 1));

        _skip(5 days + 1);
        for (uint256 i; i < 5; ++i) {
            baton.openCase(ts[i]);
            baton.pass(ts[i], _one(taken[i]));
        }
        _skip(12 hours + 1);
        for (uint256 i; i < 5; ++i) baton.expire(ts[i]);
        assertEq(_has(seller), 5 * PRICE, "every parcel paid for in full");
        assertEq(_bondOf(carriers[0].addr), 0);
        assertEq(_lockedOf(carriers[0].addr), 0);
    }

    function test_a_carrier_cannot_run_off_with_the_bond() public {
        Terms memory t = _stuckAtCourier();
        vm.stopPrank();
        vm.startPrank(carriers[1].addr);
        baton.withdrawBond(BOND - PRICE);
        vm.expectRevert(abi.encodeWithSelector(Baton.BondTooLow.selector, carriers[1].addr));
        baton.withdrawBond(1);
        _skip(12 hours + 1);
        baton.expire(t);
        assertEq(_has(seller), PRICE);
        assertEq(_bondOf(carriers[1].addr), 0);
    }

    function test_nobody_can_tie_up_a_carrier_without_asking() public {
        Terms memory t = _terms(2);
        bytes32 id = baton.orderId(t);
        bytes memory p = _pay(buyer, t.price, id);
        bytes memory sellerSig = _sig(seller, id);
        bytes[] memory sigs = _consents(t, id);
        bytes memory good = sigs[1];

        sigs[1] = _sig(carriers[0], id);
        vm.expectRevert(_badSig("carrier"));
        baton.open(t, sellerSig, sigs, type(uint256).max, p);
        // Agreeing to one price is not agreeing to a higher one.
        Terms memory cheaper = _terms(2);
        cheaper.price = PRICE / 2;
        sigs[1] = _sig(carriers[1], baton.orderId(cheaper));
        vm.expectRevert(_badSig("carrier"));
        baton.open(t, sellerSig, sigs, type(uint256).max, p);
        vm.expectRevert(_badSig("carrier"));
        baton.open(t, sellerSig, new bytes[](0), type(uint256).max, p);

        sigs[1] = good;
        baton.open(t, sellerSig, sigs, type(uint256).max, p);
        assertEq(_lockedOf(carriers[1].addr), PRICE);
    }

    function test_an_empty_bond_cannot_block_a_return() public {
        Terms memory t = _terms(2);
        _open(t);
        baton.confirmDelivery(t, _hand(seller, buyer));
        // The warehouse sides with the seller and takes its money out to stop the return.
        vm.stopPrank();
        vm.prank(carriers[0].addr);
        baton.withdrawBond(BOND);
        baton.collectReturn(t, _collect(carriers[1]));
        assertEq(_has(buyer), PRICE + FEE, "refunded all the same");
        assertEq(_lockedOf(carriers[1].addr), PRICE);

        // It has no money behind it on this leg, so it cannot take the baton.
        Signed memory x = _handBack(carriers[1], carriers[0]);
        _skip(5 days);
        baton.openCase(t);
        _rejects(t, x, abi.encodeWithSelector(Baton.BondTooLow.selector, carriers[0].addr));
        // It can still bring the parcel home.
        baton.confirmReturn(t, _handBack(carriers[0], seller));
        assertEq(uint8(_state(t)), uint8(Baton.State.Closed));
    }

    function test_a_carrier_with_no_money_cannot_collect_a_return() public {
        Terms memory t = _terms(1);
        _open(t);
        baton.confirmDelivery(t, _hand(seller, buyer));
        vm.stopPrank();
        vm.prank(carriers[0].addr);
        baton.withdrawBond(BOND);
        Signed memory x = _collect(carriers[0]);
        vm.expectRevert(abi.encodeWithSelector(Baton.BondTooLow.selector, carriers[0].addr));
        baton.collectReturn(t, x);
    }

    function test_a_seller_cannot_empty_the_bond_behind_an_early_payment() public {
        Terms memory t = _terms(1);
        _open(t);
        baton.confirmDelivery(t, _hand(seller, buyer));
        uint256 before = _has(funder);
        _advance(t);
        vm.stopPrank();
        vm.prank(seller.addr);
        vm.expectRevert(Baton.NotAllowed.selector);
        baton.withdrawBond(1);
        baton.collectReturn(t, _collect(carriers[0]));
        assertEq(_has(funder), before, "repaid");
        // Nothing is outstanding now, so the rest can leave.
        uint256 rest = _bondOf(seller.addr);
        vm.prank(seller.addr);
        baton.withdrawBond(rest);
    }

    /// The seller also carries parcels for someone else. Its own debts must not eat their cover.
    function test_a_debt_never_touches_money_that_covers_parcels() public {
        Terms memory mine = _terms(1);
        _open(mine);
        baton.confirmDelivery(mine, _hand(seller, buyer));
        uint256 funderHad = _has(funder);
        _advance(mine);

        Vm.Wallet memory other = vm.createWallet("other seller");
        Terms memory theirs = _terms(1);
        theirs.seller = other.addr;
        theirs.route[0] = seller.addr;
        theirs.price = uint96(BOND);
        token.mint(buyer.addr, BOND);
        bytes32 id = baton.orderId(theirs);
        bytes[] memory sigs = new bytes[](1);
        sigs[0] = _sig(seller, id);
        bytes memory p = _pay(buyer, BOND, id);
        baton.open(theirs, _sig(other, id), sigs, type(uint256).max, p);
        assertEq(_lockedOf(seller.addr), BOND, "all of it covers the other seller's parcel");

        baton.collectReturn(mine, _collect(carriers[0]));
        assertEq(_bondOf(seller.addr), BOND, "untouched");
        assertEq(_has(funder), funderHad - PRICE * 98 / 100, "the funder took that risk");
        assertEq(_has(buyer), PRICE + FEE, "the buyer never waits for either of them");
    }

    // ── Money ──

    function test_terms_cannot_change_after_the_buyer_signs() public {
        Terms memory t = _terms(2);
        bytes32 id = baton.orderId(t);
        bytes memory p = _pay(buyer, t.price, id);
        t.returnWindow = 1 days;
        bytes32 changed = baton.orderId(t);
        bytes memory sig = _sig(seller, changed);
        bytes[] memory sigs = _consents(t, changed);
        vm.expectRevert("bad payment signature");
        baton.open(t, sig, sigs, type(uint256).max, p);
    }

    function test_terms_cannot_hide_a_very_long_wait() public {
        Terms memory t = _terms(2);
        t.returnWindow = 91 days;
        vm.expectRevert(abi.encodeWithSelector(Baton.BadTerms.selector, "window length"));
        this.openIt(t);
        t = _terms(2);
        t.deliverBy = uint40(clock + 91 days);
        vm.expectRevert(abi.encodeWithSelector(Baton.BadTerms.selector, "delivery date"));
        this.openIt(t);
    }

    function test_buyer_who_checked_at_the_door_cannot_claim_later() public {
        Terms memory t = _terms(1);
        _open(t);
        _hand(seller, carriers[0]);
        baton.confirmDelivery(
            t, _sign(_h(carriers[0].addr, buyer.addr, GRAMS, 1), seal, carriers[0], buyer)
        );
        vm.expectRevert(Baton.NotAllowed.selector);
        this.claimIt(t);
    }

    function test_return_needs_a_checked_item_and_a_new_seal() public {
        Terms memory t = _terms(1);
        _open(t);
        baton.confirmDelivery(t, _hand(seller, buyer));
        _skip(60);
        Handover memory h = _h(buyer.addr, carriers[0].addr, GRAMS, 0);
        h.newSeal = newSeal.addr;
        Signed memory x = _sign(h, newSeal, buyer, carriers[0]);
        vm.expectRevert(_bad("item not checked"));
        baton.collectReturn(t, x);
        h.contents = 1;
        h.newSeal = seal.addr;
        x = _sign(h, seal, buyer, carriers[0]);
        vm.expectRevert(_bad("needs a new seal"));
        baton.collectReturn(t, x);
    }

    // ── The panel ──

    function test_only_reviewers_vote_and_only_once() public {
        Terms memory t = _terms(1);
        _open(t);
        baton.confirmDelivery(t, _hand(seller, buyer));
        _claim(t);
        Baton.Order memory o = baton.getOrder(baton.orderId(t));
        bytes32 d = _digest(
            keccak256(abi.encode(Hashes.VOTE, baton.orderId(t), o.holder, o.respondBy, seller.addr))
        );
        bytes memory outsider = _sig(buyer, d);
        vm.expectRevert(_badSig("reviewer"));
        baton.vote(t, 0, seller.addr, outsider);
        _vote(t, 0, seller.addr);
        bytes memory again = _sig(judges[0], d);
        vm.expectRevert(Baton.NotAllowed.selector);
        baton.vote(t, 0, seller.addr, again);
        // The panel cannot name someone who is not part of the question.
        vm.expectRevert(Baton.NotAllowed.selector);
        this.voteFor(t, 1, carriers[0].addr);
    }

    function test_only_the_holder_can_escalate() public {
        Terms memory t = _stuckAtCourier();
        bytes32 d = _digest(
            keccak256(abi.encode(Hashes.ESCALATE, baton.orderId(t), carriers[1].addr, bytes32("why")))
        );
        bytes memory sig = _sig(carriers[0], d);
        vm.expectRevert(_badSig("holder"));
        baton.escalate(t, "why", sig);
    }

    // ── Awkward tokens ──

    function _useAwkward() internal returns (AwkwardRupee a) {
        vm.stopPrank();
        a = new AwkwardRupee();
        token = a;
        baton = new Baton(a, 10);
        for (uint256 i; i < 4; ++i) _bond(carriers[i], BOND);
        _bond(seller, BOND);
        token.mint(buyer.addr, PRICE + FEE);
    }

    function test_a_blocked_recipient_cannot_freeze_the_order() public {
        AwkwardRupee a = _useAwkward();
        Terms memory t = _terms(1);
        _open(t);
        _skip(5 days + 1);
        a.block_(buyer.addr);
        baton.openCase(t);
        _skip(12 hours + 1);
        baton.expire(t);
        assertEq(baton.credit(buyer.addr), PRICE);
        a.block_(address(0));
        baton.withdrawCredit(buyer.addr);
        assertEq(_has(buyer), PRICE + FEE);
        vm.expectRevert(Baton.WrongState.selector);
        baton.withdrawCredit(buyer.addr);
    }

    function test_reentering_during_a_payment_gets_nothing() public {
        AwkwardRupee a = _useAwkward();
        Terms memory t = _terms(1);
        _open(t);
        baton.confirmDelivery(t, _hand(seller, buyer));
        _skip(7 days + 1);
        a.onTransfer(address(baton), abi.encodeCall(Baton.finalize, (t)));
        baton.finalize(t);
        assertFalse(a.reentered());
        assertEq(_has(seller), PRICE);
    }

    function test_many_deliveries_in_one_transaction() public {
        bytes[] memory calls = new bytes[](5);
        for (uint256 i; i < 5; ++i) {
            Terms memory t = _terms(1);
            Vm.Wallet memory tag = vm.createWallet(string.concat("tag", vm.toString(i)));
            t.seal = tag.addr;
            token.mint(buyer.addr, PRICE);
            _open(t);
            calls[i] = abi.encodeCall(
                Baton.confirmDelivery,
                (t, _sign(_h(seller.addr, buyer.addr, GRAMS, 0), tag, seller, buyer))
            );
        }
        baton.multicall(calls);
    }
}
