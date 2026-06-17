'use strict';

const mongoose = require('mongoose');
const { ethers } = require('ethers');
const fs = require('fs');
const path = require('path');
const logger = require('../logger/logger');

// ABI & addresses (loaded once relative to backend root)
const _factoryAbi = JSON.parse(fs.readFileSync(path.join(__dirname, '../../contracts/LoanAgreementFactory.json'), 'utf8'));
const factoryAbi = Array.isArray(_factoryAbi) ? _factoryAbi : _factoryAbi.abi;
const backendAddresses = JSON.parse(fs.readFileSync(path.join(__dirname, '../../contracts/addresses.json'), 'utf8'));

class MatchingService {
    constructor(loanRepository, userRepository) {
        this.loanRepository = loanRepository;
        this.userRepository = userRepository;
    }

    _getAutomationSigner() {
        const rpcUrl = process.env.RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com';
        const provider = new ethers.JsonRpcProvider(rpcUrl);
        const pvtKey = process.env.PRIVATE_KEY;
        if (!pvtKey) throw new Error('Missing PRIVATE_KEY for automationService');
        return new ethers.Wallet(pvtKey, provider);
    }

    async runMatchingEngine() {
        logger.info('MatchingEngine: searching for matches');

        const session = await mongoose.startSession();
        session.startTransaction();

        try {
            const pendingBorrowers = await this.loanRepository.loanRequestModel.find({
                status: 'Pending',
                isActive: true
            }).populate('borrower').session(session);

            if (pendingBorrowers.length === 0) {
                await session.commitTransaction();
                session.endSession();
                return;
            }

            const activeLenders = await this.loanRepository.lenderAdModel.find({
                isActive: true,
                amountAvailable: { $gt: 0 }
            }).session(session);

            if (activeLenders.length === 0) {
                await session.commitTransaction();
                session.endSession();
                return;
            }

            // Simple Greedy Matcher
            const matchedPairs = [];

            for (const b of pendingBorrowers) {
                if (!b.isActive) continue;

                for (const l of activeLenders) {
                    if (!l.isActive) continue;

                    if (
                        b.loanMode === l.loanMode &&
                        l.amountAvailable >= b.amountRequested &&
                        b.interestRate >= l.minInterestRate &&
                        b.durationMonths <= l.maxDuration
                    ) {
                        logger.info('Match found', {
                            borrower: b.borrower.walletAddress,
                            lender: l.lenderAddress
                        });

                        b.isActive = false;
                        b.status = 'Funded';

                        const lenderUser = await this.userRepository.findOne({ walletAddress: l.lenderAddress });
                        if (lenderUser) {
                            b.lender = lenderUser._id;
                        }

                        l.amountAvailable -= b.amountRequested;
                        if (l.amountAvailable === 0) {
                            l.isActive = false;
                        }

                        b.insuranceActivated = true;

                        await b.save({ session });
                        await l.save({ session });

                        matchedPairs.push({ borrowerReq: b, lenderAd: l });
                        break;
                    }
                }
            }

            await session.commitTransaction();
            session.endSession();

            if (matchedPairs.length > 0) {
                await this._executeOnChainMatches(matchedPairs);
            } else {
                logger.debug('MatchingEngine: no valid matches this cycle');
            }

        } catch (error) {
            await session.abortTransaction();
            session.endSession();
            logger.error('MatchingEngine critical error', { error: error.message });
        }
    }

    async _executeOnChainMatches(pairs) {
        if (pairs.length === 0) return;

        let signer;
        try {
            signer = this._getAutomationSigner();
        } catch (err) {
            logger.error('MatchingEngine: cannot get signer for on-chain execution', { error: err.message });
            return;
        }

        const factoryAddress = backendAddresses.loanFactory;
        const factory = new ethers.Contract(factoryAddress, factoryAbi, signer);

        for (const pair of pairs) {
            const { borrowerReq: b, lenderAd: l } = pair;
            logger.info('Executing match on-chain', { loanId: b._id.toString() });

            try {
                const decimals = b.loanMode === 0 ? 18 : 6;
                const principalBn = ethers.parseUnits(b.amountRequested.toString(), decimals);

                const interestDecimal = b.interestRate / 100;
                const totalFactor = 1 + interestDecimal;
                const totalRepaymentRaw = b.amountRequested * totalFactor;
                const totalRepaymentBn = ethers.parseUnits(totalRepaymentRaw.toFixed(decimals), decimals);

                let valueToSend = 0n;
                if (b.loanMode === 0) {
                    valueToSend = principalBn;
                }

                logger.info('Loan matched', {
                    borrower: b.borrower.walletAddress,
                    lender: l.lenderAddress,
                    mode: b.loanMode === 0 ? 'ETH' : 'ERC20'
                });

                const tx = await factory.deployMatchedLoan(
                    b.borrower.walletAddress,
                    l.lenderAddress,
                    principalBn,
                    totalRepaymentBn,
                    b.durationMonths,
                    b.loanMode,
                    { value: valueToSend }
                );

                logger.info('Waiting for confirmation', { txHash: tx.hash });
                const receipt = await tx.wait();

                // Find the agreementAddress from the LoanFunded event
                const eventTopic = factory.interface.getEvent('LoanFunded').topicHash;
                let agreementAddress = null;

                for (const log of receipt.logs) {
                    if (log.topics[0] === eventTopic) {
                        const parsed = factory.interface.parseLog(log);
                        agreementAddress = parsed.args[2];
                        break;
                    }
                }

                logger.info('Loan deployed', {
                    contract: agreementAddress,
                    mode: b.loanMode === 0 ? 'ETH' : 'ERC20'
                });

                b.simulatedSmartContractId = agreementAddress;
                b.fundingTxHash = tx.hash;
                b.onChainProcessed = true;
                await b.save();

            } catch (err) {
                logger.error('On-chain execution failed', { loanId: b._id.toString(), error: err.message });
            }
        }
    }
}

module.exports = MatchingService;
