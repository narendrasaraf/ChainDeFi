'use strict';

const TrustScoreHistory = require('../models/TrustScoreHistory');
const User = require('../models/User');
const logger = require('../utils/logger');

/**
 * @desc    Get trust score history for a user
 * @route   GET /api/users/trust-score-history
 * @access  Private
 */
const getTrustScoreHistory = async (req, res) => {
    try {
        const userId = req.user._id;

        const history = await TrustScoreHistory.find({ user: userId })
            .sort({ createdAt: -1 })
            .populate('associatedLoan', 'amountRequested interestRate status')
            .lean();

        const user = await User.findById(userId).select('trustScore name role');

        res.status(200).json({
            success: true,
            currentScore: user.trustScore,
            name: user.name,
            role: user.role,
            history
        });
    } catch (error) {
        logger.error('Error fetching trust score history', { error: error.message });
        res.status(500).json({
            success: false,
            message: 'Server Error fetching trust score history.'
        });
    }
};

module.exports = { getTrustScoreHistory };
