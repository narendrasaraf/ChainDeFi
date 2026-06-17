import { ethers } from 'ethers';
import addresses from './contracts/addresses.json';
import { logger } from './utils/logger';

const IdentityABI = [
    "function mintIdentity() external",
    "function balanceOf(address owner) view returns (uint256)",
    "error Soulbound_AlreadyHasIdentity()"
];

const IDENTITY_CONTRACT_ADDRESS = addresses.identity;
const DEFAULT_RPC = "https://ethereum-sepolia-rpc.publicnode.com";
const RPC_URL = import.meta.env.VITE_RPC_URL || DEFAULT_RPC;

// Shared provider instance to prevent redundant connections
let sharedProvider = null;

export const getSharedProvider = () => {
    if (!sharedProvider) {
        sharedProvider = new ethers.JsonRpcProvider(RPC_URL);
    }
    return sharedProvider;
};

/**
 * Helper to wrap a promise with a timeout
 */
const withTimeout = (promise, ms = 8000, timeoutMsg = "Network timeout") => {
    return Promise.race([
        promise,
        new Promise((_, reject) =>
            setTimeout(() => reject(new Error(timeoutMsg)), ms)
        )
    ]);
};

/**
 * Reads the total number of Soulbound Identity NFTs minted on-chain.
 */
export const getSBTCount = async () => {
    try {
        const provider = getSharedProvider();
        // Storage slot 7 = _nextTokenId
        const raw = await withTimeout(provider.getStorage(IDENTITY_CONTRACT_ADDRESS, 7), 5000);
        const nextTokenId = parseInt(raw, 16);
        const total = nextTokenId > 0 ? nextTokenId - 1 : 0;
        logger.info("SBT total minted", { total, nextTokenId });
        return total;
    } catch (err) {
        logger.error("getSBTCount failed", err);
        return null;
    }
};

export const getBlockchainSigner = async () => {
    if (!window.ethereum) throw new Error("MetaMask not found.");
    const provider = new ethers.BrowserProvider(window.ethereum);
    const signer = await provider.getSigner();
    return signer;
};

export const getIdentityContract = async (signer) => {
    return new ethers.Contract(
        IDENTITY_CONTRACT_ADDRESS,
        IdentityABI,
        signer
    );
};

export const mintIdentity = async (signer, onSent) => {
    if (!signer) throw new Error("No signer provided");

    const identityContract = new ethers.Contract(
        IDENTITY_CONTRACT_ADDRESS,
        IdentityABI,
        signer
    );

    const userAddr = await signer.getAddress();

    // 1. Verify we are on Sepolia (ChainID 11155111)
    const network = await signer.provider.getNetwork();
    if (network.chainId !== 11155111n && network.chainId !== 11155111) {
        throw new Error(`Incorrect Network: Please switch your wallet to Sepolia (Current Chain ID: ${network.chainId})`);
    }

    // 2. Verify contract code exists
    const code = await signer.provider.getCode(IDENTITY_CONTRACT_ADDRESS);
    if (code === "0x" || code === "0x0") {
        throw new Error("Identity Contract not found at configured address on Sepolia. Please verify deployment.");
    }

    logger.info("Checking if identity already exists", { userAddr });
    const balance = await identityContract.balanceOf(userAddr);
    if (balance > 0n) {
        logger.info("Identity already exists, skipping mint", { userAddr });
        return {
            alreadyExists: true,
            address: userAddr
        };
    }

    logger.info("Initiating Identity Mint to contract", { contractAddress: IDENTITY_CONTRACT_ADDRESS });
    try {
        // We use estimateGas explicitly to catch the revert reason early if possible
        try {
            await identityContract.mintIdentity.estimateGas();
        } catch (gasErr) {
            logger.warn("Gas estimation failed, transaction will likely revert", gasErr);
            if (gasErr.message.includes("Soulbound_AlreadyHasIdentity") || gasErr.message.includes("AlreadyHasIdentity")) {
                throw new Error("This wallet already owns a Soulbound Identity.");
            }
        }

        const tx = await identityContract.mintIdentity();
        logger.info("Mint transaction sent", { hash: tx.hash, to: tx.to });

        if (onSent) onSent(tx.hash);

        const receipt = await tx.wait();
        logger.info("Mint confirmed in block", { blockNumber: receipt.blockNumber });

        return {
            receipt,
            txHash: tx.hash,
            address: userAddr
        };
    } catch (err) {
        if (err.message.includes("Soulbound_AlreadyHasIdentity")) {
            return { alreadyExists: true, address: userAddr };
        }
        logger.error("Minting error", err);
        throw err;
    }
};

