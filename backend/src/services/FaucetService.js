'use strict';

const { ethers } = require('ethers');
const fs = require('fs');
const path = require('path');
const { ValidationError, NotFoundError } = require('../utils/errors');
const logger = require('../logger/logger');

const addressConfig = require('../../contracts/addresses.json');
const _tUSDTAbi = require('../../contracts/MockUSDT.json');
const tUSDTAbi = Array.isArray(_tUSDTAbi) ? _tUSDTAbi : _tUSDTAbi.abi;

class FaucetService {
    constructor(userRepository) {
        this.userRepository = userRepository;
    }

    async claimFaucet(userId) {
        const user = await this.userRepository.findById(userId);
        if (!user) {
            throw new NotFoundError('User not found');
        }
        if (!user.walletAddress) {
            throw new ValidationError('Wallet address not found in profile');
        }
        if (user.hasClaimedFaucet) {
            throw new ValidationError('Faucet already claimed');
        }

        const maxRetries = 2;
        let success = false;
        let txHash = '';

        const provider = new ethers.JsonRpcProvider(process.env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com');
        const wallet = new ethers.Wallet(process.env.PRIVATE_KEY, provider);

        if (!addressConfig.mockUSDT) {
            throw new Error('tUSDT contract address not configured');
        }

        const tokenContract = new ethers.Contract(addressConfig.mockUSDT, tUSDTAbi, wallet);
        const amount = ethers.parseUnits('1000', 6);

        for (let i = 0; i <= maxRetries; i++) {
            try {
                const tx = await tokenContract.mint(user.walletAddress, amount);
                const receipt = await tx.wait();
                txHash = receipt.hash;
                success = true;
                break;
            } catch (error) {
                logger.error('Faucet mint attempt failed', {
                    attempt: i + 1,
                    wallet: user.walletAddress,
                    error: error.message
                });
                if (i === maxRetries) throw error;
                await new Promise(resolve => setTimeout(resolve, 1000));
            }
        }

        if (success) {
            user.hasClaimedFaucet = true;
            await user.save();

            logger.info('Faucet claimed', {
                wallet: user.walletAddress,
                amount: 1000,
                txHash
            });

            return txHash;
        }

        throw new Error('Failed to process faucet claim.');
    }
}

module.exports = FaucetService;
