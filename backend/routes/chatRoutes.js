'use strict';

const express = require('express');
const router = express.Router();
const chatController = require('../controllers/chatController');
const aiService = require('../services/aiService');
const { chatLimiter } = require('../middleware/rateLimiter');
const logger = require('../utils/logger');

// Primary route for SupportBot UI
router.post('/message', chatLimiter, chatController.handleChatMessage);

// Backward-compatible route (uses shared aiService)
router.post('/', chatLimiter, async (req, res) => {
    try {
        const { messages, mode, collectedData } = req.body;

        if (!messages || !Array.isArray(messages)) {
            return res.status(400).json({ error: 'Valid messages array is required.' });
        }

        const userMessages = messages.map((msg) => ({
            role: msg.sender === 'user' ? 'user' : 'assistant',
            content: msg.text,
        }));

        let reply;
        if (typeof aiService.getChatCompletion === 'function') {
            reply = await aiService.getChatCompletion(userMessages);
        } else if (typeof aiService.askAI === 'function') {
            const lastUserMsg = messages.filter(m => m.sender === 'user').pop();
            reply = await aiService.askAI(lastUserMsg?.text || '', 'en');
        } else {
            throw new Error('AI service method not found.');
        }

        res.json({
            reply: reply || "I'm sorry, I couldn't process your request at the moment.",
            mode,
            collectedData
        });
    } catch (error) {
        logger.error('Chat route error', { error: error.message });
        res.status(500).json({ error: 'Failed to communicate with LLM provider.' });
    }
});

module.exports = router;