export const checkIdentityOwnership = async (userAddress, customProvider = null, timeoutMs = 8000) => {
    if (!userAddress) return false;
    try {
        // Use custom provider (e.g. from wallet) if available for better sync
        const provider = customProvider || getSharedProvider();

        // Wrap the network calls in a timeout to prevent hanging UI
        const check = async () => {
            // 1. Verify code exists at the address to prevent decoding errors
            const code = await provider.getCode(IDENTITY_CONTRACT_ADDRESS);
            if (code === "0x" || code === "0x0") {
                logger.warn("No contract code found at Identity address on Sepolia.");
                return false;
            }

            const identityContract = new ethers.Contract(
                IDENTITY_CONTRACT_ADDRESS,
                IdentityABI,
                provider
            );
            const balance = await identityContract.balanceOf(userAddress);
            logger.info("Identity Check", { userAddress, balance: balance.toString() });
            return balance > 0n;
        };

        return await withTimeout(check(), timeoutMs, "Blockchain node is slow or rate-limited. Skipping on-chain check.");
    } catch (error) {
        logger.warn("Ownership check failed or timed out", { message: error.message });
        return false;
    }
};
/**
 * Translates raw ethers/MetaMask errors into concise, user-friendly messages.
 * Ordered from most-specific to most-generic to prevent misclassification.
 *
 * @param {Error | unknown} error - The caught error object.
 * @returns {string} Human-readable error message.
 */
export const parseBlockchainError = (error) => {
    const msg = error?.message || '';
    const code = error?.code || '';
    const reason = error?.reason || '';
    const data = error?.data?.message || error?.error?.message || '';

    // ── 1. User explicitly rejected the transaction in their wallet ──────────
    if (
        code === 'ACTION_REJECTED' ||
        code === 4001 ||
        msg.includes('user rejected') ||
        msg.includes('User rejected') ||
        msg.includes('User denied') ||
        msg.includes('MetaMask Tx Signature: User denied')
    ) {
        return 'Transaction cancelled — you rejected the request in your wallet.';
    }

    // ── 2. Wrong network / chain ─────────────────────────────────────────────
    if (
        code === 'NETWORK_ERROR' ||
        msg.includes('wrong network') ||
        msg.includes('Incorrect Network') ||
        msg.includes('chain ID') ||
        msg.includes('chainId') ||
        msg.includes('Please switch') ||
        msg.includes('network changed')
    ) {
        return 'Wrong network — please switch your wallet to Sepolia Testnet and try again.';
    }

    // ── 3. No Soulbound Identity NFT / protocol access denied ───────────────
    if (
        msg.includes('Soulbound_AlreadyHasIdentity') ||
        msg.includes('AlreadyHasIdentity')
    ) {
        return 'This wallet already owns a Soulbound Identity — no need to mint again.';
    }
    if (
        msg.includes('No Identity') ||
        msg.includes('NotVerified') ||
        msg.includes('identity verification failed') ||
        msg.includes('missing revert data')
    ) {
        return 'Protocol Access Denied — your wallet does not hold an Identity NFT. Visit Onboarding to mint one.';
    }

    // ── 4. Insufficient balance (ETH or ERC-20) ─────────────────────────────
    if (msg.includes('insufficient funds') || msg.includes('insufficient balance')) {
        return 'Insufficient balance — you do not have enough Sepolia ETH for gas fees and the transfer amount.';
    }

    // ── 5. ERC-20 allowance / approval not set ──────────────────────────────
    if (
        msg.includes('allowance') ||
        msg.includes('ERC20: transfer amount exceeds allowance') ||
        msg.includes('transfer amount exceeds allowance') ||
        reason.includes('allowance')
    ) {
        return 'Token approval required — please approve the contract to spend your tUSDT before proceeding.';
    }

    // ── 6. Nonce too low (replay / rebroadcast conflict) ────────────────────
    if (msg.includes('nonce too low') || msg.includes('replacement fee too low')) {
        return 'Transaction nonce conflict — please reset your MetaMask account activity (Settings → Advanced → Reset Account) and retry.';
    }

    // ── 7. Gas estimation failed (will revert on-chain) ─────────────────────
    if (msg.includes('execution reverted') || msg.includes('cannot estimate gas')) {
        const inner = reason || data || msg;
        return `Transaction would revert: ${inner.replace('execution reverted: ', '')}`;
    }

    // ── 8. RPC rate-limited or node unavailable ──────────────────────────────
    if (
        msg.includes('rate limit') ||
        msg.includes('Too Many Requests') ||
        msg.includes('timeout') ||
        msg.includes('TIMEOUT') ||
        code === 'SERVER_ERROR'
    ) {
        return 'RPC node is overloaded or rate-limiting requests — please wait a moment and retry.';
    }

    // ── 9. Contract not deployed at configured address ───────────────────────
    if (msg.includes('not found at') || msg.includes('no bytecode') || msg.includes('0x0')) {
        return 'Contract not found on Sepolia — the configured address may be stale. Contact the dev team.';
    }

    // ── 10. Generic structured reason from ethers ────────────────────────────
    if (reason) return reason;
    if (data) return data;

    // ── 11. Fallback ─────────────────────────────────────────────────────────
    return msg || 'An unexpected blockchain error occurred. Check the console for details.';
};
