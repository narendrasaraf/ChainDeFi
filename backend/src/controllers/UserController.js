'use strict';

class UserController {
    constructor(userService) {
        this.userService = userService;

        this.registerUser = this.registerUser.bind(this);
        this.getWalletNonce = this.getWalletNonce.bind(this);
        this.walletLogin = this.walletLogin.bind(this);
        this.loginUser = this.loginUser.bind(this);
        this.firebaseLogin = this.firebaseLogin.bind(this);
        this.updateUserRole = this.updateUserRole.bind(this);
        this.verifyKyc = this.verifyKyc.bind(this);
        this.checkLiveliness = this.checkLiveliness.bind(this);
        this.submitKYC = this.submitKYC.bind(this);
        this.getMe = this.getMe.bind(this);
        this.getTrustScoreHistory = this.getTrustScoreHistory.bind(this);
    }

    async registerUser(req, res, next) {
        try {
            const { name, email, password } = req.body;
            if (!name || !email || !password) {
                return res.status(400).json({ success: false, message: 'Please add all fields' });
            }
            const data = await this.userService.registerUser(name, email, password);
            res.status(201).json({
                success: true,
                data
            });
        } catch (error) {
            next(error);
        }
    }

    async getWalletNonce(req, res, next) {
        try {
            const { walletAddress } = req.body;
            if (!walletAddress) {
                return res.status(400).json({ success: false, message: 'Wallet address required' });
            }
            const nonce = this.userService.generateWalletNonce(walletAddress);
            res.json({ success: true, nonce });
        } catch (error) {
            next(error);
        }
    }

    async walletLogin(req, res, next) {
        try {
            const { walletAddress, signature } = req.body;
            if (!walletAddress) {
                return res.status(400).json({ success: false, message: 'Wallet address required' });
            }
            if (!signature) {
                return res.status(400).json({ success: false, message: 'Signature required. Call /api/users/wallet-nonce first.' });
            }
            const data = await this.userService.walletLogin(walletAddress, signature);
            res.json({
                success: true,
                data
            });
        } catch (error) {
            next(error);
        }
    }

    async loginUser(req, res, next) {
        try {
            const { email, password } = req.body;
            if (!email || !password) {
                return res.status(400).json({ success: false, message: 'Email and password required' });
            }
            const data = await this.userService.loginUser(email, password);
            res.json({
                success: true,
                data
            });
        } catch (error) {
            next(error);
        }
    }

    async firebaseLogin(req, res, next) {
        try {
            const { idToken } = req.body;
            if (!idToken) {
                return res.status(400).json({ success: false, message: 'Firebase ID token is required' });
            }
            const data = await this.userService.firebaseLogin(idToken);
            res.json({
                success: true,
                data
            });
        } catch (error) {
            next(error);
        }
    }

    async updateUserRole(req, res, next) {
        try {
            const { role } = req.body;
            const data = await this.userService.updateUserRole(req.user.id, role);
            res.status(200).json({
                success: true,
                data
            });
        } catch (error) {
            next(error);
        }
    }

    async verifyKyc(req, res, next) {
        try {
            const { aadhaarNumber } = req.body;
            const result = this.userService.verifyKyc(aadhaarNumber);
            res.status(200).json({
                success: true,
                ...result
            });
        } catch (error) {
            next(error);
        }
    }

    async checkLiveliness(req, res, next) {
        try {
            const { image } = req.body;
            const result = await this.userService.checkLiveliness(req.user.id, image);
            res.status(200).json(result);
        } catch (error) {
            next(error);
        }
    }

    async submitKYC(req, res, next) {
        try {
            const { walletAddress, documentType, documentNumber, image, txHash } = req.body;
            const result = await this.userService.submitKYC(req.user.id, {
                walletAddress,
                documentType,
                documentNumber,
                image,
                txHash
            });
            res.status(200).json(result);
        } catch (error) {
            next(error);
        }
    }

    async getMe(req, res, next) {
        try {
            const data = await this.userService.getMe(req.user.id);
            res.status(200).json({
                success: true,
                data
            });
        } catch (error) {
            next(error);
        }
    }

    async getTrustScoreHistory(req, res, next) {
        try {
            const userId = req.user.id || req.user._id;
            const history = await this.userService.trustRepository.findByUser(userId);
            const populated = await this.userService.trustRepository.model.populate(history, {
                path: 'associatedLoan',
                select: 'amountRequested interestRate status'
            });
            const user = await this.userService.userRepository.findById(userId);

            res.status(200).json({
                success: true,
                currentScore: user.trustScore ?? 300,
                name: user.name,
                role: user.role,
                history: populated
            });
        } catch (error) {
            next(error);
        }
    }
}

module.exports = UserController;
