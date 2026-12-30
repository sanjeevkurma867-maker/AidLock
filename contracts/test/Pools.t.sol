// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {Base} from "./Base.t.sol";
import {Baton} from "../src/Baton.sol";
import {Pool, Pools} from "../src/Pools.sol";
import {Terms, Handover, Receipt as Signed} from "../src/Types.sol";

/// People stand behind a courier who has a bike and little money.
abstract contract PoolBase is Base {
    uint256 constant NOTICE = 3 days;
    uint256 constant RATE = 1_200; // twelve percent a year
    uint256 constant NEVER = type(uint256).max;

    Pools pools;
    Pool pool;
    Vm.Wallet rider;
    Vm.Wallet asha;
    Vm.Wallet ben;

    function setUp() public virtual override {
        super.setUp();
        rider = vm.createWallet("rider");
        asha = vm.createWallet("asha");
        ben = vm.createWallet("ben");
        pools = new Pools(baton, NOTICE);
        pool = pools.start(rider.addr, RATE);
    }

    function _back(Vm.Wallet memory w, uint256 amount) internal {
        token.mint(w.addr, amount);
        bytes32 salt = bytes32(++salts);
        pool.back(w.addr, amount, NEVER, salt, _sig(w, _payDigest(w.addr, address(pool), amount, pool.backNonce(salt))));
    }

    function _stake(uint256 amount) internal {
        token.mint(rider.addr, amount);
        bytes32 salt = bytes32(++salts);
        bytes32 d = _payDigest(rider.addr, address(pool), amount, pool.stakeNonce(salt));
        pool.stake(rider.addr, amount, NEVER, salt, _sig(rider, d));
    }

    function _poolDigest(bytes32 body) internal view returns (bytes32) {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Baton pool"), keccak256("1"), block.chainid, address(pool)
            )
        );
        return keccak256(abi.encodePacked(hex"1901", domain, body));
    }

    function _leave(Vm.Wallet memory w) internal {
        bytes32 kind = keccak256("Leave(address who,uint256 nonce)");
        pool.leave(w.addr, _sig(w, _poolDigest(keccak256(abi.encode(kind, w.addr, pool.nonces(w.addr))))));
    }

    function _unstake(uint256 amount) internal {
        bytes32 kind = keccak256("Unstake(uint256 amount,uint256 nonce)");
        pool.unstake(amount, _sig(rider, _poolDigest(keccak256(abi.encode(kind, amount, pool.nonces(rider.addr))))));
    }

    /// An order where the only carrier is the pool, and the rider signs for it.
    function _orderByPool(uint96 price) internal returns (Terms memory t) {
        t = _terms(1);
        t.route[0] = address(pool);
        t.price = price;
        t.salt = bytes32(++salts);
        bytes32 id = current = baton.orderId(t);
        bytes[] memory sigs = new bytes[](1);
        sigs[0] = _sig(rider, id);
        token.mint(buyer.addr, price);
        baton.open(t, _sig(seller, id), sigs, NEVER, _pay(buyer, price, id));
    }

    function _toRider() internal returns (Signed memory) {
        _skip(60);
        return _sign(_h(seller.addr, address(pool), GRAMS, 0), seal, seller, rider);
    }

    function _toBuyer() internal returns (Signed memory) {
        _skip(60);
        return _sign(_h(address(pool), buyer.addr, GRAMS, 0), seal, rider, buyer);
    }

    /// The parcel reaches the rider and never arrives.
    function _loses(uint96 price) internal {
        Terms memory t = _orderByPool(price);
        Signed memory x = _toRider();
        _skip(5 days);
        baton.openCase(t);
        baton.pass(t, _one(x));
        _skip(12 hours + 1);
        baton.expire(t);
    }

    function backAs(Vm.Wallet memory w, uint256 amount) external { _back(w, amount); }
    function leaveAs(Vm.Wallet memory w) external { _leave(w); }
    function unstakeAs(uint256 amount) external { _unstake(amount); }
    function orderByPool(uint96 price) external { _orderByPool(price); }
}

