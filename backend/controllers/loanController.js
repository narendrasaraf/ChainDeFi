'use strict';

// npm packages
const { ethers } = require('ethers');
const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');

// Models
const LoanRequest = require('../models/LoanRequest');
const LenderAd = require('../models/LenderAd');
const User = require('../models/User');

// Services
const trustScore = require('../services/trustScoreService');
const { runMatchingEngine } = require('../services/matchingService');
const logger = require('../utils/logger');

// ABI + contract addresses (loaded once at module init)
const _factoryAbi = JSON.parse(fs.readFileSync(path.join(__dirname, '../contracts/LoanAgreementFactory.json'), 'utf8'));
const factoryAbi = Array.isArray(_factoryAbi) ? _factoryAbi : _factoryAbi.abi;
const _agreementAbi = JSON.parse(fs.readFileSync(path.join(__dirname, '../contracts/LoanAgreement.json'), 'utf8'));
const agreementAbi = Array.isArray(_agreementAbi) ? _agreementAbi : _agreementAbi.abi;
const backendAddresses = JSON.parse(fs.readFileSync(path.join(__dirname, '../contracts/addresses.json'), 'utf8'));

// Shared provider singleton (avoids creating a new connection per request)
let _provider = null;
function getProvider() {
    if (!_provider) {
        const rpcUrl = process.env.RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com';
        _provider = new ethers.JsonRpcProvider(rpcUrl);
    }
    return _provider;
}

