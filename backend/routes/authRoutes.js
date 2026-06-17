'use strict';

const express = require('express');
const router = express.Router();
const nodemailer = require('nodemailer');
const crypto = require('crypto');
const { authLimiter } = require('../middleware/rateLimiter');
const { getRedisClient } = require('../config/db');
const logger = require('../utils/logger');

// Validate email helper (standard email regex)
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function isValidEmail(email) {
    return email && typeof email === 'string' && EMAIL_REGEX.test(email.trim());
}

// Validate OTP helper (6-digit numeric string)
function isValidOTP(otp) {
    return otp && typeof otp === 'string' && /^\d{6}$/.test(otp);
}

// Singleton transporter to avoid creating a new SMTP connection per email
let _transporter = null;
function getTransporter() {
    if (!_transporter) {
        _transporter = nodemailer.createTransport({
            service: 'gmail',
            auth: {
                user: process.env.EMAIL_USER,
                pass: process.env.EMAIL_PASS
            }
        });
    }
    return _transporter;
}

// POST /auth/send-otp — Rate limited: 5 attempts per 15 minutes (IP-based middleware)
router.post('/send-otp', authLimiter, async (req, res) => {
    const { email } = req.body;

    if (!isValidEmail(email)) {
        return res.status(400).json({ success: false, message: 'A valid email address is required' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const redis = getRedisClient();

    if (!redis || !redis.isOpen) {
        logger.error('Redis client not connected or unavailable');
        return res.status(500).json({ success: false, message: 'Security service unavailable. Please try again later.' });
    }

    try {
        const lockoutKey = `otp:lockout:${normalizedEmail}`;
        const cooldownKey = `otp:cooldown:${normalizedEmail}`;
        const resendsKey = `otp:resends:${normalizedEmail}`;
        const otpKey = `otp:hash:${normalizedEmail}`;
        const attemptsKey = `otp:attempts:${normalizedEmail}`;

        // 1. Check lockout status
        const isLockedOut = await redis.get(lockoutKey);
        if (isLockedOut) {
            const ttl = await redis.ttl(lockoutKey);
            const remainingMinutes = Math.ceil(ttl / 60);
            return res.json({
                success: false,
                message: `Too many failed attempts. Account is temporarily locked. Please try again in ${remainingMinutes} minute(s).`
            });
        }

        // 2. Enforce resend cooldown (30 seconds spacing)
        const hasCooldown = await redis.get(cooldownKey);
        if (hasCooldown) {
            const ttl = await redis.ttl(cooldownKey);
            return res.json({
                success: false,
                message: `Please wait ${ttl} second(s) before requesting another verification code.`
            });
        }

        // 3. Enforce maximum resend limit (3 requests per 15 minutes)
        const resendCountStr = await redis.get(resendsKey);
        const resendCount = resendCountStr ? parseInt(resendCountStr, 10) : 0;
        if (resendCount >= 3) {
            const ttl = await redis.ttl(resendsKey);
            const remainingMinutes = Math.ceil(ttl / 60);
            return res.json({
                success: false,
                message: `Maximum resend attempts reached. Please try again in ${remainingMinutes} minute(s).`
            });
        }

        // Generate a cryptographically secure 6-digit OTP
        const otp = crypto.randomInt(100000, 1000000).toString();
        const hashedOtp = crypto.createHash('sha256').update(otp).digest('hex');

        // Store hashed OTP in Redis with 5 minutes (300s) expiry
        await redis.set(otpKey, hashedOtp, { EX: 300 });

        // Set cooldown key for 30 seconds
        await redis.set(cooldownKey, '1', { EX: 30 });

        // Track resend attempts
        if (resendCount === 0) {
            await redis.set(resendsKey, '1', { EX: 900 });
        } else {
            await redis.incr(resendsKey);
        }

        // Reset verification attempts counter for the new OTP
        await redis.del(attemptsKey);

        // Send email
        const mailOptions = {
            from: process.env.EMAIL_USER,
            to: normalizedEmail,
            subject: 'PanCred Protocol - Your Verification OTP',
            text: `Your 6-digit verification code is: ${otp}. This code will expire in 5 minutes.`
        };

        await getTransporter().sendMail(mailOptions);
        logger.info('OTP successfully generated and sent', { email: normalizedEmail });

        return res.json({ success: true, message: 'OTP sent successfully' });

    } catch (error) {
        logger.error('Failed to generate or send OTP', { email: normalizedEmail, error: error.message });
        return res.status(500).json({ success: false, message: 'Failed to send OTP. Please try again.' });
    }
});

// POST /auth/verify-otp — Rate limited: 5 attempts per 15 minutes (IP-based middleware)
router.post('/verify-otp', authLimiter, async (req, res) => {
    const { email, otp } = req.body;

    if (!isValidEmail(email)) {
        return res.status(400).json({ success: false, message: 'A valid email address is required' });
    }
    if (!isValidOTP(otp)) {
        return res.status(400).json({ success: false, message: 'A valid 6-digit numeric verification code is required' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const redis = getRedisClient();

    if (!redis || !redis.isOpen) {
        logger.error('Redis client not connected or unavailable');
        return res.status(500).json({ success: false, message: 'Security service unavailable. Please try again later.' });
    }

    const lockoutKey = `otp:lockout:${normalizedEmail}`;
    const otpKey = `otp:hash:${normalizedEmail}`;
    const attemptsKey = `otp:attempts:${normalizedEmail}`;
    const resendsKey = `otp:resends:${normalizedEmail}`;
    const cooldownKey = `otp:cooldown:${normalizedEmail}`;

    try {
        // 1. Check lockout status
        const isLockedOut = await redis.get(lockoutKey);
        if (isLockedOut) {
            const ttl = await redis.ttl(lockoutKey);
            const remainingMinutes = Math.ceil(ttl / 60);
            return res.json({
                verified: false,
                message: `Too many failed attempts. Account is temporarily locked. Please try again in ${remainingMinutes} minute(s).`
            });
        }

        // 2. Retrieve the active hashed OTP
        const storedHash = await redis.get(otpKey);
        if (!storedHash) {
            return res.json({ verified: false, message: 'Verification code has expired or is invalid.' });
        }

        // 3. Check verification attempts
        const attemptsStr = await redis.get(attemptsKey);
        const attempts = attemptsStr ? parseInt(attemptsStr, 10) : 0;

        if (attempts >= 5) {
            // Trigger 15 minutes lockout
            await redis.set(lockoutKey, '1', { EX: 900 });
            await redis.del(otpKey);
            await redis.del(attemptsKey);
            logger.warn('Brute force lockout triggered', { email: normalizedEmail });
            return res.json({
                verified: false,
                message: 'Too many failed attempts. Account is temporarily locked. Please try again in 15 minutes.'
            });
        }

        // 4. Constant-time SHA-256 hash comparison
        const submittedHash = crypto.createHash('sha256').update(otp).digest('hex');
        const isMatch = crypto.timingSafeEqual(
            Buffer.from(storedHash, 'hex'),
            Buffer.from(submittedHash, 'hex')
        );

        if (isMatch) {
            // Success: clear states
            await redis.del(otpKey);
            await redis.del(attemptsKey);
            await redis.del(cooldownKey);
            await redis.del(resendsKey);

            logger.info('OTP successfully verified', { email: normalizedEmail });
            return res.json({ verified: true, message: 'OTP verified successfully' });
        } else {
            // Increment attempts
            const newAttempts = await redis.incr(attemptsKey);
            if (newAttempts === 1) {
                await redis.expire(attemptsKey, 300); // 5 minutes TTL
            }

            if (newAttempts >= 5) {
                await redis.set(lockoutKey, '1', { EX: 900 });
                await redis.del(otpKey);
                await redis.del(attemptsKey);
                logger.warn('Brute force lockout triggered on verification failure', { email: normalizedEmail });
                return res.json({
                    verified: false,
                    message: 'Too many failed attempts. Account is temporarily locked. Please try again in 15 minutes.'
                });
            }

            const remainingAttempts = 5 - newAttempts;
            return res.json({
                verified: false,
                message: `Invalid verification code. You have ${remainingAttempts} attempt(s) remaining.`
            });
        }

    } catch (error) {
        logger.error('Failed to verify OTP', { email: normalizedEmail, error: error.message });
        return res.status(500).json({ success: false, message: 'Failed to verify OTP. Please try again.' });
    }
});

module.exports = router;
