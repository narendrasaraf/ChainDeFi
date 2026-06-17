'use strict';

const { ValidationError } = require('../utils/errors');

const validateCreateLoan = (req, res, next) => {
    const { borrowerId, amountRequested, interestRate, durationMonths } = req.body;
    if (!borrowerId) return next(new ValidationError('Borrower ID is required'));
    if (!amountRequested || Number(amountRequested) <= 0) return next(new ValidationError('Amount requested must be a positive number'));
    if (!interestRate || Number(interestRate) <= 0) return next(new ValidationError('Interest rate must be a positive number'));
    if (!durationMonths || Number(durationMonths) <= 0 || !Number.isInteger(Number(durationMonths))) {
        return next(new ValidationError('Duration months must be a positive integer'));
    }
    next();
};

const validatePostAd = (req, res, next) => {
    const { amountAvailable, minInterestRate, maxDuration } = req.body;
    if (!amountAvailable || Number(amountAvailable) <= 0) return next(new ValidationError('Amount available must be a positive number'));
    if (!minInterestRate || Number(minInterestRate) <= 0) return next(new ValidationError('Minimum interest rate must be a positive number'));
    if (!maxDuration || Number(maxDuration) <= 0 || !Number.isInteger(Number(maxDuration))) {
        return next(new ValidationError('Maximum duration months must be a positive integer'));
    }
    next();
};

const validateFundLoan = (req, res, next) => {
    const { lenderId } = req.body;
    if (!lenderId) return next(new ValidationError('Lender ID is required'));
    next();
};

const validateRepayLoan = (req, res, next) => {
    const { txHash } = req.body;
    if (!txHash) return next(new ValidationError('Repayment transaction hash is required'));
    next();
};

module.exports = {
    validateCreateLoan,
    validatePostAd,
    validateFundLoan,
    validateRepayLoan
};
