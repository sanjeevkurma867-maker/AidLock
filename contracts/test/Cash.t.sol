// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Base} from "./Base.t.sol";
import {Baton} from "../src/Baton.sol";
import {Terms, Handover, Receipt as Signed} from "../src/Types.sol";

/// Cash on delivery. The buyer has no tokens and never needs any. The courier takes banknotes at
/// the door, and the same amount leaves the courier's bond in the same transaction.
contract CashTest is Base {
    function setUp() public override {
        super.setUp();
        vm.stopPrank();
        // These buyers own nothing at all on the chain.
        uint256 had = _has(buyer);
        vm.prank(buyer.addr);
        assertTrue(token.transfer(address(0xdead), had));
        vm.startPrank(makeAddr("stranger"));
    }

    function _cashTerms(uint256 hops) internal view returns (Terms memory t) {
        t = _terms(hops);
        t.cash = true;
    }

    function _order(Terms memory t) internal returns (bytes32 id) {
        id = current = baton.orderId(t);
        baton.open(t, _sig(seller, id), _consents(t, id), 0, _sig(buyer, id));
    }

    function _door(uint256 from, uint96 cash, uint8 contents) internal returns (Signed memory) {
        _skip(60);
        Handover memory h = _h(carriers[from].addr, buyer.addr, GRAMS, contents);
        h.cash = cash;
        return _sign(h, seal, carriers[from], buyer);
    }

    function _paidAtDoor() internal returns (Terms memory t) {
        t = _cashTerms(2);
        _order(t);
        _hand(seller, carriers[0]);
        _hand(carriers[0], carriers[1]);
        baton.confirmDelivery(t, _door(1, PRICE, 0));
    }

    function _bringBack(uint96 cash) internal returns (Signed memory) {
        _skip(60);
        Handover memory h = _h(buyer.addr, carriers[1].addr, GRAMS, 1);
        (h.newSeal, h.cash) = (newSeal.addr, cash);
        return _sign(h, newSeal, buyer, carriers[1]);
    }

    function test_the_courier_keeps_the_notes_and_the_bond_pays() public {
        Terms memory t = _cashTerms(2);
        _order(t);
        assertEq(token.balanceOf(address(baton)), 5 * BOND, "nothing has been paid yet");
        assertEq(_lockedOf(carriers[1].addr), PRICE);

        baton.confirmDelivery(t, _door(1, PRICE, 0));
        assertEq(_bondOf(carriers[1].addr), BOND - PRICE, "the notes are in the courier's pocket");
        assertEq(_bondOf(carriers[0].addr), BOND, "the warehouse took no cash");
        assertEq(_lockedOf(carriers[0].addr) + _lockedOf(carriers[1].addr), 0);
        assertEq(uint8(_state(t)), uint8(Baton.State.Delivered));

        _skip(7 days + 1);
        baton.finalize(t);
        assertEq(_has(seller), PRICE);
        assertEq(token.balanceOf(address(baton)), 5 * BOND - PRICE);
    }

    /// Today a seller waits about a week for a courier to hand over the cash it collected.
    function test_the_seller_is_paid_in_the_same_transaction() public {
        Terms memory t = _cashTerms(1);
        _order(t);
        Signed memory x = _door(0, PRICE, 1);
        bytes memory sig = _pay(funder, baton.advanceAmount(t), baton.advanceNonce(current));
        bytes[] memory both = new bytes[](2);
        both[0] = abi.encodeCall(baton.confirmDelivery, (t, x));
        both[1] = abi.encodeCall(baton.advance, (t, funder.addr, type(uint256).max, sig));
        baton.multicall(both);
        assertEq(_has(seller), PRICE * 98 / 100);
    }

    function test_the_receipt_must_name_the_exact_amount() public {
        Terms memory t = _cashTerms(1);
        _order(t);
        bytes memory why = _bad("cash does not match");
        _rejectsDelivery(t, _door(0, 0, 0), why);
        _rejectsDelivery(t, _door(0, PRICE - 1, 0), why);
        _rejectsDelivery(t, _door(0, PRICE + 1, 0), why);
        baton.confirmDelivery(t, _door(0, PRICE, 0));
    }

    /// No receipt between two other people, and none for a prepaid order, may mention cash.
    function test_cash_is_only_for_the_door() public {
        Terms memory t = _cashTerms(2);
        _order(t);
        _skip(60);
        Handover memory h = _h(seller.addr, carriers[0].addr, GRAMS, 0);
        h.cash = PRICE;
        Signed memory x = _sign(h, seal, seller, carriers[0]);
        _skip(5 days);
        baton.openCase(t);
        _rejects(t, x, _bad("cash does not match"));

        token.mint(buyer.addr, PRICE);
        Terms memory paid = _terms(1);
        _open(paid);
        _rejectsDelivery(paid, _door(0, PRICE, 0), _bad("cash does not match"));
    }

    function test_the_seller_cannot_deliver_a_cash_order_alone() public {
        Terms memory t = _cashTerms(1);
        _order(t);
        _skip(60);
        Handover memory h = _h(seller.addr, buyer.addr, GRAMS, 0);
        h.cash = PRICE;
        _rejectsDelivery(t, _sign(h, seal, seller, buyer), abi.encodeWithSelector(Baton.NotOnRoute.selector, seller.addr));
    }

    function test_the_buyer_has_to_order_it() public {
        Terms memory t = _cashTerms(1);
        bytes32 id = baton.orderId(t);
        bytes memory good = _sig(seller, id);
        bytes[] memory sigs = _consents(t, id);
        bytes memory forged = _sig(carriers[1], id);
        vm.expectRevert(_badSig("buyer"));
        baton.open(t, good, sigs, type(uint256).max, forged);
    }

    // ── It never arrives ──

    function test_a_lost_cash_parcel_is_paid_to_the_seller_only() public {
        Terms memory t = _cashTerms(2);
        _order(t);
        Signed memory x = _hand(seller, carriers[0]);
        _skip(5 days);
        baton.openCase(t);
        baton.pass(t, _one(x));
        _skip(12 hours + 1);
        baton.expire(t);
        assertEq(_bondOf(carriers[0].addr), BOND - PRICE);
        assertEq(_has(seller), PRICE);
        assertEq(_has(buyer), 0, "the buyer paid nothing and is owed nothing");
        assertEq(uint8(_state(t)), uint8(Baton.State.Closed));
    }

    function test_the_seller_never_sent_it() public {
        Terms memory t = _cashTerms(1);
        _order(t);
        _skip(5 days + 1);
        baton.openCase(t);
        _skip(12 hours + 1);
        baton.expire(t);
        assertEq(_faultsOf(seller.addr), 1);
        assertEq(_has(seller) + _has(buyer), 0);
        assertEq(token.balanceOf(address(baton)), 5 * BOND);
    }

    function test_nobody_home_costs_nothing() public {
        Terms memory t = _cashTerms(1);
        _order(t);
        baton.cancel(t, _sig(seller, _digest(keccak256(abi.encode(keccak256("Cancel(bytes32 order)"), current)))));
        assertEq(_has(buyer), 0);
        assertEq(_lockedOf(carriers[0].addr), 0);
        assertEq(_carriedBy(carriers[0].addr), 0, "it did not arrive");
        assertEq(token.balanceOf(address(baton)), 5 * BOND);
    }

    /// The panel must not blame somebody whose money is not there to take.
    function test_the_panel_cannot_name_a_buyer_who_has_not_paid() public {
        Terms memory t = _cashTerms(1);
        _order(t);
        Signed memory x = _hand(seller, carriers[0]);
        _skip(5 days);
        baton.openCase(t);
        baton.pass(t, _one(x));
        _escalate(t, carriers[0]);
        vm.expectRevert(Baton.NotAllowed.selector);
        this.voteFor(t, 0, buyer.addr);
        _vote(t, 0, carriers[0].addr);
        _vote(t, 1, carriers[0].addr);
        assertEq(_has(seller), PRICE, "a courier who gives a box away without the cash pays for it");
    }

    /// The buyer opens the box before paying, which is what careful buyers already do.
    function test_a_wrong_item_at_the_door_costs_the_buyer_nothing() public {
        Terms memory t = _cashTerms(1);
        _order(t);
        Signed memory paid = _door(0, PRICE, 2);
        vm.expectRevert(_bad("cash does not match"));
        baton.reportWrongContents(t, paid);
        baton.reportWrongContents(t, _door(0, 0, 2));
        _skip(12 hours + 1);
        baton.expire(t);
        assertEq(_faultsOf(seller.addr), 1);
        assertEq(_bondOf(carriers[0].addr), BOND);
        assertEq(_has(buyer), 0);
    }

    // ── It comes back ──

    function test_the_courier_refunds_in_cash_and_is_repaid() public {
        Terms memory t = _paidAtDoor();
        baton.collectReturn(t, _bringBack(PRICE));
        assertEq(_bondOf(carriers[1].addr), BOND, "the bond is whole again");
        assertEq(_lockedOf(carriers[1].addr), PRICE, "and covers the way back");
        assertEq(_has(buyer), 0, "the buyer has the notes, not tokens");
        baton.confirmReturn(t, _handBack(carriers[1], seller));
        assertEq(token.balanceOf(address(baton)), 5 * BOND);
        assertEq(_carriedBy(carriers[1].addr), 2, "there and back");
    }

    function test_the_buyer_can_choose_tokens_instead() public {
        Terms memory t = _paidAtDoor();
        baton.collectReturn(t, _bringBack(0));
        assertEq(_has(buyer), PRICE);
        assertEq(_bondOf(carriers[1].addr), BOND - PRICE);
    }

    function test_a_refund_in_cash_is_all_or_nothing() public {
        Terms memory t = _paidAtDoor();
        Signed memory x = _bringBack(PRICE - 1);
        vm.expectRevert(_bad("cash does not match"));
        baton.collectReturn(t, x);
    }

    /// A courier whose whole bond is out as cash can still take the return, because the cash it
    /// gives back is what fills the bond again.
    function test_the_cash_given_back_covers_the_way_home() public {
        Terms memory t = _cashTerms(1);
        vm.stopPrank();
        vm.startPrank(carriers[0].addr);
        baton.withdrawBond(BOND - PRICE);
        vm.stopPrank();
        _order(t);
        baton.confirmDelivery(t, _door(0, PRICE, 0));
        assertEq(_bondOf(carriers[0].addr), 0);
        _skip(60);
        Handover memory h = _h(buyer.addr, carriers[0].addr, GRAMS, 1);
        (h.newSeal, h.cash) = (newSeal.addr, PRICE);
        baton.collectReturn(t, _sign(h, newSeal, buyer, carriers[0]));
        assertEq(_bondOf(carriers[0].addr), PRICE);
        assertEq(_lockedOf(carriers[0].addr), PRICE);
    }

    /// The courier lost the return, so the seller gets its price even though the buyer has cash.
    function test_a_return_lost_after_a_cash_refund() public {
        Terms memory t = _paidAtDoor();
        baton.collectReturn(t, _bringBack(PRICE));
        _skip(5 days + 1);
        baton.openCase(t);
        _skip(12 hours + 1);
        baton.expire(t);
        assertEq(_bondOf(carriers[1].addr), BOND - PRICE);
        assertEq(_has(seller), PRICE);
        assertEq(token.balanceOf(address(baton)), 5 * BOND - PRICE);
    }

    function test_the_funder_is_repaid_when_the_cash_goes_back() public {
        Terms memory t = _paidAtDoor();
        uint256 had = _has(funder);
        _advance(t);
        baton.collectReturn(t, _bringBack(PRICE));
        assertEq(_has(funder), had);
        assertEq(baton.funded(seller.addr), 0);
        assertEq(_has(seller) + _bondOf(seller.addr), BOND);
    }

    function test_the_public_record_counts_what_arrived() public {
        _paidAtDoor();
        assertEq(_carriedBy(carriers[0].addr), 1);
        assertEq(_carriedBy(carriers[1].addr), 1);
        assertEq(_carriedBy(carriers[2].addr), 0);
    }
}
