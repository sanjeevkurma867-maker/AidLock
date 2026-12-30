// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Multicall} from "@openzeppelin/contracts/utils/Multicall.sol";
import {Nonces} from "@openzeppelin/contracts/utils/Nonces.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IERC3009} from "./IERC3009.sol";
import {Terms, Handover, Receipt, Hashes} from "./Types.sol";

/// @title Baton
/// @notice Escrow for orders shipped through someone else's warehouse.
///
/// One rule decides every custody dispute: you are responsible for a parcel until
/// you show that the next person signed for it in good condition.
///
/// Receipts stay on the phones of the people who signed them. They reach the chain only
/// when money has to move. In a dispute the baton starts with whoever first held the
/// parcel, each holder presents the receipt that passes it on, and the holder who has
/// no such receipt pays from their own bond.
///
/// Every parcel on the road is fully covered. Each carrier signs the order before the buyer
/// pays, and the whole price is locked in that carrier's bond until the parcel is delivered.
/// A courier who disappears with a full van still pays for every box in it.
///
/// The same bond makes cash on delivery instant. When a courier takes the banknotes at the door,
/// the same amount leaves the courier's bond in the same transaction and waits here, so the seller
/// no longer waits days for the courier to hand the cash over.
///
/// Every action is authorised by a signature, so anyone may submit the transaction.
/// The submitter cannot change what was signed. There is no owner, no pause and no upgrade.
contract Baton is EIP712, ReentrancyGuardTransient, Multicall, Nonces {
    using SafeERC20 for IERC20;
    using Hashes for Terms;
    using Hashes for Handover;

    enum State { None, Open, Delivered, Returning, Closed }
    enum Stage { None, Baton, Panel }

    struct Order {
        State state;
        Stage stage;
        uint8 votes;       // two bits per reviewer: who they named
        uint8 flags;
        uint8 covered;     // one bit per carrier with the price locked for this leg
        uint40 until;      // end of the return window, or the date a return is due back
        uint40 respondBy;  // the current holder's or panel's deadline
        uint40 lastAt;     // signing time of the last receipt that counted
        address holder;    // who holds the baton in a case
        uint32 returnWeight;
        address carrier;   // who collected the return and closed the box again
        address returnSeal;
        address funder;    // who advanced the seller's money
        uint96 owed;       // advance still to be repaid to the funder
        uint32[5] spent;   // seconds each person has held the baton in this case: seller, then carriers
    }

    /// @notice What a carrier or a seller has here. All of it fits one storage slot, so a public
    /// record of every parcel costs nothing extra.
    struct Account {
        uint96 bond;
        uint96 locked;  // the part of the bond that is covering parcels right now, never more than the bond
        uint32 carried; // parcels that arrived, at the buyer or back at the seller
        uint32 faults;  // times this party was found responsible
    }

    struct Device { address operator; uint40 revokedAt; }

    uint8 private constant NAMED_HOLDER = 1;
    uint8 private constant NAMED_SELLER = 2;
    uint8 private constant NAMED_BUYER = 3;

    uint8 private constant OPENED_AT_DOOR = 1; // buyer checked the contents on delivery
    uint8 private constant CLAIMED = 2;        // buyer already used their one panel claim
    uint8 private constant ACCUSED = 4;        // whole seal, wrong contents
    uint8 private constant ESCALATED = 8;      // the holder asked for the panel

    uint256 public constant MAX_ROUTE = 4;
    /// @dev Nobody can tie up someone's money for years by hiding a long window in the terms.
    uint256 public constant MAX_WINDOW = 90 days;

    IERC20 public immutable token;
    /// @notice Shortest window any order may set. A day in production, seconds for a live demo.
    uint32 public immutable minWindow;

    mapping(bytes32 id => Order) private _orders;
    mapping(address party => Account) private _accounts;
    /// @notice How many early payments a seller's bond still stands behind.
    mapping(address seller => uint256) public funded;
    mapping(address device => Device) public devices;
    mapping(address party => uint256) public credit;

    event Opened(bytes32 indexed id, address indexed seller, address indexed buyer, Terms terms);
    event Cancelled(bytes32 indexed id);
    event Delivered(
        bytes32 indexed id, address indexed from, uint40 until, bool openedAtDoor, uint96 cash, bytes32 evidence
    );
    event Advanced(bytes32 indexed id, address indexed funder, uint256 amount);
    event Finalized(bytes32 indexed id, address indexed paidTo, uint256 amount);
    event ReturnCollected(
        bytes32 indexed id, address indexed carrier, address newSeal, uint40 dueBy, uint96 cash, bytes32 evidence
    );
    event ReturnReceived(bytes32 indexed id);
    event CaseOpened(bytes32 indexed id, address indexed holder, uint40 respondBy);
    event Passed(bytes32 indexed id, address indexed from, address indexed to, uint40 at, bytes32 evidence);
    event WrongContents(bytes32 indexed id, address indexed sealedBy, address reportedBy, bytes32 evidence);
    event PanelCalled(bytes32 indexed id, address indexed accused, address indexed by, uint40 closesAt, bytes32 evidence);
    event Voted(bytes32 indexed id, address indexed reviewer, address indexed responsible);
    event Resolved(bytes32 indexed id, address indexed responsible, uint256 toBuyer, uint256 fromBond);
    event BondAdded(address indexed party, uint256 amount);
    event BondWithdrawn(address indexed party, uint256 amount);
    event DeviceAdded(address indexed operator, address indexed device);
    event DeviceRevoked(address indexed operator, address indexed device, uint40 at);
    event Credited(address indexed to, uint256 amount);

    error BadTerms(string what);
    error BadSignature(string who);
    error WrongState();
    error TooEarly();
    error TooLate();
    error NotOnRoute(address party);
    error BondTooLow(address party);
    error BadReceipt(string why);
    error NotAllowed();

    constructor(IERC20 token_, uint32 minWindow_) EIP712("Baton", "1") {
        token = token_;
        minWindow = minWindow_;
    }

    // ───────────────────────────── Buying ─────────────────────────────

    /// @notice Start an order on terms that the seller and every carrier signed. The buyer pays now,
    /// or at the door if the terms say cash.
    /// @dev The buyer signs once. If they pay now, the payment nonce is the order id, so the same
    /// signature pays and accepts these exact terms, including the route and the panel. If they pay
    /// at the door, they sign the order id itself and `validBefore` is not used.
    function open(
        Terms calldata t,
        bytes calldata sellerSig,
        bytes[] calldata carrierSigs,
        uint256 validBefore,
        bytes calldata buyerSig
    ) external nonReentrant {
        bytes32 id = orderId(t);
        Order storage o = _orders[id];
        if (o.state != State.None) revert WrongState();
        _checkTerms(t);
        if (!_signedBy(t.seller, id, sellerSig, block.timestamp)) revert BadSignature("seller");
        // Without this, anyone could name a rival carrier in fake orders and tie up its bond.
        if (carrierSigs.length != t.route.length) revert BadSignature("carrier");
        for (uint256 i; i < t.route.length; ++i) {
            if (!_signedBy(t.route[i], id, carrierSigs[i], block.timestamp)) revert BadSignature("carrier");
        }
        o.state = State.Open;
        _lock(t, o, address(0));
        if (!t.cash) _pull(t.buyer, t.price, validBefore, id, buyerSig);
        else if (!_signedBy(t.buyer, id, buyerSig, block.timestamp)) revert BadSignature("buyer");
        emit Opened(id, t.seller, t.buyer, t);
    }

    /// @notice The seller gives up on the order and the buyer gets back everything they paid.
    function cancel(Terms calldata t, bytes calldata sellerSig) external nonReentrant {
        (bytes32 id, Order storage o) = _load(t);
        if (o.state != State.Open || o.stage == Stage.Panel) revert WrongState();
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(Hashes.CANCEL, id)));
        if (!_signedBy(t.seller, digest, sellerSig, block.timestamp)) revert BadSignature("seller");
        o.state = State.Closed;
        o.stage = Stage.None;
        _unlock(t, o, false);
        emit Cancelled(id);
        if (!t.cash) _pay(t.buyer, t.price);
    }

    /// @notice The buyer signed for the parcel. This starts the return window. It also ends a case
    /// at once, because the buyer's own signature matters more than any gap before it.
    function confirmDelivery(Terms calldata t, Receipt calldata x) external nonReentrant {
        (bytes32 id, Order storage o) = _load(t);
        if (o.state != State.Open || o.stage == Stage.Panel) revert WrongState();
        Handover calldata h = x.h;
        if (h.to != t.buyer) revert BadReceipt("not signed by the buyer");
        if (h.from != t.seller || t.cash) _seat(t, h.from);
        _checkGood(t, id, o, x, t.seal, t.weight);

        o.state = State.Delivered;
        o.stage = Stage.None;
        o.until = uint40(block.timestamp) + t.returnWindow;
        o.lastAt = h.at;
        if (h.contents == Hashes.MATCH) o.flags |= OPENED_AT_DOOR;
        _unlock(t, o, true);
        // The carrier has the banknotes now, so the same amount leaves the carrier's bond and waits
        // here like any other payment. It was locked until a moment ago, so it is always all there.
        if (t.cash) _take(h.from, t.price);
        emit Delivered(id, h.from, o.until, h.contents == Hashes.MATCH, h.cash, h.evidence);
    }

    /// @notice Pay the seller now, at the discount the seller chose, and collect the full
    /// price when the return window ends. The buyer's money never leaves escrow early:
    /// the funder takes the waiting time and the return risk.
    function advance(Terms calldata t, address funder, uint256 validBefore, bytes calldata funderSig)
        external
        nonReentrant
    {
        (bytes32 id, Order storage o) = _load(t);
        if (o.state != State.Delivered || o.stage != Stage.None || o.funder != address(0)) revert WrongState();
        if (block.timestamp > o.until) revert TooLate();
        uint256 amount = advanceAmount(t);
        o.funder = funder;
        o.owed = uint96(amount);
        ++funded[t.seller];
        _pull(funder, amount, validBefore, advanceNonce(id), funderSig);
        emit Advanced(id, funder, amount);
        _pay(t.seller, amount);
    }

    /// @notice After a quiet return window, pay whoever is owed the price.
    function finalize(Terms calldata t) external nonReentrant {
        (bytes32 id, Order storage o) = _load(t);
        if (o.state != State.Delivered || o.stage != Stage.None) revert WrongState();
        if (block.timestamp <= o.until) revert TooEarly();
        o.state = State.Closed;
        address to = t.seller;
        if (o.funder != address(0)) {
            to = o.funder;
            --funded[t.seller];
        }
        emit Finalized(id, to, t.price);
        _pay(to, t.price);
    }

    // ───────────────────────────── Returns ─────────────────────────────

    /// @notice A carrier opened the box, checked the item and closed it with a new seal.
    /// The buyer has passed the baton, so the buyer is refunded at the door. If the carrier gives
    /// the money back in banknotes, the carrier is the one who is repaid here, into its bond.
    function collectReturn(Terms calldata t, Receipt calldata x) external nonReentrant {
        (bytes32 id, Order storage o) = _load(t);
        if (o.state != State.Delivered || o.stage != Stage.None) revert WrongState();
        if (block.timestamp > o.until) revert TooLate();
        Handover calldata h = x.h;
        if (h.order != id || h.from != t.buyer) revert BadReceipt("wrong parcel");
        if (h.at <= o.lastAt) revert BadReceipt("older than the last receipt");
        if (h.contents != Hashes.MATCH) revert BadReceipt("item not checked");
        if (h.newSeal == address(0) || h.newSeal == t.seal) revert BadReceipt("needs a new seal");
        if (h.cash != 0 && h.cash != t.price) revert BadReceipt("cash does not match");
        _seat(t, h.to);
        _checkSignatures(x, h.newSeal);

        _repayFunder(t, o);
        if (h.cash != 0) _accounts[h.to].bond += t.price;
        else _pay(t.buyer, t.price);
        // The way back is covered like the way out. A carrier who no longer has the money for it
        // is left out, so one carrier's empty bond can never stop a buyer from returning.
        _lock(t, o, h.to);
        o.state = State.Returning;
        o.until = uint40(block.timestamp) + t.returnTransit;
        o.lastAt = h.at;
        o.flags = 0;
        o.returnWeight = h.weight;
        o.carrier = h.to;
        o.returnSeal = h.newSeal;
        emit ReturnCollected(id, h.to, h.newSeal, o.until, h.cash, h.evidence);
    }

    /// @notice The seller signed for the returned item. Nobody owes anything.
    function confirmReturn(Terms calldata t, Receipt calldata x) external nonReentrant {
        (bytes32 id, Order storage o) = _load(t);
        if (o.state != State.Returning || o.stage == Stage.Panel) revert WrongState();
        if (x.h.to != t.seller) revert BadReceipt("not signed by the seller");
        _seat(t, x.h.from);
        _checkGood(t, id, o, x, o.returnSeal, o.returnWeight);
        o.state = State.Closed;
        o.stage = Stage.None;
        _unlock(t, o, true);
        emit ReturnReceived(id);
    }

    // ───────────────────────────── Disputes ─────────────────────────────

    /// @notice The parcel is late. Start asking who has it.
    function openCase(Terms calldata t) external {
        (bytes32 id, Order storage o) = _load(t);
        if (o.stage != Stage.None) revert WrongState();
        if (o.state == State.Open) {
            if (block.timestamp <= t.deliverBy) revert TooEarly();
            _giveBaton(t, id, o, t.seller);
        } else if (o.state == State.Returning) {
            if (block.timestamp <= o.until) revert TooEarly();
            _giveBaton(t, id, o, o.carrier);
        } else {
            revert WrongState();
        }
    }

    /// @notice Present receipts that move the baton along. One transaction can carry the whole chain.
    ///
    /// Everyone has one clock for the whole case, as in chess. Showing a receipt stops it, and
    /// getting the baton back starts it again where it stopped. A box can go back and forth many
    /// times, so a thief may have a pile of old receipts. Showing them only uses up the thief's own
    /// time, never an honest person's turn. Whoever answers with their newest receipt is asked once.
    function pass(Terms calldata t, Receipt[] calldata xs) external nonReentrant {
        (bytes32 id, Order storage o) = _load(t);
        if (o.stage != Stage.Baton) revert WrongState();
        if (block.timestamp > o.respondBy) revert TooLate();
        o.spent[_player(t, o.holder)] = t.response - uint32(o.respondBy - block.timestamp);
        bool forward = o.state == State.Open;
        address seal = forward ? t.seal : o.returnSeal;
        uint32 weight = forward ? t.weight : o.returnWeight;

        for (uint256 i; i < xs.length; ++i) {
            Handover calldata h = xs[i].h;
            if (h.from != o.holder) revert BadReceipt("not from the holder");
            // Only carriers with the price locked, or the seller when a parcel is sent back, can
            // take the baton. A thief cannot pass the blame to a friend with no money.
            if (!(forward && h.to == t.seller) && (uint256(o.covered) >> _seat(t, h.to)) & 1 == 0) {
                revert BondTooLow(h.to);
            }
            _checkGood(t, id, o, xs[i], seal, weight);
            o.lastAt = h.at;
            o.holder = h.to;
            emit Passed(id, h.from, h.to, h.at, h.evidence);
        }
        o.respondBy = uint40(block.timestamp) + t.response - o.spent[_player(t, o.holder)];
    }

    /// @notice The seal was whole but the item inside was wrong, and both people at that
    /// handover signed to say so. No carrier could have done that, so the baton goes to
    /// whoever closed the box.
    function reportWrongContents(Terms calldata t, Receipt calldata x) external nonReentrant {
        (bytes32 id, Order storage o) = _load(t);
        if (o.stage == Stage.Panel || o.flags & ACCUSED != 0) revert WrongState();
        Handover calldata h = x.h;
        if (h.contents != Hashes.WRONG) revert BadReceipt("contents not reported wrong");
        _seat(t, h.from);

        address sealedBy;
        address seal;
        if (o.state == State.Open) {
            if (h.to != t.buyer) revert BadReceipt("not signed by the buyer");
            (sealedBy, seal) = (t.seller, t.seal);
        } else if (o.state == State.Returning) {
            if (h.to != t.seller) revert BadReceipt("not signed by the seller");
            (sealedBy, seal) = (o.carrier, o.returnSeal);
        } else {
            revert WrongState();
        }
        if (h.order != id) revert BadReceipt("wrong parcel");
        if (h.at <= o.lastAt) revert BadReceipt("older than the last receipt");
        if (h.cash != 0) revert BadReceipt("cash does not match");
        _checkSignatures(x, seal);
        o.flags |= ACCUSED;
        o.lastAt = h.at;
        emit WrongContents(id, sealedBy, h.to, h.evidence);
        _giveBaton(t, id, o, sealedBy);
    }

    /// @notice The buyer accepted a sealed box, opened it alone and found the wrong item.
    /// No receipt can settle this, so the agreed panel decides. The buyer pays the fee up
    /// front and gets it back from the seller's bond if the panel agrees.
    function claimToPanel(Terms calldata t, bytes32 evidence, uint256 validBefore, bytes calldata buyerSig)
        external
        nonReentrant
    {
        (bytes32 id, Order storage o) = _load(t);
        if (o.state != State.Delivered || o.stage != Stage.None) revert WrongState();
        if (block.timestamp > o.until) revert TooLate();
        if (o.flags & (OPENED_AT_DOOR | CLAIMED) != 0) revert NotAllowed();
        o.flags |= CLAIMED;
        o.holder = t.seller;
        _pull(t.buyer, t.panelFee, validBefore, claimNonce(id, evidence), buyerSig);
        _callPanel(t, id, o, t.buyer, evidence);
    }

    /// @notice Whoever holds the baton can ask the panel to look, for example when the next
    /// person refuses to sign for a good parcel. The fee comes out of the free part of their bond.
    function escalate(Terms calldata t, bytes32 evidence, bytes calldata sig) external nonReentrant {
        (bytes32 id, Order storage o) = _load(t);
        if (o.stage != Stage.Baton) revert WrongState();
        if (block.timestamp > o.respondBy) revert TooLate();
        address holder = o.holder;
        bytes32 digest = _hashTypedDataV4(keccak256(abi.encode(Hashes.ESCALATE, id, holder, evidence)));
        if (!_signedBy(holder, digest, sig, block.timestamp)) revert BadSignature("holder");
        if (_take(holder, t.panelFee) != t.panelFee) revert BondTooLow(holder);
        o.flags |= ESCALATED;
        _callPanel(t, id, o, holder, evidence);
    }

    /// @notice A reviewer's signed vote for who is responsible: whoever holds the baton, the
    /// seller, or the buyer. Two matching votes out of three decide.
    function vote(Terms calldata t, uint256 seat, address responsible, bytes calldata sig) external nonReentrant {
        (bytes32 id, Order storage o) = _load(t);
        if (o.stage != Stage.Panel) revert WrongState();
        if (block.timestamp > o.respondBy) revert TooLate();
        address reviewer = t.panel[seat];
        if ((uint256(o.votes) >> (2 * seat)) & 3 != 0) revert NotAllowed();
        // The deadline is unique to this sitting, so a vote cannot be replayed in a later one.
        _onlySignedBy(
            reviewer, keccak256(abi.encode(Hashes.VOTE, id, o.holder, o.respondBy, responsible)), sig, "reviewer"
        );

        uint8 named;
        if (responsible == t.seller) named = NAMED_SELLER;
        else if (responsible == o.holder) named = NAMED_HOLDER;
        // The buyer can only lose money that is here. On a return they already have a carrier's
        // signature, and before a cash delivery they have paid nothing.
        else if (responsible == t.buyer && _holds(t, o.state)) named = NAMED_BUYER;
        else revert NotAllowed();

        uint8 before = o.votes;
        o.votes = before | uint8(uint256(named) << (2 * seat));
        emit Voted(id, reviewer, responsible);
        uint256 same = 3;
        for (uint256 i; i < 3; ++i) if (i != seat && (uint256(before) >> (2 * i)) & 3 == named) same = i;
        if (same == 3) return;

        _pay(t.panel[same], t.panelFee / 2);
        _pay(reviewer, t.panelFee - t.panelFee / 2);
        // If the seller caused this, their bond covers the fee. Buyers post no bond.
        if (responsible == t.seller && o.holder != t.seller) _pay(o.holder, _take(t.seller, t.panelFee));
        else if (responsible == t.seller && o.flags & ESCALATED == 0) _pay(t.buyer, _take(t.seller, t.panelFee));
        _settle(t, id, o, responsible);
    }

    /// @notice Time is up. A holder with no receipt is responsible. If the panel never agreed,
    /// the fee goes back and whoever called the panel has not made their case.
    function expire(Terms calldata t) external nonReentrant {
        (bytes32 id, Order storage o) = _load(t);
        if (o.stage == Stage.None) revert WrongState();
        if (block.timestamp <= o.respondBy) revert TooEarly();
        address responsible = o.holder;
        if (o.stage == Stage.Panel) {
            address caller = o.flags & ESCALATED != 0 ? o.holder : t.buyer;
            responsible = caller;
            _pay(caller, t.panelFee);
        }
        _settle(t, id, o, responsible);
    }

    // ───────────────────────────── Bonds and scanners ─────────────────────────────

    /// @notice Put up a bond with one signature.
    function addBond(address party, uint256 amount, uint256 validBefore, bytes32 salt, bytes calldata sig)
        external
        nonReentrant
    {
        _accounts[party].bond += SafeCast.toUint96(amount);
        _pull(party, amount, validBefore, bondNonce(salt), sig);
        emit BondAdded(party, amount);
    }

    /// @notice The same for a contract that holds the bond of a carrier, such as a company wallet
    /// or a pool of backers. It approves the token and calls this.
    function depositBond(uint256 amount) external nonReentrant {
        _accounts[msg.sender].bond += SafeCast.toUint96(amount);
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit BondAdded(msg.sender, amount);
    }

    /// @notice Take out any part of a bond that is not covering a parcel or an early payment. It goes
    /// to its owner and nobody else, so anyone may bring the owner's signature. A contract that owns
    /// a bond calls this itself and needs none.
    function withdrawBond(address party, uint256 amount, bytes calldata sig) external nonReentrant {
        if (msg.sender != party) {
            _onlySignedBy(party, keccak256(abi.encode(Hashes.WITHDRAW, party, amount, _useNonce(party))), sig, "owner");
        }
        if (funded[party] != 0) revert NotAllowed();
        if (amount == 0 || _take(party, amount) != amount) revert BondTooLow(party);
        emit BondWithdrawn(party, amount);
        _pay(party, amount);
    }

    /// @notice Let a scanner sign for its operator. The scanner signs too, so nobody
    /// can claim a device they do not control.
    function addDevice(address operator, address device, bytes calldata operatorSig, bytes calldata deviceSig)
        external
    {
        if (devices[device].operator != address(0) || operator == device) revert NotAllowed();
        bytes32 body = keccak256(abi.encode(Hashes.DEVICE, operator, device));
        _onlySignedBy(operator, body, operatorSig, "operator");
        _onlySignedBy(device, body, deviceSig, "device");
        devices[device].operator = operator;
        emit DeviceAdded(operator, device);
    }

    /// @notice Stop a lost or stolen scanner. Receipts it signed before this moment still count,
    /// so an operator cannot revoke a scanner to escape something it already signed for.
    function revokeDevice(address device, bytes calldata sig) external {
        Device storage d = devices[device];
        address operator = d.operator;
        if (operator == address(0) || d.revokedAt != 0) revert NotAllowed();
        if (msg.sender != operator) {
            _onlySignedBy(operator, keccak256(abi.encode(Hashes.REVOKE, device)), sig, "operator");
        }
        d.revokedAt = uint40(block.timestamp);
        emit DeviceRevoked(operator, device, d.revokedAt);
    }

    /// @notice Collect a payment that could not be delivered earlier.
    function withdrawCredit(address to) external nonReentrant {
        uint256 amount = credit[to];
        if (amount == 0) revert WrongState();
        credit[to] = 0;
        token.safeTransfer(to, amount);
    }

    // ───────────────────────────── Views ─────────────────────────────

    function orderId(Terms calldata t) public view returns (bytes32) {
        return _hashTypedDataV4(t.hash());
    }

    /// @notice What the giver and the receiver sign.
    function handoverDigest(Handover calldata h) external view returns (bytes32) {
        return _hashTypedDataV4(h.hash());
    }

    /// @notice What the tag in the seal signs.
    function tapDigest(Handover calldata h) external view returns (bytes32) {
        return _hashTypedDataV4(h.tap());
    }

    function getOrder(bytes32 id) external view returns (Order memory) {
        return _orders[id];
    }

    /// @notice The public record of a carrier or a seller, and the money behind it.
    function account(address party) external view returns (Account memory) {
        return _accounts[party];
    }

    function advanceAmount(Terms calldata t) public pure returns (uint256) {
        return uint256(t.price) - uint256(t.price) * t.feeBps / 10_000;
    }

    function advanceNonce(bytes32 id) public pure returns (bytes32) {
        return keccak256(abi.encode("advance", id));
    }

    function claimNonce(bytes32 id, bytes32 evidence) public pure returns (bytes32) {
        return keccak256(abi.encode("claim", id, evidence));
    }

    function bondNonce(bytes32 salt) public pure returns (bytes32) {
        return keccak256(abi.encode("bond", salt));
    }

    // ───────────────────────────── Internals ─────────────────────────────

    function _load(Terms calldata t) private view returns (bytes32 id, Order storage o) {
        id = orderId(t);
        o = _orders[id];
        if (o.state == State.None) revert WrongState();
    }

    function _checkTerms(Terms calldata t) private view {
        if (t.price == 0 || t.buyer == address(0) || t.seal == address(0)) revert BadTerms("empty field");
        if (t.buyer == t.seller) revert BadTerms("buyer is seller");
        if (t.feeBps > 2_000) revert BadTerms("fee above 20%");
        if (t.deliverBy <= block.timestamp || t.deliverBy > block.timestamp + MAX_WINDOW) {
            revert BadTerms("delivery date");
        }
        uint32[4] memory windows = [t.returnWindow, t.returnTransit, t.response, t.panelTime];
        for (uint256 i; i < 4; ++i) {
            if (windows[i] < minWindow || windows[i] > MAX_WINDOW) revert BadTerms("window length");
        }

        uint256 n = t.route.length;
        if (n == 0 || n > MAX_ROUTE) revert BadTerms("route length");
        for (uint256 i; i < n; ++i) {
            address c = t.route[i];
            if (c == t.seller || c == t.buyer || c == address(0)) revert BadTerms("carrier is a party");
            for (uint256 j; j < i; ++j) if (t.route[j] == c) revert BadTerms("carrier listed twice");
        }
        for (uint256 i; i < 3; ++i) {
            address p = t.panel[i];
            if (p == address(0) || p == t.seller || p == t.buyer) revert BadTerms("reviewer is a party");
            if (p == t.panel[(i + 1) % 3]) revert BadTerms("reviewer listed twice");
            for (uint256 j; j < n; ++j) if (t.route[j] == p) revert BadTerms("reviewer is a party");
        }
    }

    function _seat(Terms calldata t, address party) private pure returns (uint256) {
        for (uint256 i; i < t.route.length; ++i) if (t.route[i] == party) return i;
        revert NotOnRoute(party);
    }

    /// @dev Whether the buyer's money for this order is here right now.
    function _holds(Terms calldata t, State state) private pure returns (bool) {
        return state == State.Delivered || (state == State.Open && !t.cash);
    }

    /// @dev Whose clock it is: the seller's, or a carrier's by its place on the route.
    function _player(Terms calldata t, address who) private pure returns (uint256) {
        return who == t.seller ? 0 : _seat(t, who) + 1;
    }

    /// @dev Set the full price aside in the bond of everyone who may carry this leg. On the way
    /// out they must all have it. On the way back only `collector` must, and others are left out.
    function _lock(Terms calldata t, Order storage o, address collector) private {
        uint8 covered;
        for (uint256 i; i < t.route.length; ++i) {
            address c = t.route[i];
            Account storage a = _accounts[c];
            if (a.bond - a.locked >= t.price) {
                a.locked += t.price;
                covered |= uint8(uint256(1) << i);
            } else if (collector == address(0) || c == collector) {
                revert BondTooLow(c);
            }
        }
        o.covered = covered;
    }

    function _unlock(Terms calldata t, Order storage o, bool arrived) private {
        uint8 covered = o.covered;
        o.covered = 0;
        for (uint256 i; i < t.route.length; ++i) {
            if ((uint256(covered) >> i) & 1 == 0) continue;
            Account storage a = _accounts[t.route[i]];
            a.locked -= t.price;
            unchecked { if (arrived) ++a.carried; }
        }
    }

    /// @dev Good condition: the right seal answered, the weight fits, and nobody saw a wrong item.
    /// Strictly later signing times stop old receipts from moving the baton in circles.
    function _checkGood(
        Terms calldata t,
        bytes32 id,
        Order storage o,
        Receipt calldata x,
        address seal,
        uint32 weight
    ) private view {
        Handover calldata h = x.h;
        if (h.order != id || h.newSeal != address(0)) revert BadReceipt("wrong parcel");
        if (h.at <= o.lastAt) revert BadReceipt("older than the last receipt");
        uint256 gap = h.weight > weight ? h.weight - weight : weight - h.weight;
        if (gap > t.tolerance) revert BadReceipt("weight does not match");
        if (h.contents == Hashes.WRONG) revert BadReceipt("contents reported wrong");
        if (h.cash != (t.cash && h.to == t.buyer ? t.price : 0)) revert BadReceipt("cash does not match");
        _checkSignatures(x, seal);
    }

    /// @dev The tag in the seal signs the moment, and the giver and the receiver sign the facts.
    function _checkSignatures(Receipt calldata x, address seal) private view {
        Handover calldata h = x.h;
        if (h.contents > Hashes.WRONG) revert BadReceipt("unknown contents value");
        if (h.at > block.timestamp) revert BadReceipt("signed in the future");
        // A signature that makes no sense gives address zero, which is never a seal.
        (address tag,,) = ECDSA.tryRecover(_hashTypedDataV4(h.tap()), x.sealSig);
        if (tag != seal) revert BadSignature("seal");
        bytes32 digest = _hashTypedDataV4(h.hash());
        if (!_signedBy(h.from, digest, x.fromSig, h.at)) revert BadSignature("giver");
        if (!_signedBy(h.to, digest, x.toSig, h.at)) revert BadSignature("receiver");
    }

    /// @dev Signed by the party's own key, by one of its scanners, or by its contract wallet.
    function _signedBy(address party, bytes32 digest, bytes calldata sig, uint256 at) private view returns (bool) {
        (address signer, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, sig);
        if (err == ECDSA.RecoverError.NoError) {
            if (signer == party) return true;
            Device storage d = devices[signer];
            if (d.operator == party && (d.revokedAt == 0 || at <= d.revokedAt)) return true;
        }
        return party.code.length != 0 && SignatureChecker.isValidSignatureNow(party, digest, sig);
    }

    /// @dev Signed by the party itself. None of its scanners will do.
    function _onlySignedBy(address party, bytes32 body, bytes calldata sig, string memory who) private view {
        if (!SignatureChecker.isValidSignatureNow(party, _hashTypedDataV4(body), sig)) revert BadSignature(who);
    }

    function _giveBaton(Terms calldata t, bytes32 id, Order storage o, address holder) private {
        o.stage = Stage.Baton;
        o.holder = holder;
        delete o.spent;
        o.respondBy = uint40(block.timestamp) + t.response;
        emit CaseOpened(id, holder, o.respondBy);
    }

    function _callPanel(Terms calldata t, bytes32 id, Order storage o, address by, bytes32 evidence) private {
        o.stage = Stage.Panel;
        o.votes = 0;
        o.respondBy = uint40(block.timestamp) + t.panelTime;
        emit PanelCalled(id, o.holder, by, o.respondBy, evidence);
    }

    /// @dev Move the money once we know who is responsible.
    function _settle(Terms calldata t, bytes32 id, Order storage o, address responsible) private {
        bool holds = _holds(t, o.state);
        o.stage = Stage.None;
        _unlock(t, o, false);

        if (responsible == t.buyer) {
            emit Resolved(id, responsible, 0, 0);
            // The buyer has the parcel. If it never came to a delivery, no return window was set,
            // so the seller can be paid at once.
            o.state = State.Delivered;
            return;
        }

        unchecked { ++_accounts[responsible].faults; }
        o.state = State.Closed;
        // The price was locked for this order and has just been released, so it is always all there.
        uint256 taken = responsible == t.seller ? 0 : _take(responsible, t.price);
        emit Resolved(id, responsible, holds ? t.price : 0, taken);
        // Otherwise the buyer was already refunded at the door, or never paid.
        if (holds) {
            _repayFunder(t, o);
            _pay(t.buyer, t.price);
        }
        _paySellerSide(t, o, taken);
    }

    /// @dev If someone had advanced the seller's money and the sale is off, the seller repays them
    /// from bond.
    function _repayFunder(Terms calldata t, Order storage o) private {
        if (o.funder == address(0)) return;
        --funded[t.seller];
        uint256 repaid = _take(t.seller, o.owed);
        o.owed -= uint96(repaid);
        _pay(o.funder, repaid);
    }

    function _paySellerSide(Terms calldata t, Order storage o, uint256 amount) private {
        uint256 first = amount < o.owed ? amount : o.owed;
        o.owed -= uint96(first);
        _pay(o.funder, first);
        _pay(t.seller, amount - first);
    }

    /// @dev Takes up to `amount` from the free part of a bond. The part that covers other parcels
    /// is never touched, whoever is asking and whatever the debt is for.
    function _take(address party, uint256 amount) private returns (uint256 taken) {
        Account storage a = _accounts[party];
        uint256 free = a.bond - a.locked;
        taken = amount < free ? amount : free;
        a.bond -= uint96(taken);
    }

    function _pull(address from, uint256 amount, uint256 validBefore, bytes32 nonce, bytes calldata sig) private {
        IERC3009(address(token)).receiveWithAuthorization(from, address(this), amount, 0, validBefore, nonce, sig);
    }

    /// @dev A recipient that cannot receive must not freeze everyone else's order.
    function _pay(address to, uint256 amount) private {
        if (amount == 0) return;
        if (!token.trySafeTransfer(to, amount)) {
            credit[to] += amount;
            emit Credited(to, amount);
        }
    }
}
