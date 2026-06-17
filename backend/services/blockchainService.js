'use strict';

const { ethers } = require('ethers');
const fs = require('fs');
const path = require('path');

const User = require('../models/User');
const LoanRequest = require('../models/LoanRequest');
const TrustScoreHistory = require('../models/TrustScoreHistory');
const trustScoreService = require('./trustScoreService');
const logger = require('../utils/logger');

// Load addresses and ABIs (once at module init)
const addressesPath = path.join(__dirname, '../contracts/addresses.json');
const microfinanceAbiPath = path.join(__dirname, '../contracts/Microfinance.json');
const soulboundAbiPath = path.join(__dirname, '../contracts/SoulboundIdentity.json');
const trustScoreAbiPath = path.join(__dirname, '../contracts/TrustScoreRegistry.json');
const loanFactoryAbiPath = path.join(__dirname, '../contracts/LoanAgreementFactory.json');

let addresses = {};
let microfinanceAbi = [];
let soulboundAbi = [];
let trustScoreAbi = [];
let loanFactoryAbi = [];

if (fs.existsSync(addressesPath)) addresses = JSON.parse(fs.readFileSync(addressesPath, 'utf8'));
if (fs.existsSync(microfinanceAbiPath)) microfinanceAbi = JSON.parse(fs.readFileSync(microfinanceAbiPath, 'utf8'));
if (fs.existsSync(soulboundAbiPath)) soulboundAbi = JSON.parse(fs.readFileSync(soulboundAbiPath, 'utf8'));
if (fs.existsSync(trustScoreAbiPath)) trustScoreAbi = JSON.parse(fs.readFileSync(trustScoreAbiPath, 'utf8'));
if (fs.existsSync(loanFactoryAbiPath)) loanFactoryAbi = JSON.parse(fs.readFileSync(loanFactoryAbiPath, 'utf8'));

const { RPC_URL, PRIVATE_KEY } = process.env;

let provider;
let identityContract;
let microfinanceContract;
let trustScoreContract;
let loanFactoryContract;

/**
 * Connect to the blockchain provider and initialize contracts (READ-ONLY).
 */
function connectProvider() {
    if (!RPC_URL) {
        logger.warn('RPC_URL missing in .env — blockchain service not initialized');
        return;
    }

    try {
        provider = new ethers.JsonRpcProvider(RPC_URL);

        let signer = null;
        if (PRIVATE_KEY) {
            signer = new ethers.Wallet(PRIVATE_KEY, provider);
            logger.info('Authority wallet loaded', { address: signer.address });
        }

        if (addresses.identity) {
            identityContract = new ethers.Contract(addresses.identity, soulboundAbi, provider);
        }
        if (addresses.microfinance) {
            microfinanceContract = new ethers.Contract(addresses.microfinance, microfinanceAbi, provider);
        }
        if (addresses.trustScore) {
            trustScoreContract = new ethers.Contract(addresses.trustScore, trustScoreAbi, signer || provider);
        }
        if (addresses.loanFactory) {
            loanFactoryContract = new ethers.Contract(addresses.loanFactory, loanFactoryAbi, provider);
        }

        logger.info('Blockchain service connected');
    } catch (error) {
        logger.error('Failed to connect to blockchain provider', { error: error.message });
    }
}

/**
 * Listen to critical contract events and sync to MongoDB.
 * Uses manual polling with queryFilter for higher reliability on public RPCs.
 */
