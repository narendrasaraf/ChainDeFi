'use strict';

const { ethers } = require('ethers');
const fs = require('fs');
const path = require('path');
const { ValidationError, NotFoundError, ForbiddenError } = require('../utils/errors');
const logger = require('../logger/logger');

// ABI & addresses (loaded once relative to backend root)
const _factoryAbi = JSON.parse(fs.readFileSync(path.join(__dirname, '../../contracts/LoanAgreementFactory.json'), 'utf8'));
const factoryAbi = Array.isArray(_factoryAbi) ? _factoryAbi : _factoryAbi.abi;
const _agreementAbi = JSON.parse(fs.readFileSync(path.join(__dirname, '../../contracts/LoanAgreement.json'), 'utf8'));
const agreementAbi = Array.isArray(_agreementAbi) ? _agreementAbi : _agreementAbi.abi;
const backendAddresses = JSON.parse(fs.readFileSync(path.join(__dirname, '../../contracts/addresses.json'), 'utf8'));

class LoanService {
    constructor(loanRepository, userRepository, trustScoreService, matchingService) {
        this.loanRepository = loanRepository;
        this.userRepository = userRepository;
        this.trustScoreService = trustScoreService;
        this.matchingService = matchingService;
        this._provider = null;
    }

    _getProvider() {
        if (!this._provider) {
            const rpcUrl = process.env.RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com';
            this._provider = new ethers.JsonRpcProvider(rpcUrl);
        }
        return this._provider;
    }

    async createLoanRequest(borrowerId, amountRequested, interestRate, durationMonths, purpose, loanMode, simulatedSmartContractId) {
        const user = await this.userRepository.findById(borrowerId);
        if (!user || user.role !== 'Borrower') {
            throw new ForbiddenError('Only registered borrowers can request loans');
        }
        if (!user.nftIssued && user.kycStatus !== 'FaceVerified' && user.kycStatus !== 'Verified') {
            throw new ForbiddenError('You must complete KYC and mint an Identity NFT first');
        }

        const mode = Number(loanMode ?? 1);

        if (user.completedLoans < 1) {
            if (mode === 0) {
                throw new ForbiddenError('Complete at least 1 loan before accessing ETH loans.');
            }
        } else if (mode === 0) {
            if ((user.trustScore ?? 300) < 700) {
                throw new ForbiddenError('Trust Score must be 700+ to unlock ETH loans.');
            }
        }

        const loan = await this.loanRepository.createRequest({
            borrower: borrowerId,
            amountRequested,
            interestRate,
            durationMonths,
            purpose,
            loanMode: mode,
            status: 'Pending',
            isActive: true,
            simulatedSmartContractId: simulatedSmartContractId || null
        });

        // Trigger matching engine asynchronously
        this.matchingService.runMatchingEngine().catch(err => {
            logger.error('Matching engine trigger failed', { error: err.message });
        });

        logger.info('Loan created', {
            loanId: loan._id.toString(),
            borrower: user.walletAddress || borrowerId,
            loanMode: mode === 0 ? 'ETH' : 'ERC20'
        });

        return loan;
    }

    async getPendingLoans() {
        return this.loanRepository.findRequests({
            status: 'Pending',
            isActive: true
        });
    }

    async postLenderAd(userId, amountAvailable, minInterestRate, maxDuration, loanMode) {
        const user = await this.userRepository.findById(userId);
        if (!user || user.role !== 'Lender') {
            throw new ForbiddenError('Only registered Lenders can post ads');
        }

        const modeNum = Number(loanMode ?? 1);

        // Validate ERC20 token balance on-chain if mode is ERC20
        if (modeNum === 1 && user.walletAddress) {
            const tokenAddress = backendAddresses.mockUSDT;
            if (tokenAddress) {
                try {
                    const provider = this._getProvider();
                    const usdtAbi = ['function balanceOf(address) view returns (uint256)'];
                    const tokenContract = new ethers.Contract(tokenAddress, usdtAbi, provider);
                    const bal = await tokenContract.balanceOf(user.walletAddress);
                    const balFmt = Number(ethers.formatUnits(bal, 6));

                    if (balFmt < amountAvailable) {
                        throw new ValidationError(`Insufficient tUSDT balance. You have ${balFmt}, but attempted to post an ad for ${amountAvailable}.`);
                    }
                } catch (err) {
                    if (err instanceof ValidationError) throw err;
                    logger.warn('Failed to verify token balance on-chain', { error: err.message });
                }
            }
        }

        const ad = await this.loanRepository.createAd({
            lenderAddress: user.walletAddress,
            amountAvailable,
            minInterestRate,
            maxDuration,
            loanMode: modeNum,
            isActive: true
        });

        // Trigger matching engine asynchronously
        this.matchingService.runMatchingEngine().catch(err => {
            logger.error('Matching engine trigger failed', { error: err.message });
        });

        logger.info('Lender Ad posted', { lender: user.walletAddress, adId: ad._id.toString() });
        return ad;
    }

