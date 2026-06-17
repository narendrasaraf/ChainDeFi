'use strict';

import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
// eslint-disable-next-line no-unused-vars
import { motion } from 'framer-motion';
import { FiMail, FiLock, FiLoader, FiArrowLeft, FiShield, FiArrowRight, FiCheckCircle, FiKey } from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { checkIdentityOwnership } from '../blockchainService';
import toast from 'react-hot-toast';
import axios from 'axios';
import { logger } from '../utils/logger';
import { ConnectButton } from '@rainbow-me/rainbowkit';
import { useAccount, useSignMessage } from 'wagmi';

const SignIn = () => {
    const navigate = useNavigate();
    const { login, walletLogin, userProfile } = useAuth();
    const { address: connectedAddress, isConnected: isWalletConnected } = useAccount();
    const { signMessageAsync } = useSignMessage();

    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [otp, setOtp] = useState('');
    const [showOTP, setShowOTP] = useState(false);
    const [emailVerified, setEmailVerified] = useState(false);
    const [loading, setLoading] = useState(false);
    const [resendCooldown, setResendCooldown] = useState(0);
    const [signingWallet, setSigningWallet] = useState(false);

    // Cooldown timer logic
    useEffect(() => {
        let timer;
        if (resendCooldown > 0) {
            timer = setInterval(() => {
                setResendCooldown(prev => prev - 1);
            }, 1000);
        }
        return () => clearInterval(timer);
    }, [resendCooldown]);

    const handleSendOTP = async () => {
        if (!email) return toast.error('Enter email first');
        setLoading(true);
        const tid = toast.loading('Sending security code...');
        try {
            const response = await axios.post(`${import.meta.env.VITE_API_URL || 'http://localhost:5000'}/auth/send-otp`, { email });
            if (response.data.success) {
                toast.success('OTP sent to your email', { id: tid });
                setShowOTP(true);
                setResendCooldown(30);
            } else {
                toast.error(response.data.message || 'Failed to send OTP', { id: tid });
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Service unavailable. Try again.', { id: tid });
        } finally {
            setLoading(false);
        }
    };

    const handleVerifyOTP = async () => {
        if (otp.length !== 6) return toast.error('Enter 6-digit code');
        setLoading(true);
        const tid = toast.loading('Verifying code...');
        try {
            const response = await axios.post(`${import.meta.env.VITE_API_URL || 'http://localhost:5000'}/auth/verify-otp`, { email, otp });
            if (response.data.verified) {
                toast.success('Email verified successfully!', { id: tid });
                setEmailVerified(true);
            } else {
                toast.error(response.data.message || 'Invalid code', { id: tid });
            }
        } catch (err) {
            toast.error(err.response?.data?.message || 'Verification failed', { id: tid });
        } finally {
            setLoading(false);
        }
    };

    const handleLogin = async (e) => {
        if (e) e.preventDefault();
        if (!emailVerified) {
            return toast.error('Please verify your email with OTP first.');
        }

        setLoading(true);
        const tid = toast.loading('Signing you in...');
        try {
            const result = await login(email, password);
            if (result.success) {
                toast.success('Signed in successfully!', { id: tid });
                handlePostAuthRedirect(result.user);
            } else {
                toast.error(result.message || 'Login failed', { id: tid });
            }
        } catch (err) {
            logger.error('Email signin request failed', err);
            toast.error('Connection error.', { id: tid });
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
                    <h2 className="text-2xl font-bold mb-1.5">Welcome back</h2>
                    <p className="text-sm text-text-secondary">Sign in to your PanCred account</p>
                </div>

                {/* Form Card */}
                <div className="rounded-2xl p-7 md:p-8 bg-card-bg border border-border shadow-premium">
                    <form onSubmit={handleLogin} className="space-y-5">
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
                                        disabled={emailVerified}
                                        className="form-input pl-10"
                                        placeholder="you@example.com"
                                        value={email}
                                        onChange={(e) => setEmail(e.target.value)}
                                    />
                                </div>
                            </div>

                            {/* Password */}
                            <div>
                                <label htmlFor="password" className="block text-sm font-medium mb-1.5">Password</label>
                                <div className="relative">
                                    <FiLock className="absolute left-3.5 top-1/2 -translate-y-1/2 text-text-secondary" size={16} />
                                    <input
                                        id="password"
                                        type="password"
                                        required
                                        className="form-input pl-10"
                                        placeholder="••••••••"
                                        value={password}
                                        onChange={(e) => setPassword(e.target.value)}
                                    />
                                </div>
                            </div>

                            {!showOTP && !emailVerified && (
                                <button
                                    type="button"
                                    onClick={handleSendOTP}
                                    disabled={loading}
                                    className="btn-primary w-full cursor-pointer"
                                >
                                    {loading ? <FiLoader className="animate-spin" size={16} /> : <><FiKey size={16} /> Send Verification Code</>}
                                </button>
                            )}
                        </div>

                        {/* OTP Entry */}
                        {showOTP && !emailVerified && (
                            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-4 pt-1">
                                <div className="text-center">
                                    <p className="text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1">Verification Code</p>
                                    <p className="text-sm text-text-secondary">Sent to <span className="font-medium text-text-primary">{email}</span></p>
                                </div>
                                <label htmlFor="otp" className="sr-only">6-Digit Verification Code</label>
                                <input
                                    id="otp"
                                    type="text"
                                    maxLength={6}
                                    placeholder="000000"
                                    className="form-input text-2xl font-mono tracking-[0.5em] text-center"
                                    value={otp}
                                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                                />
                                <div className="grid grid-cols-2 gap-3">
                                    <button
                                        type="button"
                                        onClick={() => setShowOTP(false)}
                                        className="btn-ghost !py-2.5 text-sm cursor-pointer"
                                    >
                                        Back
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleVerifyOTP}
                                        disabled={loading}
                                        className="btn-primary !py-2.5 text-sm cursor-pointer"
                                    >
                                        {loading ? <FiLoader className="animate-spin" size={14} /> : 'Verify'}
                                    </button>
                                </div>
                            </motion.div>
                        )}

                        {/* Verified state */}
                        {emailVerified && (
                            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
                                <div className="flex items-center gap-3 p-3.5 rounded-xl bg-green-50 dark:bg-green-950/20 border border-green-200 dark:border-green-800">
                                    <FiCheckCircle className="text-success flex-shrink-0" size={18} />
                                    <div>
                                        <p className="text-xs font-semibold text-success">Email Verified</p>
                                        <p className="text-xs text-text-secondary truncate">{email}</p>
                                    </div>
                                </div>
                                <button
                                    type="submit"
                                    disabled={loading}
                                    className="btn-primary w-full !py-3.5 cursor-pointer"
                                >
                                    {loading ? <FiLoader className="animate-spin" size={16} /> : <>Sign In <FiArrowRight size={16} /></>}
                                </button>
                            </motion.div>
                        )}
                    </form>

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
                            <button onClick={() => navigate('/signup')} className="font-semibold ml-1 transition-colors text-brand-accent hover:underline cursor-pointer">
                                Create Account
                            </button>
                        </p>
                    </div>
                </div>
            </motion.div>
        </div>
    );
};

export default SignIn;
