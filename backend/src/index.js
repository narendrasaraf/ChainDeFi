'use strict';

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
require('dotenv').config();

const logger = require('./logger/logger');
const { connectDB, connectRedis } = require('./config/db');
const container = require('./config/container');
const errorHandler = require('./middleware/errorHandler');
const { initializeFirebaseAdmin } = require('./config/firebaseAdmin');

// Route modules
const userRoutes = require('./routes/userRoutes');
const loanRoutes = require('./routes/loanRoutes');
const authRoutes = require('./routes/authRoutes');
const faucetRoutes = require('./routes/faucetRoutes');
const livenessRoutes = require('./routes/livenessRoutes');
const chatRoutes = require('./routes/chatRoutes');

// Initialize data stores
connectDB();
connectRedis();
initializeFirebaseAdmin();

// Initialize blockchain services & jobs via container
container.blockchainService.connectProvider();
container.blockchainService.listenToContractEvents();
container.autoRepayJob.start();

// Express app
const app = express();
const port = process.env.PORT || 5000;

// Security and utility middleware
app.use(helmet());

const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173,http://localhost:3000')
    .split(',')
    .map(o => o.trim());

app.use(cors({
    origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes(origin)) return callback(null, true);
        return callback(new Error('Not allowed by CORS'));
    },
    credentials: true
}));

app.use(morgan('dev'));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// Core API routes
app.use('/api/users', userRoutes);
app.use('/api/loans', loanRoutes);
app.use('/api/faucet', faucetRoutes);
app.use('/api/liveness', livenessRoutes);
app.use('/api/chat', chatRoutes);
app.use('/auth', authRoutes);

// Health check
app.get('/', (_req, res) => {
    res.json({ message: 'PanCred API', status: 'OK' });
});

// 404 handler
app.use((_req, res) => {
    res.status(404).json({ success: false, status: 'fail', message: 'Route not found' });
});

// Global error handler
app.use(errorHandler);

app.listen(port, () => {
    logger.info('Server loaded successfully', { port });
});

module.exports = app;