    async getLenderAds(userId) {
        const user = await this.userRepository.findById(userId);
        if (!user) throw new NotFoundError('User not found');
        if (!user.walletAddress) return [];

        return this.loanRepository.findAds({ lenderAddress: user.walletAddress, isActive: true });
    }

    async deleteLenderAd(adId, userId) {
        const user = await this.userRepository.findById(userId);
        if (!user) throw new NotFoundError('User not found');

        const ad = await this.loanRepository.findAdById(adId);
        if (!ad) throw new NotFoundError('Ad not found');

        if (ad.lenderAddress.toLowerCase() !== user.walletAddress.toLowerCase()) {
            throw new ForbiddenError('Not authorized to delete this ad');
        }

        ad.isActive = false;
        await ad.save();
        return ad;
    }

    async getBorrowerAds(userId) {
        const user = await this.userRepository.findById(userId);
        if (!user) throw new NotFoundError('User not found');
        if (!user.walletAddress) return [];

        const factoryAddress = backendAddresses.loanFactory;
        if (!factoryAddress) return [];

        const provider = this._getProvider();
        const factory = new ethers.Contract(factoryAddress, factoryAbi, provider);
        const requestIds = await factory.getBorrowerRequestIds(user.walletAddress);

        if (!requestIds || requestIds.length === 0) return [];

        const ads = await Promise.all(
            requestIds.map(async (idBn) => {
                try {
                    const r = await factory.loanRequests(idBn);
                    const rMode = Number(r.mode) || 0;
                    const decimals = rMode === 0 ? 18 : 6;
                    const modeLabel = rMode === 0 ? 'ETH' : 'tUSDT';
                    const status = r.funded ? 'Funded' : 'Open';

                    return {
                        adId: Number(r.id),
                        principal: ethers.formatUnits(r.principal, decimals),
                        totalRepayment: ethers.formatUnits(r.totalRepayment, decimals),
                        repaymentInterval: Number(r.durationInMonths),
                        loanMode: modeLabel,
                        status,
                        agreementAddress: r.agreementAddress !== ethers.ZeroAddress ? r.agreementAddress : null,
                    };
                } catch (err) {
                    logger.warn('Failed to read borrower ad', { requestId: idBn.toString(), error: err.message });
                    return null;
                }
            })
        );

        return ads.filter(Boolean);
    }

    async getLenderUpcomingPayments(userId, targetWalletAddress) {
        const user = await this.userRepository.findById(userId);
        if (!user) throw new NotFoundError('User not found');

        const targetWallet = targetWalletAddress || user.walletAddress;
        if (!targetWallet) return [];

        const factoryAddress = backendAddresses.loanFactory;
        if (!factoryAddress) return [];

        const provider = this._getProvider();
        const factory = new ethers.Contract(factoryAddress, factoryAbi, provider);
        const agreementAddresses = await factory.getLenderAgreements(targetWallet);

        if (!agreementAddresses || agreementAddresses.length === 0) return [];

        const results = await Promise.all(
            agreementAddresses.map(async (agrAddr) => {
                try {
                    const agr = new ethers.Contract(agrAddr, agreementAbi, provider);
                    const [status, borrowerAddr, rawMode] = await Promise.all([
                        agr.getStatus(),
                        agr.borrower(),
                        agr.getLoanMode().catch(() => 0),
                    ]);

                    const mode = Number(rawMode);
                    const decimals = mode === 0 ? 18 : 6;
                    const loanMode = mode === 0 ? 'ETH' : 'tUSDT';

                    const completed = status._completed;
                    const remainingPayments = Number(status._remainingPayments);

                    if (completed || remainingPayments === 0) return null;

                    const nextDueTimestamp = Number(status._nextDueTimestamp);
                    const installmentAmount = ethers.formatUnits(status._monthlyPayment, decimals);

                    return {
                        loanId: agrAddr,
                        borrowerAddress: borrowerAddr,
                        nextDueDate: nextDueTimestamp,
                        nextDueDateISO: nextDueTimestamp > 0
                            ? new Date(nextDueTimestamp * 1000).toISOString()
                            : null,
                        installmentAmount,
                        loanMode,
                        remainingPayments,
                        missedPayments: Number(status._missedPayments),
                        isOverdue: status._isOverdue,
                        autopay: mode === 1,
                    };
                } catch (err) {
                    logger.warn('Failed to read lender agreement', { agreement: agrAddr, error: err.message });
                    return null;
                }
            })
        );

        return results.filter(Boolean).sort((a, b) => a.nextDueDate - b.nextDueDate);
    }

