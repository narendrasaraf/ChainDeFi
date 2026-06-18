import React, { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { auth, isSignInWithEmailLink, signInWithEmailLink } from '../config/firebase';
import { useAuth } from '../context/AuthContext';
import { FiLoader, FiShield, FiAlertCircle } from 'react-icons/fi';
/* eslint-disable-next-line no-unused-vars */
import { motion } from 'framer-motion';
import toast from 'react-hot-toast';
import { checkIdentityOwnership } from '../blockchainService';
import { logger } from '../utils/logger';

const processedCodes = new Set();

export default function AuthCallback() {
  const navigate = useNavigate();
  const { firebaseLogin, userProfile } = useAuth();
  const [loading, setLoading] = useState(true);
  const [emailInputRequired, setEmailInputRequired] = useState(false);
  const [email, setEmail] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const completeSignIn = useCallback(async (userEmail) => {
    setLoading(true);
    setErrorMsg('');
    const tid = toast.loading('Finalizing security authorization...');
    try {
      const result = await signInWithEmailLink(auth, userEmail, window.location.href);
      
      // Clear cached email from storage
      window.localStorage.removeItem('emailForSignIn');
      
      // Retrieve the Firebase IdToken to send to backend API
      const idToken = await result.user.getIdToken();

      // Exchange for local JWT session
      const backendResult = await firebaseLogin(idToken);

      if (backendResult.success) {
        toast.success('Successfully authenticated!', { id: tid });
        
        // Handle redirect
        const activeProfile = backendResult.user || userProfile;
        const walletAddress = activeProfile?.walletAddress || localStorage.getItem('walletAddress');
        let isOnboarded = activeProfile?.kycStatus === 'Verified';

        if (!isOnboarded && walletAddress) {
          try {
            isOnboarded = await checkIdentityOwnership(walletAddress, null, 5000);
          } catch (rpcErr) {
            logger.warn("On-chain check failed or timed out during auth callback", rpcErr);
          }
        }

        if (isOnboarded) {
          localStorage.setItem("isOnboarded", "true");
          navigate('/dashboard');
        } else {
          localStorage.removeItem("isOnboarded");
          navigate('/onboarding');
        }
      } else {
        throw new Error(backendResult.message || 'Backend authentication failed');
      }
    } catch (error) {
      console.error('Error signing in:', error);
      setErrorMsg(error.message || 'Sign-in failed. The link may have expired or is invalid.');
      toast.error('Sign-in failed. The link may have expired.', { id: tid });
    } finally {
      setLoading(false);
    }
  }, [firebaseLogin, userProfile, navigate]);

  useEffect(() => {
    const handleAuth = async () => {
      const currentUrl = window.location.href;

      // Check if current URL is a valid sign-in link
      if (!isSignInWithEmailLink(auth, currentUrl)) {
        setErrorMsg('Invalid or expired authentication link.');
        setLoading(false);
        return;
      }

      // Extract oobCode query parameter to prevent duplicate verification calls in React Strict Mode
      const urlParams = new URLSearchParams(window.location.search);
      const oobCode = urlParams.get('oobCode');
      if (oobCode && processedCodes.has(oobCode)) {
        return;
      }
      if (oobCode) {
        processedCodes.add(oobCode);
      }

      // Retrieve cached email to prevent session hijacking
      let storedEmail = window.localStorage.getItem('emailForSignIn');

      if (!storedEmail) {
        setEmailInputRequired(true);
        setLoading(false);
        return;
      }

      await completeSignIn(storedEmail);
    };

    handleAuth();
  }, [completeSignIn]);

  const handleManualEmailSubmit = (e) => {
    e.preventDefault();
    if (email) {
      completeSignIn(email);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-4 relative bg-bg-primary text-text-primary">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="w-full max-w-md"
      >
        <div className="text-center mb-8">
          <div className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-5 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800">
            <FiShield size={24} className="text-brand-accent" />
          </div>
          <h2 className="text-2xl font-bold mb-1.5">Authenticating</h2>
          <p className="text-sm text-text-secondary">Securing your session on PanCred</p>
        </div>

        <div className="rounded-2xl p-7 md:p-8 bg-card-bg border border-border shadow-premium text-center">
          {loading && (
            <div className="flex flex-col items-center py-6 gap-4">
              <FiLoader className="animate-spin text-brand-accent" size={32} />
              <p className="text-sm text-text-secondary">Verifying security token and logging you in...</p>
            </div>
          )}

          {errorMsg && (
            <div className="flex flex-col items-center py-6 gap-4">
              <div className="w-12 h-12 bg-red-500/10 text-red-500 rounded-full flex items-center justify-center">
                <FiAlertCircle size={24} />
              </div>
              <p className="text-sm text-red-400 font-medium">{errorMsg}</p>
              <button
                onClick={() => navigate('/signin')}
                className="btn-primary w-full mt-2 cursor-pointer text-center"
              >
                Go back to Sign In
              </button>
            </div>
          )}

          {emailInputRequired && !loading && !errorMsg && (
            <form onSubmit={handleManualEmailSubmit} className="space-y-5 text-left">
              <div>
                <h3 className="text-lg font-bold text-text-primary mb-1">Confirm your email</h3>
                <p className="text-xs text-text-secondary leading-relaxed">
                  You opened this link in a new browser/device. Please enter the email address where you received the login link to finalize verification.
                </p>
              </div>

              <div className="space-y-2">
                <label htmlFor="confirm-email" className="block text-xs font-semibold uppercase tracking-wider text-text-secondary">
                  Email Address
                </label>
                <input
                  id="confirm-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="form-input"
                />
              </div>

              <button
                type="submit"
                className="w-full btn-primary cursor-pointer text-center"
              >
                Verify Email & Sign In
              </button>
            </form>
          )}
        </div>
      </motion.div>
    </div>
  );
}
