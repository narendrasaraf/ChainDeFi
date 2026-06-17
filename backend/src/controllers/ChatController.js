'use strict';

const logger = require('../logger/logger');

class ChatController {
    constructor(chatService) {
        this.chatService = chatService;
        this.handleChatMessage = this.handleChatMessage.bind(this);
        this.handleBackwardCompatibleChat = this.handleBackwardCompatibleChat.bind(this);
    }

    async handleChatMessage(req, res, next) {
        try {
            const { message, language, sessionId, confirmLoan, loanData } = req.body;
            // Optionally resolve user if they are logged in and passed an authorization header
            const userId = req.user?.id || req.user?._id || null;

            const response = await this.chatService.processChatMessage(userId, {
                message,
                language,
                sessionId,
                confirmLoan,
                loanData
            });

            return res.status(200).json(response);
        } catch (error) {
            next(error);
        }
    }

    async handleBackwardCompatibleChat(req, res, next) {
        try {
            const { messages, mode, collectedData } = req.body;
            const reply = await this.chatService.processBackwardCompatibleChat(messages);
            return res.json({
                reply,
                mode,
                collectedData
            });
        } catch (error) {
            next(error);
        }
    }
}

module.exports = ChatController;
