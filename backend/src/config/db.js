'use strict';

const mongoose = require('mongoose');
const { createClient } = require('redis');
const logger = require('../logger/logger');

const MAX_DB_RETRIES = 10;
let dbRetryCount = 0;

const connectDB = async () => {
    try {
        const conn = await mongoose.connect(process.env.MONGO_URI, {
            serverSelectionTimeoutMS: 10000,
            family: 4
        });
        logger.info('MongoDB connected', { host: conn.connection.host });
        dbRetryCount = 0;
    } catch (error) {
        logger.error('MongoDB connection failed', {
            message: error.message,
            code: error.code
        });

        if (error.message && error.message.includes('querySrv')) {
            logger.warn('SRV DNS lookup failed', {
                hint: `nslookup -type=SRV _mongodb._tcp.${extractHostFromUri(process.env.MONGO_URI)}`
            });
        }

        // SRV fallback
        if (process.env.MONGO_URI_FALLBACK && error.message && error.message.includes('querySrv')) {
            try {
                logger.info('Attempting MongoDB fallback connection');
                const fallbackConn = await mongoose.connect(process.env.MONGO_URI_FALLBACK, {
                    serverSelectionTimeoutMS: 10000,
                    family: 4
                });
                logger.info('MongoDB connected via fallback', { host: fallbackConn.connection.host });
                dbRetryCount = 0;
                return;
            } catch (fbErr) {
                logger.error('Fallback MongoDB connection failed', { message: fbErr.message });
            }
        }

        // Retry with exponential backoff
        dbRetryCount++;
        if (dbRetryCount > MAX_DB_RETRIES) {
            logger.error('Max DB retries exceeded, exiting', { maxRetries: MAX_DB_RETRIES });
            process.exit(1);
        }
        const delay = Math.min(5000 * Math.pow(2, dbRetryCount - 1), 60000);
        logger.info('Retrying DB connection', {
            attempt: dbRetryCount,
            maxRetries: MAX_DB_RETRIES,
            delayMs: delay
        });
        setTimeout(connectDB, delay);
    }
};

function extractHostFromUri(uri) {
    try {
        const stripped = uri.replace(/^mongodb(?:\+srv)?:\/\//, '');
        const afterCreds = stripped.includes('@') ? stripped.split('@')[1] : stripped;
        return afterCreds.split('/')[0];
    } catch {
        return '<your-atlas-host>';
    }
}

let redisClient;

const connectRedis = async () => {
    try {
        redisClient = createClient({ url: process.env.REDIS_URL });
        redisClient.on('error', (err) => logger.warn('Redis client error', { message: err.message }));
        await redisClient.connect();
        logger.info('Redis connected');
    } catch (err) {
        logger.error('Redis connection failed', { message: err.message });
    }
};

module.exports = { connectDB, connectRedis, getRedisClient: () => redisClient };
