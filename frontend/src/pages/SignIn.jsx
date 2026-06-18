'use strict';

import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
/* eslint-disable-next-line no-unused-vars */
import { motion } from 'framer-motion';
import { FiMail, FiLoader, FiArrowLeft, FiShield, FiKey } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { checkIdentityOwnership } from '../blockchainService';
import { auth, sendSignInLinkToEmail } from '../config/firebase';
import toast from 'react-hot-toast';
import axios from 'axios';
import { logger } from '../utils/logger';
import { ConnectButton } from '@rainbow-me/rainbowkit';
import { useAccount, useSignMessage } from 'wagmi';

const SignIn = () => {
    const navigate = useNavigate();
    const { walletLogin, userProfile } = useAuth();
    const { address: connectedAddress, isConnected: isWalletConnected } = useAccount();
    const { signMessageAsync } = useSignMessage();

    const [email, setEmail] = useState('');
    const [loading, setLoading] = useState(false);
    const [linkSent, setLinkSent] = useState(false);
    const [signingWallet, setSigningWallet] = useState(false);

    const handleSendMagicLink = async (e) => {
        e.preventDefault();
        if (!email) return toast.error('Enter email first');
        
        setLoading(true);
        const tid = toast.loading('Generating secure authorization link...');
        
        const actionCodeSettings = {
            url: `${window.location.origin}/auth/callback`,
            handleCodeInApp: true,
        };

        try {
            await sendSignInLinkToEmail(auth, email, actionCodeSettings);
            // Cache email to prevent session hijacking in the callback route
            window.localStorage.setItem('emailForSignIn', email);
            setLinkSent(true);
            toast.success('Magic sign-in link sent to your email!', { id: tid });
        } catch (err) {
            logger.error('Failed to send magic link', err);
            toast.error(err.message || 'Service unavailable. Try again.', { id: tid });
        } finally {
            setLoading(false);
        }
    };

    const handleWalletLogin = async () => {
        if (!isWalletConnected || !connectedAddress) {
            return toast.error('Please connect your wallet first.');
        }

        setSigningWallet(true);
        const tid = toast.loading('Initiating signature verification...');
        try {
            // 1. Fetch challenge nonce from backend
            const nonceRes = await axios.post(
                `${import.meta.env.VITE_API_URL || 'http://localhost:5000'}/api/users/wallet-nonce`,
                { walletAddress: connectedAddress }
            );

            if (!nonceRes.data.success || !nonceRes.data.nonce) {
                throw new Error(nonceRes.data.message || 'Failed to fetch challenge nonce');
            }

            const nonce = nonceRes.data.nonce;

            // 2. Sign message using the connected wallet client
            toast.loading('Please sign the challenge in your wallet...', { id: tid });
            const signature = await signMessageAsync({ message: nonce });

            // 3. Post signature to login
            toast.loading('Verifying signature on-chain...', { id: tid });
            const result = await walletLogin(connectedAddress, signature);

            if (result.success) {
                toast.success('Authenticated successfully via wallet!', { id: tid });
                handlePostAuthRedirect(result.user);
            } else {
                toast.error(result.message || 'Verification failed', { id: tid });
            }
        } catch (err) {
            logger.error('Wallet authenticate error', err);
            toast.error(err.response?.data?.message || err.message || 'Failed to authenticate via wallet.', { id: tid });
        } finally {
            setSigningWallet(false);
        }
    };

    const handlePostAuthRedirect = async (profile) => {
        const activeProfile = profile || userProfile;
        const walletAddress = activeProfile?.walletAddress || localStorage.getItem('walletAddress');
        let isOnboarded = activeProfile?.kycStatus === 'Verified';

        if (!isOnboarded && walletAddress) {
            try {
                isOnboarded = await checkIdentityOwnership(walletAddress, null, 5000);
            } catch (rpcErr) {
                logger.warn("On-chain check failed or timed out", rpcErr);
            }
        }

        if (isOnboarded) {
            localStorage.setItem("isOnboarded", "true");
            navigate('/dashboard');
        } else {
            localStorage.removeItem("isOnboarded");
            navigate('/onboarding');
        }
    };

    return (
        <div className="min-h-screen flex flex-col items-center justify-center px-4 md:px-6 relative bg-bg-primary text-text-primary">
            <button
                onClick={() => navigate('/')}
                aria-label="Back to home"
                className="absolute top-6 left-6 md:top-8 md:left-8 flex items-center gap-2 text-sm font-medium text-text-secondary hover:text-text-primary transition-colors group"
            >
                <FiArrowLeft size={16} className="group-hover:-translate-x-0.5 transition-transform" /> Back to Home
            </button>

            <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4 }}
                className="w-full max-w-md"
            >
                {/* Header */}
                <div className="text-center mb-8">
                    <div className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-5 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800">
                        <FiShield size={24} className="text-brand-accent" />
                    </div>
                    <h2 className="text-2xl font-bold mb-1.5">Welcome to PanCred</h2>
                    <p className="text-sm text-text-secondary">Passwordless sign in &amp; registry</p>
                </div>

                {/* Form Card */}
                <div className="rounded-2xl p-7 md:p-8 bg-card-bg border border-border shadow-premium">
                    {linkSent ? (
                        <div className="text-center space-y-4 py-4">
                            <div className="w-16 h-16 bg-blue-500/10 text-brand-accent rounded-full flex items-center justify-center mb-2 mx-auto animate-bounce">
                                📧
                            </div>
                            <h3 className="text-lg font-bold text-text-primary">Check your email</h3>
                            <p className="text-sm text-text-secondary leading-relaxed">
                                We've sent a magic authorization link to <span className="font-semibold text-text-primary">{email}</span>. Click it to log in securely.
                            </p>
                            <button
                                onClick={() => setLinkSent(false)}
                                className="text-xs text-text-secondary hover:text-text-primary underline mt-2 cursor-pointer"
                            >
                                Try a different email address
                            </button>
                        </div>
                    ) : (
                        <form onSubmit={handleSendMagicLink} className="space-y-5">
                            <div className="space-y-4">
                                {/* Email */}
                                <div>
                                    <label htmlFor="email" className="block text-sm font-medium mb-1.5">Email Address</label>
                                    <div className="relative">
                                        <FiMail className="absolute left-3.5 top-1/2 -translate-y-1/2 text-text-secondary" size={16} />
                                        <input
                                            id="email"
                                            type="email"
                                            required
                                            className="form-input pl-10"
                                            placeholder="you@example.com"
                                            value={email}
                                            onChange={(e) => setEmail(e.target.value)}
                                        />
                                    </div>
                                </div>

                                <button
                                    type="submit"
                                    disabled={loading || !email}
                                    className="btn-primary w-full cursor-pointer text-center"
                                >
                                    {loading ? (
                                        <FiLoader className="animate-spin" size={16} />
                                    ) : (
                                        <><FiKey size={16} /> Send Magic Login Link</>
                                    )}
                                </button>
                            </div>
                        </form>
                    )}

                    {/* OR Divider */}
                    <div className="flex items-center my-6">
                        <div className="flex-1 h-px bg-border"></div>
                        <span className="text-xs font-semibold text-text-secondary uppercase px-3">Web3 Authentication</span>
                        <div className="flex-1 h-px bg-border"></div>
                    </div>

                    {/* Wallet Connect & Signature Login */}
                    <div className="flex flex-col items-center gap-3">
                        <ConnectButton.Custom>
                            {({ account, chain, openAccountModal, openConnectModal, mounted }) => {
                                const ready = mounted;
                                const connected = ready && account && chain;
                                return (
                                    <div
                                        {...(!ready && {
                                            'aria-hidden': true,
                                            'style': {
                                                opacity: 0,
                                                pointerEvents: 'none',
                                                userSelect: 'none',
                                            },
                                        })}
                                        className="w-full"
                                    >
                                        {(() => {
                                            if (!connected) {
                                                return (
                                                    <button
                                                        onClick={openConnectModal}
                                                        type="button"
                                                        className="btn-ghost w-full flex items-center justify-center gap-2 border border-border hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                                                    >
                                                        Connect Wallet
                                                    </button>
                                                );
                                            }
                                            return (
                                                <div className="flex flex-col gap-2 w-full">
                                                    <button
                                                        onClick={openAccountModal}
                                                        type="button"
                                                        className="text-xs font-mono text-text-secondary bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 px-3 py-2.5 rounded-lg truncate w-full text-center cursor-pointer"
                                                    >
                                                        Connected Wallet: {account.displayName}
                                                    </button>
                                                    <button
                                                        onClick={handleWalletLogin}
                                                        type="button"
                                                        disabled={signingWallet}
                                                        className="btn-primary w-full cursor-pointer"
                                                    >
                                                        {signingWallet ? (
                                                            <><FiLoader className="animate-spin" size={16} /> Verifying...</>
                                                        ) : (
                                                            'Verify & Sign In'
                                                        )}
                                                    </button>
                                                </div>
                                            );
                                        })()}
                                    </div>
                                );
                            }}
                        </ConnectButton.Custom>
                    </div>

                    <div className="mt-6 pt-5 text-center border-t border-border">
                        <p className="text-sm text-text-secondary">
                            Don't have an account?{' '}
                            <button onClick={() => setLinkSent(false)} className="font-semibold ml-1 transition-colors text-brand-accent hover:underline cursor-pointer">
                                Register via Magic Link
                            </button>
                        </p>
                    </div>
                </div>
            </motion.div>
        </div>
    );
};

export default SignIn;
