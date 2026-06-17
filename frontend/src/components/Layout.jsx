'use strict';

import React, { useState } from 'react';
import Sidebar from './Sidebar';
import { FiMenu, FiX, FiAlertTriangle } from 'react-icons/fi';
import { useAccount } from 'wagmi';
import { useAuth } from '../context/AuthContext';

const Layout = ({ children }) => {
    const { userProfile } = useAuth();
    const { address } = useAccount();
    const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

    const toggleMobileMenu = () => setIsMobileMenuOpen(!isMobileMenuOpen);

    // Detect if the logged-in profile has a wallet registered, and if the connected wallet doesn't match
    const hasMismatch = userProfile?.walletAddress && address &&
        userProfile.walletAddress.toLowerCase() !== address.toLowerCase();

    return (
        <div className="flex min-h-screen bg-bg-primary font-sans text-text-secondary antialiased relative">
            {/* Mobile Header */}
            <header className="lg:hidden fixed top-0 left-0 right-0 h-16 bg-card-bg border-b border-border z-40 flex items-center justify-between px-6">
                <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg flex items-center justify-center bg-brand-accent">
                        <span className="text-white font-black italic text-xs">P</span>
                    </div>
                    <span className="text-sm font-black text-text-primary tracking-widest uppercase">PanCred</span>
                </div>
                <button
                    onClick={toggleMobileMenu}
                    aria-label={isMobileMenuOpen ? "Close menu" : "Open menu"}
                    className="w-10 h-10 flex items-center justify-center text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
                >
                    {isMobileMenuOpen ? <FiX size={24} /> : <FiMenu size={24} />}
                </button>
            </header>

            {/* Sidebar Overlay */}
            {isMobileMenuOpen && (
                <div
                    className="fixed inset-0 bg-black/40 backdrop-blur-sm z-40 lg:hidden"
                    onClick={() => setIsMobileMenuOpen(false)}
                />
            )}

            {/* Sidebar — fixed on all screen sizes */}
            <div className={`
                fixed inset-y-0 left-0 z-50 transform transition-transform duration-300 ease-in-out
                ${isMobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}
            `}>
                <Sidebar onClose={() => setIsMobileMenuOpen(false)} />
            </div>

            {/* Main Content — offset by sidebar width on desktop */}
            <main className="flex-1 w-full pt-16 lg:pt-0 lg:ml-[240px] overflow-x-hidden">
                {hasMismatch && (
                    <div className="bg-[var(--card-amber-bg)] border-b border-[var(--card-amber-border)] px-6 py-3 flex items-center gap-3 text-warning">
                        <FiAlertTriangle className="flex-shrink-0 text-warning" size={18} />
                        <span className="text-xs font-semibold leading-relaxed">
                            Wallet Address Mismatch: Connected wallet ({address.slice(0, 6)}...{address.slice(-4)}) does not match your registered profile wallet ({userProfile.walletAddress.slice(0, 6)}...{userProfile.walletAddress.slice(-4)}). Please switch accounts in your browser wallet extension before transacting.
                        </span>
                    </div>
                )}
                <div className="global-container py-8 lg:py-12">
                    {children}
                </div>
            </main>
        </div>
    );
};

export default Layout;
