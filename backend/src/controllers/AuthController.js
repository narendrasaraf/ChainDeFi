'use strict';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

class AuthController {
    constructor(authService) {
        this.authService = authService;
        this.sendOtp = this.sendOtp.bind(this);
        this.verifyOtp = this.verifyOtp.bind(this);
    }

    _isValidEmail(email) {
        return email && typeof email === 'string' && EMAIL_REGEX.test(email.trim());
    }

    _isValidOTP(otp) {
        return otp && typeof otp === 'string' && /^\d{6}$/.test(otp);
    }

    async sendOtp(req, res, next) {
        try {
            const { email } = req.body;
            if (!this._isValidEmail(email)) {
                return res.status(400).json({ success: false, message: 'A valid email address is required' });
            }

            const result = await this.authService.sendOtp(email);
            return res.json(result);
        } catch (error) {
            next(error);
        }
    }

    async verifyOtp(req, res, next) {
        try {
            const { email, otp } = req.body;
            if (!this._isValidEmail(email)) {
                return res.status(400).json({ success: false, message: 'A valid email address is required' });
            }
            if (!this._isValidOTP(otp)) {
                return res.status(400).json({ success: false, message: 'A valid 6-digit numeric verification code is required' });
            }

            const result = await this.authService.verifyOtp(email, otp);
            return res.json(result);
        } catch (error) {
            next(error);
        }
    }
}

module.exports = AuthController;
