'use strict';

const { ValidationError } = require('../utils/errors');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AADHAAR_REGEX = /^\d{12}$/;
const ETH_ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

const validateSignup = (req, res, next) => {
    const { name, email, password } = req.body;
    if (!name || !name.trim()) return next(new ValidationError('Name is required'));
    if (!email) return next(new ValidationError('Email is required'));
    if (!EMAIL_REGEX.test(email.trim())) return next(new ValidationError('A valid email address is required'));
    if (!password || password.length < 6) return next(new ValidationError('Password must be at least 6 characters'));
    next();
};

const validateWalletNonce = (req, res, next) => {
    const { walletAddress } = req.body;
    if (!walletAddress) return next(new ValidationError('Wallet address is required'));
    if (!ETH_ADDRESS_REGEX.test(walletAddress)) return next(new ValidationError('Invalid Ethereum wallet address format'));
    next();
};

const validateWalletLogin = (req, res, next) => {
    const { walletAddress, signature } = req.body;
    if (!walletAddress) return next(new ValidationError('Wallet address is required'));
    if (!ETH_ADDRESS_REGEX.test(walletAddress)) return next(new ValidationError('Invalid Ethereum wallet address format'));
    if (!signature) return next(new ValidationError('Signature is required'));
    next();
};

const validateRoleUpdate = (req, res, next) => {
    const { role } = req.body;
    if (!role) return next(new ValidationError('Role is required'));
    if (!['Borrower', 'Lender'].includes(role)) {
        return next(new ValidationError('Role must be either "Borrower" or "Lender"'));
    }
    next();
};

const validateKycAadhaar = (req, res, next) => {
    const { aadhaarNumber } = req.body;
    if (!aadhaarNumber) return next(new ValidationError('Aadhaar number is required'));
    if (!AADHAAR_REGEX.test(aadhaarNumber)) return next(new ValidationError('Invalid Aadhaar number. Must be exactly 12 digits.'));
    next();
};

module.exports = {
    validateSignup,
    validateWalletNonce,
    validateWalletLogin,
    validateRoleUpdate,
    validateKycAadhaar
};
