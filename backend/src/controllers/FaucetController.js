'use strict';

class FaucetController {
    constructor(faucetService) {
        this.faucetService = faucetService;
        this.claimFaucet = this.claimFaucet.bind(this);
    }

    async claimFaucet(req, res, next) {
        try {
            const userId = req.user.id || req.user._id;
            const txHash = await this.faucetService.claimFaucet(userId);
            return res.status(200).json({
                success: true,
                message: '1000 tUSDT credited to your wallet',
                txHash
            });
        } catch (error) {
            next(error);
        }
    }
}

module.exports = FaucetController;
