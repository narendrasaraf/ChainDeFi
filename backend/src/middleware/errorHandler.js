'use strict';

const logger = require('../logger/logger');
const { AppError } = require('../utils/errors');

module.exports = (err, req, res, next) => {
    err.statusCode = err.statusCode || 500;
    err.status = err.status || 'error';

    if (err.isOperational) {
        // Operational, trusted error: send message to client
        return res.status(err.statusCode).json({
            success: false,
            status: err.status,
            message: err.message
        });
    } else {
        // Programming or other unknown error: don't leak details
        logger.error('Unexpected System Error', {
            message: err.message,
            stack: err.stack,
            url: req.originalUrl,
            method: req.method
        });

        return res.status(500).json({
            success: false,
            status: 'error',
            message: 'An unexpected error occurred. Please try again later.'
        });
    }
};
