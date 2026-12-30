// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {Base} from "./Base.t.sol";
import {Baton} from "../src/Baton.sol";
import {Terms, Handover, Receipt as Signed} from "../src/Types.sol";

/// The central claim: whoever swaps or loses the parcel pays, and nobody else does.
/// Each run plays a random route with a random cheater. Everyone honest refuses to sign for
/// a parcel that is not right, which is the only thing the protocol asks of them.
contract BlameTest is Base {
    function _present(Terms memory t, Signed[] memory xs, uint256 n, uint256 seed) internal {
        // Receipts may arrive one at a time or together. The result must be the same.
        uint256 i;
        while (i < n) {
            uint256 take = 1 + uint256(keccak256(abi.encode(seed, i))) % (n - i);
            Signed[] memory part = new Signed[](take);
            for (uint256 j; j < take; ++j) part[j] = xs[i + j];
            baton.pass(t, part);
            i += take;
        }
    }

    function _onlyThisCarrierPaid(uint256 cheat) internal view {
        for (uint256 i; i < 4; ++i) {
            assertEq(_bondOf(carriers[i].addr), i == cheat ? BOND - PRICE : BOND, "wrong carrier paid");
            assertEq(_faultsOf(carriers[i].addr), i == cheat ? 1 : 0);
            assertEq(_lockedOf(carriers[i].addr), 0, "money still locked");
        }
    }

    /// Someone on the way to the buyer swaps or loses it. `who` 0 is the seller, then carriers.
    function testFuzz_on_the_way_out(uint256 seed, uint8 hops_, uint8 who_) public {
        uint256 hops = bound(hops_, 1, 4);
        uint256 who = bound(who_, 0, hops);
        Terms memory t = _terms(hops);
        _open(t);
        Signed[] memory xs = new Signed[](hops);
        for (uint256 i; i < who; ++i) xs[i] = _hand(i == 0 ? seller : carriers[i - 1], carriers[i]);
        _skip(5 days + 1);
        baton.openCase(t);
        _present(t, xs, who, seed);
        _skip(12 hours + 1);
        baton.expire(t);

        assertEq(_has(buyer), PRICE + FEE, "buyer made whole");
        if (who == 0) {
            _onlyThisCarrierPaid(99);
            assertEq(_has(seller), 0);
        } else {
            _onlyThisCarrierPaid(who - 1);
            assertEq(_has(seller), PRICE, "seller made whole");
        }
        assertEq(_bondOf(seller.addr), BOND);
    }

    /// Failed deliveries send a box back and forth, so some people have it more than once. Whoever
    /// lost it may then show any old receipt, as late as the contract allows, hoping that somebody
    /// else runs out of time. Everyone honest answers with the newest receipt they have.
    function testFuzz_old_receipts_never_move_the_blame(uint256 seed, uint8 route_, uint8 moves_) public {
        Terms memory t = _terms(bound(route_, 2, 4));
        Signed[] memory xs = new Signed[](bound(moves_, 1, 12));
        _open(t);
        uint256 at; // the seller is 0, then the carriers
        for (uint256 i; i < xs.length; ++i) {
            uint256 to = _dice(seed, i) % t.route.length;
            if (to >= at) ++to;
            xs[i] = _hand(_who(at), _who(to));
            at = to;
        }

        _skip(5 days);
        baton.openCase(t);
        uint256 began = clock;
        _argue(t, xs, _who(at).addr, seed);
        _skip(baton.getOrder(current).respondBy - clock + 1);
        baton.expire(t);

        assertLe(clock - began, uint256(t.response) + 1, "a thief can only use up their own time");
        assertEq(_has(buyer), PRICE + FEE, "buyer made whole");
        assertEq(_has(seller), at == 0 ? 0 : PRICE, "seller made whole");
        assertEq(_bondOf(seller.addr), BOND);
        _onlyThisCarrierPaid(at == 0 ? 99 : at - 1);
    }

    /// Everyone answers until nobody has anything newer to show.
    function _argue(Terms memory t, Signed[] memory xs, address thief, uint256 seed) internal {
        Baton.Order memory o = baton.getOrder(current);
        for (uint256 i = 100; ; i += 3) {
            // Sometimes the thief is quicker, and shows an old receipt before an honest holder can answer.
            bool byThief = o.holder == thief || _dice(seed, i) % 3 == 0;
            uint256 pick = xs.length;
            for (uint256 j; j < xs.length; ++j) {
                if (xs[j].h.from != o.holder || xs[j].h.at <= o.lastAt) continue;
                if (pick == xs.length || !byThief || _dice(seed, i + j) % 2 == 0) pick = j;
            }
            if (pick == xs.length) break;
            if (o.holder == thief) _skip(_dice(seed, i + 1) % (o.respondBy - clock + 1));
            baton.pass(t, _one(xs[pick]));
            o = baton.getOrder(current);
        }
        assertEq(o.holder, thief, "the baton ends with whoever lost it");
    }

    function _who(uint256 i) internal view returns (Vm.Wallet memory) {
        return i == 0 ? seller : carriers[i - 1];
    }

    function _dice(uint256 seed, uint256 i) internal pure returns (uint256) {
        return uint256(keccak256(abi.encode(seed, i)));
    }

    /// The buyer received a good parcel and says it never came.
    function testFuzz_buyer_lies_about_delivery(uint256 seed, uint8 hops_) public {
        uint256 hops = bound(hops_, 1, 4);
        Terms memory t = _terms(hops);
        _open(t);
        Signed[] memory xs = new Signed[](hops + 1);
        for (uint256 i; i <= hops; ++i) {
            xs[i] = _hand(i == 0 ? seller : carriers[i - 1], i == hops ? buyer : carriers[i]);
        }
        _skip(5 days);
        baton.openCase(t);
        // The courier may or may not have found the earlier receipts. The last one decides.
        _present(t, xs, seed % (hops + 1), seed);
        baton.confirmDelivery(t, xs[hops]);
        _skip(7 days + 1);
        baton.finalize(t);
        assertEq(_has(seller), PRICE);
        assertEq(_has(buyer), FEE);
        _onlyThisCarrierPaid(99);
    }

    /// Someone on the way back swaps or loses it, whether or not the seller was paid early.
    /// If the buyer returns a brick and the first carrier signs without looking, that carrier
    /// is the one who cannot pass it on, so this covers that case too.
    function testFuzz_on_the_way_back(uint256 seed, uint8 hops_, uint8 who_, bool advanced) public {
        uint256 hops = bound(hops_, 1, 4);
        uint256 who = bound(who_, 0, hops - 1);
        Terms memory t = _terms(hops);
        _open(t);
        baton.confirmDelivery(t, _hand(seller, buyer));
        uint256 funderHad = _has(funder);
        if (advanced) _advance(t);

        // The parcel returns along the route in reverse.
        baton.collectReturn(t, _collect(carriers[hops - 1]));
        assertEq(_has(buyer), PRICE + FEE, "refunded at the door");
        uint256 moves = hops - 1 - who;
        Signed[] memory xs = new Signed[](moves);
        for (uint256 i; i < moves; ++i) xs[i] = _handBack(carriers[hops - 1 - i], carriers[hops - 2 - i]);
        _skip(5 days + 1);
        baton.openCase(t);
        _present(t, xs, moves, seed);
        _skip(12 hours + 1);
        baton.expire(t);

        _onlyThisCarrierPaid(who);
        assertEq(_has(funder), funderHad, "funder made whole");
        // The seller lost the item and has exactly its price, counting the bond that repaid the funder.
        assertEq(_has(seller) + _bondOf(seller.addr), BOND + PRICE, "seller made whole");
    }

    /// Nothing goes wrong. Nobody pays, however many hands the parcel passes through.
    function testFuzz_honest_return(uint8 hops_) public {
        uint256 hops = bound(hops_, 1, 4);
        Terms memory t = _terms(hops);
        _open(t);
        baton.confirmDelivery(t, _hand(seller, buyer));
        baton.collectReturn(t, _collect(carriers[hops - 1]));
        for (uint256 i = hops - 1; i > 0; --i) _handBack(carriers[i], carriers[i - 1]);
        baton.confirmReturn(t, _handBack(carriers[0], seller));
        _onlyThisCarrierPaid(99);
        assertEq(_bondOf(seller.addr), BOND);
        assertEq(_has(buyer), PRICE + FEE);
    }
}
