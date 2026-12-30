// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Nonces} from "@openzeppelin/contracts/utils/Nonces.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Baton} from "./Baton.sol";
import {IERC3009} from "./IERC3009.sol";

/// @title Pool
/// @notice A bond for a carrier who has little money, put up by anyone who trusts them.
///
/// Baton asks every carrier to cover the full price of a parcel. That would leave the work to big
/// companies. A pool lets a person with one bike carry a phone, because other people stand behind
/// them and earn rent for it.
///
/// To Baton the pool is the carrier. It is on the route, its bond covers the parcels, the carrier
/// signs for it, and the public record belongs to it. Baton needed no change for this.
///
/// The carrier's own stake always goes first. It pays the backers their rent every second, and it
/// pays for a lost parcel before any backer does. When it is too small, new backers are refused, and
/// anyone can take the free money off the road so that no new parcel is covered by it.
///
/// Backing somebody is a risk. A carrier who works with a dishonest seller can lose a parcel on
/// purpose. That is what the stake, the record and the rent are for.
contract Pool is ERC20, EIP712, Nonces, ReentrancyGuardTransient, IERC1271 {
    using SafeERC20 for IERC20;

    /// @notice The carrier's own stake must be at least a tenth of what the backers have here.
    uint256 public constant STAKE_PART = 10;
    bytes32 private constant LEAVE = keccak256("Leave(address who,uint256 nonce)");
    bytes32 private constant UNSTAKE = keccak256("Unstake(uint256 amount,uint256 nonce)");

    Baton public immutable baton;
    IERC20 public immutable token;
    address public immutable carrier;
    /// @notice Rent the carrier pays its backers, in hundredths of a percent a year.
    uint256 public immutable rate;
    /// @notice How long a backer has to wait before leaving, so nobody can run from a loss they see coming.
    uint256 public immutable notice;

    uint256 private _owed; // what the backers are owed, with rent up to `_since`
    uint256 private _since;
    /// @notice When a backer who gave notice may take their money out. They then have as long as the
    /// notice itself, so nobody can keep a door open just in case.
    mapping(address backer => uint256) public leavingAt;

    event Backed(address indexed backer, uint256 amount, uint256 shares);
    event Staked(address indexed from, uint256 amount);
    event Unstaked(uint256 amount);
    event Leaving(address indexed backer, uint256 at);
    event Left(address indexed backer, uint256 amount);

    error StakeTooLow();
    error LossesFirst();
    error BadSignature();
    error TooEarly();
    error TooLate();

    constructor(Baton baton_, address carrier_, uint256 rate_, uint256 notice_)
        ERC20("Baton pool", "BACK")
        EIP712("Baton pool", "1")
    {
        (baton, token, carrier, rate, notice) = (baton_, baton_.token(), carrier_, rate_, notice_);
        _since = block.timestamp;
        token.forceApprove(address(baton_), type(uint256).max);
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    // ───────────────────────────── Money in ─────────────────────────────

    /// @notice Stand behind the carrier. One signature pays, and its nonce says what for.
    function back(address from, uint256 amount, uint256 validBefore, bytes32 salt, bytes calldata sig)
        external
        nonReentrant
    {
        _addRent();
        if (worth() < _owed) revert LossesFirst();
        uint256 shares = totalSupply() == 0 ? amount : Math.mulDiv(amount, totalSupply(), _owed);
        _pull(from, amount, validBefore, backNonce(salt), sig);
        _owed += amount;
        _mint(from, shares);
        if (!staked()) revert StakeTooLow();
        emit Backed(from, amount, shares);
        _tidy();
    }

    /// @notice Add to the carrier's own stake.
    function stake(address from, uint256 amount, uint256 validBefore, bytes32 salt, bytes calldata sig)
        external
        nonReentrant
    {
        _pull(from, amount, validBefore, stakeNonce(salt), sig);
        emit Staked(from, amount);
        _tidy();
    }

    // ───────────────────────────── Money out ─────────────────────────────

    /// @notice A backer gives notice. Their money keeps earning, and keeps its risk, until they take it.
    function leave(address who, bytes calldata sig) external {
        _check(who, keccak256(abi.encode(LEAVE, who, _useNonce(who))), sig);
        leavingAt[who] = block.timestamp + notice;
        emit Leaving(who, leavingAt[who]);
    }

    /// @notice Pay out a backer whose notice is over. Money that is covering a parcel cannot leave,
    /// so this may have to wait for a delivery.
    function takeOut(address who) external nonReentrant {
        uint256 at = leavingAt[who];
        if (at == 0 || block.timestamp < at) revert TooEarly();
        if (block.timestamp > at + notice) revert TooLate();
        delete leavingAt[who];
        _addRent();
        uint256 shares = balanceOf(who);
        uint256 amount = Math.mulDiv(theirs(), shares, totalSupply());
        _owed -= Math.mulDiv(_owed, shares, totalSupply());
        _burn(who, shares);
        emit Left(who, amount);
        _payOut(who, amount);
    }

    /// @notice The carrier takes back what is above the smallest stake allowed.
    function unstake(uint256 amount, bytes calldata sig) external nonReentrant {
        _check(carrier, keccak256(abi.encode(UNSTAKE, amount, _useNonce(carrier))), sig);
        emit Unstaked(amount);
        _payOut(carrier, amount);
        if (!staked()) revert StakeTooLow();
    }

    /// @notice Put the money where it belongs: behind parcels while the carrier has enough of its own
    /// at stake, and out of reach of new parcels when it does not. Anyone may call this.
    function tidy() external nonReentrant {
        _tidy();
    }

    // ───────────────────────────── Views ─────────────────────────────

    /// @notice The carrier signs for the pool.
    function isValidSignature(bytes32 digest, bytes calldata signature) external view returns (bytes4) {
        bool good = SignatureChecker.isValidSignatureNow(carrier, digest, signature);
        return good ? IERC1271.isValidSignature.selector : bytes4(0xffffffff);
    }

    /// @notice All the money here, behind parcels or not.
    function worth() public view returns (uint256) {
        return baton.account(address(this)).bond + token.balanceOf(address(this));
    }

    /// @notice What the backers are owed right now, rent included.
    function owed() public view returns (uint256) {
        return _owed + Math.mulDiv(_owed, rate * (block.timestamp - _since), 10_000 * 365 days);
    }

    /// @notice The backers' part. They are paid before the carrier, but never more than there is.
    function theirs() public view returns (uint256) {
        return Math.min(owed(), worth());
    }

    /// @notice The carrier's own stake: whatever is left after the backers.
    function own() public view returns (uint256) {
        return worth() - theirs();
    }

    function staked() public view returns (bool) {
        return own() * STAKE_PART >= theirs();
    }

    function valueOf(address who) external view returns (uint256) {
        return totalSupply() == 0 ? 0 : Math.mulDiv(theirs(), balanceOf(who), totalSupply());
    }

    function backNonce(bytes32 salt) public pure returns (bytes32) {
        return keccak256(abi.encode("back", salt));
    }

    function stakeNonce(bytes32 salt) public pure returns (bytes32) {
        return keccak256(abi.encode("stake", salt));
    }

    // ───────────────────────────── Internals ─────────────────────────────

    function _addRent() private {
        _owed = owed();
        _since = block.timestamp;
    }

    function _tidy() private {
        if (staked()) {
            uint256 here = token.balanceOf(address(this));
            if (here != 0) baton.depositBond(here);
        } else {
            Baton.Account memory a = baton.account(address(this));
            if (a.bond != a.locked) baton.withdrawBond(address(this), a.bond - a.locked, "");
        }
    }

    function _payOut(address to, uint256 amount) private {
        uint256 here = token.balanceOf(address(this));
        if (here < amount) baton.withdrawBond(address(this), amount - here, "");
        token.safeTransfer(to, amount);
    }

    function _check(address who, bytes32 body, bytes calldata sig) private view {
        if (!SignatureChecker.isValidSignatureNow(who, _hashTypedDataV4(body), sig)) revert BadSignature();
    }

    function _pull(address from, uint256 amount, uint256 validBefore, bytes32 nonce, bytes calldata sig) private {
        IERC3009(address(token)).receiveWithAuthorization(from, address(this), amount, 0, validBefore, nonce, sig);
    }
}

/// @title Pools
/// @notice Anyone can start a pool for a carrier. There is one for each carrier and rent.
contract Pools {
    Baton public immutable baton;
    uint256 public immutable notice;

    /// @notice Whether a pool was made here, so nobody can be tricked into backing a trap.
    mapping(address pool => bool) public isPool;
    mapping(address carrier => mapping(uint256 rate => Pool)) public poolOf;

    event Started(address indexed pool, address indexed carrier, uint256 rate);

    error RateTooHigh();
    error AlreadyStarted();

    constructor(Baton baton_, uint256 notice_) {
        (baton, notice) = (baton_, notice_);
    }

    function start(address carrier, uint256 rate) external returns (Pool pool) {
        if (rate > 10_000) revert RateTooHigh();
        if (address(poolOf[carrier][rate]) != address(0)) revert AlreadyStarted();
        pool = poolOf[carrier][rate] = new Pool(baton, carrier, rate, notice);
        isPool[address(pool)] = true;
        emit Started(address(pool), carrier, rate);
    }
}
