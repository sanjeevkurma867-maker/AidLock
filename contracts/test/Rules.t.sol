// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Vm} from "forge-std/Vm.sol";
import {Base} from "./Base.t.sol";
import {Baton} from "../src/Baton.sol";
import {Terms, Handover, Receipt as Signed, Hashes} from "../src/Types.sol";

/// A wallet contract, as companies use them. A real one asks several people.
contract CompanyWallet {
    address immutable signer;

    constructor(address signer_) { signer = signer_; }

    function isValidSignature(bytes32 hash, bytes calldata sig) external view returns (bytes4) {
        return ECDSA.recover(hash, sig) == signer ? this.isValidSignature.selector : bytes4(0);
    }

    function run(address to, bytes calldata data) external {
        (bool ok,) = to.call(data);
        require(ok);
    }
}

/// Every way the contract says no, with the exact reason and the exact second, and what must be
/// left behind when it says yes. `npm run test:mutants` takes each of these conditions and steps
/// out of the contract, one at a time, and checks that a test fails.
contract RulesTest is Base {
    bytes wrongState = abi.encodePacked(Baton.WrongState.selector);
    bytes tooEarly = abi.encodePacked(Baton.TooEarly.selector);
    bytes tooLate = abi.encodePacked(Baton.TooLate.selector);
    bytes notAllowed = abi.encodePacked(Baton.NotAllowed.selector);
    uint256 constant NEVER = type(uint256).max;

    function setUp() public override {
        super.setUp();
        token.mint(buyer.addr, 20 * PRICE);
    }

    function _notOnRoute(Vm.Wallet memory w) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(Baton.NotOnRoute.selector, w.addr);
    }

    function _bondTooLow(address who) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(Baton.BondTooLow.selector, who);
    }

    /// A receipt for this order that says the seal was whole and the item was wrong.
    function _wrong(Vm.Wallet memory a, Vm.Wallet memory b, Vm.Wallet memory tag) internal returns (Signed memory) {
        _skip(60);
        return _sign(_h(a.addr, b.addr, GRAMS, 2), tag, a, b);
    }

    // ── Buying ──

    function test_opening_an_order() public {
        Terms memory t = _terms(2);
        bytes32 id = baton.orderId(t);
        bytes memory p = _pay(buyer, t.price, id);
        bytes memory good = _sig(seller, id);
        bytes memory forged = _sig(buyer, id);
        bytes[] memory sigs = _consents(t, id);

        vm.expectRevert(_badSig("seller"));
        baton.open(t, forged, sigs, NEVER, p);
        bytes[] memory three = new bytes[](3);
        (three[0], three[1], three[2]) = (sigs[0], sigs[1], sigs[1]);
        vm.expectRevert(_badSig("carrier"));
        baton.open(t, good, three, NEVER, p);

        baton.open(t, good, sigs, NEVER, p);
        vm.expectRevert(wrongState);
        baton.open(t, good, sigs, NEVER, p);
    }

    function _refuses(Terms memory t, string memory why) internal {
        vm.expectRevert(abi.encodeWithSelector(Baton.BadTerms.selector, why));
        this.openIt(t);
    }

    function test_terms_need_a_price_a_buyer_and_a_seal() public {
        Terms memory t = _terms(2);
        t.price = 0;
        _refuses(t, "empty field");
        t = _terms(2);
        t.buyer = address(0);
        _refuses(t, "empty field");
        t = _terms(2);
        t.seal = address(0);
        _refuses(t, "empty field");
        t = _terms(2);
        t.buyer = seller.addr;
        _refuses(t, "buyer is seller");
        t = _terms(2);
        t.feeBps = 2_001;
        _refuses(t, "fee above 20%");
    }

    function test_terms_have_time_limits() public {
        Terms memory t = _terms(2);
        t.deliverBy = uint40(clock);
        _refuses(t, "delivery date");
        t.deliverBy = uint40(clock + 90 days + 1);
        _refuses(t, "delivery date");
        uint32[2] memory bad = [uint32(9), 90 days + 1];
        for (uint256 i; i < 8; ++i) {
            t = _terms(2);
            uint32 w = bad[i % 2];
            if (i / 2 == 0) t.returnWindow = w;
            else if (i / 2 == 1) t.returnTransit = w;
            else if (i / 2 == 2) t.response = w;
            else t.panelTime = w;
            _refuses(t, "window length");
        }

        // The limits themselves are fine.
        t = _terms(2);
        (t.returnWindow, t.returnTransit, t.response, t.panelTime) = (10, 10, 10, 10);
        (t.deliverBy, t.feeBps) = (uint40(clock + 1), 2_000);
        _open(t);
        (t.returnWindow, t.returnTransit, t.response, t.panelTime) = (90 days, 90 days, 90 days, 90 days);
        t.deliverBy = uint40(clock + 90 days);
        _open(t);
    }

    function test_nobody_has_two_jobs_in_one_order() public {
        _refuses(_terms(0), "route length");
        Terms memory t = _terms(4);
        t.route = new address[](5);
        for (uint256 i; i < 5; ++i) t.route[i] = address(uint160(1000 + i));
        _refuses(t, "route length");

        address[3] memory taken = [seller.addr, buyer.addr, address(0)];
        for (uint256 i; i < 3; ++i) {
            t = _terms(2);
            t.route[1] = taken[i];
            _refuses(t, "carrier is a party");
            t = _terms(2);
            t.panel[i] = taken[i];
            _refuses(t, "reviewer is a party");
            t = _terms(2);
            t.panel[i] = t.panel[(i + 1) % 3];
            _refuses(t, "reviewer listed twice");
        }
        t = _terms(2);
        t.route[1] = t.route[0];
        _refuses(t, "carrier listed twice");
        t = _terms(2);
        t.panel[2] = t.route[1];
        _refuses(t, "reviewer is a party");
        _open(_terms(4));
    }

    /// The seller's word, or someone else's, that the current order is off.
    function _off(Vm.Wallet memory by) internal returns (bytes memory) {
        return _sig(by, _digest(keccak256(abi.encode(Hashes.CANCEL, current))));
    }

    function test_cancelling() public {
        Terms memory t = _stuckAtCourier();
        bytes memory good = _off(seller);
        bytes memory forged = _off(buyer);
        vm.expectRevert(_badSig("seller"));
        baton.cancel(t, forged);
        _escalate(t, carriers[1]);
        vm.expectRevert(wrongState);
        baton.cancel(t, good); // the panel is looking

        t = _delivered();
        good = _off(seller);
        vm.expectRevert(wrongState);
        baton.cancel(t, good); // the buyer has it
    }

    /// Nobody signs for a seller that does not exist.
    function test_an_empty_name_cannot_sign() public {
        Terms memory t = _terms(1);
        t.seller = address(0);
        bytes32 id = baton.orderId(t);
        bytes memory p = _pay(buyer, t.price, id);
        bytes[] memory sigs = _consents(t, id);
        vm.expectRevert(_badSig("seller"));
        baton.open(t, "", sigs, NEVER, p);
    }

    // ── Delivery and payment ──

    function test_signing_for_a_delivery() public {
        Terms memory t = _stuckAtCourier();
        _rejectsDelivery(t, _hand(carriers[1], carriers[0]), _bad("not signed by the buyer"));
        _rejectsDelivery(t, _hand(carriers[2], buyer), _notOnRoute(carriers[2]));

        Handover memory h = _h(carriers[1].addr, buyer.addr, GRAMS, 2);
        _rejectsDelivery(t, _sign(h, seal, carriers[1], buyer), _bad("contents reported wrong"));
        h.contents = 3;
        _rejectsDelivery(t, _sign(h, seal, carriers[1], buyer), _bad("unknown contents value"));
        (h.contents, h.weight) = (0, GRAMS - 6);
        _rejectsDelivery(t, _sign(h, seal, carriers[1], buyer), _bad("weight does not match"));
        (h.weight, h.newSeal) = (GRAMS, newSeal.addr);
        _rejectsDelivery(t, _sign(h, seal, carriers[1], buyer), _bad("wrong parcel"));
        (h.newSeal, h.at) = (address(0), baton.getOrder(current).lastAt);
        _rejectsDelivery(t, _sign(h, seal, carriers[1], buyer), _bad("older than the last receipt"));

        Signed memory good = _hand(carriers[1], buyer);
        _escalate(t, carriers[1]);
        _rejectsDelivery(t, good, wrongState); // the panel is looking
        t = _delivered();
        _rejectsDelivery(t, _hand(carriers[1], buyer), wrongState); // signed already
    }

    function test_paying_the_seller_early() public {
        Terms memory t = _terms(1);
        _open(t);
        vm.expectRevert(wrongState);
        this.advanceIt(t); // nothing has arrived
        baton.confirmDelivery(t, _hand(seller, buyer));
        _claim(t);
        vm.expectRevert(wrongState);
        this.advanceIt(t); // the panel is looking

        t = _delivered();
        _skip(t.returnWindow);
        _advance(t); // the last second counts
        vm.expectRevert(wrongState);
        this.advanceIt(t); // one funder only
        t = _delivered();
        _skip(t.returnWindow + 1);
        vm.expectRevert(tooLate);
        this.advanceIt(t);
    }

    function test_finishing_an_order() public {
        Terms memory t = _terms(1);
        _open(t);
        vm.expectRevert(wrongState);
        baton.finalize(t); // nothing has arrived
        t = _delivered();
        _skip(t.returnWindow);
        vm.expectRevert(tooEarly);
        baton.finalize(t); // the last second still belongs to the buyer
        _claim(t);
        _skip(1);
        vm.expectRevert(wrongState);
        baton.finalize(t); // the panel is looking
    }

    // ── Returns ──

    function _rejectsPickup(Terms memory t, Signed memory x, bytes memory why) internal {
        vm.expectRevert(why);
        baton.collectReturn(t, x);
    }

    function _rejectsReturn(Terms memory t, Signed memory x, bytes memory why) internal {
        vm.expectRevert(why);
        baton.confirmReturn(t, x);
    }

    function test_collecting_a_return() public {
        Terms memory t = _terms(1);
        _open(t);
        _rejectsPickup(t, _collect(carriers[0]), wrongState); // the buyer never had it
        t = _returning();
        _rejectsPickup(t, _collect(carriers[1]), wrongState); // collected already, and refunded

        t = _delivered();
        Handover memory h = _h(buyer.addr, carriers[1].addr, GRAMS, 1);
        h.newSeal = newSeal.addr;
        _rejectsPickup(t, _sign(h, newSeal, buyer, carriers[1]), _bad("older than the last receipt"));
        _skip(60);
        (h.at, h.order) = (uint40(clock), keccak256("another order"));
        _rejectsPickup(t, _sign(h, newSeal, buyer, carriers[1]), _bad("wrong parcel"));
        // Two carriers cannot get the buyer refunded without the buyer's own signature.
        (h.order, h.from) = (current, carriers[0].addr);
        _rejectsPickup(t, _sign(h, newSeal, carriers[0], carriers[1]), _bad("wrong parcel"));
        (h.from, h.newSeal) = (buyer.addr, address(0));
        _rejectsPickup(t, _sign(h, newSeal, buyer, carriers[1]), _bad("needs a new seal"));
        _rejectsPickup(t, _collect(carriers[2]), _notOnRoute(carriers[2]));

        Signed memory good = _collect(carriers[1]);
        _claim(t);
        _rejectsPickup(t, good, wrongState); // the panel is looking
        t = _delivered();
        _skip(t.returnWindow - 60);
        good = _collect(carriers[1]);
        uint256 lastSecond = vm.snapshotState();
        baton.collectReturn(t, good);
        vm.revertToState(lastSecond);
        _skip(1);
        _rejectsPickup(t, good, tooLate);
    }

    function test_every_signature_on_a_pickup_is_needed() public {
        Terms memory t = _delivered();
        _skip(60);
        Handover memory h = _h(buyer.addr, carriers[1].addr, GRAMS, 1);
        h.newSeal = newSeal.addr;
        _rejectsPickup(t, _sign(h, seal, buyer, carriers[1]), _badSig("seal"));
        _rejectsPickup(t, _sign(h, newSeal, carriers[1], carriers[1]), _badSig("giver"));
        _rejectsPickup(t, _sign(h, newSeal, buyer, buyer), _badSig("receiver"));
    }

    function test_signing_for_a_return() public {
        Terms memory t = _delivered();
        _rejectsReturn(t, _handBack(carriers[1], seller), wrongState); // nobody collected it
        baton.collectReturn(t, _collect(carriers[1]));
        _rejectsReturn(t, _handBack(carriers[1], carriers[0]), _bad("not signed by the seller"));
        _rejectsReturn(t, _handBack(carriers[2], seller), _notOnRoute(carriers[2]));
        Signed memory good = _handBack(carriers[1], seller);
        _skip(t.returnTransit);
        baton.openCase(t);
        _escalate(t, carriers[1]);
        _rejectsReturn(t, good, wrongState); // the panel is looking
    }

    // ── A case ──

    function test_opening_a_case() public {
        Terms memory t = _terms(2);
        _open(t);
        _skip(5 days);
        vm.expectRevert(tooEarly);
        baton.openCase(t); // the last second to deliver
        _skip(1);
        baton.openCase(t);
        vm.expectRevert(wrongState);
        baton.openCase(t); // open already

        t = _delivered();
        vm.expectRevert(wrongState);
        baton.openCase(t); // nothing is on the road
        baton.collectReturn(t, _collect(carriers[1]));
        _skip(t.returnTransit);
        vm.expectRevert(tooEarly);
        baton.openCase(t); // the last second to bring it back
        _skip(1);
        baton.openCase(t);
    }

    function test_answering_a_case() public {
        Terms memory t = _terms(2);
        _open(t);
        Signed memory first = _hand(seller, carriers[0]);
        Signed memory second = _hand(carriers[0], carriers[1]);
        _rejects(t, first, wrongState); // nobody asked
        _skip(5 days);
        baton.openCase(t);
        _rejects(t, second, _bad("not from the holder"));
        _skip(t.response);
        baton.pass(t, _one(first)); // the last second counts
        _skip(t.response + 1);
        _rejects(t, second, tooLate);

        t = _stuckAtCourier();
        Signed memory third = _hand(carriers[1], carriers[0]);
        _escalate(t, carriers[1]);
        _rejects(t, third, wrongState); // the panel is looking
    }

    function _rejectsReport(Terms memory t, Signed memory x, bytes memory why) internal {
        vm.expectRevert(why);
        baton.reportWrongContents(t, x);
    }

    function test_reporting_a_wrong_item() public {
        Terms memory t = _terms(2);
        _open(t);
        _rejectsReport(t, _hand(seller, buyer), _bad("contents not reported wrong"));
        _rejectsReport(t, _wrong(carriers[2], buyer, seal), _notOnRoute(carriers[2]));
        Handover memory h = _h(carriers[1].addr, buyer.addr, GRAMS, 2);
        h.order = keccak256("another order");
        _rejectsReport(t, _sign(h, seal, carriers[1], buyer), _bad("wrong parcel"));
        (h.order, h.at) = (current, 0);
        _rejectsReport(t, _sign(h, seal, carriers[1], buyer), _bad("older than the last receipt"));
        baton.reportWrongContents(t, _wrong(carriers[1], buyer, seal));
        _rejectsReport(t, _wrong(carriers[1], buyer, seal), wrongState); // once is enough

        t = _delivered();
        _rejectsReport(t, _wrong(carriers[1], buyer, seal), wrongState); // signed for already
        t = _stuckAtCourier();
        Signed memory good = _wrong(carriers[1], buyer, seal);
        _escalate(t, carriers[1]);
        _rejectsReport(t, good, wrongState); // the panel is looking
    }

    function test_every_signature_on_a_report_is_needed() public {
        Terms memory t = _terms(1);
        _open(t);
        _skip(60);
        Handover memory h = _h(carriers[0].addr, buyer.addr, GRAMS, 2);
        _rejectsReport(t, _sign(h, newSeal, carriers[0], buyer), _badSig("seal"));
        _rejectsReport(t, _sign(h, seal, buyer, buyer), _badSig("giver"));
        _rejectsReport(t, _sign(h, seal, carriers[0], carriers[0]), _badSig("receiver"));
    }

    /// The seller packed a brick. The receipt from the first handover is older, so it is no answer.
    function test_old_receipts_do_not_answer_a_newer_fact() public {
        Terms memory t = _terms(1);
        _open(t);
        Signed memory old = _hand(seller, carriers[0]);
        baton.reportWrongContents(t, _wrong(carriers[0], buyer, seal));
        _rejects(t, old, _bad("older than the last receipt"));

        // The same on the way back, for a receipt from before the pickup.
        t = _delivered();
        old = _handBack(carriers[1], carriers[0]);
        baton.collectReturn(t, _collect(carriers[1]));
        _skip(t.returnTransit + 1);
        baton.openCase(t);
        _rejects(t, old, _bad("older than the last receipt"));
    }

    /// The warehouse needed eleven of its twelve hours on the way out. That was another case.
    function test_a_second_case_starts_with_full_clocks() public {
        Terms memory t = _terms(2);
        _open(t);
        Signed memory first = _hand(seller, carriers[0]);
        Signed memory second = _hand(carriers[0], carriers[1]);
        _skip(5 days);
        baton.openCase(t);
        baton.pass(t, _one(first));
        _skip(11 hours);
        baton.pass(t, _one(second));
        baton.confirmDelivery(t, _hand(carriers[1], buyer));
        baton.collectReturn(t, _collect(carriers[1]));
        Signed memory back = _handBack(carriers[1], carriers[0]);
        _skip(t.returnTransit);
        baton.openCase(t);
        baton.pass(t, _one(back));
        assertEq(baton.getOrder(current).respondBy, clock + t.response);
    }

    function test_running_out_of_time() public {
        Terms memory t = _terms(1);
        _open(t);
        vm.expectRevert(wrongState);
        baton.expire(t); // nobody was asked
        t = _stuckAtCourier();
        _skip(t.response);
        vm.expectRevert(tooEarly);
        baton.expire(t); // the last second to answer
        _escalate(t, carriers[1]);
        _skip(t.panelTime);
        vm.expectRevert(tooEarly);
        baton.expire(t); // the last second to vote
        _skip(1);
        baton.expire(t);
    }

    // ── The panel ──

    function test_a_buyer_asking_the_panel() public {
        Terms memory t = _terms(1);
        _open(t);
        vm.expectRevert(wrongState);
        this.claimIt(t); // nothing was signed for
        t = _returning();
        vm.expectRevert(wrongState);
        this.claimIt(t); // sent back, and refunded
        t = _delivered();
        _skip(t.returnWindow);
        _claim(t); // the last second counts
        vm.expectRevert(wrongState);
        this.claimIt(t); // the panel is looking already
        t = _delivered();
        _skip(t.returnWindow + 1);
        vm.expectRevert(tooLate);
        this.claimIt(t);
    }

    function test_a_carrier_asking_the_panel() public {
        Terms memory t = _terms(3);
        _open(t);
        vm.expectRevert(wrongState);
        this.escalateAs(t, carriers[1]); // nobody was asked
        t = _stuckAtCourier();
        _escalate(t, carriers[1]);
        vm.expectRevert(wrongState);
        this.escalateAs(t, carriers[1]); // the panel is looking already
        t = _stuckAtCourier();
        _skip(t.response + 1);
        vm.expectRevert(tooLate);
        this.escalateAs(t, carriers[1]);

        // The fee has to be free money. The part that covers parcels cannot pay for it.
        t = _stuckAtCourier();
        uint256 free = _bondOf(carriers[1].addr) - _lockedOf(carriers[1].addr);
        _withdraw(carriers[1], free - FEE + 1);
        vm.expectRevert(_bondTooLow(carriers[1].addr));
        this.escalateAs(t, carriers[1]);
    }

    function test_voting() public {
        Terms memory t = _stuckAtCourier();
        vm.expectRevert(wrongState);
        this.voteFor(t, 0, seller.addr); // nobody asked
        _escalate(t, carriers[1]);
        _skip(t.panelTime);
        _vote(t, 0, buyer.addr); // the last second counts
        _skip(1);
        vm.expectRevert(tooLate);
        this.voteFor(t, 1, buyer.addr);

        // On a return a carrier has signed for the box, so nobody can say that the buyer has it.
        t = _returning();
        _skip(t.returnTransit + 1);
        baton.openCase(t);
        _escalate(t, carriers[1]);
        vm.expectRevert(notAllowed);
        this.voteFor(t, 0, buyer.addr);
    }

    function test_two_votes_can_name_the_courier() public {
        Terms memory t = _stuckAtCourier();
        _escalate(t, carriers[1]);
        _vote(t, 0, carriers[1].addr);
        assertEq(uint8(baton.getOrder(current).stage), uint8(Baton.Stage.Panel), "one is not enough");
        _vote(t, 1, seller.addr);
        assertEq(uint8(baton.getOrder(current).stage), uint8(Baton.Stage.Panel), "one against one");
        _vote(t, 2, carriers[1].addr);
        assertEq(_faultsOf(carriers[1].addr), 1);
        assertEq(_has(seller), PRICE);
        assertEq(_has(judges[0]) + _has(judges[2]), FEE, "the two who agreed share the fee");
        assertEq(_has(judges[1]), 0);
    }

    /// The courier asked and nobody answered. The fee goes back, and the courier still has no receipt.
    function test_silence_does_not_clear_whoever_asked() public {
        Terms memory t = _stuckAtCourier();
        _escalate(t, carriers[1]);
        _skip(t.panelTime + 1);
        baton.expire(t);
        assertEq(_faultsOf(carriers[1].addr), 1);
        assertEq(_bondOf(carriers[1].addr), BOND - FEE - PRICE);
        assertEq(_has(carriers[1]), FEE);
        assertEq(_has(seller), PRICE);
    }

    function test_a_second_panel_starts_with_no_votes() public {
        Terms memory t = _delivered();
        _claim(t);
        _vote(t, 0, seller.addr);
        _skip(t.panelTime + 1);
        baton.expire(t); // nobody else voted
        baton.collectReturn(t, _collect(carriers[1]));
        _skip(t.returnTransit + 1);
        baton.openCase(t);
        _escalate(t, carriers[1]);
        _vote(t, 1, seller.addr);
        assertEq(uint8(baton.getOrder(current).stage), uint8(Baton.Stage.Panel), "the old vote is gone");
        _vote(t, 0, seller.addr);
        assertEq(uint8(_state(t)), uint8(Baton.State.Closed));
    }

    // ── What is over is over ──

    /// Every action there is, on an order that has ended.
    function _nothingWorks(Terms memory t) internal {
        assertEq(uint8(_state(t)), uint8(Baton.State.Closed));
        bytes memory off = _off(seller);
        Signed memory x = _hand(carriers[1], buyer);
        Signed memory pickup = _collect(carriers[1]);
        Signed memory back = _handBack(carriers[1], seller);
        vm.expectRevert(wrongState);
        this.openIt(t);
        vm.expectRevert(wrongState);
        baton.cancel(t, off);
        _rejectsDelivery(t, x, wrongState);
        vm.expectRevert(wrongState);
        this.advanceIt(t);
        vm.expectRevert(wrongState);
        baton.finalize(t);
        _rejectsPickup(t, pickup, wrongState);
        _rejectsReturn(t, back, wrongState);
        vm.expectRevert(wrongState);
        baton.openCase(t);
        _rejects(t, x, wrongState);
        _rejectsReport(t, _wrong(carriers[1], buyer, seal), wrongState);
        vm.expectRevert(wrongState);
        this.claimIt(t);
        vm.expectRevert(wrongState);
        this.escalateAs(t, carriers[1]);
        vm.expectRevert(wrongState);
        this.voteFor(t, 0, seller.addr);
        vm.expectRevert(wrongState);
        baton.expire(t);
        for (uint256 i; i < 2; ++i) assertEq(_lockedOf(carriers[i].addr), 0, "no bond is held for it");
    }

    function test_a_closed_order_stays_closed() public {
        Terms memory t = _stuckAtCourier();
        baton.cancel(t, _off(seller));
        _nothingWorks(t);

        t = _stuckAtCourier();
        _skip(t.response + 1);
        baton.expire(t);
        _nothingWorks(t);

        t = _delivered();
        _skip(t.returnWindow + 1);
        baton.finalize(t);
        _nothingWorks(t);

        t = _returning();
        Signed memory back = _handBack(carriers[1], seller);
        _skip(t.returnTransit);
        baton.openCase(t);
        baton.confirmReturn(t, back);
        _nothingWorks(t);
    }

    // ── Bonds ──

    /// The seller was paid early and has no bond, so the funder takes a risk. When a carrier then
    /// loses the return, the carrier's money goes to the funder first.
    function test_a_lost_return_repays_the_funder_first() public {
        seller = vm.createWallet("newcomer");
        Terms memory t = _terms(1);
        _open(t);
        baton.confirmDelivery(t, _hand(seller, buyer));
        uint256 had = _has(funder);
        uint256 early = baton.advanceAmount(t);
        _advance(t);
        baton.collectReturn(t, _collect(carriers[0]));
        assertEq(_has(funder), had - early, "no bond to repay it from");
        assertEq(baton.getOrder(current).owed, early);
        _skip(t.returnTransit + 1);
        baton.openCase(t);
        _skip(t.response + 1);
        baton.expire(t);
        assertEq(_has(funder), had, "repaid first");
        assertEq(_has(seller), PRICE, "and the rest is the seller's");
        assertEq(baton.getOrder(current).owed, 0);
    }

    function test_taking_out_a_bond() public {
        Terms memory t = _delivered();
        _advance(t);
        _skip(t.returnWindow + 1);
        baton.finalize(t);
        vm.expectRevert(_bondTooLow(seller.addr));
        this.withdrawAs(seller, 0);
        // The funder has been paid, so nothing holds the seller's bond any more.
        _withdraw(seller, BOND);
        assertEq(_has(seller), BOND + baton.advanceAmount(t));
        assertEq(_bondOf(seller.addr), 0);
    }

    function test_only_the_owner_can_ask_for_a_bond() public {
        bytes32 d = _digest(keccak256(abi.encode(Hashes.WITHDRAW, carriers[0].addr, 5, 0)));
        bytes memory good = _sig(carriers[0], d);
        bytes memory forged = _sig(carriers[1], d);
        vm.expectRevert(_badSig("owner"));
        baton.withdrawBond(carriers[0].addr, 5, forged);
        vm.expectRevert(_badSig("owner"));
        baton.withdrawBond(carriers[0].addr, 6, good); // another amount
        baton.withdrawBond(carriers[0].addr, 5, good);
        vm.expectRevert(_badSig("owner"));
        baton.withdrawBond(carriers[0].addr, 5, good); // the same signature again
        assertEq(_has(carriers[0]), 5);
        // Somebody who can send transactions needs no signature for their own bond.
        vm.stopPrank();
        vm.prank(carriers[0].addr);
        baton.withdrawBond(carriers[0].addr, 1, "");
        assertEq(_has(carriers[0]), 6);
    }

    /// Some tokens refuse a payment of nothing. The contract never sends one.
    function test_empty_payments_are_not_sent() public {
        Terms memory t = _terms(1);
        _open(t);
        _skip(5 days + 1);
        baton.openCase(t);
        _skip(t.response + 1);
        vm.expectCall(address(token), abi.encodeCall(token.transfer, (seller.addr, 0)), 0);
        baton.expire(t); // the seller is responsible and gets nothing
    }

    // ── Signing with something other than a key, and orders that do not exist ──

    function test_scanners_belong_to_one_operator() public {
        Vm.Wallet memory scanner = vm.createWallet("scanner");
        address owner = carriers[0].addr;
        bytes32 d = _digest(keccak256(abi.encode(Hashes.DEVICE, owner, scanner.addr)));
        (bytes memory a, bytes memory b) = (_sig(carriers[0], d), _sig(scanner, d));
        vm.expectRevert(_badSig("operator"));
        baton.addDevice(owner, scanner.addr, b, b);
        vm.expectRevert(_badSig("device"));
        baton.addDevice(owner, scanner.addr, a, a);
        baton.addDevice(owner, scanner.addr, a, b);

        d = _digest(keccak256(abi.encode(Hashes.DEVICE, carriers[1].addr, scanner.addr)));
        (a, b) = (_sig(carriers[1], d), _sig(scanner, d));
        vm.expectRevert(notAllowed);
        baton.addDevice(carriers[1].addr, scanner.addr, a, b);
        a = _sig(carriers[0], _digest(keccak256(abi.encode(Hashes.DEVICE, owner, owner))));
        vm.expectRevert(notAllowed);
        baton.addDevice(owner, owner, a, a);

        vm.expectRevert(notAllowed);
        baton.revokeDevice(address(77), ""); // nobody's scanner
        d = _digest(keccak256(abi.encode(Hashes.REVOKE, scanner.addr)));
        (a, b) = (_sig(carriers[0], d), _sig(scanner, d));
        vm.expectRevert(_badSig("operator"));
        baton.revokeDevice(scanner.addr, b); // a stolen scanner cannot decide this
        baton.revokeDevice(scanner.addr, a);
        (, uint40 since) = baton.devices(scanner.addr);
        assertEq(since, clock);
        _skip(60);
        vm.expectRevert(notAllowed);
        baton.revokeDevice(scanner.addr, a); // the first moment stands
    }

    /// A large carrier may keep its money in a wallet contract that several people control.
    function test_a_company_wallet_can_carry_a_parcel() public {
        CompanyWallet company = new CompanyWallet(carriers[0].addr);
        token.mint(address(company), PRICE);
        company.run(address(token), abi.encodeCall(token.approve, (address(baton), PRICE)));
        company.run(address(baton), abi.encodeCall(baton.depositBond, (PRICE)));
        assertEq(token.balanceOf(address(company)), 0);
        Terms memory t = _terms(1);
        t.route[0] = address(company);
        bytes32 id = current = baton.orderId(t);
        bytes memory p = _pay(buyer, t.price, id);
        bytes[] memory sigs = new bytes[](1);
        bytes memory good = _sig(seller, id);
        sigs[0] = _sig(carriers[1], id);
        vm.expectRevert(_badSig("carrier"));
        baton.open(t, good, sigs, NEVER, p);
        sigs[0] = _sig(carriers[0], id);
        baton.open(t, good, sigs, NEVER, p);
        _skip(60);
        baton.confirmDelivery(t, _sign(_h(address(company), buyer.addr, GRAMS, 0), seal, carriers[0], buyer));
        company.run(address(baton), abi.encodeCall(baton.withdrawBond, (address(company), PRICE, "")));
        assertEq(token.balanceOf(address(company)), PRICE, "the bond comes back");
    }

    /// Whatever is written in the terms or on a receipt, a signature covers it.
    function test_every_field_is_signed() public view {
        Handover memory h = Handover("order", address(1), address(2), 3, 4, 1, address(5), 6, "photos");
        bytes32[10] memory d;
        for (uint256 i; i < 10; ++i) {
            Handover memory x =
                Handover(h.order, h.from, h.to, h.at, h.weight, h.contents, h.newSeal, h.cash, h.evidence);
            if (i == 1) x.order = "other";
            if (i == 2) x.from = address(9);
            if (i == 3) x.to = address(9);
            if (i == 4) x.at = 9;
            if (i == 5) x.weight = 9;
            if (i == 6) x.contents = 2;
            if (i == 7) x.newSeal = address(9);
            if (i == 8) x.evidence = "other";
            if (i == 9) x.cash = 9;
            d[i] = baton.handoverDigest(x);
            for (uint256 j; j < i; ++j) assertNotEq(d[i], d[j]);
            // The tag signs before the box is open, so it knows nothing about weight or contents.
            if (i > 0 && i < 5) assertNotEq(baton.tapDigest(x), baton.tapDigest(h));
        }

        bytes32[19] memory ids;
        for (uint256 i; i < 19; ++i) {
            Terms memory t = _terms(2);
            if (i == 1) t.seller = address(9);
            if (i == 2) t.buyer = address(9);
            if (i == 3) t.seal = address(9);
            if (i == 4) ++t.price;
            if (i == 5) ++t.feeBps;
            if (i == 6) ++t.weight;
            if (i == 7) ++t.tolerance;
            if (i == 8) ++t.deliverBy;
            if (i == 9) ++t.returnWindow;
            if (i == 10) ++t.returnTransit;
            if (i == 11) ++t.response;
            if (i == 12) ++t.panelTime;
            if (i == 13) ++t.panelFee;
            if (i == 14) t.item = "other";
            if (i == 15) t.route[1] = address(9);
            if (i == 16) t.panel[2] = address(9);
            if (i == 17) t.salt = "other";
            if (i == 18) t.cash = true;
            ids[i] = baton.orderId(t);
            for (uint256 j; j < i; ++j) assertNotEq(ids[i], ids[j]);
        }
    }

    function test_an_order_that_nobody_opened() public {
        Terms memory t = _terms(1);
        current = baton.orderId(t);
        _rejectsReport(t, _hand(seller, buyer), wrongState);
    }
}
