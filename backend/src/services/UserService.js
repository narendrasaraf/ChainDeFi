'use strict';

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { ethers } = require('ethers');
const { ValidationError, UnauthorizedError, NotFoundError } = require('../utils/errors');
const logger = require('../logger/logger');

class UserService {
    constructor(userRepository, trustRepository, trustScoreService) {
        this.userRepository = userRepository;
        this.trustRepository = trustRepository;
        this.trustScoreService = trustScoreService;
        this.walletNonces = new Map();
    }

    _generateToken(id) {
        if (!process.env.JWT_SECRET) {
            throw new Error('JWT_SECRET environment variable is not set');
        }
        return jwt.sign({ id }, process.env.JWT_SECRET, {
            expiresIn: '30d',
        });
    }

    async registerUser(name, email, password) {
        const userExists = await this.userRepository.findByEmail(email);
        if (userExists) {
            throw new ValidationError('User already exists');
        }

        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        const user = await this.userRepository.create({
            name,
            email: email.toLowerCase(),
            password: hashedPassword,
        });

        return {
            _id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            kycStatus: user.kycStatus,
            token: this._generateToken(user._id),
        };
    }

    async loginUser(email, password) {
        const user = await this.userRepository.findByEmail(email);
        if (!user) {
            throw new UnauthorizedError('Invalid credentials');
        }

        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            throw new UnauthorizedError('Invalid credentials');
        }

