'use strict';

class LoanController {
    constructor(loanService, userService) {
        this.loanService = loanService;
        this.userService = userService;

        this.createLoanRequest = this.createLoanRequest.bind(this);
        this.getPendingLoans = this.getPendingLoans.bind(this);
        this.fundLoan = this.fundLoan.bind(this);
        this.getUserLoans = this.getUserLoans.bind(this);
        this.repayLoan = this.repayLoan.bind(this);
        this.getBorrowerAds = this.getBorrowerAds.bind(this);
        this.getLenderUpcomingPayments = this.getLenderUpcomingPayments.bind(this);
        this.postLenderAd = this.postLenderAd.bind(this);
        this.getLenderAds = this.getLenderAds.bind(this);
        this.deleteLenderAd = this.deleteLenderAd.bind(this);
        this.registerAgreement = this.registerAgreement.bind(this);
    }

    async createLoanRequest(req, res, next) {
        try {
            const { borrowerId, amountRequested, interestRate, durationMonths, purpose, loanMode, simulatedSmartContractId } = req.body;
            const loan = await this.loanService.createLoanRequest(
                borrowerId,
                amountRequested,
                interestRate,
                durationMonths,
                purpose,
                loanMode,
                simulatedSmartContractId
            );
            res.status(201).json({ success: true, data: loan });
        } catch (error) {
            next(error);
        }
    }

    async getPendingLoans(req, res, next) {
        try {
            const loans = await this.loanService.getPendingLoans();
            const populated = await this.loanService.loanRepository.loanRequestModel
                .populate(loans, { path: 'borrower', select: 'trustScore walletAddress' });

            res.status(200).json({ success: true, count: populated.length, data: populated });
        } catch (error) {
            next(error);
        }
    }

    async fundLoan(req, res, next) {
        try {
            const { lenderId } = req.body;
            const loanId = req.params.id;

            const lenderUser = await this.userService.userRepository.findById(lenderId);
            if (!lenderUser || lenderUser.role !== 'Lender') {
                return res.status(403).json({ success: false, message: 'Only registered lenders can fund loans' });
            }

            const simulatedSmartContractId = `0xSIMULATED${Date.now()}CONTRACT`;
            const loan = await this.loanService.fundLoanRequest(
                loanId,
                lenderUser.walletAddress,
                null,
                simulatedSmartContractId
            );

            res.status(200).json({
                success: true,
                message: 'Smart Contract Activated: Funds locked and transferred to borrower. Auto-repayment scheduled.',
                data: loan
            });
        } catch (error) {
            next(error);
        }
    }

    async getUserLoans(req, res, next) {
        try {
            const userId = req.user.id || req.user._id;
            const user = await this.userService.userRepository.findById(userId);
            if (!user) {
                return res.status(404).json({ success: false, message: 'User not found' });
            }

            if (user.role === 'Unassigned') {
                return res.status(200).json({ success: true, count: 0, data: [] });
            }

            let loans;
            if (user.role === 'Borrower') {
                loans = await this.loanService.getUserActiveLoans(userId);
            } else {
                loans = await this.loanService.getLenderActiveLoans(userId);
            }

            const populated = await this.loanService.loanRepository.loanRequestModel.populate(loans, [
                { path: 'borrower', select: 'name walletAddress trustScore' },
                { path: 'lender', select: 'name walletAddress' }
            ]);

            res.status(200).json({ success: true, count: populated.length, data: populated });
        } catch (error) {
            next(error);
        }
    }

    async repayLoan(req, res, next) {
        try {
            const { txHash } = req.body;
            const loanId = req.params.id;
            const loan = await this.loanService.repayLoanRequest(loanId, txHash);
            res.status(200).json({ success: true, message: 'Loan status updated to Repaid', data: loan });
        } catch (error) {
            next(error);
        }
    }

    async getBorrowerAds(req, res, next) {
        try {
            const userId = req.user.id || req.user._id;
            const ads = await this.loanService.getBorrowerAds(userId);
            res.status(200).json({ success: true, count: ads.length, data: ads });
        } catch (error) {
            next(error);
        }
    }

    async getLenderUpcomingPayments(req, res, next) {
        try {
            const userId = req.user.id || req.user._id;
            const targetWallet = req.query.walletAddress;
            const upcoming = await this.loanService.getLenderUpcomingPayments(userId, targetWallet);
            res.status(200).json({ success: true, count: upcoming.length, data: upcoming });
        } catch (error) {
            next(error);
        }
    }

    async postLenderAd(req, res, next) {
        try {
            const userId = req.user.id || req.user._id;
            const { amountAvailable, minInterestRate, maxDuration, loanMode } = req.body;
            const ad = await this.loanService.postLenderAd(userId, amountAvailable, minInterestRate, maxDuration, loanMode);
            res.status(201).json({ success: true, data: ad });
        } catch (error) {
            next(error);
        }
    }

    async getLenderAds(req, res, next) {
        try {
            const userId = req.user.id || req.user._id;
            const ads = await this.loanService.getLenderAds(userId);
            res.status(200).json({ success: true, count: ads.length, data: ads });
        } catch (error) {
            next(error);
        }
    }

    async deleteLenderAd(req, res, next) {
        try {
            const userId = req.user.id || req.user._id;
            const adId = req.params.id;
            const ad = await this.loanService.deleteLenderAd(adId, userId);
            res.status(200).json({ success: true, message: 'Ad successfully deactivated', data: ad });
        } catch (error) {
            next(error);
        }
    }

    async registerAgreement(req, res, next) {
        try {
            const { borrowerAddress, agreementAddress, txHash } = req.body;
            const loan = await this.loanService.registerAgreement(borrowerAddress, agreementAddress, txHash);
            res.status(200).json({ success: true, loanId: loan._id, agreementAddress });
        } catch (error) {
            next(error);
        }
    }
}

module.exports = LoanController;