contract PoolsTest is PoolBase {
    function test_a_rider_with_little_money_carries_a_phone() public {
        _stake(PRICE / 10);
        assertEq(pool.own(), PRICE / 10);
        vm.expectRevert(abi.encodeWithSelector(Baton.BondTooLow.selector, address(pool)));
        this.orderByPool(PRICE);

        _back(asha, PRICE);
        Terms memory t = _orderByPool(PRICE);
        assertEq(_lockedOf(address(pool)), PRICE, "the backers' money covers the parcel");
        _toRider();
        baton.confirmDelivery(t, _toBuyer());
        assertEq(_carriedBy(address(pool)), 1, "and the rider earns the record");
        assertEq(_lockedOf(address(pool)), 0);
    }

    function test_the_riders_own_money_goes_first() public {
        _stake(3 * PRICE);
        _back(asha, 4 * PRICE);
        uint256 before = pool.valueOf(asha.addr);
        _loses(PRICE);
        assertEq(_has(seller), PRICE, "the seller is paid in full");
        assertGe(pool.valueOf(asha.addr), before, "no backer lost anything");
        assertApproxEqAbs(pool.own(), 2 * PRICE, PRICE / 100, "the rider did");
        assertEq(_faultsOf(address(pool)), 1);
    }

    /// When the stake is gone, the backers share what is left of the loss.
    function test_the_backers_come_next() public {
        _stake(PRICE / 2);
        _back(asha, 3 * PRICE);
        _back(ben, PRICE);
        _loses(2 * PRICE);
        assertEq(pool.own(), 0);
        assertEq(pool.worth(), 5 * PRICE / 2);
        assertApproxEqAbs(pool.valueOf(asha.addr), 3 * (pool.worth() / 4), 4);
        assertApproxEqAbs(pool.valueOf(ben.addr), pool.worth() / 4, 4);

        // They are still owed the rest, so money the rider adds is theirs first.
        assertGt(pool.owed(), pool.theirs());
        uint256 missing = pool.owed() - pool.worth();
        _stake(missing);
        assertEq(pool.own(), 0);
        _stake(PRICE);
        assertEq(pool.own(), PRICE);
    }

    function test_rent_comes_out_of_the_stake() public {
        _stake(PRICE);
        _back(asha, 2 * PRICE);
        assertEq(pool.valueOf(asha.addr), 2 * PRICE);
        _skip(365 days);
        assertEq(pool.valueOf(asha.addr), 2 * PRICE * 112 / 100, "twelve percent");
        assertEq(pool.own(), PRICE - 2 * PRICE * 12 / 100);
        assertEq(pool.worth(), 3 * PRICE, "no money appeared from nowhere");

        // Somebody who comes later gets no part of the rent before them.
        _back(ben, PRICE);
        assertApproxEqAbs(pool.valueOf(ben.addr), PRICE, 1);
        assertApproxEqAbs(pool.valueOf(asha.addr), 2 * PRICE * 112 / 100, 1);
    }

    /// The numbers the README gives: covering a parcel of 1,000 rupees for four days.
    function test_what_cover_costs() public {
        _stake(1_000e6);
        _back(asha, 1_000e6);
        _skip(4 days);
        assertApproxEqAbs(pool.valueOf(asha.addr) - 1_000e6, 1.315e6, 0.001e6, "about 1.30 rupees");
    }

    function test_backers_need_the_rider_to_have_something_at_stake() public {
        vm.expectRevert(Pool.StakeTooLow.selector);
        this.backAs(asha, PRICE);
        _stake(PRICE / 10);
        vm.expectRevert(Pool.StakeTooLow.selector);
        this.backAs(asha, PRICE + 10);
        _back(asha, PRICE);
        assertTrue(pool.staked());
    }

    function test_nobody_can_buy_into_a_loss() public {
        _stake(PRICE / 2);
        _back(asha, 4 * PRICE);
        _loses(PRICE);
        vm.expectRevert(Pool.LossesFirst.selector);
        this.backAs(ben, PRICE);
    }

    // ── Leaving ──

    function test_leaving_takes_notice() public {
        _stake(PRICE);
        _back(asha, 2 * PRICE);
        vm.expectRevert(Pool.TooEarly.selector);
        pool.takeOut(asha.addr); // never asked
        _leave(asha);
        _skip(NOTICE - 1);
        vm.expectRevert(Pool.TooEarly.selector);
        pool.takeOut(asha.addr);
        _skip(1);
        uint256 due = pool.valueOf(asha.addr);
        pool.takeOut(asha.addr);
        assertEq(_has(asha), due);
        assertGt(due, 2 * PRICE, "with rent up to the last second");
        assertEq(pool.totalSupply(), 0);
        assertEq(pool.owed(), 0);
        vm.expectRevert(Pool.TooEarly.selector);
        pool.takeOut(asha.addr); // once
    }

    /// An open door would let somebody stay for the rent and jump the moment a parcel is late.
    function test_the_door_closes_again() public {
        _stake(PRICE);
        _back(asha, PRICE);
        _leave(asha);
        _skip(2 * NOTICE);
        uint256 snap = vm.snapshotState();
        pool.takeOut(asha.addr); // the last second
        vm.revertToState(snap);
        _skip(1);
        vm.expectRevert(Pool.TooLate.selector);
        pool.takeOut(asha.addr);
        _leave(asha);
        _skip(NOTICE);
        pool.takeOut(asha.addr);
    }

    function test_nobody_runs_from_a_loss() public {
        _stake(PRICE / 2);
        _back(asha, 2 * PRICE);
        _back(ben, 2 * PRICE);
        Terms memory t = _orderByPool(4 * PRICE);
        Signed memory x = _toRider();
        _skip(5 days);
        _leave(asha); // the parcel is late, and she sees it
        baton.openCase(t);
        baton.pass(t, _one(x));
        _skip(12 hours + 1);
        baton.expire(t);
        _skip(NOTICE);
        pool.takeOut(asha.addr);
        assertApproxEqAbs(_has(asha), pool.valueOf(ben.addr), 2, "both carry the same part");
        assertLt(_has(asha), PRICE);
    }

    function test_money_behind_a_parcel_stays() public {
        _stake(PRICE);
        _back(asha, 2 * PRICE);
        Terms memory t = _orderByPool(3 * PRICE);
        _leave(asha);
        _skip(NOTICE);
        vm.expectRevert(abi.encodeWithSelector(Baton.BondTooLow.selector, address(pool)));
        pool.takeOut(asha.addr);
        baton.confirmDelivery(t, _toBuyer());
        pool.takeOut(asha.addr);
        assertGt(_has(asha), 2 * PRICE);
    }

    function test_only_you_can_ask_to_leave() public {
        _stake(PRICE);
        _back(asha, PRICE);
        bytes32 body = keccak256(abi.encode(keccak256("Leave(address who,uint256 nonce)"), asha.addr, 0));
        bytes memory forged = _sig(ben, _poolDigest(body));
        bytes memory good = _sig(asha, _poolDigest(body));
        vm.expectRevert(Pool.BadSignature.selector);
        pool.leave(asha.addr, forged);
        pool.leave(asha.addr, good);
        // Repeating it would push the date back, so it works once.
        vm.expectRevert(Pool.BadSignature.selector);
        pool.leave(asha.addr, good);
    }

    // ── The rider's side ──

    function test_the_rider_takes_out_only_what_is_spare() public {
        _stake(PRICE);
        _back(asha, 5 * PRICE);
        vm.expectRevert(Pool.StakeTooLow.selector);
        this.unstakeAs(PRICE / 2 + 1);
        _unstake(PRICE / 2);
        assertEq(_has(rider), PRICE / 2);
        assertEq(pool.valueOf(asha.addr), 5 * PRICE);

        bytes32 kind = keccak256("Unstake(uint256 amount,uint256 nonce)");
        bytes memory forged = _sig(asha, _poolDigest(keccak256(abi.encode(kind, 1, pool.nonces(rider.addr)))));
        vm.expectRevert(Pool.BadSignature.selector);
        pool.unstake(1, forged);
    }

    /// With too little of the rider's own money left, the pool stops covering new parcels. The ones
    /// already on the road stay covered.
    function test_a_thin_stake_takes_the_money_off_the_road() public {
        _stake(PRICE);
        _back(asha, 6 * PRICE);
        Terms memory t = _orderByPool(2 * PRICE);
        _skip(1 days);
        pool.tidy();
        assertEq(_bondOf(address(pool)), 7 * PRICE, "nothing to do yet");
        bytes32 old = current;
        _loses(PRICE);
        assertFalse(pool.staked());
        assertEq(_bondOf(address(pool)), 6 * PRICE);
        pool.tidy();
        assertEq(_bondOf(address(pool)), 2 * PRICE, "only the parcel on the road is covered");
        assertEq(token.balanceOf(address(pool)), 4 * PRICE);
        assertEq(pool.worth(), 6 * PRICE);
        vm.expectRevert(abi.encodeWithSelector(Baton.BondTooLow.selector, address(pool)));
        this.orderByPool(PRICE);

        _stake(2 * PRICE);
        assertEq(_bondOf(address(pool)), 8 * PRICE, "back to work");
        assertEq(token.balanceOf(address(pool)), 0);
        current = old;
        baton.confirmDelivery(t, _toBuyer()); // it was covered all along
    }

    function test_only_the_rider_signs_for_the_pool() public {
        bytes32 d = keccak256("a receipt");
        assertEq(pool.isValidSignature(d, _sig(rider, d)), bytes4(0x1626ba7e));
        assertEq(pool.isValidSignature(d, _sig(asha, d)), bytes4(0xffffffff));
        assertEq(pool.isValidSignature(d, ""), bytes4(0xffffffff));
    }

    /// A gift to the pool belongs to the rider. It does not move the price of a share.
    function test_gifts_do_not_move_the_price() public {
        _stake(PRICE);
        _back(asha, PRICE);
        token.mint(address(pool), 50 * PRICE);
        assertEq(pool.valueOf(asha.addr), PRICE);
        assertEq(pool.own(), 51 * PRICE);
        _back(ben, PRICE);
        assertEq(pool.valueOf(ben.addr), PRICE);
        assertEq(token.balanceOf(address(pool)), 0, "and it goes to work");
    }

    function test_a_payment_says_what_it_is_for() public {
        _stake(PRICE);
        token.mint(asha.addr, PRICE);
        bytes32 salt = "salt";
        bytes memory toBack = _sig(asha, _payDigest(asha.addr, address(pool), PRICE, pool.backNonce(salt)));
        vm.expectRevert("bad payment signature");
        pool.stake(asha.addr, PRICE, NEVER, salt, toBack); // giving it away was not what she signed
        pool.back(asha.addr, PRICE, NEVER, salt, toBack);
        assertNotEq(pool.backNonce(salt), pool.stakeNonce(salt));
        assertEq(pool.decimals(), 6);
        assertEq(pool.valueOf(ben.addr), 0);
    }

    function test_pools_come_from_one_place() public {
        assertTrue(pools.isPool(address(pool)));
        assertFalse(pools.isPool(address(this)));
        assertEq(address(pools.poolOf(rider.addr, RATE)), address(pool));
        vm.expectRevert(Pools.AlreadyStarted.selector);
        pools.start(rider.addr, RATE);
        Pool other = pools.start(rider.addr, RATE + 1);
        assertNotEq(address(other), address(pool));
        vm.expectRevert(Pools.RateTooHigh.selector);
        pools.start(rider.addr, 10_001);
        assertEq(address(pools.start(rider.addr, 10_000).baton()), address(baton));
        assertEq(pool.valueOf(asha.addr), 0, "nobody is here yet");
        assertEq(pool.notice(), NOTICE);
    }

    // ── Whatever happens, in any order ──

    /// Random people come and go while parcels arrive or get lost. Nobody leaves with more than they
    /// put in plus the rent, the pool always has what it says it has, and it never pays twice.
    function testFuzz_nobody_can_take_more_than_their_part(uint256 seed) public {
        Vm.Wallet[4] memory who = [asha, ben, funder, judges[0]];
        uint256[4] memory most; // what each could be owed at best: their money and all the rent on it
        uint256[4] memory had;
        for (uint256 k; k < 4; ++k) had[k] = _has(who[k]);
        _stake(bound(seed, 1, 5 * PRICE));
        for (uint256 i; i < 24; ++i) {
            uint256 r = uint256(keccak256(abi.encode(seed, i)));
            uint256 k = (r >> 8) % 4;
            uint256 what = r % 9;
            if (what < 3) {
                uint256 amount = bound(r >> 16, 1, 3 * PRICE);
                try this.backAs(who[k], amount) { most[k] += amount; } catch {}
            } else if (what == 3) {
                _stake(bound(r >> 16, 1, PRICE));
            } else if (what == 4) {
                if (pool.balanceOf(who[k].addr) != 0) _leave(who[k]);
            } else if (what == 5) {
                uint256 worth = pool.worth();
                uint256 due = pool.valueOf(who[k].addr);
                try pool.takeOut(who[k].addr) {
                    assertEq(pool.worth(), worth - due, "only their own part left");
                    assertEq(pool.balanceOf(who[k].addr), 0);
                } catch {}
            } else if (what == 6) {
                uint256 span = bound(r >> 16, 1 hours, 4 days);
                _skip(span);
                for (uint256 j; j < 4; ++j) most[j] += most[j] * RATE * span / (10_000 * 365 days) + 1;
            } else if (what == 7) {
                pool.tidy();
            } else {
                uint96 price = uint96(bound(r >> 16, 1, PRICE));
                try this.orderByPool(price) {
                    uint256 bond = _bondOf(address(pool));
                    if (r >> 128 & 1 == 0) {
                        uint256 span = 5 days + 12 hours + 61;
                        Terms memory t = _again(price);
                        Signed memory x = _toRider();
                        _skip(5 days);
                        baton.openCase(t);
                        baton.pass(t, _one(x));
                        _skip(12 hours + 1);
                        baton.expire(t);
                        assertEq(_bondOf(address(pool)), bond - price, "a lost parcel is always paid in full");
                        for (uint256 j; j < 4; ++j) most[j] += most[j] * RATE * span / (10_000 * 365 days) + 1;
                    } else {
                        baton.confirmDelivery(_again(price), _toBuyer());
                        for (uint256 j; j < 4; ++j) most[j] += most[j] * RATE * 60 / (10_000 * 365 days) + 1;
                    }
                } catch {}
            }
            uint256 sum;
            for (uint256 j; j < 4; ++j) sum += pool.valueOf(who[j].addr);
            assertLe(sum, pool.theirs(), "the parts never add up to more than the whole");
            assertLe(pool.theirs(), pool.worth());
            assertEq(pool.worth(), _bondOf(address(pool)) + token.balanceOf(address(pool)));
        }
        for (uint256 k; k < 4; ++k) {
            assertLe(_has(who[k]) + pool.valueOf(who[k].addr), had[k] + most[k] + 24, "more than their money and the rent");
        }
    }

    /// The terms of the order that was opened last.
    function _again(uint96 price) internal view returns (Terms memory t) {
        t = _terms(1);
        t.route[0] = address(pool);
        t.price = price;
        t.salt = bytes32(salts);
        assertEq(baton.orderId(t), current);
    }
}
