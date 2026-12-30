// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./Base.t.sol";
import {Baton} from "../src/Baton.sol";
import {Terms, Handover, Receipt as Signed, Hashes} from "../src/Types.sol";

/// What happens to the money in each story the app tells.
contract FlowTest is Base {
    function test_honest_order_pays_the_seller_after_the_window() public {
        Terms memory t = _delivered();
        assertEq(_has(seller), 0);
        vm.expectRevert(Baton.TooEarly.selector);
        baton.finalize(t);
        _skip(7 days + 1);
        baton.finalize(t);
        assertEq(_has(seller), PRICE);
        assertEq(uint8(_state(t)), uint8(Baton.State.Closed));
    }

    function test_seller_is_paid_on_delivery_and_the_funder_collects_later() public {
        Terms memory t = _delivered();
        uint256 before = _has(funder);
        _advance(t);
        assertEq(_has(seller), PRICE * 98 / 100, "paid minutes after delivery");
        _skip(7 days + 1);
        baton.finalize(t);
        assertEq(_has(funder), before + PRICE * 2 / 100);
        assertEq(_has(seller), PRICE * 98 / 100);
    }

    function test_courier_swaps_the_item_and_pays_for_it() public {
        Terms memory t = _terms(2);
        _open(t);
        Signed[] memory xs = new Signed[](2);
        xs[0] = _hand(seller, carriers[0]);
        xs[1] = _hand(carriers[0], carriers[1]);
        // The seal does not answer at the door, so the buyer never signs.
        _skip(5 days);
        baton.openCase(t);
        baton.pass(t, xs);
        assertEq(baton.getOrder(baton.orderId(t)).holder, carriers[1].addr);
        _skip(12 hours + 1);
        baton.expire(t);
        assertEq(_has(buyer), PRICE + FEE, "buyer whole");
        assertEq(_has(seller), PRICE, "seller whole");
        assertEq(_bondOf(carriers[1].addr), BOND - PRICE, "courier paid");
        assertEq(_bondOf(carriers[0].addr), BOND, "warehouse untouched");
        assertEq(_faultsOf(carriers[1].addr), 1);
    }

    function test_seller_who_never_ships_refunds_the_buyer() public {
        Terms memory t = _terms(2);
        _open(t);
        _skip(5 days + 1);
        baton.openCase(t);
        _skip(12 hours + 1);
        baton.expire(t);
        assertEq(_has(buyer), PRICE + FEE);
        assertEq(_has(seller), 0);
    }

    function test_seller_can_cancel_before_delivery() public {
        Terms memory t = _terms(2);
        bytes32 id = _open(t);
        baton.cancel(t, _sig(seller, _digest(keccak256(abi.encode(Hashes.CANCEL, id)))));
        assertEq(_has(buyer), PRICE + FEE);
    }

    function test_wrong_item_under_an_intact_seal_is_on_the_seller() public {
        Terms memory t = _terms(2);
        _open(t);
        _hand(seller, carriers[0]);
        _hand(carriers[0], carriers[1]);
        _skip(60);
        baton.reportWrongContents(
            t, _sign(_h(carriers[1].addr, buyer.addr, GRAMS, 2), seal, carriers[1], buyer)
        );
        assertEq(baton.getOrder(baton.orderId(t)).holder, seller.addr);
        _skip(12 hours + 1);
        baton.expire(t);
        assertEq(_has(buyer), PRICE + FEE);
        assertEq(_bondOf(carriers[1].addr), BOND, "honest courier untouched");
    }

    function test_refused_parcel_goes_back_to_the_seller() public {
        Terms memory t = _terms(2);
        _open(t);
        Signed[] memory xs = new Signed[](4);
        xs[0] = _hand(seller, carriers[0]);
        xs[1] = _hand(carriers[0], carriers[1]);
        xs[2] = _hand(carriers[1], carriers[0]);
        xs[3] = _hand(carriers[0], seller);
        _skip(5 days);
        baton.openCase(t);
        baton.pass(t, xs);
        _skip(12 hours + 1);
        baton.expire(t);
        assertEq(_has(buyer), PRICE + FEE);
        assertEq(_bondOf(carriers[0].addr), BOND);
        assertEq(_bondOf(carriers[1].addr), BOND);
    }

    function test_buyer_who_signed_cannot_pretend_it_never_came() public {
        Terms memory t = _terms(2);
        _open(t);
        _hand(seller, carriers[0]);
        _hand(carriers[0], carriers[1]);
        Signed memory last = _hand(carriers[1], buyer);
        _skip(5 days);
        baton.openCase(t);
        // The buyer's signature is enough. Nobody has to find the receipts before it.
        baton.confirmDelivery(t, last);
        assertEq(uint8(_state(t)), uint8(Baton.State.Delivered));
        _skip(7 days + 1);
        baton.finalize(t);
        assertEq(_has(seller), PRICE);
    }

    function test_seller_who_signed_cannot_pretend_the_return_never_came() public {
        Terms memory t = _returning();
        _handBack(carriers[1], carriers[0]);
        Signed memory last = _handBack(carriers[0], seller);
        _skip(5 days);
        baton.openCase(t);
        baton.confirmReturn(t, last);
        assertEq(uint8(_state(t)), uint8(Baton.State.Closed));
        assertEq(_bondOf(carriers[1].addr), BOND);
        assertEq(_lockedOf(carriers[1].addr), 0);
    }

    function test_money_is_locked_only_while_the_parcel_is_on_the_road() public {
        Terms memory t = _terms(2);
        _open(t);
        assertEq(_lockedOf(carriers[0].addr), PRICE, "covered on the way out");
        assertEq(_lockedOf(carriers[1].addr), PRICE);
        assertEq(_lockedOf(carriers[2].addr), 0, "not on this route");
        _hand(seller, carriers[0]);
        _hand(carriers[0], carriers[1]);
        baton.confirmDelivery(t, _hand(carriers[1], buyer));
        assertEq(_lockedOf(carriers[0].addr), 0, "free once the buyer has it");
        baton.collectReturn(t, _collect(carriers[1]));
        assertEq(_lockedOf(carriers[0].addr), PRICE, "covered on the way back");
        _handBack(carriers[1], carriers[0]);
        baton.confirmReturn(t, _handBack(carriers[0], seller));
        assertEq(_lockedOf(carriers[0].addr), 0);
        assertEq(_lockedOf(carriers[1].addr), 0);
    }

    function test_honest_return_refunds_the_buyer_at_the_door() public {
        Terms memory t = _returning();
        assertEq(_has(buyer), PRICE + FEE, "refunded at pickup");
        _handBack(carriers[1], carriers[0]);
        baton.confirmReturn(t, _handBack(carriers[0], seller));
        assertEq(uint8(_state(t)), uint8(Baton.State.Closed));
        assertEq(_bondOf(carriers[1].addr), BOND);
    }

    function test_warehouse_swaps_a_return_and_pays_the_seller() public {
        Terms memory t = _returning();
        Signed memory x = _handBack(carriers[1], carriers[0]);
        _skip(5 days);
        baton.openCase(t);
        baton.pass(t, _one(x));
        _skip(12 hours + 1);
        baton.expire(t);
        assertEq(_has(seller), PRICE);
        assertEq(_has(buyer), PRICE + FEE);
        assertEq(_bondOf(carriers[0].addr), BOND - PRICE);
        assertEq(_bondOf(carriers[1].addr), BOND);
    }

    function test_courier_who_signs_without_looking_pays_for_the_brick() public {
        // The buyer hands over a brick. The courier signs "matches" and seals it.
        Terms memory t = _returning();
        _handBack(carriers[1], carriers[0]);
        _skip(60);
        // The seller opens an intact seal and finds the brick. The warehouse signs that too.
        baton.reportWrongContents(
            t, _sign(_h(carriers[0].addr, seller.addr, GRAMS, 2), newSeal, carriers[0], seller)
        );
        assertEq(baton.getOrder(baton.orderId(t)).holder, carriers[1].addr);
        _skip(12 hours + 1);
        baton.expire(t);
        assertEq(_has(seller), PRICE);
        assertEq(_bondOf(carriers[1].addr), BOND - PRICE);
        assertEq(_bondOf(carriers[0].addr), BOND);
    }

    function test_seller_repays_the_funder_when_the_buyer_returns() public {
        Terms memory t = _delivered();
        uint256 before = _has(funder);
        _advance(t);
        baton.collectReturn(t, _collect(carriers[1]));
        assertEq(_has(funder), before, "funder repaid from the seller's bond");
        assertEq(_bondOf(seller.addr), BOND - PRICE * 98 / 100);
        assertEq(_has(buyer), PRICE + FEE);
    }

    function test_panel_backs_a_buyer_who_unboxed_a_brick() public {
        Terms memory t = _delivered();
        _claim(t);
        _vote(t, 0, seller.addr);
        _vote(t, 2, seller.addr);
        assertEq(_has(buyer), PRICE + FEE, "price and fee back");
        assertEq(_bondOf(seller.addr), BOND - FEE);
        assertEq(_has(judges[0]) + _has(judges[2]), FEE);
        assertEq(_has(judges[1]), 0);
    }

    function test_panel_rejects_a_false_claim_and_the_seller_is_paid() public {
        Terms memory t = _delivered();
        _claim(t);
        _vote(t, 0, buyer.addr);
        _vote(t, 1, seller.addr);
        _vote(t, 2, buyer.addr);
        assertEq(_has(buyer), 0, "fee spent");
        _skip(7 days + 1);
        baton.finalize(t);
        assertEq(_has(seller), PRICE);
    }

    function test_silent_panel_returns_the_fee_and_changes_nothing() public {
        Terms memory t = _delivered();
        _claim(t);
        _vote(t, 0, seller.addr);
        _skip(2 days + 1);
        baton.expire(t);
        assertEq(_has(buyer), FEE);
        assertEq(uint8(_state(t)), uint8(Baton.State.Delivered));
        vm.expectRevert(Baton.NotAllowed.selector);
        this.claimIt(t);
    }

    function test_courier_is_cleared_when_the_seller_refuses_a_good_return() public {
        Terms memory t = _returning();
        _skip(5 days + 1);
        baton.openCase(t);
        _escalate(t, carriers[1]);
        assertEq(_bondOf(carriers[1].addr), BOND - FEE);
        _vote(t, 0, seller.addr);
        _vote(t, 1, seller.addr);
        assertEq(_has(carriers[1]), FEE, "fee repaid by the seller");
        assertEq(_bondOf(seller.addr), BOND - FEE);
        assertEq(_has(seller), 0);
    }

    function test_buyer_is_refunded_when_the_seller_refuses_a_return_to_sender() public {
        Terms memory t = _terms(1);
        _open(t);
        Signed memory x = _hand(seller, carriers[0]);
        _skip(5 days);
        baton.openCase(t);
        baton.pass(t, _one(x));
        _escalate(t, carriers[0]);
        _vote(t, 0, seller.addr);
        _vote(t, 1, seller.addr);
        assertEq(_has(buyer), PRICE + FEE, "a quarrel between others never costs the buyer");
        assertEq(_bondOf(carriers[0].addr), BOND - FEE);
    }

    function test_panel_can_find_that_the_buyer_kept_the_parcel() public {
        Terms memory t = _terms(1);
        _open(t);
        Signed memory x = _hand(seller, carriers[0]);
        _skip(5 days);
        baton.openCase(t);
        baton.pass(t, _one(x));
        _escalate(t, carriers[0]);
        _vote(t, 0, buyer.addr);
        _vote(t, 1, buyer.addr);
        baton.finalize(t);
        assertEq(_has(seller), PRICE);
    }

    function test_scanner_signs_for_its_operator_until_revoked() public {
        Terms memory t = _terms(1);
        _open(t);
        (address scanner, uint256 key) = makeAddrAndKey("scanner");
        bytes32 d = _digest(keccak256(abi.encode(Hashes.DEVICE, carriers[0].addr, scanner)));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, d);
        baton.addDevice(carriers[0].addr, scanner, _sig(carriers[0], d), abi.encodePacked(r, s, v));

        _skip(60);
        Signed memory good = _byScanner(key);
        vm.stopPrank();
        vm.prank(carriers[0].addr);
        baton.revokeDevice(scanner, "");
        _skip(60);
        Signed memory late = _byScanner(key);

        _skip(5 days);
        baton.openCase(t);
        vm.expectRevert(abi.encodeWithSelector(Baton.BadSignature.selector, "receiver"));
        baton.pass(t, _one(late));
        // Revoking a scanner does not undo what it signed while it was trusted.
        baton.pass(t, _one(good));
        assertEq(baton.getOrder(baton.orderId(t)).holder, carriers[0].addr);
    }

    function _byScanner(uint256 key) internal returns (Signed memory x) {
        Handover memory h = _h(seller.addr, carriers[0].addr, GRAMS, 0);
        bytes32 d = baton.handoverDigest(h);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, d);
        x = Signed(h, _sig(seal, baton.tapDigest(h)), _sig(seller, d), abi.encodePacked(r, s, v));
    }
}
