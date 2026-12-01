// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

contract PandaLZero is ERC721, Ownable2Step, ReentrancyGuard {
    uint256 public constant MAX_SUPPLY = 3333;
    uint256 public constant MAX_PER_WALLET = 100;
    uint256 public constant PRICE = 0.0007 ether;
    address public constant TREASURY = 0x5f395CAbBeBE9d65dC848111154f68173f8d36f2;
    uint256 public totalSupply;
    bool public mintOpen = true;
    mapping(address => uint256) public mintedBy;

    error MintClosed();
    error InvalidQuantity();
    error IncorrectPayment();
    error PaymentForwardFailed();
    error NoFunds();
    error WalletLimitExceeded();
    error SoldOut();

    event MintStatusChanged(bool open);

    constructor() ERC721("PandaLZero", "PZRO") Ownable(TREASURY) {}

    function setMintOpen(bool open) external onlyOwner {
        mintOpen = open;
        emit MintStatusChanged(open);
    }

    function mint(uint256 quantity) external payable nonReentrant {
        if (!mintOpen) revert MintClosed();
        if (quantity == 0 || quantity > MAX_PER_WALLET) revert InvalidQuantity();
        if (msg.value != PRICE * quantity) revert IncorrectPayment();
        uint256 walletTotal = mintedBy[msg.sender] + quantity;
        if (walletTotal > MAX_PER_WALLET) revert WalletLimitExceeded();

        uint256 first = totalSupply + 1;
        uint256 last = totalSupply + quantity;
        if (last > MAX_SUPPLY) revert SoldOut();
        mintedBy[msg.sender] = walletTotal;
        totalSupply = last;


        for (uint256 id = first; id <= last; ++id) {
            _safeMint(msg.sender, id);
        }
    }

    function withdraw() external onlyOwner nonReentrant {
        uint256 amount = address(this).balance;
        if (amount == 0) revert NoFunds();
        (bool paid, ) = payable(TREASURY).call{value: amount}("");
        if (!paid) revert PaymentForwardFailed();
    }

    function tokenURI(uint256 id) public view override returns (string memory) {
        _requireOwned(id);
        // Coprime with 3,456, so each token maps to a distinct trait combination.
        uint256 variant = ((id - 1) * 1597) % 3456;
        string memory number = Strings.toString(id);
        return string.concat(
            "data:application/json;base64,",
            Base64.encode(bytes(string.concat(
                '{"name":"PandaLZero #', number,
                '","description":"A pixel panda on Robinhood Chain.","image":"data:image/svg+xml;base64,',
                Base64.encode(bytes(_art(variant))), '","attributes":', _traits(variant), '}'
            )))
        );
    }

    function _art(uint256 variant) private pure returns (string memory) {
        string[6] memory skyColors = ["190E2D", "14344A", "3E193D", "55283C", "57372D", "143D37"];
        string[6] memory skyHighlights = ["42306C", "2A6680", "773D75", "854568", "946447", "347866"];
        string[6] memory moonColors = ["A67BF7", "77C7F2", "DF82DB", "F58D9C", "F4C482", "83D9A1"];
        string[6] memory suitColors = ["8650DB", "306FA0", "C45AA9", "CB6464", "CF953C", "449578"];
        string[6] memory threads = ["C496FE", "6FC9EA", "EE9CD2", "FFA8AD", "FFD478", "8EE4BD"];
        string[4] memory badges = ["FFA7B8", "9FEADF", "FFCD77", "DDA9FC"];
        string[4] memory ears = ["M8 6h2v2H8z", "M23 4h2v3h2v2h-4z", "M7 6h4v2H7zM8 4h2v6H8z", "M22 5h4v2h-4zM23 7h2v2h-2z"];
        uint256 sky = variant % 6;
        uint256 suit = variant / 36 % 6;
        uint256 accent = variant / 864 % 4;
        return string.concat(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" shape-rendering="crispEdges">',
            '<path fill="#', skyColors[sky], '" d="M0 0h32v32H0z"/>',
            '<path fill="#', skyHighlights[sky], '" d="M0 7h4v2H0zM3 2h2v2H3zM10 1h2v2h-2zM26 0h2v2h-2zM30 4h2v5h-2zM0 19h2v6H0zM3 25h3v3H3zM26 25h4v2h-4zM30 18h2v5h-2zM27 29h5v3h-5zM0 31h4v1H0z"/>',
            '<path fill="#', moonColors[variant / 6 % 6], '" d="M12 3h8v1h4v2h3v3h2v4h1v7h-1v4h-2v3h-3v2H8v-2H5v-3H3v-4H2v-7h1V9h2V6h3V4h4z"/>',
            '<path fill="#fff4ff" opacity=".65" d="M3 4h1v3H3zM2 5h3v1H2zM28 7h1v3h-1zM27 8h3v1h-3zM4 22h2v1H4zM26 23h1v1h-1zM15 2h1v1h-1zM29 25h1v2h-1zM28 26h3v1h-3z"/>',
            '<path fill="#171322" d="M5 6h2V4h5v2h2v3h4V6h2V4h5v2h2v6h2v11h-2v3h-4v1h3v2h3v3H3v-3h3v-2h3v-1H5v-3H3V12h2z"/>',
            '<path fill="#363145" d="M7 6h4v2h1v2H6V8h1zM21 6h4v2h1v2h-6V8h1z"/>',
            '<path fill="#d9d4e4" d="M9 10h14v2h3v3h1v7h-2v2h-3v2H10v-2H7v-2H5v-7h1v-3h3z"/>',
            '<path fill="#fff9f0" d="M9 10h14v2h3v3h1v5h-2v2h-3v2H10v-2H7v-2H5v-5h1v-3h3z"/>',
            '<path fill="#272237" d="M8 15h5v1h1v4H8v-1H7v-3h1zM19 15h5v1h1v3h-1v1h-6v-4h1zM15 19h2v2h-2z"/>',
            _face(variant / 216 % 4),
            '<path fill="#EF98AB" opacity=".9" d="M7 20h3v1H7zM22 20h3v1h-3z"/>',
            '<path fill="#', suitColors[suit], '" d="M9 27h14v1h3v2h2v2H4v-2h2v-2h3z"/>',
            '<path fill="#', threads[suit], '" d="M9 27h14v1H9zM7 28h3v1H7zM22 28h3v1h-3zM10 30h1v2h-1zM21 30h1v2h-1z"/>',
            '<path fill="#', badges[accent], '" d="', ears[accent], 'M15 29h2v1h1v1h-1v1h-2v-1h-1v-1h1z"/></svg>'
        );
    }

    function _face(uint256 expression) private pure returns (string memory) {
        if (expression == 0) return '<path fill="#fff9f0" d="M9 15h2v3H9zM21 15h2v3h-2z"/><path fill="#272237" d="M13 22h6v2h-6z"/><path fill="#A74B65" d="M14 23h4v1h-4z"/>';
        if (expression == 1) return '<path fill="#fff9f0" d="M9 15h2v2H9zM11 17h1v1h-1zM20 15h2v2h-2zM22 17h1v1h-1z"/><path fill="#272237" d="M13 21h1v1h4v-1h1v2h-1v1h-4v-1h-1z"/>';
        if (expression == 2) return '<path fill="#fff9f0" d="M9 15h2v3H9zM20 17h3v1h-3zM19 18h1v1h-1zM23 18h1v1h-1z"/><path fill="#272237" d="M14 22h4v1h-4zM17 21h2v1h-2z"/>';
        return '<path fill="#28243D" d="M6 14h20v2h-2v4h-5v-1h-1v-3h-4v3h-1v1H8v-4H6z"/><path fill="#BFA5FF" d="M9 16h3v1H9zM20 16h3v1h-3z"/><path fill="#272237" d="M14 22h4v1h-4z"/>';
    }

    function _traits(uint256 variant) private pure returns (string memory) {
        return string.concat(
            '[{"trait_type":"Sky","value":', Strings.toString(variant % 6 + 1),
            '},{"trait_type":"Moon","value":', Strings.toString(variant / 6 % 6 + 1),
            '},{"trait_type":"Suit","value":', Strings.toString(variant / 36 % 6 + 1),
            '},{"trait_type":"Expression","value":', Strings.toString(variant / 216 % 4 + 1),
            '},{"trait_type":"Badge","value":', Strings.toString(variant / 864 % 4 + 1), '}]'
        );
    }
}
