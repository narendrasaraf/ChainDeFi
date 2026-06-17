'use strict';

const express = require('express');
const router = express.Router();
const container = require('../config/container');
const { chatLimiter } = require('../middleware/rateLimiter');
const { optionalProtect } = require('../middleware/authMiddleware');

const { chatController, userRepository } = container;
const optAuth = optionalProtect(userRepository);

router.post('/message', chatLimiter, optAuth, chatController.handleChatMessage);
router.post('/', chatLimiter, chatController.handleBackwardCompatibleChat);

module.exports = router;