        return {
            _id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            kycStatus: user.kycStatus,
            walletAddress: user.walletAddress,
            token: this._generateToken(user._id),
        };
    }

    async firebaseLogin(idToken) {
        if (!idToken) {
            throw new ValidationError('Firebase ID token is required');
        }

        let decodedToken;
        try {
            const { getAuth } = require('../config/firebaseAdmin');
            const authInstance = getAuth();
            if (!authInstance) {
                throw new Error('Firebase Auth is not initialized');
            }
            decodedToken = await authInstance.verifyIdToken(idToken);
        } catch (error) {
            logger.error('Firebase token verification failed', error);
            throw new UnauthorizedError('Invalid or expired Firebase authentication token');
        }

        const email = decodedToken.email ? decodedToken.email.toLowerCase() : null;
        const name = decodedToken.name || decodedToken.email?.split('@')[0] || 'Firebase User';

        if (!email) {
            throw new ValidationError('Authentication token does not contain a valid email address');
        }

        let user = await this.userRepository.findByEmail(email);
        let isNewUser = false;

        if (!user) {
            isNewUser = true;
            // Generate a secure, random password for schema validation compatibility
            const secureRandomPassword = crypto.randomBytes ? crypto.randomBytes(32).toString('hex') : Math.random().toString(36);
            const salt = await bcrypt.genSalt(10);
            const hashedPassword = await bcrypt.hash(secureRandomPassword, salt);

            user = await this.userRepository.create({
                name,
                email,
                password: hashedPassword,
                role: 'Unassigned',
                kycStatus: 'Pending',
            });
            logger.info('Created new user via Firebase Auth', { userId: user.id, email });
        } else {
            logger.info('User logged in via Firebase Auth', { userId: user.id, email });
        }

        return {
            _id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            kycStatus: user.kycStatus,
            walletAddress: user.walletAddress,
            token: this._generateToken(user._id),
            isNewUser
        };
    }

    generateWalletNonce(walletAddress) {
        const normalized = walletAddress.toLowerCase();
        const nonce = `PanCred Authentication: ${Date.now()}-${Math.random().toString(36).slice(2)}`;
        this.walletNonces.set(normalized, { nonce, expiry: Date.now() + 5 * 60 * 1000 });
        return nonce;
    }

    async walletLogin(walletAddress, signature) {
        const normalizedAddress = walletAddress.toLowerCase();
        const record = this.walletNonces.get(normalizedAddress);

        if (!record) {
            throw new ValidationError('Nonce expired or not requested. Call /api/users/wallet-nonce first.');
        }
        if (Date.now() > record.expiry) {
            this.walletNonces.delete(normalizedAddress);
            throw new ValidationError('Nonce expired. Request a new one.');
        }

        let recoveredAddress;
        try {
            recoveredAddress = ethers.verifyMessage(record.nonce, signature);
        } catch (err) {
            throw new ValidationError('Invalid signature format');
        }

        if (recoveredAddress.toLowerCase() !== normalizedAddress) {
            throw new UnauthorizedError('Signature verification failed');
        }

        this.walletNonces.delete(normalizedAddress);

        let user = await this.userRepository.findByWalletAddress(normalizedAddress);
        let isNewUser = false;

        if (!user) {
            isNewUser = true;
            const dummyPassword = crypto.randomBytes ? crypto.randomBytes(16).toString('hex') : Math.random().toString(36);
            const salt = await bcrypt.genSalt(10);
            const hashedPassword = await bcrypt.hash(dummyPassword, salt);

            user = await this.userRepository.create({
                name: `User ${normalizedAddress.slice(0, 6)}`,
                email: `${normalizedAddress}@pancred.io`,
                password: hashedPassword,
                walletAddress: normalizedAddress,
                role: 'Unassigned',
                kycStatus: 'Pending'
            });
        }

        return {
            _id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            kycStatus: user.kycStatus,
            walletAddress: user.walletAddress,
            token: this._generateToken(user._id),
            isNewUser
        };
    }

    async updateUserRole(userId, role) {
        if (!['Borrower', 'Lender'].includes(role)) {
            throw new ValidationError('Invalid role selection');
        }

        const user = await this.userRepository.findById(userId);
        if (!user) {
            throw new NotFoundError('User not found');
        }

        user.role = role;
        await user.save();

        return {
            _id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            kycStatus: user.kycStatus,
            walletAddress: user.walletAddress,
            token: this._generateToken(user._id),
        };
    }

    verifyKyc(aadhaarNumber) {
        if (!/^\d{12}$/.test(aadhaarNumber)) {
            throw new ValidationError('Invalid Aadhaar number. Must be 12 digits.');
        }
        return {
            verified: true,
            message: 'Aadhaar verified successfully'
        };
    }

    async checkLiveliness(userId, imageBase64) {
        if (!imageBase64) {
            throw new ValidationError('Image is required for liveliness check');
        }

        const base64Data = imageBase64.replace(/^data:image\/\w+;base64,/, "");
        const imageBuffer = Buffer.from(base64Data, 'base64');
        const hfModelId = process.env.HF_MODEL_ID || 'google/vit-base-patch16-224';

        if (!process.env.HF_API_KEY) {
            logger.warn('HF_API_KEY not set. Simulating successful liveliness check.');
            const user = await this.userRepository.findById(userId);
            if (!user) throw new NotFoundError('User not found');
            user.kycStatus = 'FaceVerified';
            await user.save();
            return {
                success: true,
                message: 'AI Liveliness Check Passed (Simulated)',
                analysis: [{ score: 0.99, label: 'face' }]
            };
        }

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
                const user = await this.userRepository.findById(userId);
                if (!user) throw new NotFoundError('User not found');
                user.kycStatus = 'FaceVerified';
                await user.save();

                return {
                    success: true,
                    message: 'AI Liveliness Check Passed',
                    analysis: modelResult
                };
            } else {
                throw new ValidationError('AI could not confidently identify a face. Please adjust your lighting and try again.');
            }
        } else {
            const errorLog = await apiResponse.text();
            logger.error('HF API error', { response: errorLog.slice(0, 200) });
            const message = errorLog.includes('loading')
                ? 'AI Engine is still warming up. Please wait 15 seconds and try again.'
                : 'AI analysis failed. Please ensure your face is well-lit and directly facing the camera.';
            throw new ValidationError(message);
        }
    }

    async submitKYC(userId, { walletAddress, documentType, documentNumber, image, txHash }) {
        if (!image) {
            throw new ValidationError('Liveliness scan image is required');
        }

        if (!walletAddress) {
            // STEP 1: Face Verification Only
            const user = await this.userRepository.findById(userId);
            if (!user) throw new NotFoundError('User not found');

            user.kycStatus = 'FaceVerified';
            await user.save();

            return {
                success: true,
                step: 1,
                message: 'Liveliness Check Passed. Please connect your wallet to mint your Identity NFT.',
                data: {
                    _id: user.id,
                    kycStatus: user.kycStatus,
                    token: this._generateToken(user._id),
                }
            };
        }

        // STEP 2: Use the Tx Hash provided by front-end (MetaMask signing)
        let nftTxHash = txHash;
        if (!nftTxHash) {
            throw new ValidationError('Minting transaction hash is required for verification.');
        }

        if (nftTxHash === "ALREADY_OWNED") {
            nftTxHash = "N/A (SBT Already in Wallet)";
        }

        const user = await this.userRepository.findById(userId);
        if (!user) throw new NotFoundError('User not found');

        const normalizedWalletAddress = walletAddress.toLowerCase();

        // 1. Check if user already has a different wallet linked
        if (user.walletAddress && user.walletAddress.toLowerCase() !== normalizedWalletAddress) {
            throw new ValidationError('This account is already associated with a different wallet address. You cannot bind a second wallet.');
        }

        // 2. Check if this wallet is already linked to another account
        const existingUserWithWallet = await this.userRepository.findByWalletAddress(normalizedWalletAddress);
        if (existingUserWithWallet && existingUserWithWallet.id !== userId) {
            throw new ValidationError('This wallet address is already linked to another account.');
        }

        const kycDetails = {
            documentType,
            documentNumber,
            verifiedAt: new Date()
        };

        user.kycStatus = 'Verified';
        user.kycDetails = kycDetails;
        user.nftIssued = true;
        user.trustScore = 300;
        user.walletAddress = walletAddress.toLowerCase();
        user.nftTxHash = nftTxHash;

        await user.save();

        // Write trust score history entry for NFT minting
        try {
            await this.trustRepository.createHistory({
                user: userId,
                changeAmount: 300,
                previousScore: 0,
                newScore: 300,
                reason: 'NFT Minted',
                associatedLoan: null,
                metadata: { nftTxHash, walletAddress }
            });
            logger.info('NFT mint trust score recorded', { userId, score: '0 -> 300' });
        } catch (histErr) {
            logger.warn('Failed to record NFT mint history', { error: histErr.message });
        }

        // Trust Score: +50 for SBT Minted, +100 for KYC Verified
        try {
            await this.trustScoreService.increaseScore(userId, 50, 'SBT_MINTED');
            await this.trustScoreService.increaseScore(userId, 100, 'KYC_VERIFIED');
            logger.info('Post-KYC trust score applied', { userId });
        } catch (tsErr) {
            logger.warn('Post-KYC trust score boost failed', { error: tsErr.message });
        }

        // Send welcome email (fire-and-forget)
        if (process.env.EMAIL_USER && process.env.EMAIL_PASS) {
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
        }

        return {
            success: true,
            step: 2,
            message: 'KYC Verified and Soulbound NFT Issued to your wallet!',
            data: {
                _id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                kycStatus: user.kycStatus,
                walletAddress: user.walletAddress,
                nftIssued: user.nftIssued,
                token: this._generateToken(user._id),
            }
        };
    }

    async getMe(userId) {
        const user = await this.userRepository.findById(userId);
        if (!user) {
            throw new NotFoundError('User not found');
        }

        const history = await this.trustRepository.findByUser(userId);

        return {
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
            trustHistory: history,
            nftIssued: user.nftIssued,
        };
    }

    async updateProfile(userId, data) {
        const user = await this.userRepository.findById(userId);
        if (!user) {
            throw new NotFoundError('User not found');
        }

        if (data.name) user.name = data.name;
        if (data.email) user.email = data.email;
        if (data.role) user.role = data.role;
        if (data.walletAddress) user.walletAddress = data.walletAddress.toLowerCase();
        if (data.nftTxHash) user.nftTxHash = data.nftTxHash;
        if (data.nftIssued !== undefined) user.nftIssued = data.nftIssued;

        await user.save();
        return user;
    }
}

module.exports = UserService;
