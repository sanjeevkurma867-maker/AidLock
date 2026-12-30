// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

/// @notice Everything the seller offers, the carriers take on and the buyer pays for. The order id
/// is the hash of these terms, so the contract never has to store them.
struct Terms {
    address seller;
    address buyer; // a fresh key for each order, so purchases cannot be linked
    address seal; // the key inside the tamper-evident tag that closes the box
    uint96 price;
    bool cash; // the buyer pays the courier at the door instead of paying now
    uint16 feeBps; // discount the seller offers for being paid on delivery
    uint32 weight; // grams, sealed
    uint32 tolerance; // grams
    uint40 deliverBy;
    uint32 returnWindow; // seconds after delivery
    uint32 returnTransit; // seconds carriers have to bring a return back
    uint32 response; // seconds each holder has to show a receipt
    uint32 panelTime; // seconds the panel has to vote
    uint96 panelFee;
    bytes32 item; // salted hash of the product and serial number
    address[] route; // the only parties who may carry the parcel
    address[3] panel; // reviewers everyone accepts before money moves
    bytes32 salt;
}

/// @notice One parcel changing hands. The giver and the receiver sign the same facts.
struct Handover {
    bytes32 order;
    address from;
    address to;
    uint40 at;
    uint32 weight; // grams, read by the receiver
    uint8 contents; // not opened, matches, or wrong
    address newSeal; // set when the box was opened, checked and closed again
    uint96 cash; // banknotes that changed hands: from the buyer on delivery, to the buyer on a return
    bytes32 evidence; // hash of photos and readings kept off chain
}

/// @notice A handover and the three signatures that make it count.
struct Receipt {
    Handover h;
    /// The tag signs only the order, the two people and the moment. It has to, because it signs
    /// while it is whole. Nobody knows what is inside until the box is open, and by then the tag
    /// is broken and can never sign again.
    bytes sealSig;
    bytes fromSig;
    bytes toSig;
}

library Hashes {
    uint8 internal constant NOT_OPENED = 0;
    uint8 internal constant MATCH = 1;
    uint8 internal constant WRONG = 2;

    bytes32 internal constant TERMS = keccak256(
        "Terms(address seller,address buyer,address seal,uint96 price,bool cash,uint16 feeBps,uint32 weight,uint32 tolerance,uint40 deliverBy,uint32 returnWindow,uint32 returnTransit,uint32 response,uint32 panelTime,uint96 panelFee,bytes32 item,address[] route,address[3] panel,bytes32 salt)"
    );
    bytes32 internal constant HANDOVER = keccak256(
        "Handover(bytes32 order,address from,address to,uint40 at,uint32 weight,uint8 contents,address newSeal,uint96 cash,bytes32 evidence)"
    );
    bytes32 internal constant TAP = keccak256("Tap(bytes32 order,address from,address to,uint40 at)");
    bytes32 internal constant CANCEL = keccak256("Cancel(bytes32 order)");
    bytes32 internal constant ESCALATE = keccak256("Escalate(bytes32 order,address holder,bytes32 evidence)");
    bytes32 internal constant VOTE =
        keccak256("Vote(bytes32 order,address accused,uint40 closesAt,address responsible)");
    bytes32 internal constant DEVICE = keccak256("Device(address operator,address device)");
    bytes32 internal constant REVOKE = keccak256("Revoke(address device)");
    bytes32 internal constant WITHDRAW = keccak256("Withdraw(address party,uint256 amount,uint256 nonce)");

    function hash(Terms calldata t) internal pure returns (bytes32) {
        // Split in two because one call with this many fields exceeds the stack.
        return keccak256(
            bytes.concat(
                abi.encode(
                    TERMS, t.seller, t.buyer, t.seal, t.price, t.cash, t.feeBps, t.weight, t.tolerance, t.deliverBy
                ),
                abi.encode(
                    t.returnWindow,
                    t.returnTransit,
                    t.response,
                    t.panelTime,
                    t.panelFee,
                    t.item,
                    keccak256(abi.encodePacked(t.route)),
                    keccak256(abi.encodePacked(t.panel)),
                    t.salt
                )
            )
        );
    }

    function hash(Handover calldata h) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(HANDOVER, h.order, h.from, h.to, h.at, h.weight, h.contents, h.newSeal, h.cash, h.evidence)
        );
    }

    function tap(Handover calldata h) internal pure returns (bytes32) {
        return keccak256(abi.encode(TAP, h.order, h.from, h.to, h.at));
    }
}
