'use strict';

class LivenessController {
    constructor(livenessService) {
        this.livenessService = livenessService;
        this.createSession = this.createSession.bind(this);
        this.verifySession = this.verifySession.bind(this);
        this.getCredentials = this.getCredentials.bind(this);
    }

    async createSession(req, res, next) {
        try {
            const sessionId = await this.livenessService.createSession();
            res.status(200).json({ sessionId });
        } catch (error) {
            next(error);
        }
    }

    async getCredentials(req, res, next) {
        res.status(410).json({
            message: 'This endpoint has been removed for security reasons. Use Cognito Identity Pools for guest credentials.'
        });
    }

    async verifySession(req, res, next) {
        try {
            const { sessionId } = req.body;
            const userId = req.user.id || req.user._id;
            const result = await this.livenessService.verifySession(userId, sessionId);
            res.status(200).json(result);
        } catch (error) {
            next(error);
        }
    }
}

module.exports = LivenessController;
