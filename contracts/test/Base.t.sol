// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {Baton} from "../src/Baton.sol";
import {TestRupee} from "../src/TestRupee.sol";
import {Terms, Handover, Receipt as Signed, Hashes} from "../src/Types.sol";

/// Shared cast and signing helpers. Every transaction is sent by a stranger with no role,
/// which checks as we go that authority comes only from signatures.
abstract contract Base is Test {
    Baton baton;
    TestRupee token;

    Vm.Wallet seller;
    Vm.Wallet buyer;
    Vm.Wallet seal;
    Vm.Wallet newSeal;
    Vm.Wallet funder;
    Vm.Wallet[4] carriers;
    Vm.Wallet[3] judges;

    uint96 constant PRICE = 2_000e6;
    uint96 constant FEE = 50e6;
    uint256 constant BOND = 10_000e6;
    uint32 constant GRAMS = 412;
    uint256 clock = 1_800_000_000;
    uint256 salts;
    /// The order that new receipts are written for. Opening an order sets it.
    bytes32 current;

    function setUp() public virtual {
        vm.warp(clock);
        token = new TestRupee();
        baton = new Baton(token, 10);
        seller = vm.createWallet("seller");
        buyer = vm.createWallet("buyer");
        seal = vm.createWallet("seal");
        newSeal = vm.createWallet("new seal");
        funder = vm.createWallet("funder");
        string[4] memory names = ["warehouse", "courier", "hub", "last mile"];
        for (uint256 i; i < 4; ++i) {
            carriers[i] = vm.createWallet(names[i]);
            _bond(carriers[i], BOND);
        }
        for (uint256 i; i < 3; ++i) judges[i] = vm.createWallet(string.concat("judge", vm.toString(i)));
        _bond(seller, BOND);
        token.mint(buyer.addr, PRICE + FEE);
        token.mint(funder.addr, 10 * PRICE);
        vm.startPrank(makeAddr("stranger"));
    }

    function _skip(uint256 s) internal {
        clock += s;
        vm.warp(clock);
    }

    function _bond(Vm.Wallet memory w, uint256 amount) internal {
        token.mint(w.addr, amount);
        bytes32 salt = bytes32(++salts);
        bytes memory p = _pay(w, amount, baton.bondNonce(salt));
        baton.addBond(w.addr, amount, type(uint256).max, salt, p);
    }

    function _pay(Vm.Wallet memory w, uint256 amount, bytes32 nonce) internal returns (bytes memory) {
        return _sig(w, _payDigest(w.addr, amount, nonce));
    }

    function _payDigest(address from, uint256 amount, bytes32 nonce) internal view returns (bytes32) {
        return _payDigest(from, address(baton), amount, nonce);
    }

    function _payDigest(address from, address to, uint256 amount, bytes32 nonce) internal view returns (bytes32) {
        bytes32 kind = token.RECEIVE_WITH_AUTHORIZATION_TYPEHASH();
        return _tokenDigest(keccak256(abi.encode(kind, from, to, amount, 0, type(uint256).max, nonce)));
    }

    function _tokenDigest(bytes32 body) internal view returns (bytes32) {
        (, string memory name, string memory version, uint256 chain, address at,,) = token.eip712Domain();
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(name)), keccak256(bytes(version)), chain, at
            )
        );
        return keccak256(abi.encodePacked(hex"1901", domain, body));
    }

    function _digest(bytes32 body) internal view returns (bytes32) {
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("Baton"), keccak256("1"), block.chainid, address(baton)
            )
        );
        return keccak256(abi.encodePacked(hex"1901", domain, body));
    }

    function _sig(Vm.Wallet memory w, bytes32 digest) internal returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(w, digest);
        return abi.encodePacked(r, s, v);
    }

    function _terms(uint256 hops) internal view returns (Terms memory t) {
        t.seller = seller.addr;
        t.buyer = buyer.addr;
        t.seal = seal.addr;
        t.price = PRICE;
        t.feeBps = 200;
        t.weight = GRAMS;
        t.tolerance = 5;
        t.deliverBy = uint40(clock + 5 days);
        t.returnWindow = 7 days;
        t.returnTransit = 5 days;
        t.response = 12 hours;
        t.panelTime = 2 days;
        t.panelFee = FEE;
        t.item = keccak256("phone, serial 359881, salt");
        t.route = new address[](hops);
        for (uint256 i; i < hops; ++i) t.route[i] = carriers[i].addr;
        for (uint256 i; i < 3; ++i) t.panel[i] = judges[i].addr;
    }

    function _open(Terms memory t) internal returns (bytes32 id) {
        id = current = baton.orderId(t);
        bytes memory p = _pay(buyer, t.price, id);
        baton.open(t, _sig(seller, id), _consents(t, id), type(uint256).max, p);
    }

    /// Every carrier on the route signs the terms before the buyer's money moves.
    function _consents(Terms memory t, bytes32 id) internal returns (bytes[] memory sigs) {
        sigs = new bytes[](t.route.length);
        for (uint256 i; i < sigs.length; ++i) {
            for (uint256 j; j < 4; ++j) if (carriers[j].addr == t.route[i]) sigs[i] = _sig(carriers[j], id);
        }
    }

    function _h(address from, address to, uint32 grams, uint8 contents) internal view returns (Handover memory h) {
        h.order = current;
        h.from = from;
        h.to = to;
        h.at = uint40(clock);
        h.weight = grams;
        h.contents = contents;
        h.evidence = keccak256("photos");
    }

    function _sign(Handover memory h, Vm.Wallet memory s, Vm.Wallet memory a, Vm.Wallet memory b)
        internal
        returns (Signed memory x)
    {
        bytes32 d = baton.handoverDigest(h);
        x = Signed(h, _sig(s, baton.tapDigest(h)), _sig(a, d), _sig(b, d));
    }

    /// A clean, sealed handover, one minute after the previous one.
    function _hand(Vm.Wallet memory a, Vm.Wallet memory b) internal returns (Signed memory) {
        _skip(60);
        return _sign(_h(a.addr, b.addr, GRAMS, 0), seal, a, b);
    }

    function _handBack(Vm.Wallet memory a, Vm.Wallet memory b) internal returns (Signed memory) {
        _skip(60);
        return _sign(_h(a.addr, b.addr, GRAMS, 0), newSeal, a, b);
    }

    /// The carrier opened the box at the buyer's door, checked it and sealed it again.
    function _collect(Vm.Wallet memory by) internal returns (Signed memory) {
        _skip(60);
        Handover memory h = _h(buyer.addr, by.addr, GRAMS, 1);
        h.newSeal = newSeal.addr;
        return _sign(h, newSeal, buyer, by);
    }

    function _vote(Terms memory t, uint256 seat, address who) internal {
        bytes32 id = baton.orderId(t);
        Baton.Order memory o = baton.getOrder(id);
        bytes32 d = _digest(keccak256(abi.encode(Hashes.VOTE, id, o.holder, o.respondBy, who)));
        baton.vote(t, seat, who, _sig(judges[seat], d));
    }

    function _escalate(Terms memory t, Vm.Wallet memory who) internal {
        bytes32 id = baton.orderId(t);
        bytes32 d = _digest(keccak256(abi.encode(Hashes.ESCALATE, id, who.addr, bytes32("why"))));
        baton.escalate(t, "why", _sig(who, d));
    }

    function _claim(Terms memory t) internal {
        bytes memory p = _pay(buyer, t.panelFee, baton.claimNonce(baton.orderId(t), "unboxing"));
        baton.claimToPanel(t, "unboxing", type(uint256).max, p);
    }

    /// The owner signs and a stranger sends it.
    function _withdraw(Vm.Wallet memory w, uint256 amount) internal {
        bytes32 body = keccak256(abi.encode(Hashes.WITHDRAW, w.addr, amount, baton.nonces(w.addr)));
        baton.withdrawBond(w.addr, amount, _sig(w, _digest(body)));
    }

    function _advance(Terms memory t) internal {
        bytes memory p =
            _pay(funder, baton.advanceAmount(t), baton.advanceNonce(baton.orderId(t)));
        baton.advance(t, funder.addr, type(uint256).max, p);
    }

    function _one(Signed memory x) internal pure returns (Signed[] memory xs) {
        xs = new Signed[](1);
        xs[0] = x;
    }

    function _bondOf(address who) internal view returns (uint256) {
        return baton.account(who).bond;
    }

    function _lockedOf(address who) internal view returns (uint256) {
        return baton.account(who).locked;
    }

    function _faultsOf(address who) internal view returns (uint256) {
        return baton.account(who).faults;
    }

    function _carriedBy(address who) internal view returns (uint256) {
        return baton.account(who).carried;
    }

    function _state(Terms memory t) internal view returns (Baton.State) {
        return baton.getOrder(baton.orderId(t)).state;
    }

    function _has(Vm.Wallet memory w) internal view returns (uint256) {
        return token.balanceOf(w.addr);
    }

    // ── Orders that are already part of the way ──

    function _delivered() internal returns (Terms memory t) {
        t = _terms(2);
        _open(t);
        _hand(seller, carriers[0]);
        _hand(carriers[0], carriers[1]);
        baton.confirmDelivery(t, _hand(carriers[1], buyer));
    }

    function _returning() internal returns (Terms memory t) {
        t = _delivered();
        baton.collectReturn(t, _collect(carriers[1]));
    }

    /// Late, and the receipts so far lead to the courier.
    function _stuckAtCourier() internal returns (Terms memory t) {
        t = _terms(2);
        _open(t);
        Signed[] memory xs = new Signed[](2);
        xs[0] = _hand(seller, carriers[0]);
        xs[1] = _hand(carriers[0], carriers[1]);
        _skip(5 days);
        baton.openCase(t);
        baton.pass(t, xs);
    }

    // ── Being refused, for the right reason ──

    function _rejects(Terms memory t, Signed memory x, bytes memory why) internal {
        vm.expectRevert(why);
        baton.pass(t, _one(x));
    }

    function _rejectsDelivery(Terms memory t, Signed memory x, bytes memory why) internal {
        vm.expectRevert(why);
        baton.confirmDelivery(t, x);
    }

    function _bad(string memory why) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(Baton.BadReceipt.selector, why);
    }

    function _badSig(string memory who) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(Baton.BadSignature.selector, who);
    }

    // `vm.expectRevert` watches one call, so helpers that make several are wrapped in one.

    function openIt(Terms memory t) external {
        _open(t);
    }

    function claimIt(Terms memory t) external {
        _claim(t);
    }

    function advanceIt(Terms memory t) external {
        _advance(t);
    }

    function escalateAs(Terms memory t, Vm.Wallet memory who) external {
        _escalate(t, who);
    }

    function voteFor(Terms memory t, uint256 seat, address who) external {
        _vote(t, seat, who);
    }

    function withdrawAs(Vm.Wallet memory w, uint256 amount) external {
        _withdraw(w, amount);
    }
}
