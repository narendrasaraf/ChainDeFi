'use strict';

const cron = require('node-cron');
const { ethers } = require('ethers');
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const logger = require('../logger/logger');

// ABI files (loaded relative to target directory)
const AGREEMENT_ABI_PATH = path.join(__dirname, '../../contracts/LoanAgreement.json');
const USDT_ABI_PATH = path.join(__dirname, '../../contracts/MockUSDT.json');

let agreementAbi = [];
let usdtAbi = [];

if (fs.existsSync(AGREEMENT_ABI_PATH)) {
    const raw = JSON.parse(fs.readFileSync(AGREEMENT_ABI_PATH, 'utf8'));
    agreementAbi = Array.isArray(raw) ? raw : raw.abi;
}
if (fs.existsSync(USDT_ABI_PATH)) {
    const raw = JSON.parse(fs.readFileSync(USDT_ABI_PATH, 'utf8'));
    usdtAbi = Array.isArray(raw) ? raw : raw.abi;
}

class AutoRepayJob {
    constructor(loanRepository, userRepository, trustScoreService) {
        this.loanRepository = loanRepository;
        this.userRepository = userRepository;
        this.trustScoreService = trustScoreService;

        this.isRunning = false;
        this.provider = null;
        this.signerWallet = null;

        this.runRepaymentCycle = this.runRepaymentCycle.bind(this);
    }

    _initSigner() {
        if (this.signerWallet) return true;

        const rpc = process.env.SEPOLIA_RPC_URL || process.env.RPC_URL;
        const pk = process.env.PRIVATE_KEY;

        if (!rpc || !pk) {
            logger.error('AutoRepay: SEPOLIA_RPC_URL or PRIVATE_KEY missing in .env');
            return false;
        }
        this.provider = new ethers.JsonRpcProvider(rpc);
        this.signerWallet = new ethers.Wallet(pk, this.provider);
        logger.info('AutoRepay signer loaded', { address: this.signerWallet.address });
        return true;
    }

