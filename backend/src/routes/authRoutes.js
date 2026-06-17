'use strict';

const express = require('express');
const router = express.Router();
const container = require('../config/container');
const { authLimiter } = require('../middleware/rateLimiter');
const { validateSendOtp, validateVerifyOtp } = require('../validators/authValidator');

const { authController } = container;

router.post('/send-otp', authLimiter, validateSendOtp, authController.sendOtp);
router.post('/verify-otp', authLimiter, validateVerifyOtp, authController.verifyOtp);

module.exports = router;
