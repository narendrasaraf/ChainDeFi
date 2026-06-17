'use strict';

const aiService = require('../services/aiService');
const axios = require('axios');
const logger = require('../utils/logger');

exports.handleChatMessage = async (req, res) => {
    try {
        const { message, language, sessionId, confirmLoan, loanData } = req.body;

        // Direct confirmation request from the bot UI — bypass AI
        if (confirmLoan && loanData) {
            try {
                const port = process.env.PORT || 5000;
                const loanCreateResponse = await axios.post(
                    `http://localhost:${port}/api/loans/create`,
                    loanData,
                    {
                        headers: {
                            ...(req.headers.authorization && {
                                Authorization: req.headers.authorization,
                            }),
                        },
                    },
                );

                return res.status(200).json({
                    success: true,
                    type: 'loan_created',
                    message: 'Loan request submitted successfully.',
                    data: loanCreateResponse.data,
                });
            } catch (apiError) {
                const errorMessage =
                    apiError.response?.data?.error ||
                    apiError.response?.data?.message ||
                    apiError.message ||
                    'Failed to submit loan request.';
                logger.error('Loan API proxy error', { error: errorMessage });

                return res.status(200).json({
                    success: false,
                    type: 'normal_message',
                    data: `There was an issue processing your loan: ${errorMessage}`,
                });
            }
        }

        if (!message) {
            return res.status(400).json({ success: false, error: 'Message is required' });
        }

        let aiResponse;

        if (typeof aiService.askAI === 'function') {
            aiResponse = await aiService.askAI(message, language, sessionId);
        } else if (typeof aiService.getChatCompletion === 'function') {
            const messagesPayload = [{ role: 'user', content: message }];
            aiResponse = await aiService.getChatCompletion(messagesPayload);
        } else {
            throw new Error('AI service method not found.');
        }

        // Check if response is structured loan intent JSON
        try {
            const parsed = JSON.parse(aiResponse);
            if (parsed.intent === 'create_loan') {
                return res.status(200).json({
                    success: true,
                    type: 'loan_intent',
                    data: parsed,
                });
            }
        } catch {
            // Not structured JSON — continue as normal message
        }

        return res.status(200).json({
            success: true,
            type: 'normal_message',
            data: aiResponse,
        });
    } catch (error) {
        logger.error('Chat controller error', { error: error.message });
        return res.status(500).json({ success: false, error: 'Internal Server Error' });
    }
};
