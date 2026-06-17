'use strict';

const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { ValidationError, AppError } = require('../utils/errors');
const logger = require('../logger/logger');

class AuthService {
    constructor(getRedisClient) {
        this.getRedisClient = getRedisClient;
        this._transporter = null;
    }

    _getTransporter() {
        if (!this._transporter) {
            this._transporter = nodemailer.createTransport({
                service: 'gmail',
                auth: {
                    user: process.env.EMAIL_USER,
                    pass: process.env.EMAIL_PASS
                }
            });
        }
        return this._transporter;
    }

    _getRedis() {
        const redis = this.getRedisClient();
        if (!redis || !redis.isOpen) {
            throw new AppError('Security service unavailable. Please try again later.', 500);
        }
        return redis;
    }

    async sendOtp(email) {
        const normalizedEmail = email.trim().toLowerCase();
        const redis = this._getRedis();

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
            return {
                success: false,
                message: `Too many failed attempts. Account is temporarily locked. Please try again in ${remainingMinutes} minute(s).`
            };
        }

        // 2. Enforce resend cooldown (30 seconds spacing)
        const hasCooldown = await redis.get(cooldownKey);
        if (hasCooldown) {
            const ttl = await redis.ttl(cooldownKey);
            return {
                success: false,
                message: `Please wait ${ttl} second(s) before requesting another verification code.`
            };
        }

        // 3. Enforce maximum resend limit (3 requests per 15 minutes)
        const resendCountStr = await redis.get(resendsKey);
        const resendCount = resendCountStr ? parseInt(resendCountStr, 10) : 0;
        if (resendCount >= 3) {
            const ttl = await redis.ttl(resendsKey);
            const remainingMinutes = Math.ceil(ttl / 60);
            return {
                success: false,
                message: `Maximum resend attempts reached. Please try again in ${remainingMinutes} minute(s).`
            };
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
        if (process.env.EMAIL_USER && process.env.EMAIL_PASS) {
            const mailOptions = {
                from: process.env.EMAIL_USER,
                to: normalizedEmail,
                subject: 'PanCred Protocol - Your Verification OTP',
                text: `Your 6-digit verification code is: ${otp}. This code will expire in 5 minutes.`
            };
            await this._getTransporter().sendMail(mailOptions);
        } else {
            logger.warn('EMAIL_USER or EMAIL_PASS not configured. Simulated OTP is:', { otp });
        }

        logger.info('OTP successfully generated and sent', { email: normalizedEmail });
        return { success: true, message: 'OTP sent successfully' };
    }

    async verifyOtp(email, otp) {
        const normalizedEmail = email.trim().toLowerCase();
        const redis = this._getRedis();

        const lockoutKey = `otp:lockout:${normalizedEmail}`;
        const otpKey = `otp:hash:${normalizedEmail}`;
        const attemptsKey = `otp:attempts:${normalizedEmail}`;
        const resendsKey = `otp:resends:${normalizedEmail}`;
        const cooldownKey = `otp:cooldown:${normalizedEmail}`;

        // 1. Check lockout status
        const isLockedOut = await redis.get(lockoutKey);
        if (isLockedOut) {
            const ttl = await redis.ttl(lockoutKey);
            const remainingMinutes = Math.ceil(ttl / 60);
            return {
                verified: false,
                message: `Too many failed attempts. Account is temporarily locked. Please try again in ${remainingMinutes} minute(s).`
            };
        }

        // 2. Retrieve the active hashed OTP
        const storedHash = await redis.get(otpKey);
        if (!storedHash) {
            return { verified: false, message: 'Verification code has expired or is invalid.' };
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
            return {
                verified: false,
                message: 'Too many failed attempts. Account is temporarily locked. Please try again in 15 minutes.'
            };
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
            return { verified: true, message: 'OTP verified successfully' };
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
                return {
                    verified: false,
                    message: 'Too many failed attempts. Account is temporarily locked. Please try again in 15 minutes.'
                };
            }

            const remainingAttempts = 5 - newAttempts;
            return {
                verified: false,
                message: `Invalid verification code. You have ${remainingAttempts} attempt(s) remaining.`
            };
        }
    }
}

module.exports = AuthService;