    async registerAgreement(borrowerAddress, agreementAddress, txHash) {
        const checksumAddr = ethers.getAddress(agreementAddress);

        const borrower = await this.userRepository.findOne({
            walletAddress: { $regex: new RegExp(borrowerAddress, 'i') }
        });
        if (!borrower) {
            throw new NotFoundError('Borrower not found');
        }

        // Find loan needing an agreement address
        let loan = await this.loanRepository.loanRequestModel.findOne({
            borrower: borrower._id,
            status: { $in: ['Funded', 'Active', 'Pending'] },
            $or: [
                { simulatedSmartContractId: { $exists: false } },
                { simulatedSmartContractId: null },
                { simulatedSmartContractId: { $not: /^0x[0-9a-fA-F]{40}$/ } }
            ]
        }).sort({ createdAt: -1 });

        if (!loan) {
            const latestLoan = await this.loanRepository.loanRequestModel.findOne({
                borrower: borrower._id,
                status: { $in: ['Funded', 'Active'] }
            }).sort({ createdAt: -1 });

            if (latestLoan) {
                latestLoan.simulatedSmartContractId = checksumAddr;
                latestLoan.status = 'Funded';
                if (txHash) latestLoan.repaymentTxHash = txHash;
                await latestLoan.save();
                logger.info('Agreement registered (fallback)', { loanId: latestLoan._id.toString(), agreement: checksumAddr });
                return latestLoan;
            }

            throw new NotFoundError('No matching loan found. Try funding from the marketplace.');
        }

        loan.simulatedSmartContractId = checksumAddr;
        loan.status = 'Funded';
        if (txHash) loan.repaymentTxHash = txHash;
        await loan.save();

        logger.info('Agreement registered', { loanId: loan._id.toString(), agreement: checksumAddr });
        return loan;
    }

    async fundLoanRequest(loanId, lenderAddress, fundingTxHash, simulatedSmartContractId) {
        const loan = await this.loanRepository.findRequestById(loanId);
        if (!loan) {
            throw new NotFoundError('Loan not found');
        }
        if (loan.status !== 'Pending') {
            throw new ValidationError('Loan is already funded or complete');
        }

        const lender = await this.userRepository.findByWalletAddress(lenderAddress);
        if (!lender) {
            throw new NotFoundError('Lender not registered');
        }

        loan.lender = lender._id;
        loan.status = 'Funded';
        loan.isActive = false;
        loan.fundingTxHash = fundingTxHash;
        if (simulatedSmartContractId) {
            loan.simulatedSmartContractId = simulatedSmartContractId;
        }

        await loan.save();

        // Increment lender trust score
        await this.trustScoreService.increaseScore(lender._id, 15, 'Funded a Loan');

        logger.info('Loan request funded', { loanId: loan._id.toString(), lender: lenderAddress });
        return loan;
    }

    async repayLoanRequest(loanId, repaymentTxHash) {
        const loan = await this.loanRepository.findRequestById(loanId);
        if (!loan) {
            throw new NotFoundError('Loan not found');
        }
        if (loan.status === 'Repaid') {
            throw new ValidationError('Loan is already fully repaid');
        }

        loan.status = 'Repaid';
        loan.isActive = false;
        loan.repaymentTxHash = repaymentTxHash;

        await loan.save();

        const borrower = await this.userRepository.findById(loan.borrower);
        if (borrower) {
            borrower.completedLoans = (borrower.completedLoans || 0) + 1;
            await borrower.save();

            // Increment trust score
            await this.trustScoreService.increaseScore(borrower._id, 25, 'Successful Repayment');
        }

        logger.info('Loan request fully repaid', { loanId: loan._id.toString() });
        return loan;
    }

    async getUserActiveLoans(userId) {
        return this.loanRepository.findRequests({
            borrower: userId,
            status: { $in: ['Funded', 'Active'] }
        });
    }

    async getLenderActiveLoans(userId) {
        return this.loanRepository.findRequests({
            lender: userId,
            status: { $in: ['Funded', 'Active'] }
        });
    }
}

module.exports = LoanService;
