// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Vm} from "forge-std/Vm.sol";
import {Base} from "./Base.t.sol";
import {Baton} from "../src/Baton.sol";
import {Terms, Handover, Receipt as Signed, Hashes} from "../src/Types.sol";

/// Plays random actions, in random order, across several orders at once.
contract World is Base {
    Terms[] internal orders;
    mapping(uint256 => Vm.Wallet) internal buyers;
    mapping(uint256 => Vm.Wallet) internal seals;
    mapping(uint256 => Vm.Wallet) internal backs;
    mapping(uint256 => bool) public buyerSigned;
    mapping(uint256 => bool) public buyerBlamed;
    mapping(string => uint256) public did;
    /// Set if a carrier was ever found responsible and paid anything but the whole price.
    bool public underpaid;

    constructor() {
        super.setUp();
        vm.stopPrank();
    }

    function setUp() public override {}

    function theBaton() external view returns (Baton) { return baton; }

    modifier on(uint256 i) {
        if (orders.length == 0) return;
        vm.warp(clock);
        buyer = buyers[i % orders.length];
        seal = seals[i % orders.length];
        newSeal = backs[i % orders.length];
        current = baton.orderId(orders[i % orders.length]);
        _;
    }

    function open(uint8 hops, uint96 price) external {
        if (orders.length >= 6) return;
        vm.warp(clock);
        uint256 n = orders.length;
        buyers[n] = buyer = vm.createWallet(uint256(keccak256(abi.encode("b", n))));
        seals[n] = seal = vm.createWallet(uint256(keccak256(abi.encode("s", n))));
        backs[n] = newSeal = vm.createWallet(uint256(keccak256(abi.encode("r", n))));
        Terms memory t = _terms(bound(hops, 1, 4));
        t.price = uint96(bound(price, 1, 4 * PRICE));
        t.cash = hops % 3 == 0;
        for (uint256 i; i < t.route.length; ++i) {
            if (_bondOf(t.route[i]) - _lockedOf(t.route[i]) < t.price) return;
        }
        token.mint(buyer.addr, uint256(t.price) + FEE);
        if (t.cash) {
            bytes32 id = current = baton.orderId(t);
            baton.open(t, _sig(seller, id), _consents(t, id), 0, _sig(buyer, id));
        } else {
            _open(t);
        }
        orders.push(t);
        did[t.cash ? "open cash" : "open"]++;
    }

    function wait_(uint256 s) external {
        // Mostly short steps, so that windows are often still open.
        clock += s % 4 == 0 ? bound(s, 1, 8 days) : bound(s, 1, 6 hours);
        vm.warp(clock);
    }

    function deliver(uint256 i, uint8 from, uint8 contents) external on(i) {
        Terms memory t = orders[i % orders.length];
        Vm.Wallet memory a = from % 5 == 0 ? seller : carriers[from % t.route.length];
        Handover memory h = _h(a.addr, buyer.addr, GRAMS, contents % 2);
        if (t.cash) h.cash = t.price;
        Signed memory x = _sign(h, seal, a, buyer);
        try baton.confirmDelivery(t, x) {
            buyerSigned[i % orders.length] = true;
            did[t.cash ? "deliver cash" : "deliver"]++;
        } catch {}
    }

    function collect(uint256 i, uint8 by) external on(i) {
        Terms memory t = orders[i % orders.length];
        Handover memory h = _h(buyer.addr, t.route[by % t.route.length], GRAMS, 1);
        h.newSeal = newSeal.addr;
        // The money may go back in cash even if it came in tokens. That is up to the two people.
        if (by % 2 == 0) h.cash = t.price;
        try baton.collectReturn(t, _sign(h, newSeal, buyer, carriers[by % t.route.length])) {
            did[by % 2 == 0 ? "collect cash" : "collect"]++;
        } catch {}
    }

    function pay(uint256 i, uint8 what) external on(i) {
        Terms memory t = orders[i % orders.length];
        if (what % 3 == 0) try baton.finalize(t) { did["finalize"]++; } catch {}
        if (what % 3 == 1) try this.advanceIt(t) { did["advance"]++; } catch {}
        if (what % 3 == 2) {
            bytes memory sig = _sig(seller, _digest(keccak256(abi.encode(Hashes.CANCEL, baton.orderId(t)))));
            if (uint256(what) % 5 == 0) try baton.cancel(t, sig) { did["cancel"]++; } catch {}
        }
    }

    function dispute(uint256 i, uint8 what, uint8 who) external on(i) {
        Terms memory t = orders[i % orders.length];
        Baton.Order memory o = baton.getOrder(baton.orderId(t));
        if (what % 4 == 0) try baton.openCase(t) { did["case"]++; } catch {}
        if (what % 4 == 1) {
            uint256 had = _bondOf(o.holder);
            try baton.expire(t) {
                did["expire"]++;
                _checkPaid(t, o, o.holder, had);
            } catch {}
        }
        if (what % 4 == 2) try this.claimIt(t) { did["claim"]++; } catch {}
        if (what % 4 == 3 && o.holder != address(0)) try this.escalateAs(t, _who(o.holder)) { did["escalate"]++; } catch {}
        who;
    }

    /// Cover is only worth something if it is all there every time.
    function _checkPaid(Terms memory t, Baton.Order memory before, address blamed, uint256 had) internal {
        Baton.Order memory o = baton.getOrder(baton.orderId(t));
        if (o.state != Baton.State.Closed || blamed == t.seller || blamed == t.buyer) return;
        if (before.state == Baton.State.Delivered) return;
        if (had - _bondOf(blamed) != t.price) underpaid = true;
        did["carrier paid"]++;
    }

    function _who(address a) internal view returns (Vm.Wallet memory) {
        for (uint256 i; i < 4; ++i) if (carriers[i].addr == a) return carriers[i];
        return seller;
    }

    function passOn(uint256 i, uint8 to) external on(i) {
        Terms memory t = orders[i % orders.length];
        Baton.Order memory o = baton.getOrder(baton.orderId(t));
        if (o.stage != Baton.Stage.Baton) return;
        bool forward = o.state == Baton.State.Open;
        Vm.Wallet memory s = forward ? seal : newSeal;
        Vm.Wallet memory b = to % 6 == 1 ? seller : carriers[to % t.route.length];
        clock += 1;
        vm.warp(clock);
        Signed memory x = _sign(_h(o.holder, b.addr, GRAMS, 0), s, _who(o.holder), b);
        if (!forward && b.addr == seller.addr) try baton.confirmReturn(t, x) { did["return"]++; } catch {}
        else try baton.pass(t, _one(x)) { did["pass"]++; } catch {}
    }

    function report(uint256 i, uint8 from) external on(i) {
        Terms memory t = orders[i % orders.length];
        bool forward = _state(t) == Baton.State.Open;
        Vm.Wallet memory s = forward ? seal : newSeal;
        Vm.Wallet memory a = carriers[from % t.route.length];
        Vm.Wallet memory b = forward ? buyer : seller;
        try baton.reportWrongContents(t, _sign(_h(a.addr, b.addr, GRAMS, 2), s, a, b)) { did["report"]++; }
        catch {}
    }

    function judge(uint256 i, uint8 seat, uint8 who) external on(i) {
        Terms memory t = orders[i % orders.length];
        Baton.Order memory o = baton.getOrder(baton.orderId(t));
        address named = who % 3 == 0 ? o.holder : who % 3 == 1 ? t.seller : t.buyer;
        uint256 had = _bondOf(named);
        try this.voteFor(t, seat % 3, named) {
            did["vote"]++;
            _checkPaid(t, o, named, had);
            if (named == t.buyer && baton.getOrder(baton.orderId(t)).stage == Baton.Stage.None) {
                buyerBlamed[i % orders.length] = true;
            }
        } catch {}
    }

    /// Carriers and the seller take money out and put it back whenever they like.
    function moveBond(uint8 who, uint256 amount) external {
        vm.warp(clock);
        Vm.Wallet memory w = who % 5 == 4 ? seller : carriers[who % 5];
        if (amount % 2 == 0) {
            if (_bondOf(w.addr) < 3 * BOND) _bond(w, bound(amount, 1, BOND));
            return;
        }
        vm.prank(w.addr);
        try baton.withdrawBond(bound(amount, 1, BOND)) { did["withdraw"]++; } catch {}
    }

    /// Money is locked for exactly the parcels on the road, and there is always enough of it.
    function coverIsExact() external view returns (bool) {
        for (uint256 c; c < 4; ++c) {
            uint256 sum;
            for (uint256 i; i < orders.length; ++i) {
                Baton.Order memory o = baton.getOrder(baton.orderId(orders[i]));
                bool road = o.state == Baton.State.Open || o.state == Baton.State.Returning;
                if (!road && o.covered != 0) return false;
                if (c < orders[i].route.length && (o.covered >> c) & 1 != 0) sum += orders[i].price;
            }
            if (_lockedOf(carriers[c].addr) != sum || _bondOf(carriers[c].addr) < sum) return false;
        }
        return true;
    }

    /// The seller's bond stands behind exactly the early payments that are still open.
    function fundedIsExact() external view returns (bool) {
        uint256 n;
        for (uint256 i; i < orders.length; ++i) {
            Baton.Order memory o = baton.getOrder(baton.orderId(orders[i]));
            if (o.state == Baton.State.Delivered && o.funder != address(0)) ++n;
        }
        return baton.funded(seller.addr) == n;
    }

    function owed() external view returns (uint256 sum) {
        for (uint256 i; i < 4; ++i) sum += _bondOf(carriers[i].addr) + baton.credit(carriers[i].addr);
        sum += _bondOf(seller.addr) + baton.credit(seller.addr) + baton.credit(funder.addr);
        for (uint256 i; i < orders.length; ++i) {
            Baton.Order memory o = baton.getOrder(baton.orderId(orders[i]));
            if (o.state == Baton.State.Delivered) sum += orders[i].price;
            if (o.state == Baton.State.Open && !orders[i].cash) sum += orders[i].price;
            if (o.stage == Baton.Stage.Panel) sum += orders[i].panelFee;
        }
    }

    function held() external view returns (uint256) { return token.balanceOf(address(baton)); }

    /// A buyer who never signed for a parcel, and was not found to have it, always has the price back.
    function shortchanged() external view returns (bool) {
        for (uint256 i; i < orders.length; ++i) {
            if (buyerSigned[i] || buyerBlamed[i]) continue;
            if (baton.getOrder(baton.orderId(orders[i])).state != Baton.State.Closed) continue;
            if (token.balanceOf(orders[i].buyer) < orders[i].price) return true;
        }
        return false;
    }
}