    async _sendEmail(to, subject, html) {
        if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) return;
        try {
            const transporter = nodemailer.createTransport({
                service: 'gmail',
                auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }
            });
            await transporter.sendMail({ from: process.env.EMAIL_USER, to, subject, html });
            logger.info('AutoRepay email sent', { to });
        } catch (err) {
            logger.warn('AutoRepay email send failed', { error: err.message });
        }
    }

    async _processAgreement(loanDoc, agreementAddress) {
        const tag = agreementAddress.slice(0, 10);

        // 1. Read on-chain status
        let status, loanStatusEnum, modeEnum;
        try {
            const agr = new ethers.Contract(agreementAddress, agreementAbi, this.provider);
            status = await agr.getStatus();
            try {
                loanStatusEnum = await agr.getLoanStatus();
                modeEnum = await agr.getLoanMode();
            } catch {
                loanStatusEnum = 0;
                modeEnum = 0;
            }
        } catch (readErr) {
            logger.error('Agreement read error', { agreement: tag, error: readErr.message });
            return;
        }

        // 2. Skip automation for ETH loans
        if (modeEnum === 0n || modeEnum === 0) {
            logger.debug('AutoPay skipped (ETH loan)', { loanId: loanDoc._id.toString() });
            return;
        }

        logger.debug('Agreement status', { agreement: tag, statusEnum: Number(loanStatusEnum), modeEnum: Number(modeEnum) });

        if (loanStatusEnum === 1n || status._completed) {
            logger.info('Loan completed', { loanId: loanDoc._id.toString(), agreement: tag });
            if (loanDoc.status !== 'Repaid') {
                loanDoc.status = 'Repaid';
                await loanDoc.save();
            }
            return;
        }

        if (loanStatusEnum === 2n || Number(status._missedPayments) > 3) {
            logger.info('Loan defaulted', { loanId: loanDoc._id.toString(), agreement: tag });
            if (loanDoc.status !== 'Defaulted') {
                loanDoc.status = 'Defaulted';
                await loanDoc.save();
                if (loanDoc.borrower) {
                    try {
                        const borrowerId = loanDoc.borrower._id || loanDoc.borrower;
                        await this.trustScoreService.decreaseScore(borrowerId, 150, 'LOAN_DEFAULTED');
                    } catch (tsErr) {
                        logger.warn('TrustScore default penalty failed', { error: tsErr.message });
                    }
                }
            }
            return;
        }

        const {
            _paymentsMade,
            _totalDuration,
            _nextDueTimestamp,
            _monthlyPayment,
            _remainingPayments,
            _borrowerAllowance
        } = status;

        if (Number(_remainingPayments) === 0) return;

        const latestBlock = await this.provider.getBlock('latest');
        const blockTs = latestBlock.timestamp;
        const dueSec = Number(_nextDueTimestamp);
        const monthlyAmt = _monthlyPayment;

        // 3. Not yet due — nothing to do
        if (blockTs < dueSec) {
            logger.debug('AutoPay skipped (not yet due)', {
                loanId: loanDoc._id.toString(),
                remainingSecs: dueSec - blockTs
            });
            return;
        }

        const agr = new ethers.Contract(agreementAddress, agreementAbi, this.provider);
        const tokenAddress = await agr.token();
        const tokenContract = new ethers.Contract(tokenAddress, usdtAbi, this.provider);
        const borrowerAddress = loanDoc.borrower?.walletAddress;
        
        if (!borrowerAddress) {
            logger.warn('Borrower wallet address missing. Skipping.', { loanId: loanDoc._id.toString() });
            return;
        }
        
        const bal = await tokenContract.balanceOf(borrowerAddress);

        logger.info('Payment due', {
            loanId: loanDoc._id.toString(),
            agreement: tag,
            blockTs,
            dueSec,
            balance: ethers.formatUnits(bal, 6),
            allowance: ethers.formatUnits(_borrowerAllowance, 6),
            paid: `${Number(_paymentsMade)}/${Number(_totalDuration)}`
        });

        // 4. Check borrower has approved enough tokens
        const allowance = _borrowerAllowance;
        if (allowance < monthlyAmt) {
            logger.warn('Insufficient allowance', {
                agreement: tag,
                needed: ethers.formatUnits(monthlyAmt, 6),
                approved: ethers.formatUnits(allowance, 6)
            });

            if (loanDoc.borrower) {
                try {
                    const bId = loanDoc.borrower._id || loanDoc.borrower;
                    await this.trustScoreService.decreaseScore(bId, 50, 'INSTALLMENT_MISSED');
                } catch (err) {
                    logger.warn('TrustScore decrease failed', { error: err.message });
                }
            }
            return;
        }

        // 5. Execute repayInstallment() on-chain
        try {
            const agrWithSigner = new ethers.Contract(agreementAddress, agreementAbi, this.signerWallet);
            let receipt = null;
            let tx = null;
            let attempts = 0;
            const maxAttempts = 2;

            while (attempts < maxAttempts && !receipt) {
                try {
                    attempts++;
                    let gasEst;
                    try {
                        gasEst = await agrWithSigner.repayInstallment.estimateGas();
                        logger.debug('Gas estimated', { gas: gasEst.toString() });
                    } catch (gasErr) {
                        logger.error('Gas estimation reverted', {
                            reason: gasErr.reason,
                            data: gasErr.data
                        });
                        throw gasErr;
                    }

                    tx = await agrWithSigner.repayInstallment({ gasLimit: gasEst * 120n / 100n });
                    logger.debug('Transaction sent', { txHash: tx.hash });
                    receipt = await tx.wait();
                    logger.info('AutoPay success', { agreement: tag, txHash: tx.hash });
                } catch (err) {
                    if (attempts === maxAttempts) {
                        logger.error('AutoPay failed after retries', {
                            reason: err.reason,
                            data: err.data
                        });
                        throw err;
                    }
                    logger.debug('Transaction retry', { agreement: tag, attempt: attempts });
                }
            }

            logger.info('Installment paid', {
                loanId: loanDoc._id.toString(),
                txHash: tx.hash,
                blockNumber: receipt.blockNumber,
                paymentsMade: Number(_paymentsMade) + 1
            });

            // 6. Update DB
            loanDoc.repaymentTxHash = tx.hash;
            if (Number(_remainingPayments) === 1) {
                loanDoc.status = 'Repaid';
                logger.info('Final installment — marking Repaid', { loanId: loanDoc._id.toString() });
            }
            await loanDoc.save();

            // 7. Reward trust score
            if (loanDoc.borrower) {
                try {
                    const bId = loanDoc.borrower._id || loanDoc.borrower;
                    const isFirstInstallment = !loanDoc.firstInstallmentRewarded;

                    if (isFirstInstallment) {
                        await this.trustScoreService.increaseScore(bId, 50, 'FIRST_INSTALLMENT');
                        loanDoc.firstInstallmentRewarded = true;
                    } else {
                        await this.trustScoreService.increaseScore(bId, 20, 'INSTALLMENT_PAID');
                    }

                    if (Number(_remainingPayments) === 1) {
                        const borrowerUser = await this.userRepository.findById(bId);
                        if (borrowerUser) {
                            if ((borrowerUser.completedLoans || 0) === 0) {
                                await this.trustScoreService.increaseScore(bId, 100, 'FIRST_LOAN_COMPLETED');
                            }
                            borrowerUser.completedLoans = (borrowerUser.completedLoans ?? 0) + 1;
                            await borrowerUser.save();
                            logger.info('completedLoans incremented', {
                                borrowerId: bId.toString(),
                                completedLoans: borrowerUser.completedLoans
                            });
                        }
                    }
                } catch (tsErr) {
                    logger.warn('TrustScore reward failed', { error: tsErr.message });
                }
            }
            await loanDoc.save();

            // 8. Success email
            try {
                const borrowerUser = await this.userRepository.findById(loanDoc.borrower._id || loanDoc.borrower);
                if (borrowerUser?.email) {
                    const paid = ethers.formatUnits(monthlyAmt, 6);
                    const paidNum = Number(_paymentsMade) + 1;
                    await this._sendEmail(
                        borrowerUser.email,
                        'PanCred: Installment Paid Successfully',
                        `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:32px;">
                            <h2 style="color:#22c55e;">Installment #${paidNum} Paid</h2>
                            <p>Hi ${borrowerUser.name},</p>
                            <p>Your installment of <strong>${paid} tUSDT</strong> has been processed automatically.</p>
                            <p>Installments paid: <strong>${paidNum} / ${Number(_totalDuration)}</strong></p>
                            <p>Transaction: <a href="https://sepolia.etherscan.io/tx/${tx.hash}">${tx.hash.slice(0, 20)}...</a></p>
                            <p style="color:#22c55e;">Your trust score has been updated!</p>
                        </div>`
                    );
                }
            } catch (_) { /* non-critical */ }

        } catch (txErr) {
            const reason = txErr.reason || txErr.message?.slice(0, 120) || 'Unknown error';
            logger.info('Installment missed', { loanId: loanDoc._id.toString(), reason });

            if (loanDoc.borrower) {
                try {
                    const bId = loanDoc.borrower._id || loanDoc.borrower;
                    await this.trustScoreService.decreaseScore(bId, 50, 'INSTALLMENT_MISSED');
                } catch (tsErr) {
                    logger.warn('TrustScore decrease failed', { error: tsErr.message });
                }
            }
        }
    }

    async runRepaymentCycle() {
        if (this.isRunning) return;
        this.isRunning = true;
        try {
            logger.info('AutoRepay cron tick', { timestamp: new Date().toISOString() });

            if (!this._initSigner()) {
                logger.warn('AutoRepay: No signer — skipping tick');
                return;
            }

            let loans;
            try {
                loans = await this.loanRepository.loanRequestModel.find({
                    status: { $in: ['Funded', 'Active'] },
                    simulatedSmartContractId: { $exists: true, $ne: null }
                }).populate('borrower', '_id email name trustScore walletAddress');
            } catch (dbErr) {
                logger.error('AutoRepay DB query failed', { error: dbErr.message });
                return;
            }

            if (!loans.length) {
                logger.debug('AutoRepay: No active funded loans found');
                return;
            }

            logger.info('AutoRepay processing loans', { count: loans.length });

            for (const loan of loans) {
                let agreementAddress = loan.simulatedSmartContractId;

                try {
                    agreementAddress = ethers.getAddress(agreementAddress.toLowerCase());
                } catch {
                    logger.debug('AutoRepay: Invalid address, skipping', { address: agreementAddress });
                    continue;
                }

                if (!loan.onChainProcessed) {
                    logger.info('New loan detected', { loanId: loan._id.toString(), agreement: agreementAddress });
                    loan.onChainProcessed = true;
                    await loan.save();
                }

                await this._processAgreement(loan, agreementAddress);
            }

            logger.info('AutoRepay cycle complete');
        } finally {
            this.isRunning = false;
        }
    }

    start() {
        if (!this._initSigner()) {
            logger.error('AutoRepay scheduler not started — missing env vars');
            return;
        }

        logger.info('AutoRepay scheduler started (interval: 60s)');
        this.runRepaymentCycle();
        cron.schedule('* * * * *', this.runRepaymentCycle);
    }
}

module.exports = AutoRepayJob;
