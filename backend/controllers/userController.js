'use strict';

// npm packages
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const { ethers } = require('ethers');

// Models
const User = require('../models/User');
const TrustScoreHistory = require('../models/TrustScoreHistory');

// Services
const trustScore = require('../services/trustScoreService');
const logger = require('../utils/logger');

// Generate JWT
const generateToken = (id) => {
    if (!process.env.JWT_SECRET) {
        throw new Error('JWT_SECRET environment variable is not set');
    }
    return jwt.sign({ id }, process.env.JWT_SECRET, {
        expiresIn: '30d',
    });
};

// @desc    Register new user
// @route   POST /api/users/register
exports.registerUser = async (req, res) => {
    try {
        const { name, email, password } = req.body;

        if (!name || !email || !password) {
            return res.status(400).json({ message: 'Please add all fields' });
        }

        const userExists = await User.findOne({ email });
        if (userExists) {
            return res.status(400).json({ message: 'User already exists' });
        }

        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        const user = await User.create({
            name,
            email,
            password: hashedPassword,
        });

        if (user) {
            res.status(201).json({
                success: true,
                data: {
                    _id: user.id,
                    name: user.name,
                    email: user.email,
                    role: user.role,
                    kycStatus: user.kycStatus,
                    token: generateToken(user._id),
                }
            });
        } else {
            res.status(400).json({ message: 'Invalid user data' });
        }
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// In-memory nonce store for wallet signature challenges (move to Redis in production)
const walletNonces = new Map();

// @desc    Generate a nonce for wallet signature verification
// @route   POST /api/users/wallet-nonce
exports.getWalletNonce = async (req, res) => {
    try {
        const { walletAddress } = req.body;
        if (!walletAddress) {
            return res.status(400).json({ message: 'Wallet address required' });
        }
        const nonce = `PanCred Authentication: ${Date.now()}-${Math.random().toString(36).slice(2)}`;
        walletNonces.set(walletAddress.toLowerCase(), { nonce, expiry: Date.now() + 5 * 60 * 1000 });
        res.json({ success: true, nonce });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Authenticate/Register user via Wallet with signature verification
// @route   POST /api/users/wallet-login
exports.walletLogin = async (req, res) => {
    try {
        const { walletAddress, signature } = req.body;
        if (!walletAddress) {
            return res.status(400).json({ message: 'Wallet address required' });
        }
        if (!signature) {
            return res.status(400).json({ message: 'Signature required. Call /api/users/wallet-nonce first.' });
        }

        const nonceRecord = walletNonces.get(walletAddress.toLowerCase());
        if (!nonceRecord) {
            return res.status(400).json({ message: 'No nonce found. Call /api/users/wallet-nonce first.' });
        }
        if (Date.now() > nonceRecord.expiry) {
            walletNonces.delete(walletAddress.toLowerCase());
            return res.status(400).json({ message: 'Nonce expired. Request a new one.' });
        }

        let recoveredAddress;
        try {
            recoveredAddress = ethers.verifyMessage(nonceRecord.nonce, signature);
        } catch {
            return res.status(401).json({ message: 'Invalid signature format' });
        }

        if (recoveredAddress.toLowerCase() !== walletAddress.toLowerCase()) {
            return res.status(401).json({ message: 'Signature verification failed: address mismatch' });
        }

        walletNonces.delete(walletAddress.toLowerCase());

        let user = await User.findOne({ walletAddress: walletAddress.toLowerCase() });

        if (!user) {
            user = await User.create({
                name: `User ${walletAddress.slice(0, 6)}`,
                email: `${walletAddress.toLowerCase()}@pancred.io`,
                password: await bcrypt.hash(Math.random().toString(36), 10),
                walletAddress: walletAddress.toLowerCase(),
                role: 'Unassigned',
                kycStatus: 'Pending'
            });
        }

        res.json({
            success: true,
            data: {
                _id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                kycStatus: user.kycStatus,
                walletAddress: user.walletAddress,
                token: generateToken(user._id),
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Authenticate a user
// @route   POST /api/users/login
exports.loginUser = async (req, res) => {
    try {
        const { email, password } = req.body;

        const mongoose = require('mongoose');
        if (mongoose.connection.readyState !== 1) {
            return res.status(503).json({ success: false, message: 'Database connecting, please try again in a few seconds...' });
        }

        const user = await User.findOne({ email });

        if (user && (await bcrypt.compare(password, user.password))) {
            res.json({
                success: true,
                data: {
                    _id: user.id,
                    name: user.name,
                    email: user.email,
                    role: user.role,
                    kycStatus: user.kycStatus,
                    walletAddress: user.walletAddress,
                    token: generateToken(user._id),
                }
            });
        } else {
            res.status(401).json({ message: 'Invalid credentials' });
        }
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Update user role (Lender/Borrower)
// @route   PUT /api/users/role
exports.updateUserRole = async (req, res) => {
    try {
        const { role } = req.body;
        if (!['Borrower', 'Lender'].includes(role)) {
            return res.status(400).json({ message: 'Invalid role selection' });
        }

        const user = await User.findByIdAndUpdate(
            req.user.id,
            { role },
            { new: true, runValidators: true }
        );

        if (!user) return res.status(404).json({ message: 'User not found' });

        res.status(200).json({
            success: true,
            data: {
                _id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                kycStatus: user.kycStatus,
                walletAddress: user.walletAddress,
                token: generateToken(user._id),
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Verify Aadhaar (Mocked)
// @route   POST /api/users/verify-kyc
exports.verifyKyc = async (req, res) => {
    try {
        const { aadhaarNumber } = req.body;
        logger.debug('KYC verification request', { userId: req.user?._id });

        if (!/^\d{12}$/.test(aadhaarNumber)) {
            return res.status(400).json({ success: false, message: 'Invalid Aadhaar number. Must be 12 digits.' });
        }

        res.status(200).json({
            success: true,
            verified: true,
            message: 'Aadhaar verified successfully'
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Perform AI liveliness check using Hugging Face
// @route   POST /api/users/liveliness
exports.checkLiveliness = async (req, res) => {
    try {
        const { image } = req.body;
        if (!image) {
            return res.status(400).json({ success: false, message: 'Image is required for liveliness check' });
        }

        logger.debug('Analyzing image with Hugging Face');
        const base64Data = image.replace(/^data:image\/\w+;base64,/, "");
        const imageBuffer = Buffer.from(base64Data, 'base64');

        const hfModelId = process.env.HF_MODEL_ID || 'google/vit-base-patch16-224';

        const apiResponse = await fetch(`https://api-inference.huggingface.co/models/${hfModelId}`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${process.env.HF_API_KEY}`,
                'Content-Type': 'application/octet-stream',
                'x-wait-for-model': 'true'
            },
            body: imageBuffer
        });

        if (apiResponse.ok) {
            const modelResult = await apiResponse.json();
            logger.debug('HF analysis complete', { topScore: modelResult?.[0]?.score });

            if (modelResult && modelResult.length > 0 && modelResult[0].score > 0.05) {
                await User.findByIdAndUpdate(req.user.id, { kycStatus: 'FaceVerified' });

                return res.status(200).json({
                    success: true,
                    message: 'AI Liveliness Check Passed',
                    analysis: modelResult
                });
            } else {
                return res.status(422).json({
                    success: false,
                    message: 'AI could not confidently identify a face. Please adjust your lighting and try again.'
                });
            }
        } else {
            const errorLog = await apiResponse.text();
            logger.error('HF API error', { response: errorLog.slice(0, 200) });

            const message = errorLog.includes('loading')
                ? 'AI Engine is still warming up. Please wait 15 seconds and try again.'
                : 'AI analysis failed. Please ensure your face is well-lit and directly facing the camera.';

            return res.status(422).json({ success: false, message });
        }
    } catch (error) {
        logger.error('AI processing error', { error: error.message });
        res.status(500).json({ success: false, message: 'AI processing error. Please try again.' });
    }
};

// @desc    Submit KYC details and simulate Liveliness check/NFT minting
// @route   POST /api/users/kyc
exports.submitKYC = async (req, res) => {
    try {
        const { walletAddress, documentType, documentNumber, image } = req.body;

        if (!image) {
            return res.status(400).json({ success: false, message: 'Liveliness scan image is required' });
        }

        if (!walletAddress) {
            // STEP 1: Face Verification Only
            const updatedUser = await User.findByIdAndUpdate(
                req.user.id,
                { kycStatus: 'FaceVerified' },
                { new: true }
            );

            return res.status(200).json({
                success: true,
                message: 'Liveliness Check Passed. Please connect your wallet to mint your Identity NFT.',
                data: {
                    _id: updatedUser.id,
                    kycStatus: updatedUser.kycStatus,
                    token: generateToken(updatedUser._id),
                }
            });
        }

        // STEP 2: Use the Tx Hash provided by front-end (MetaMask signing)
        let nftTxHash = req.body.txHash;
        if (!nftTxHash) {
            return res.status(400).json({ success: false, message: 'Minting transaction hash is required for verification.' });
        }

        if (nftTxHash === "ALREADY_OWNED") {
            nftTxHash = "N/A (SBT Already in Wallet)";
        }

        const kycDetails = {
            documentType,
            documentNumber,
            verifiedAt: new Date()
        };

        const user = await User.findByIdAndUpdate(
            req.user.id,
            {
                kycStatus: 'Verified',
                kycDetails,
                nftIssued: true,
                trustScore: 300,
                walletAddress: walletAddress.toLowerCase(),
                nftTxHash
            },
            { new: true }
        );

        // Write trust score history entry for NFT minting
        try {
            await TrustScoreHistory.create({
                user: req.user.id,
                changeAmount: 300,
                previousScore: 0,
                newScore: 300,
                reason: 'NFT Minted',
                associatedLoan: null,
                metadata: { nftTxHash, walletAddress }
            });
            logger.info('NFT mint trust score recorded', { userId: req.user.id, score: '0 -> 300' });
        } catch (histErr) {
            logger.warn('Failed to record NFT mint history', { error: histErr.message });
        }

        // Trust Score: +50 for SBT Minted, +100 for KYC Verified
        try {
            await trustScore.increaseScore(req.user.id, 50, trustScore.ACTIONS.SBT_MINTED);
            await trustScore.increaseScore(req.user.id, 100, trustScore.ACTIONS.KYC_VERIFIED);
            logger.info('Post-KYC trust score applied', { userId: req.user.id });
        } catch (tsErr) {
            logger.warn('Post-KYC trust score boost failed', { error: tsErr.message });
        }

        // Send welcome email (fire-and-forget)
        try {
            const transporter = nodemailer.createTransport({
                service: 'gmail',
                auth: {
                    user: process.env.EMAIL_USER,
                    pass: process.env.EMAIL_PASS
                }
            });

            const welcomeMailOptions = {
                from: process.env.EMAIL_USER,
                to: user.email,
                subject: 'Welcome to PanCred - Your Identity is Verified!',
                html: `
                    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #f9f9f9; border-radius: 12px; overflow: hidden;">
                        <div style="background: linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%); padding: 40px 32px; text-align: center;">
                            <h1 style="color: #ffffff; margin: 0; font-size: 28px; letter-spacing: 1px;">PanCred</h1>
                            <p style="color: #a0aec0; margin: 8px 0 0; font-size: 14px;">Decentralised Identity &amp; Microfinance</p>
                        </div>
                        <div style="padding: 36px 32px;">
                            <h2 style="color: #1a1a2e; margin-top: 0;">Welcome aboard, ${user.name}!</h2>
                            <p style="color: #4a5568; line-height: 1.7;">Your identity has been successfully verified and your <strong>Soulbound Identity NFT</strong> has been issued to your wallet. You are now a verified <strong>${user.role}</strong> on the PanCred network.</p>

                            <div style="background: #edf2f7; border-radius: 8px; padding: 20px; margin: 24px 0;">
                                <p style="margin: 0 0 8px; color: #718096; font-size: 13px; text-transform: uppercase; letter-spacing: 0.5px;">Wallet Address</p>
                                <p style="margin: 0; color: #2d3748; font-family: monospace; font-size: 14px; word-break: break-all;">${user.walletAddress}</p>
                            </div>

                            <div style="background: #edf2f7; border-radius: 8px; padding: 20px; margin: 24px 0;">
                                <p style="margin: 0 0 8px; color: #718096; font-size: 13px; text-transform: uppercase; letter-spacing: 0.5px;">NFT Mint Transaction</p>
                                <p style="margin: 0; color: #2d3748; font-family: monospace; font-size: 14px; word-break: break-all;">${nftTxHash}</p>
                            </div>

                            <p style="color: #4a5568; line-height: 1.7;">You can now access the full PanCred platform - request or fund microloans, build your trust score, and grow your on-chain financial identity.</p>

                            <div style="text-align: center; margin-top: 32px;">
                                <a href="https://pancred.app/dashboard" style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: #ffffff; text-decoration: none; padding: 14px 32px; border-radius: 8px; font-weight: bold; font-size: 15px;">Go to Dashboard</a>
                            </div>
                        </div>
                        <div style="background: #edf2f7; padding: 20px 32px; text-align: center;">
                            <p style="margin: 0; color: #a0aec0; font-size: 12px;">© 2025 PanCred · Powered by the PanCred Protocol · This email was sent to ${user.email}</p>
                        </div>
                    </div>
                `
            };

            transporter.sendMail(welcomeMailOptions)
                .then(() => logger.info('Welcome email sent', { to: user.email }))
                .catch(err => logger.warn('Welcome email send failed', { error: err.message }));
        } catch (emailErr) {
            logger.warn('Failed to send welcome email', { error: emailErr.message });
        }

        res.status(200).json({
            success: true,
            message: 'KYC Verified and Soulbound NFT Issued to your wallet!',
            data: {
                _id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                kycStatus: user.kycStatus,
                walletAddress: user.walletAddress,
                nftIssued: user.nftIssued,
                token: generateToken(user._id),
            }
        });

    } catch (error) {
        logger.error('submitKYC failed', { error: error.message });
        res.status(500).json({ success: false, message: error.message });
    }
};

// @desc    Get current user's profile
// @route   GET /api/users/me
// @access  Private
exports.getMe = async (req, res) => {
    try {
        const user = await User.findById(req.user.id)
            .select('-password')
            .lean();

        if (!user) return res.status(404).json({ success: false, message: 'User not found' });

        // Fetch trust history from dedicated collection (trustHistory was removed from User model)
        const trustHistory = await TrustScoreHistory.find({ user: req.user.id })
            .sort({ createdAt: -1 })
            .limit(50)
            .lean();

        res.status(200).json({
            success: true,
            data: {
                _id: user._id,
                name: user.name,
                email: user.email,
                role: user.role,
                kycStatus: user.kycStatus,
                walletAddress: user.walletAddress,
                trustScore: user.trustScore ?? 300,
                completedLoans: user.completedLoans ?? 0,
                hasReceivedFirstInstallmentBonus: user.hasReceivedFirstInstallmentBonus ?? false,
                hasReceivedFirstFullRepaymentBonus: user.hasReceivedFirstFullRepaymentBonus ?? false,
                trustHistory,
                nftIssued: user.nftIssued,
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};
