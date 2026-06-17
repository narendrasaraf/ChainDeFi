'use strict';

// Models
const User = require('../models/User');
const LenderAd = require('../models/LenderAd');
const LoanRequest = require('../models/LoanRequest');
const TrustScoreHistory = require('../models/TrustScoreHistory');

// Repositories
const UserRepository = require('../repositories/UserRepository');
const LoanRepository = require('../repositories/LoanRepository');
const TrustRepository = require('../repositories/TrustRepository');

// Services
const { TrustScoreService } = require('../services/TrustScoreService');
const MatchingService = require('../services/MatchingService');
const AIService = require('../services/AIService');
const UserService = require('../services/UserService');
const LoanService = require('../services/LoanService');
const FaucetService = require('../services/FaucetService');
const ChatService = require('../services/ChatService');
const LivenessService = require('../services/LivenessService');
const AuthService = require('../services/AuthService');
const BlockchainService = require('../blockchain/blockchainService');

// Controllers
const UserController = require('../controllers/UserController');
const LoanController = require('../controllers/LoanController');
const FaucetController = require('../controllers/FaucetController');
const ChatController = require('../controllers/ChatController');
const LivenessController = require('../controllers/LivenessController');
const AuthController = require('../controllers/AuthController');

// Jobs
const AutoRepayJob = require('../jobs/autoRepayJob');

// Config
const { getRedisClient } = require('./db');

function createContainer() {
    // 1. Instantiating Repositories
    const userRepository = new UserRepository(User);
    const loanRepository = new LoanRepository(LoanRequest, LenderAd);
    const trustRepository = new TrustRepository(TrustScoreHistory);

    // 2. Instantiating Services
    const trustScoreService = new TrustScoreService(userRepository, trustRepository);
    const matchingService = new MatchingService(loanRepository, userRepository);
    const aiService = new AIService();
    
    const userService = new UserService(userRepository, trustRepository, trustScoreService);
    const loanService = new LoanService(loanRepository, userRepository, trustScoreService, matchingService);
    const faucetService = new FaucetService(userRepository);
    const chatService = new ChatService(aiService, loanService);
    const livenessService = new LivenessService(userRepository);
    const authService = new AuthService(getRedisClient);
    const blockchainService = new BlockchainService(userRepository, loanRepository, trustScoreService);

    // 3. Instantiating Controllers
    const userController = new UserController(userService);
    const loanController = new LoanController(loanService, userService);
    const faucetController = new FaucetController(faucetService);
    const chatController = new ChatController(chatService);
    const livenessController = new LivenessController(livenessService);
    const authController = new AuthController(authService);

    // 4. Instantiating Jobs
    const autoRepayJob = new AutoRepayJob(loanRepository, userRepository, trustScoreService);

    return {
        // Repositories
        userRepository,
        loanRepository,
        trustRepository,

        // Services
        trustScoreService,
        matchingService,
        aiService,
        userService,
        loanService,
        faucetService,
        chatService,
        livenessService,
        authService,
        blockchainService,

        // Controllers
        userController,
        loanController,
        faucetController,
        chatController,
        livenessController,
        authController,

        // Jobs
        autoRepayJob
    };
}

module.exports = createContainer();