// @desc    Create a new loan request (Borrower action)
// @route   POST /api/loans
exports.createLoanRequest = async (req, res) => {
    try {
        let { borrowerId, amountRequested, interestRate, durationMonths, purpose, loanMode, simulatedSmartContractId } = req.body;

        const user = await User.findById(borrowerId);
        if (!user || user.role !== 'Borrower') {
            return res.status(403).json({ message: 'Only registered borrowers can request loans' });
        }
        if (!user.nftIssued && user.kycStatus !== 'FaceVerified' && user.kycStatus !== 'Verified') {
            return res.status(403).json({ message: 'You must complete KYC and mint an Identity NFT first' });
        }

        loanMode = Number(loanMode ?? 1);

        if (user.completedLoans < 1) {
            if (loanMode === 0) {
                return res.status(403).json({
                    success: false,
                    message: 'Complete at least 1 loan before accessing ETH loans.'
                });
            }
            loanMode = 1;
        } else if (loanMode === 0) {
            if ((user.trustScore ?? 300) < 700) {
                return res.status(403).json({
                    success: false,
                    message: 'Trust Score must be 700+ to unlock ETH loans.'
                });
            }
        }

        const loan = await LoanRequest.create({
            borrower: borrowerId,
            amountRequested,
            interestRate,
            durationMonths,
            purpose,
            loanMode,
            status: 'Pending',
            isActive: true,
            simulatedSmartContractId: simulatedSmartContractId || null
        });

        // Trigger matching engine in background
        runMatchingEngine().catch(err => logger.error('Matching engine trigger failed', { error: err.message }));

        logger.info('Loan created', {
            loanId: loan._id.toString(),
            borrower: user.walletAddress || borrowerId,
            loanMode: loanMode === 0 ? 'ETH' : 'ERC20'
        });

        res.status(201).json({ success: true, data: loan });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Get all pending loan requests for the Feed (Lender action)
// @route   GET /api/loans
exports.getPendingLoans = async (req, res) => {
    try {
        const dbState = mongoose.connection.readyState;
        if (dbState !== 1) {
            const states = { 0: 'Disconnected', 2: 'Connecting', 3: 'Disconnecting' };
            logger.error('MongoDB not ready for getPendingLoans', { state: states[dbState] || dbState });
            return res.status(503).json({
                success: false,
                message: `MongoDB not connected (state: ${states[dbState] || dbState}). Check your MONGO_URI.`
            });
        }

        const loans = await LoanRequest.find({ status: 'Pending' })
            .populate('borrower', 'trustScore walletAddress');

        logger.debug('Pending loans fetched', { count: loans.length });
        res.status(200).json({ success: true, count: loans.length, data: loans });
    } catch (error) {
        logger.error('getPendingLoans failed', { error: error.message });
        res.status(500).json({ success: false, message: `Failed to fetch loans: ${error.message}` });
    }
};

// @desc    Accept and fund a loan request (Lender Action)
// @route   PUT /api/loans/:id/fund
exports.fundLoan = async (req, res) => {
    try {
        const { lenderId } = req.body;
        const loanId = req.params.id;

        const lender = await User.findById(lenderId);
        if (!lender || lender.role !== 'Lender') {
            return res.status(403).json({ message: 'Only registered lenders can fund loans' });
        }

        const loan = await LoanRequest.findById(loanId);
        if (!loan || loan.status !== 'Pending') {
            return res.status(400).json({ message: 'Loan is not available for funding' });
        }

        loan.lender = lenderId;
        loan.status = 'Funded';
        loan.simulatedSmartContractId = `0xSIMULATED${Date.now()}CONTRACT`;
        loan.insuranceActivated = true;
        await loan.save();

        // Trust score: Lender gets +50 for first fund, +10 for subsequent
        try {
            const lenderLoanCount = await LoanRequest.countDocuments({
                lender: lenderId,
                status: { $in: ['Funded', 'Repaid'] }
            });
            const isFirstFund = lenderLoanCount === 1;
            const scoreChange = isFirstFund ? 50 : 10;
            await trustScore.increaseScore(lenderId, scoreChange, 'Funded a Loan');
            logger.info('Lender trust score updated', {
                lenderId,
                change: scoreChange,
                reason: isFirstFund ? 'first fund bonus' : 'subsequent fund'
            });
        } catch (tsErr) {
            logger.warn('Lender trust score update failed', { error: tsErr.message });
        }

        res.status(200).json({
            success: true,
            message: 'Smart Contract Activated: Funds locked and transferred to borrower. Auto-repayment scheduled.',
            data: loan
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Get all loans associated with the logged in user (Borrower or Lender)
// @route   GET /api/loans/my
exports.getUserLoans = async (req, res) => {
    try {
        const userId = req.user._id || req.user.id;
        const user = await User.findById(userId);

        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        if (user.role === 'Unassigned') {
            return res.status(200).json({ success: true, count: 0, data: [] });
        }

        let query = {};
        if (user.role === 'Borrower') {
            query = { borrower: userId };
        } else if (user.role === 'Lender') {
            query = { lender: userId };
        }

        const loans = await LoanRequest.find(query)
            .populate('borrower', 'name walletAddress trustScore')
            .populate('lender', 'name walletAddress');

        res.status(200).json({ success: true, count: loans.length, data: loans });
    } catch (error) {
        logger.error('getUserLoans failed', { error: error.message });
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Sync repayment from frontend to backend
// @route   PUT /api/loans/:id/repay
exports.repayLoan = async (req, res) => {
    try {
        const { txHash } = req.body;
        const loan = await LoanRequest.findById(req.params.id).populate('borrower');

        if (!loan) return res.status(404).json({ message: 'Loan not found' });

        loan.status = 'Repaid';
        loan.repaymentTxHash = txHash || null;
        await loan.save();

        // Trust score: full repayment lifecycle
        if (loan.borrower && loan.borrower._id) {
            try {
                const borrowerId = loan.borrower._id;
                const borrowerUser = await User.findById(borrowerId);

                if (borrowerUser) {
                    if (borrowerUser.completedLoans === 0) {
                        await trustScore.increaseScore(borrowerId, 100, trustScore.ACTIONS.FIRST_LOAN_COMPLETED);
                    }

                    borrowerUser.completedLoans += 1;
                    await borrowerUser.save();

                    if (borrowerUser.completedLoans > 1) {
                        await trustScore.increaseScore(borrowerId, 75, 'Successful Repayment');
                    }

                    logger.info('Borrower repayment processed', {
                        borrowerId: borrowerId.toString(),
                        completedLoans: borrowerUser.completedLoans
                    });
                }
            } catch (tsErr) {
                logger.warn('Borrower repayment trust score update failed', { error: tsErr.message });
            }
        }

        res.status(200).json({ success: true, message: 'Loan status updated to Repaid' });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Get all on-chain loan ads posted by the logged-in borrower (Factory)
// @route   GET /api/borrower/my-ads
exports.getBorrowerAds = async (req, res) => {
    try {
        const userId = req.user._id || req.user.id;
        const user = await User.findById(userId);

        if (!user) return res.status(404).json({ success: false, message: 'User not found' });
        if (!user.walletAddress) return res.status(200).json({ success: true, count: 0, data: [] });

        const factoryAddress = backendAddresses.loanFactory;
        if (!factoryAddress) {
            return res.status(200).json({ success: true, count: 0, data: [], warning: 'Factory contract not deployed' });
        }

        const provider = getProvider();
        const factory = new ethers.Contract(factoryAddress, factoryAbi, provider);
        const requestIds = await factory.getBorrowerRequestIds(user.walletAddress);

        if (!requestIds || requestIds.length === 0) {
            return res.status(200).json({ success: true, count: 0, data: [] });
        }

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

        const validAds = ads.filter(Boolean);
        res.status(200).json({ success: true, count: validAds.length, data: validAds });
    } catch (error) {
        logger.error('getBorrowerAds failed', { error: error.message });
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Get upcoming receivable payments for the logged-in lender (Factory Agreements)
// @route   GET /api/loans/lender/upcoming-payments
exports.getLenderUpcomingPayments = async (req, res) => {
    try {
        const userId = req.user._id || req.user.id;
        const user = await User.findById(userId);

        if (!user) return res.status(404).json({ success: false, message: 'User not found' });

        const targetWallet = req.query.walletAddress || user.walletAddress;
        if (!targetWallet) return res.status(200).json({ success: true, count: 0, data: [] });

        const factoryAddress = backendAddresses.loanFactory;
        if (!factoryAddress) {
            return res.status(200).json({ success: true, count: 0, data: [], warning: 'Factory contract not deployed' });
        }

        const provider = getProvider();
        const factory = new ethers.Contract(factoryAddress, factoryAbi, provider);
        const agreementAddresses = await factory.getLenderAgreements(targetWallet);

        logger.debug('Lender agreements found', { wallet: targetWallet, count: agreementAddresses.length });

        if (!agreementAddresses || agreementAddresses.length === 0) {
            return res.status(200).json({ success: true, count: 0, data: [] });
        }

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

        const upcoming = results.filter(Boolean).sort((a, b) => a.nextDueDate - b.nextDueDate);
        res.status(200).json({ success: true, count: upcoming.length, data: upcoming });
    } catch (error) {
        logger.error('getLenderUpcomingPayments failed', { error: error.message });
        res.status(500).json({ success: false, message: error.message });
    }
};

// ── LENDER ADS (OFF-CHAIN MATCHING) ──────────────────────────────────────────

// @desc    Post a new Lender Ad
// @route   POST /api/loans/lender/ad
exports.postLenderAd = async (req, res) => {
    try {
        const userId = req.user._id || req.user.id;
        const user = await User.findById(userId);

        if (!user || user.role !== 'Lender') {
            return res.status(403).json({ success: false, message: 'Only registered Lenders can post ads' });
        }

        const { amountAvailable, minInterestRate, maxDuration, loanMode } = req.body;
        const modeNum = Number(loanMode ?? 1);

        // Validate ERC20 token balance
        if (modeNum === 1 && user.walletAddress) {
            const tokenAddress = backendAddresses.mockUSDT;
            if (tokenAddress) {
                const provider = getProvider();
                const usdtAbi = ['function balanceOf(address) view returns (uint256)'];
                const tokenContract = new ethers.Contract(tokenAddress, usdtAbi, provider);
                const bal = await tokenContract.balanceOf(user.walletAddress);
                const balFmt = Number(ethers.formatUnits(bal, 6));

                if (balFmt < amountAvailable) {
                    return res.status(400).json({
                        success: false,
                        message: `Insufficient tUSDT balance. You have ${balFmt}, but attempted to post an ad for ${amountAvailable}.`
                    });
                }
            }
        }

        const ad = await LenderAd.create({
            lenderAddress: user.walletAddress,
            amountAvailable,
            minInterestRate,
            maxDuration,
            loanMode: modeNum,
            isActive: true
        });

        runMatchingEngine().catch(err => logger.error('Matching engine trigger failed', { error: err.message }));

        res.status(201).json({ success: true, data: ad });
    } catch (error) {
        logger.error('postLenderAd failed', { error: error.message });
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Get all ads for a specific lender
// @route   GET /api/loans/lender/my-ads
exports.getLenderAds = async (req, res) => {
    try {
        const userId = req.user._id || req.user.id;
        const user = await User.findById(userId);

        if (!user) return res.status(404).json({ success: false, message: 'User not found' });
        if (!user.walletAddress) return res.status(200).json({ success: true, count: 0, data: [] });

        const ads = await LenderAd.find({ lenderAddress: user.walletAddress })
            .sort({ createdAt: -1 });

        res.status(200).json({ success: true, count: ads.length, data: ads });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Delete (soft-delete) a specific Lender Ad
// @route   DELETE /api/loans/lender/ad/:id
exports.deleteLenderAd = async (req, res) => {
    try {
        const userId = req.user._id || req.user.id;
        const user = await User.findById(userId);
        const ad = await LenderAd.findById(req.params.id);

        if (!ad) return res.status(404).json({ success: false, message: 'Ad not found' });

        if (ad.lenderAddress.toLowerCase() !== user.walletAddress.toLowerCase()) {
            return res.status(403).json({ success: false, message: 'Not authorized to delete this ad' });
        }

        ad.isActive = false;
        await ad.save();

        res.status(200).json({ success: true, message: 'Ad successfully deactivated', data: ad });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Register the deployed LoanAgreement contract address for auto-repay
// @route   POST /api/loans/register-agreement
exports.registerAgreement = async (req, res) => {
    try {
        const { borrowerAddress, lenderAddress, agreementAddress, txHash } = req.body;

        if (!agreementAddress || !borrowerAddress) {
            return res.status(400).json({ success: false, message: 'agreementAddress and borrowerAddress required' });
        }

        let checksumAddr;
        try {
            checksumAddr = ethers.getAddress(agreementAddress);
        } catch {
            return res.status(400).json({ success: false, message: 'Invalid agreementAddress format' });
        }

        const borrower = await User.findOne({ walletAddress: { $regex: new RegExp(borrowerAddress, 'i') } });
        if (!borrower) {
            return res.status(404).json({ success: false, message: 'Borrower not found' });
        }

        // Find loan needing an agreement address
        let loan = await LoanRequest.findOne({
            borrower: borrower._id,
            status: { $in: ['Funded', 'Active', 'Pending'] },
            $or: [
                { simulatedSmartContractId: { $exists: false } },
                { simulatedSmartContractId: null },
                { simulatedSmartContractId: { $not: /^0x[0-9a-fA-F]{40}$/ } }
            ]
        }).sort({ createdAt: -1 });

        if (!loan) {
            const latestLoan = await LoanRequest.findOne({
                borrower: borrower._id,
                status: { $in: ['Funded', 'Active'] }
            }).sort({ createdAt: -1 });

            if (latestLoan) {
                latestLoan.simulatedSmartContractId = checksumAddr;
                latestLoan.status = 'Funded';
                if (txHash) latestLoan.repaymentTxHash = txHash;
                await latestLoan.save();
                logger.info('Agreement registered (fallback)', { loanId: latestLoan._id.toString(), agreement: checksumAddr });
                return res.status(200).json({ success: true, loanId: latestLoan._id, agreementAddress: checksumAddr });
            }

            return res.status(404).json({ success: false, message: 'No matching loan found. Try funding from the marketplace.' });
        }

        loan.simulatedSmartContractId = checksumAddr;
        loan.status = 'Funded';
        if (txHash) loan.repaymentTxHash = txHash;
        await loan.save();

        logger.info('Agreement registered', { loanId: loan._id.toString(), agreement: checksumAddr });
        res.status(200).json({ success: true, loanId: loan._id, agreementAddress: checksumAddr });
    } catch (error) {
        logger.error('registerAgreement failed', { error: error.message });
        res.status(500).json({ success: false, message: error.message });
    }
};
