'use strict';

const express = require('express');
const router = express.Router();
const container = require('../config/container');
const { protect } = require('../middleware/authMiddleware');
const {
    validateCreateLoan,
    validatePostAd,
    validateFundLoan,
    validateRepayLoan
} = require('../validators/loanValidator');

const { loanController, userRepository } = container;
const auth = protect(userRepository);

// Loan Request & Funding Flow
router.post('/', auth, validateCreateLoan, loanController.createLoanRequest);
router.get('/', auth, loanController.getPendingLoans);
router.get('/my', auth, loanController.getUserLoans);
router.get('/my-ads', auth, loanController.getBorrowerAds);
router.get('/lender/upcoming-payments', auth, loanController.getLenderUpcomingPayments);
router.put('/:id/fund', auth, validateFundLoan, loanController.fundLoan);
router.put('/:id/repay', auth, validateRepayLoan, loanController.repayLoan);

// Lender Ad Off-chain Matching Flow
router.post('/lender/ad', auth, validatePostAd, loanController.postLenderAd);
router.get('/lender/my-ads', auth, loanController.getLenderAds);
router.delete('/lender/ad/:id', auth, loanController.deleteLenderAd);

// Register deployed agreement address for auto-repay
router.post('/register-agreement', auth, loanController.registerAgreement);

module.exports = router;
