'use strict';

const jwt = require('jsonwebtoken');
const logger = require('../logger/logger');

/**
 * Creates auth middleware using the provided userRepository instance.
 */
const protect = (userRepository) => async (req, res, next) => {
    let token;

    if (
        req.headers.authorization &&
        req.headers.authorization.startsWith('Bearer')
    ) {
        try {
            token = req.headers.authorization.split(' ')[1];

            if (!process.env.JWT_SECRET) {
                logger.error('JWT_SECRET environment variable is not set');
                return res.status(500).json({ success: false, message: 'Server configuration error' });
            }

            const decoded = jwt.verify(token, process.env.JWT_SECRET);
            const user = await userRepository.findById(decoded.id);
            if (!user) {
                return res.status(401).json({ success: false, message: 'Not authorized, user not found' });
            }
            req.user = user;
            return next();
        } catch (error) {
            logger.warn('Token verification failed', { error: error.message });
            return res.status(401).json({ success: false, message: 'Not authorized, token failed' });
        }
    }

    if (!token) {
        return res.status(401).json({ success: false, message: 'Not authorized, no token' });
    }
};

/**
 * Optionally decodes the token if present, but does not block the request if absent/invalid.
 */
const optionalProtect = (userRepository) => async (req, res, next) => {
    if (
        req.headers.authorization &&
        req.headers.authorization.startsWith('Bearer')
    ) {
        try {
            const token = req.headers.authorization.split(' ')[1];
            if (process.env.JWT_SECRET) {
                const decoded = jwt.verify(token, process.env.JWT_SECRET);
                req.user = await userRepository.findById(decoded.id);
            }
        } catch (error) {
            // Ignore error and proceed as unauthenticated
        }
    }
    next();
};

module.exports = { protect, optionalProtect };