contract SolvencyTest is Base {
    World world;

    function setUp() public override {
        world = new World();
        targetContract(address(world));
        bytes4[] memory f = new bytes4[](11);
        f[0] = World.open.selector;
        f[1] = World.wait_.selector;
        f[2] = World.deliver.selector;
        f[3] = World.collect.selector;
        f[4] = World.pay.selector;
        f[5] = World.dispute.selector;
        f[6] = World.passOn.selector;
        f[7] = World.report.selector;
        f[8] = World.judge.selector;
        f[9] = World.dispute.selector;
        f[10] = World.moveBond.selector;
        targetSelector(FuzzSelector(address(world), f));
    }

    /// The contract holds exactly what it owes: no more, no less.
    function invariant_every_rupee_is_accounted_for() public view {
        assertEq(world.held(), world.owed());
    }

    function invariant_a_buyer_never_pays_for_nothing() public view {
        assertFalse(world.shortchanged());
    }

    function invariant_every_parcel_on_the_road_is_covered() public view {
        assertTrue(world.coverIsExact());
        assertTrue(world.fundedIsExact());
        assertFalse(world.underpaid());
    }

    /// Plays forty separate worlds and checks the books after every single action. It also fails
    /// if any kind of action never succeeded, because then the checks above would prove little.
    function test_long_random_play_reaches_everything() public {
        string[19] memory names = [
            "open", "deliver", "advance", "finalize", "collect", "cancel", "case", "pass", "report", "expire",
            "claim", "escalate", "vote", "return", "withdraw", "carrier paid", "open cash", "deliver cash", "collect cash"
        ];
        uint256[19] memory total;
        for (uint256 w; w < 40; ++w) {
            World x = new World();
            for (uint256 n; n < 160; ++n) {
                _act(x, uint256(keccak256(abi.encode(w, n))));
                assertEq(x.held(), x.owed(), "books do not balance");
                assertTrue(x.coverIsExact(), "a parcel is not covered");
                assertTrue(x.fundedIsExact(), "an early payment is not counted");
                assertFalse(x.underpaid(), "a carrier paid less than the price");
            }
            assertFalse(x.shortchanged(), "a buyer paid for nothing");
            for (uint256 k; k < 19; ++k) total[k] += x.did(names[k]);
        }
        for (uint256 k; k < 19; ++k) {
            emit log_named_uint(names[k], total[k]);
            assertGt(total[k], 0, names[k]);
        }
    }

    function _act(World x, uint256 r) internal {
        uint256 what = r % 17;
        uint256 i = (r >> 8) % 6;
        uint8 a = uint8(r >> 16);
        uint8 b = uint8(r >> 24);
        if (what < 2) x.open(a, uint96(r >> 100));
        else if (what < 4) x.wait_(r >> 32);
        else if (what == 4) x.deliver(i, a, b);
        else if (what == 5) x.collect(i, a);
        else if (what < 8) x.pay(i, a);
        else if (what < 12) x.dispute(i, a, b);
        else if (what == 12) x.passOn(i, a);
        else if (what == 13) x.report(i, a);
        else if (what < 16) x.judge(i, a, b);
        else x.moveBond(a, r >> 40);
    }
}
