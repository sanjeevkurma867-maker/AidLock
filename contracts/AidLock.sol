// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// One funded round, one batch per partner. For test networks only.
contract AidLock {
    address public immutable sponsor;
    address public immutable issuer;
    uint256 public immutable deadline;
    uint256 public immutable reviewDeadline;
    uint256 public immutable price;
    uint256 public immutable deposit;
    uint256 public available;
    uint256 public reserved;
    uint256 public paid;
    uint256 public refunded;

    struct Batch { uint256 amount; bytes32 receipt; uint8 votes; bool settled; bool released; }
    enum Delivery { Standard, Awaiting, Disputed, Confirmed }
    mapping(bytes32 => Delivery) public delivery;
    // Gross sealed amounts stay immutable. Track outstanding protected units separately.
    mapping(address => uint256) public unconfirmed;
    event DeliveryRequired(bytes32 indexed voucher);
    event DeliveryDisputed(bytes32 indexed voucher, address indexed ngo);
    event DeliveryConfirmed(bytes32 indexed voucher, address indexed ngo, bytes32 receipt);
    mapping(address => bool) public partner;
    mapping(address => bool) public reviewer;
    mapping(bytes32 => address) public holder;
    mapping(bytes32 => mapping(address => uint256)) public consentUntil;
    mapping(bytes32 => mapping(address => uint256)) public consentNonce;
    mapping(bytes32 => address) public redeemedBy;
    mapping(address => Batch) public batches;
    mapping(address => mapping(address => bool)) public voted;

    event Issued(bytes32 indexed voucher, address indexed recipient);
    event Consent(bytes32 indexed voucher, address indexed ngo, uint256 until);
    event Redeemed(bytes32 indexed voucher, address indexed ngo, uint256 amount);
    event Sealed(address indexed ngo, bytes32 receipt, uint256 amount);
    event Approved(address indexed ngo, address indexed reviewerAddress, bytes32 receipt);
    event Paid(address indexed ngo, uint256 amount);
    event ReserveReleased(address indexed ngo, uint256 amount);
    event Refunded(uint256 amount);

    constructor(address[6] memory roles, uint256 unitPrice, uint256 end) payable {
        require(unitPrice > 0 && msg.value >= unitPrice && end > block.timestamp, "campaign");
        for(uint256 i; i<6; ++i) {
            require(roles[i]!=address(0) && roles[i]!=msg.sender, "invalid role");
            for(uint256 j; j<i; ++j) require(roles[i]!=roles[j], "duplicate role");
            if(i<2) partner[roles[i]]=true;
            else if(i<5) reviewer[roles[i]]=true;
        }
        issuer=roles[5];
        sponsor=msg.sender;
        price=unitPrice;
        deadline=end;
        reviewDeadline=end + 1 days;
        deposit=available=msg.value;
    }

    function issue(bytes32 id, address recipient) public {
        require(msg.sender==issuer && block.timestamp<deadline, "issuer or deadline");
        require(id!=0 && holder[id]==address(0) && recipient!=address(0), "invalid voucher");
        holder[id]=recipient;
        emit Issued(id,recipient);
    }

    function issueProtected(bytes32 id, address recipient) external {
        issue(id, recipient);
        delivery[id] = Delivery.Awaiting;
        emit DeliveryRequired(id);
    }

    // Setting until to zero revokes consent before redemption.
    function authorize(bytes32 id, address ngo, uint256 until) external {
        _authorize(id, ngo, until, msg.sender);
    }

    // One sequence per voucher/NGO. Direct updates also invalidate older signatures.
    function authorizeSigned(bytes32 id, address ngo, uint256 until, uint8 v, bytes32 r, bytes32 s) external {
        bytes32 domain = keccak256(abi.encode(
            keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
            keccak256("AidLock Consent"), keccak256("1"), block.chainid, address(this)
        ));
        bytes32 message = keccak256(abi.encode(
            keccak256("Consent(bytes32 voucher,address ngo,uint256 until,uint256 nonce)"),
            id, ngo, until, consentNonce[id][ngo]
        ));
        address signer = ecrecover(keccak256(abi.encodePacked(hex"1901", domain, message)), v, r, s);
        _authorize(id, ngo, until, signer);
    }

    function _authorize(bytes32 id, address ngo, uint256 until, address signer) private {
        require(signer!=address(0) && holder[id]==signer && partner[ngo], "holder or partner");
        require(redeemedBy[id]==address(0) && block.timestamp<deadline, "inactive");
        require(until==0 || (until>block.timestamp && until<=deadline && until<=block.timestamp+15 minutes), "expiry");
        consentNonce[id][ngo]++;
        consentUntil[id][ngo]=until;
        emit Consent(id,ngo,until);
    }

    function redeem(bytes32 id) external {
        require(partner[msg.sender] && block.timestamp<deadline, "partner or deadline");
        require(consentUntil[id][msg.sender]>block.timestamp, "no consent");
        require(redeemedBy[id]==address(0), "already used");
        Batch storage b=batches[msg.sender];
        require(b.receipt==0 && available>=price, "sealed or insufficient");
        redeemedBy[id]=msg.sender;
        available-=price;
        reserved+=price;
        b.amount+=price;
        if (delivery[id] == Delivery.Awaiting) unconfirmed[msg.sender] += price;
        emit Redeemed(id,msg.sender,price);
    }

    // A dispute needs no receipt. Confirmation binds to the sealed receipt.
    // Including the prior state invalidates pending confirmations when a dispute opens.
    function deliverySigned(bytes32 id, bool received, uint8 v, bytes32 r, bytes32 s) external {
        address ngo = redeemedBy[id];
        Delivery prior = delivery[id];
        require(ngo != address(0) && block.timestamp < reviewDeadline, "delivery closed");
        require(prior == Delivery.Awaiting || (received && prior == Delivery.Disputed), "invalid transition");
        bytes32 evidence = received ? batches[ngo].receipt : bytes32(0);
        require(!received || evidence != 0, "seal first");
        bytes32 domain = keccak256(abi.encode(
            keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
            keccak256("AidLock Delivery"), keccak256("1"), block.chainid, address(this)
        ));
        bytes32 message = keccak256(abi.encode(
            keccak256("Delivery(bytes32 voucher,address ngo,bytes32 receipt,bool received,uint8 prior)"),
            id, ngo, evidence, received, uint8(prior)
        ));
        require(ecrecover(keccak256(abi.encodePacked(hex"1901", domain, message)), v, r, s) == holder[id], "holder only");
        if (received) {
            delivery[id] = Delivery.Confirmed;
            unconfirmed[ngo] -= price;
            emit DeliveryConfirmed(id, ngo, evidence);
        } else {
            delivery[id] = Delivery.Disputed;
            emit DeliveryDisputed(id, ngo);
        }
    }

    function seal(bytes32 receipt) external {
        require(block.timestamp < reviewDeadline, "review closed");
        Batch storage b=batches[msg.sender];
        require(b.amount>0 && b.receipt==0 && receipt!=0, "no open batch");
        b.receipt=receipt;
        emit Sealed(msg.sender,receipt,b.amount);
    }

    function approve(address ngo, bytes32 receipt) external {
        _approve(ngo, receipt, msg.sender);
    }

    // One immutable batch per NGO. Both approval paths share the same vote record.
    function approveSigned(address ngo, bytes32 receipt, uint8 v, bytes32 r, bytes32 s) external {
        bytes32 domain = keccak256(abi.encode(
            keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
            keccak256("AidLock Local Review"), keccak256("1"), block.chainid, address(this)
        ));
        bytes32 message = keccak256(abi.encode(
            keccak256("Approval(address ngo,bytes32 receipt,uint256 amountWei)"),
            ngo, receipt, batches[ngo].amount
        ));
        address signer = ecrecover(keccak256(abi.encodePacked(hex"1901", domain, message)), v, r, s);
        _approve(ngo, receipt, signer);
    }

    function _approve(address ngo, bytes32 receipt, address signer) private {
        Batch storage b=batches[ngo];
        require(block.timestamp < reviewDeadline, "review closed");
        require(reviewer[signer] && !voted[ngo][signer], "reviewer or duplicate");
        require(receipt!=0 && receipt==b.receipt && !b.settled, "invalid evidence");
        voted[ngo][signer]=true;
        b.votes++;
        emit Approved(ngo,signer,receipt);
    }

    function withdraw() external {
        Batch storage b=batches[msg.sender];
        require(b.votes>=2 && !b.settled, "not payable");
        uint256 held = unconfirmed[msg.sender];
        require(held == 0 || b.released, "holder confirmation pending");
        uint256 payout = b.amount - held;
        require(payout > 0, "no confirmed funds");
        b.settled=true;
        reserved-=payout;
        paid+=payout;
        emit Paid(msg.sender,payout);
        (bool ok,)=msg.sender.call{value:payout}("");
        require(ok,"transfer failed");
    }

    // Anyone may clear an abandoned claim. Only the sponsor can collect a refund.
    // Quorum protects the NGO even if withdrawal happens after the review window.
    function releaseExpired(address ngo) external {
        Batch storage b = batches[ngo];
        require(block.timestamp >= reviewDeadline, "review open");
        uint256 amount = b.votes < 2 ? b.amount : unconfirmed[ngo];
        require(amount > 0 && !b.released && !b.settled, "not releasable");
        b.released = true;
        reserved -= amount;
        available += amount;
        emit ReserveReleased(ngo, amount);
    }

    function refund() external {
        require(msg.sender==sponsor && block.timestamp>=deadline && available>0, "no refund");
        uint256 amount=available;
        available=0;
        refunded+=amount;
        emit Refunded(amount);
        (bool ok,)=msg.sender.call{value:amount}("");
        require(ok,"transfer failed");
    }
}
