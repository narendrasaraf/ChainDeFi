'use strict';

const logger = require('../logger/logger');

const MIN_SCORE = 0;
const MAX_SCORE = 1000;
const clamp = (n) => Math.max(MIN_SCORE, Math.min(MAX_SCORE, n));

const ACTION_FIRST_INSTALLMENT = 'First Installment Paid';
const ACTION_FIRST_FULL_REPAYMENT = 'First Loan Completed';
const ACTION_SBT_MINTED = 'SBT Minted';
const ACTION_KYC_VERIFIED = 'KYC Verified';

class TrustScoreService {
    constructor(userRepository, trustRepository) {
        this.userRepository = userRepository;
        this.trustRepository = trustRepository;
    }

    async increaseScore(userId, points, reason) {
        try {
            const id = userId?._id || userId;
            const user = await this.userRepository.findById(id);
            if (!user) throw new Error(`User ${userId} not found`);

            // Idempotency guards
            if (reason === ACTION_FIRST_INSTALLMENT) {
                if (user.hasReceivedFirstInstallmentBonus) {
                    logger.debug('Skipped duplicate first-installment bonus', { userId: id.toString() });
                    return user.trustScore;
                }
                user.hasReceivedFirstInstallmentBonus = true;
            }

            if (reason === ACTION_FIRST_FULL_REPAYMENT) {
                if (user.hasReceivedFirstFullRepaymentBonus) {
                    logger.debug('Skipped duplicate first-loan-completed bonus', { userId: id.toString() });
                    return user.trustScore;
                }
                user.hasReceivedFirstFullRepaymentBonus = true;
            }

            const oldScore = user.trustScore ?? MIN_SCORE;
            const newScore = clamp(oldScore + points);

            user.trustScore = newScore;

            await this.trustRepository.create({
                user: user._id,
                changeAmount: +points,
                previousScore: oldScore,
                newScore,
                reason,
            });

            await user.save();

            logger.info('Trust score updated', {
                userId: (user.walletAddress || user._id).toString(),
                oldScore,
                newScore,
                reason
            });

            return newScore;
        } catch (err) {
            logger.error('increaseScore error', { userId: userId?.toString(), error: err.message });
            throw err;
        }
    }

    async decreaseScore(userId, points, reason) {
        try {
            const id = userId?._id || userId;
            const user = await this.userRepository.findById(id);
            if (!user) throw new Error(`User ${userId} not found`);

            const oldScore = user.trustScore ?? MIN_SCORE;
            const newScore = clamp(oldScore - points);

            user.trustScore = newScore;

            await this.trustRepository.create({
                user: user._id,
                changeAmount: -Math.abs(points),
                previousScore: oldScore,
                newScore,
                reason,
            });

            await user.save();

            logger.info('Trust score updated', {
                userId: (user.walletAddress || user._id).toString(),
                oldScore,
                newScore,
                reason
            });

            return newScore;
        } catch (err) {
            logger.error('decreaseScore error', { userId: userId?.toString(), error: err.message });
            throw err;
        }
    }
}

const ACTIONS = {
    SBT_MINTED: ACTION_SBT_MINTED,
    KYC_VERIFIED: ACTION_KYC_VERIFIED,
    FIRST_INSTALLMENT: ACTION_FIRST_INSTALLMENT,
    INSTALLMENT_PAID: 'Installment Paid',
    FIRST_LOAN_COMPLETED: ACTION_FIRST_FULL_REPAYMENT,
    INSTALLMENT_MISSED: 'Installment Missed',
    LOAN_DEFAULTED: 'Loan Defaulted',
};

module.exports = {
    TrustScoreService,
    ACTIONS
};
