'use strict';

const express = require('express');
const router = express.Router();
const container = require('../config/container');
const { protect } = require('../middleware/authMiddleware');
const {
    validateSignup,
    validateWalletNonce,
    validateWalletLogin,
    validateRoleUpdate,
    validateKycAadhaar
} = require('../validators/userValidator');

const { userController, userRepository } = container;
const auth = protect(userRepository);

// Traditional Auth Flow
router.post('/register', validateSignup, userController.registerUser);
router.post('/login', userController.loginUser);
router.post('/firebase-login', userController.firebaseLogin);
router.post('/wallet-nonce', validateWalletNonce, userController.getWalletNonce);
router.post('/wallet-login', validateWalletLogin, userController.walletLogin);

// Protected Routes
router.get('/me', auth, userController.getMe);
router.put('/role', auth, validateRoleUpdate, userController.updateUserRole);
router.post('/kyc', auth, userController.submitKYC);
router.post('/verify-kyc', auth, validateKycAadhaar, userController.verifyKyc);
router.post('/liveliness', auth, userController.checkLiveliness);

// Analytics & Trust Score
router.get('/trust-score-history', auth, userController.getTrustScoreHistory);

module.exports = router;
