'use strict';

/**
 * logger.js — Lightweight structured logger for the backend.
 *
 * Replaces raw console.log/console.error with level-aware logging.
 * Controlled by LOG_LEVEL environment variable:
 *   debug < info < warn < error
 *
 * Usage:
 *   const logger = require('./logger/logger');
 *   logger.info('Server started', { port: 5000 });
 *   logger.error('DB failed', { code: err.code });
 */

const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };
const currentLevel = LEVELS[process.env.LOG_LEVEL] ?? LEVELS.info;

function formatMessage(level, message, data) {
    const entry = {
        timestamp: new Date().toISOString(),
        level,
        message,
    };
    if (data !== undefined) entry.data = data;
    return JSON.stringify(entry);
}

const logger = {
    debug(message, data) {
        if (currentLevel <= LEVELS.debug) {
            console.log(formatMessage('debug', message, data));
        }
    },
    info(message, data) {
        if (currentLevel <= LEVELS.info) {
            console.log(formatMessage('info', message, data));
        }
    },
    warn(message, data) {
        if (currentLevel <= LEVELS.warn) {
            console.warn(formatMessage('warn', message, data));
        }
    },
    error(message, data) {
        if (currentLevel <= LEVELS.error) {
            console.error(formatMessage('error', message, data));
        }
    },
};

module.exports = logger;
