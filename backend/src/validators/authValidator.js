'use strict';

const { ValidationError } = require('../utils/errors');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_REGEX = /^\d{6}$/;

const validateSendOtp = (req, res, next) => {
    const { email } = req.body;
    if (!email) {
        return next(new ValidationError('Email is required'));
    }
    if (!EMAIL_REGEX.test(email.trim())) {
        return next(new ValidationError('A valid email address is required'));
    }
    next();
};

const validateVerifyOtp = (req, res, next) => {
    const { email, otp } = req.body;
    if (!email) {
        return next(new ValidationError('Email is required'));
    }
    if (!EMAIL_REGEX.test(email.trim())) {
        return next(new ValidationError('A valid email address is required'));
    }
    if (!otp) {
        return next(new ValidationError('Verification code (OTP) is required'));
    }
    if (!OTP_REGEX.test(otp)) {
        return next(new ValidationError('OTP must be a 6-digit numeric code'));
    }
    next();
};

module.exports = {
    validateSendOtp,
    validateVerifyOtp
};