async function listenToContractEvents() {
    if (!microfinanceContract) {
        logger.warn('Microfinance contract not initialized — event polling disabled');
        return;
    }

    logger.info('Starting event polling for Microfinance and Factory contracts');

    let lastPolledBlock;
    try {
        lastPolledBlock = await provider.getBlockNumber();
    } catch (err) {
        logger.warn('Could not fetch initial block number', { error: err.message });
        lastPolledBlock = 0;
    }

    setInterval(async () => {
        try {
            const currentBlock = await provider.getBlockNumber();
            if (currentBlock <= lastPolledBlock) return;

            logger.debug('Polling blocks', { from: lastPolledBlock + 1, to: currentBlock });

            // ── Microfinance: LoanCreated ──
            const createdEvents = await microfinanceContract.queryFilter('LoanCreated', lastPolledBlock + 1, currentBlock);
            for (const event of createdEvents) {
                const { id: onChainId, borrower, amount, interest, duration } = event.args;
                logger.info('LoanCreated event detected', { onChainId: onChainId.toString(), borrower });

                try {
                    const borrowerUser = await User.findOne({ walletAddress: borrower.toLowerCase() });
                    let loanReq = await LoanRequest.findOne({
                        borrower: borrowerUser?._id,
                        amountRequested: Number(ethers.formatEther(amount)),
                        status: 'Pending'
                    });

                    if (!loanReq) {
                        loanReq = new LoanRequest({
                            borrower: borrowerUser?._id,
                            amountRequested: Number(ethers.formatEther(amount)),
                            interestRate: Number(ethers.formatUnits(interest, 18)) * 100 / Number(ethers.formatEther(amount)),
                            durationMonths: Math.round(Number(duration) / (30 * 24 * 60 * 60)),
                            purpose: 'On-chain Request',
                            status: 'Pending'
                        });
                    }

                    loanReq.simulatedSmartContractId = onChainId.toString();
                    await loanReq.save();
                    logger.info('LoanRequest synced', { onChainId: onChainId.toString() });
                } catch (err) {
                    logger.error('Error processing LoanCreated event', { error: err.message });
                }
            }

            // ── Microfinance: LoanFunded ──
            const fundedEvents = await microfinanceContract.queryFilter('LoanFunded', lastPolledBlock + 1, currentBlock);
            for (const event of fundedEvents) {
                const { id: onChainId, lender } = event.args;
                logger.info('LoanFunded event detected', { onChainId: onChainId.toString(), lender });

                try {
                    const lenderUser = await User.findOne({ walletAddress: lender.toLowerCase() });
                    if (lenderUser) {
                        await trustScoreService.increaseScore(lenderUser._id, 10, 'Funded a Loan');
                    }

                    const loanReq = await LoanRequest.findOne({ simulatedSmartContractId: onChainId.toString() });
                    if (loanReq) {
                        loanReq.status = 'Funded';
                        loanReq.fundingTxHash = event.transactionHash;
                        if (lenderUser) loanReq.lender = lenderUser._id;
                        await loanReq.save();
                    }
                } catch (err) {
                    logger.error('Error processing LoanFunded event', { error: err.message });
                }
            }

            // ── Microfinance: LoanRepaid ──
            const repaidEvents = await microfinanceContract.queryFilter('LoanRepaid', lastPolledBlock + 1, currentBlock);
            for (const event of repaidEvents) {
                const { id: onChainId, borrower } = event.args;
                logger.info('LoanRepaid event detected', { onChainId: onChainId.toString(), borrower });

                try {
                    const loanReq = await LoanRequest.findOne({ simulatedSmartContractId: onChainId.toString() }).populate('borrower');
                    if (loanReq && loanReq.borrower) {
                        await trustScoreService.increaseScore(loanReq.borrower._id, 25, 'Successful Repayment');

                        // On-chain trust score update
                        if (trustScoreContract && trustScoreContract.runner) {
                            try {
                                logger.info('Incrementing on-chain trust score', { borrower });
                                const tx = await trustScoreContract.increment(borrower);
                                await tx.wait();
                                logger.info('On-chain trust score incremented', { txHash: tx.hash });
                            } catch (error) {
                                logger.error('Failed to increment on-chain trust score', { error: error.message });
                            }
                        }

                        loanReq.status = 'Repaid';
                        loanReq.repaymentTxHash = event.transactionHash;
                        await loanReq.save();
                    }
                } catch (err) {
                    logger.error('Error processing LoanRepaid event', { error: err.message });
                }
            }

            lastPolledBlock = currentBlock;
        } catch (error) {
            logger.warn('Microfinance event polling error', { error: error.message });
        }

        // ── Factory Polling ──
        if (loanFactoryContract) {
            try {
                const currentBlock = await provider.getBlockNumber();

                const requestedEvents = await loanFactoryContract.queryFilter('LoanRequested', lastPolledBlock + 1, currentBlock);
                for (const event of requestedEvents) {
                    const { id: onChainId, borrower, principal, mode } = event.args;
                    logger.info('Factory LoanRequested event', { onChainId: onChainId.toString(), borrower });

                    try {
                        const borrowerUser = await User.findOne({ walletAddress: borrower.toLowerCase() });
                        let loanReq = await LoanRequest.findOne({ simulatedSmartContractId: onChainId.toString() });

                        if (!loanReq) {
                            loanReq = new LoanRequest({
                                borrower: borrowerUser?._id,
                                amountRequested: Number(ethers.formatUnits(principal, mode === 0 ? 18 : 6)),
                                status: 'Pending',
                                simulatedSmartContractId: onChainId.toString(),
                                loanMode: Number(mode),
                                purpose: 'On-chain Factory Request'
                            });
                            await loanReq.save();
                            logger.info('Factory LoanRequest synced', { onChainId: onChainId.toString() });
                        }
                    } catch (err) {
                        logger.error('Error processing LoanRequested event', { error: err.message });
                    }
                }

                const factoryFundedEvents = await loanFactoryContract.queryFilter('LoanFunded', lastPolledBlock + 1, currentBlock);
                for (const event of factoryFundedEvents) {
                    const { id: onChainId, lender, agreementAddress } = event.args;
                    logger.info('Factory LoanFunded event', { onChainId: onChainId.toString(), lender });

                    try {
                        const loanReq = await LoanRequest.findOne({ simulatedSmartContractId: onChainId.toString() });
                        if (loanReq) {
                            loanReq.status = 'Funded';
                            loanReq.simulatedSmartContractId = agreementAddress;
                            loanReq.fundingTxHash = event.transactionHash;

                            const lenderUser = await User.findOne({ walletAddress: lender.toLowerCase() });
                            if (lenderUser) loanReq.lender = lenderUser._id;

                            await loanReq.save();
                            logger.info('Factory loan updated to Funded', { onChainId: onChainId.toString(), agreement: agreementAddress });
                        }
                    } catch (err) {
                        logger.error('Error processing Factory LoanFunded event', { error: err.message });
                    }
                }
            } catch (error) {
                logger.warn('Factory event polling error', { error: error.message });
            }
        }
    }, 15000);
}

module.exports = {
    connectProvider,
    listenToContractEvents,
    getProvider: () => provider,
};
