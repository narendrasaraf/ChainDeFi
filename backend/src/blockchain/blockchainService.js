'use strict';

const { ethers } = require('ethers');
const fs = require('fs');
const path = require('path');
const logger = require('../logger/logger');

// Load addresses and ABIs
const addressesPath = path.join(__dirname, '../../contracts/addresses.json');
const microfinanceAbiPath = path.join(__dirname, '../../contracts/Microfinance.json');
const soulboundAbiPath = path.join(__dirname, '../../contracts/SoulboundIdentity.json');
const trustScoreAbiPath = path.join(__dirname, '../../contracts/TrustScoreRegistry.json');
const loanFactoryAbiPath = path.join(__dirname, '../../contracts/LoanAgreementFactory.json');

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

if (microfinanceAbi && microfinanceAbi.abi) microfinanceAbi = microfinanceAbi.abi;
if (soulboundAbi && soulboundAbi.abi) soulboundAbi = soulboundAbi.abi;
if (trustScoreAbi && trustScoreAbi.abi) trustScoreAbi = trustScoreAbi.abi;
if (loanFactoryAbi && loanFactoryAbi.abi) loanFactoryAbi = loanFactoryAbi.abi;

class BlockchainService {
    constructor(userRepository, loanRepository, trustScoreService) {
        this.userRepository = userRepository;
        this.loanRepository = loanRepository;
        this.trustScoreService = trustScoreService;

        this.provider = null;
        this.identityContract = null;
        this.microfinanceContract = null;
        this.trustScoreContract = null;
        this.loanFactoryContract = null;
    }

    connectProvider() {
        const rpcUrl = process.env.RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com';
        const privateKey = process.env.PRIVATE_KEY;

        try {
            this.provider = new ethers.JsonRpcProvider(rpcUrl);

            let signer = null;
            if (privateKey) {
                signer = new ethers.Wallet(privateKey, this.provider);
                logger.info('Authority wallet loaded', { address: signer.address });
            }

            if (addresses.identity) {
                this.identityContract = new ethers.Contract(addresses.identity, soulboundAbi, this.provider);
            }
            if (addresses.microfinance) {
                this.microfinanceContract = new ethers.Contract(addresses.microfinance, microfinanceAbi, this.provider);
            }
            if (addresses.trustScore) {
                this.trustScoreContract = new ethers.Contract(addresses.trustScore, trustScoreAbi, signer || this.provider);
            }
            if (addresses.loanFactory) {
                this.loanFactoryContract = new ethers.Contract(addresses.loanFactory, loanFactoryAbi, this.provider);
            }

            logger.info('Blockchain service connected');
        } catch (error) {
            logger.error('Failed to connect to blockchain provider', { error: error.message });
        }
    }

