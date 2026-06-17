'use strict';

const logger = require('../logger/logger');
const { ValidationError, UnauthorizedError } = require('../utils/errors');

class ChatService {
    constructor(aiService, loanService) {
        this.aiService = aiService;
        this.loanService = loanService;
    }

    async processChatMessage(userId, { message, language, sessionId, confirmLoan, loanData }) {
        if (confirmLoan && loanData) {
            if (!userId) {
                throw new UnauthorizedError('Authentication required to submit a loan request.');
            }

            try {
                // Direct service call, bypassing HTTP request
                const createdLoan = await this.loanService.createLoanRequest(
                    userId,
                    loanData.amountRequested || loanData.amount,
                    loanData.interestRate || 10, // fallback interest rate
                    loanData.durationMonths || loanData.duration_months,
                    loanData.purpose || 'Chat initiated loan',
                    loanData.loanMode || 1, // default to ERC20 (1)
                    loanData.simulatedSmartContractId
                );

                return {
                    success: true,
                    type: 'loan_created',
                    message: 'Loan request submitted successfully.',
                    data: createdLoan
                };
            } catch (err) {
                logger.error('ChatService confirmLoan error', { error: err.message });
                return {
                    success: false,
                    type: 'normal_message',
                    data: `There was an issue processing your loan: ${err.message}`
                };
            }
        }

        if (!message) {
            throw new ValidationError('Message is required');
        }

        const messagesPayload = [{ role: 'user', content: message }];
        const aiResponse = await this.aiService.getChatCompletion(messagesPayload);

        // Check if response is structured loan intent JSON
        try {
            const parsed = JSON.parse(aiResponse);
            if (parsed.intent === 'create_loan') {
                return {
                    success: true,
                    type: 'loan_intent',
                    data: parsed,
                };
            }
        } catch {
            // Not structured JSON — continue as normal message
        }

        return {
            success: true,
            type: 'normal_message',
            data: aiResponse,
        };
    }

    async processBackwardCompatibleChat(messages) {
        if (!messages || !Array.isArray(messages)) {
            throw new ValidationError('Valid messages array is required.');
        }

        const userMessages = messages.map((msg) => ({
            role: msg.sender === 'user' ? 'user' : 'assistant',
            content: msg.text,
        }));

        const reply = await this.aiService.getChatCompletion(userMessages);
        return reply || "I'm sorry, I couldn't process your request at the moment.";
    }
}

module.exports = ChatService;