    async listenToContractEvents() {
        if (!this.microfinanceContract) {
            logger.warn('Microfinance contract not initialized — event polling disabled');
            return;
        }

        logger.info('Starting event polling for Microfinance and Factory contracts');

        let lastPolledBlock;
        try {
            lastPolledBlock = await this.provider.getBlockNumber();
        } catch (err) {
            logger.warn('Could not fetch initial block number', { error: err.message });
            lastPolledBlock = 0;
        }

        setInterval(async () => {
            try {
                const currentBlock = await this.provider.getBlockNumber();
                if (currentBlock <= lastPolledBlock) return;

                logger.debug('Polling blocks', { from: lastPolledBlock + 1, to: currentBlock });

                // ── Microfinance: LoanCreated ──
                const createdEvents = await this.microfinanceContract.queryFilter('LoanCreated', lastPolledBlock + 1, currentBlock);
                for (const event of createdEvents) {
                    const { id: onChainId, borrower, amount, interest, duration } = event.args;
                    logger.info('LoanCreated event detected', { onChainId: onChainId.toString(), borrower });

                    try {
                        const borrowerUser = await this.userRepository.findByWalletAddress(borrower.toLowerCase());
                        let loanReq = await this.loanRepository.loanRequestModel.findOne({
                            simulatedSmartContractId: onChainId.toString()
                        });

                        if (!loanReq) {
                            loanReq = await this.loanRepository.createRequest({
                                borrower: borrowerUser?._id,
                                amountRequested: Number(ethers.formatEther(amount)),
                                interestRate: Number(ethers.formatUnits(interest, 18)) * 100 / Number(ethers.formatEther(amount)),
                                durationMonths: Math.round(Number(duration) / (30 * 24 * 60 * 60)),
                                purpose: 'On-chain Request',
                                status: 'Pending',
                                simulatedSmartContractId: onChainId.toString()
                            });
                        } else {
                            loanReq.simulatedSmartContractId = onChainId.toString();
                            await loanReq.save();
                        }
                        logger.info('LoanRequest synced', { onChainId: onChainId.toString() });
                    } catch (err) {
                        logger.error('Error processing LoanCreated event', { error: err.message });
                    }
                }

                // ── Microfinance: LoanFunded ──
                const fundedEvents = await this.microfinanceContract.queryFilter('LoanFunded', lastPolledBlock + 1, currentBlock);
                for (const event of fundedEvents) {
                    const { id: onChainId, lender } = event.args;
                    logger.info('LoanFunded event detected', { onChainId: onChainId.toString(), lender });

                    try {
                        const lenderUser = await this.userRepository.findByWalletAddress(lender.toLowerCase());
                        if (lenderUser) {
                            await this.trustScoreService.increaseScore(lenderUser._id, 10, 'Funded a Loan');
                        }

                        const loanReq = await this.loanRepository.loanRequestModel.findOne({ simulatedSmartContractId: onChainId.toString() });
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
                const repaidEvents = await this.microfinanceContract.queryFilter('LoanRepaid', lastPolledBlock + 1, currentBlock);
                for (const event of repaidEvents) {
                    const { id: onChainId, borrower } = event.args;
                    logger.info('LoanRepaid event detected', { onChainId: onChainId.toString(), borrower });

                    try {
                        const loanReq = await this.loanRepository.loanRequestModel.findOne({ simulatedSmartContractId: onChainId.toString() }).populate('borrower');
                        if (loanReq && loanReq.borrower) {
                            await this.trustScoreService.increaseScore(loanReq.borrower._id, 25, 'Successful Repayment');

                            // On-chain trust score update
                            if (this.trustScoreContract && this.trustScoreContract.runner) {
                                try {
                                    logger.info('Incrementing on-chain trust score', { borrower });
                                    const tx = await this.trustScoreContract.increment(borrower);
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

                // ── Factory Polling ──
                if (this.loanFactoryContract) {
                    const requestedEvents = await this.loanFactoryContract.queryFilter('LoanRequested', lastPolledBlock + 1, currentBlock);
                    for (const event of requestedEvents) {
                        const { id: onChainId, borrower, principal, mode } = event.args;
                        logger.info('Factory LoanRequested event', { onChainId: onChainId.toString(), borrower });

                        try {
                            const borrowerUser = await this.userRepository.findByWalletAddress(borrower.toLowerCase());
                            let loanReq = await this.loanRepository.loanRequestModel.findOne({ simulatedSmartContractId: onChainId.toString() });

                            if (!loanReq) {
                                await this.loanRepository.createRequest({
                                    borrower: borrowerUser?._id,
                                    amountRequested: Number(ethers.formatUnits(principal, mode === 0 ? 18 : 6)),
                                    status: 'Pending',
                                    simulatedSmartContractId: onChainId.toString(),
                                    loanMode: Number(mode),
                                    purpose: 'On-chain Factory Request'
                                });
                                logger.info('Factory LoanRequest synced', { onChainId: onChainId.toString() });
                            }
                        } catch (err) {
                            logger.error('Error processing LoanRequested event', { error: err.message });
                        }
                    }

                    const factoryFundedEvents = await this.loanFactoryContract.queryFilter('LoanFunded', lastPolledBlock + 1, currentBlock);
                    for (const event of factoryFundedEvents) {
                        const { id: onChainId, lender, agreementAddress } = event.args;
                        logger.info('Factory LoanFunded event', { onChainId: onChainId.toString(), lender });

                        try {
                            const loanReq = await this.loanRepository.loanRequestModel.findOne({ simulatedSmartContractId: onChainId.toString() });
                            if (loanReq) {
                                loanReq.status = 'Funded';
                                loanReq.simulatedSmartContractId = agreementAddress;
                                loanReq.fundingTxHash = event.transactionHash;

                                const lenderUser = await this.userRepository.findByWalletAddress(lender.toLowerCase());
                                if (lenderUser) loanReq.lender = lenderUser._id;

                                await loanReq.save();
                                logger.info('Factory loan updated to Funded', { onChainId: onChainId.toString(), agreement: agreementAddress });
                            }
                        } catch (err) {
                            logger.error('Error processing Factory LoanFunded event', { error: err.message });
                        }
                    }
                }

                lastPolledBlock = currentBlock;
            } catch (error) {
                logger.warn('Event polling error', { error: error.message });
            }
        }, 15000);
    }
}

module.exports = BlockchainService;
