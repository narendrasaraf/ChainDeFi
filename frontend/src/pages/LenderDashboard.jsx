import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useAuth, api } from '../context/AuthContext';
import { ethers } from 'ethers';
import { useAccount, useWalletClient } from 'wagmi';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { FiLoader, FiTrendingUp, FiCheckCircle, FiInfo, FiSearch, FiGlobe, FiCalendar, FiDollarSign, FiShield, FiAlertCircle, FiClock, FiZap } from 'react-icons/fi';
import { logger } from '../utils/logger';


import addresses from '../contracts/addresses.json';
import _microfinanceJson from '../contracts/Microfinance.json';
// Support both { abi: [...] } wrapped format and raw array format
const microfinanceAbi = Array.isArray(_microfinanceJson) ? _microfinanceJson : _microfinanceJson.abi;
import trustScoreAbi from '../contracts/TrustScoreRegistry.json';
import _factoryJson from '../contracts/LoanAgreementFactory.json';
import _agreementJson from '../contracts/LoanAgreement.json';
const factoryAbi = Array.isArray(_factoryJson) ? _factoryJson : _factoryJson.abi;
const agreementAbi = Array.isArray(_agreementJson) ? _agreementJson : _agreementJson.abi;
import _mockUSDTJson from '../contracts/MockUSDT.json';
const tUSDTAbi = Array.isArray(_mockUSDTJson) ? _mockUSDTJson : _mockUSDTJson.abi;
import { parseBlockchainError, checkIdentityOwnership, getSharedProvider } from '../blockchainService';
import TransactionAccordion from '../components/TransactionAccordion';


const LenderDashboard = () => {
    const { userProfile, token } = useAuth();
    const { address: walletAddress, isConnected, chainId } = useAccount();
    const { data: walletClient } = useWalletClient();
    const navigate = useNavigate();

    const isMounted = useRef(true);
    useEffect(() => {
        isMounted.current = true;
        return () => { isMounted.current = false; };
    }, []);

    const hasMismatch = !!(userProfile?.walletAddress && walletAddress &&
        userProfile.walletAddress.toLowerCase() !== walletAddress.toLowerCase());

    const [loans, setLoans] = useState([]);
    const [loading, setLoading] = useState(true);
    const [actionLoading, setActionLoading] = useState(null);

    // Factory lender agreements
    const [lenderAgreements, setLenderAgreements] = useState([]);
    const [lenderAgreementsLoading, setLenderAgreementsLoading] = useState(false);

    const [tUSDTBalance, setTUSDTBalance] = useState("0.00");
    const [claimingFaucet, setClaimingFaucet] = useState(false);

    // SBT Identity status for the lender
    const [hasIdentity, setHasIdentity] = useState(false);
    const [identityChecking, setIdentityChecking] = useState(true);

    // Upcoming receivables from active factory agreements
    const [upcomingPayments, setUpcomingPayments] = useState([]);
    const [upcomingLoading, setUpcomingLoading] = useState(false);


    const verifyIdentity = useCallback(async () => {
        if (!walletAddress) {
            setIdentityChecking(false);
            return;
        }
        setIdentityChecking(true);
        try {
            const provider = walletClient
                ? new ethers.BrowserProvider(walletClient.transport)
                : null;
            const hasNFT = await checkIdentityOwnership(walletAddress, provider);
            setHasIdentity(hasNFT);
        } catch (err) {
            logger.error('verifyIdentity error', err);
            setHasIdentity(false);
        } finally {
            setIdentityChecking(false);
        }
    }, [walletAddress, walletClient]);

    const fetchLoans = useCallback(async () => {
        setLoading(true);

        logger.info("Starting marketplace sync", {
            walletAddress,
            chainId,
            network: chainId === 11155111 ? 'Sepolia' : `Wrong network (chainId=${chainId})`,
            loanFactory: addresses.loanFactory,
            trustScore: addresses.trustScore
        });

        try {
            let res;
            try {
                res = await api.get('/loans');
                logger.info('Backend response', { status: res.status, count: res.data?.count ?? 0 });
            } catch (backendErr) {
                const isNetworkErr = !backendErr.response;
                const specificMsg = isNetworkErr
                    ? 'Backend offline — check VITE_API_URL and EC2 status'
                    : `Backend error ${backendErr.response?.status}: ${backendErr.response?.data?.message || backendErr.message}`;
                logger.error('Backend request failed', { message: specificMsg, error: backendErr });
                toast.error(specificMsg);
                return;
            }

            if (!res.data?.success) {
                const msg = res.data?.message || 'Backend returned an unsuccessful response';
                logger.error('Unsuccessful response body', res.data);
                toast.error(msg);
                return;
            }

            const loanData = res.data.data ?? [];

            let hasRegistry = false;
            let trustRegistry = null;

            try {
                const provider = getSharedProvider();
                const blockNum = await Promise.race([
                    provider.getBlockNumber(),
                    new Promise((_, rej) => setTimeout(() => rej(new Error('RPC timeout')), 8000))
                ]);
                logger.info('RPC block num', { blockNum });

                if (addresses.trustScore) {
                    const code = await provider.getCode(addresses.trustScore).catch(() => '0x');
                    hasRegistry = (code !== '0x' && code !== '0x0');
                    logger.info('TrustScore code check', { hasRegistry });

                    if (hasRegistry) {
                        trustRegistry = new ethers.Contract(addresses.trustScore, trustScoreAbi, provider);
                    }
                } else {
                    logger.warn('trustScore address not set in addresses.json — skipping on-chain enrichment');
                }
            } catch (rpcErr) {
                logger.warn('On-chain enrichment skipped', { error: rpcErr.message });
            }

            const enhancedLoans = await Promise.all(
                loanData.map(async (loan) => {
                    try {
                        if (hasRegistry && trustRegistry && loan.borrower?.walletAddress) {
                            const onChainScore = await trustRegistry.getTrustScore(loan.borrower.walletAddress);
                            return { ...loan, onChainTrustScore: Number(onChainScore) };
                        }
                    } catch (enrichErr) {
                        logger.warn('Failed to fetch on-chain score for borrower', { borrower: loan.borrower?.walletAddress, error: enrichErr.message });
                    }
                    return { ...loan, onChainTrustScore: loan.borrower?.trustScore ?? 0 };
                })
            );

            logger.info('Marketplace sync complete', { enhancedLoansCount: enhancedLoans.length });
            if (isMounted.current) {
                setLoans(enhancedLoans);
            }

        } catch (error) {
            const specificMsg = error?.response?.data?.message
                || error?.message
                || 'Unknown sync error';
            logger.error('Unhandled marketplace sync error', error);
            toast.error(`Sync failed: ${specificMsg}`);
        } finally {
            setLoading(false);
        }
    }, [walletAddress, chainId]);

    useEffect(() => {
        fetchLoans();
        verifyIdentity();

        // Event listeners for real-time updates
        const provider = getSharedProvider();
        const contract = new ethers.Contract(addresses.microfinance, microfinanceAbi, provider);

        const handleUpdate = () => {
            fetchLoans();
        };

        contract.on("LoanCreated", handleUpdate);
        contract.on("LoanFunded", handleUpdate);
        contract.on("LoanRepaid", handleUpdate);

        return () => {
            contract.off("LoanCreated", handleUpdate);
            contract.off("LoanFunded", handleUpdate);
            contract.off("LoanRepaid", handleUpdate);
        };
    }, [walletAddress, fetchLoans, verifyIdentity]);

    // ─── Fetch factory funded agreements for this lender ───────────────────
    const fetchLenderAgreements = useCallback(async () => {
        if (!walletAddress || !addresses.loanFactory) return;
        setLenderAgreementsLoading(true);
        try {
            const provider = walletClient
                ? new ethers.BrowserProvider(walletClient.transport)
                : getSharedProvider();

            const factory = new ethers.Contract(addresses.loanFactory, factoryAbi, provider);
            const addrs = await factory.getLenderAgreements(walletAddress);
            logger.info('factory lender agreements', { count: addrs.length });

            const details = await Promise.all(addrs.map(async (addr) => {
                try {
                    const agr = new ethers.Contract(addr, agreementAbi, provider);
                    const status = await agr.getStatus();

                    let mode = 0;
                    try { mode = Number(await agr.getLoanMode()); } catch { mode = 0; }

                    return {
                        address: addr,
                        mode,
                        paymentsMade: Number(status._paymentsMade),
                        totalDuration: Number(status._totalDuration),
                        nextDueTimestamp: Number(status._nextDueTimestamp),
                        monthlyPayment: mode === 0 ? ethers.formatEther(status._monthlyPayment) : ethers.formatUnits(status._monthlyPayment, 6),
                        remainingPayments: Number(status._remainingPayments),
                        completed: status._completed,
                        missedPayments: Number(status._missedPayments),
                        isOverdue: status._isOverdue,
                    };
                } catch (e) {
                    logger.error('Failed to read agreement', { address: addr, error: e });
                    return null;
                }
            }));
            setLenderAgreements(details.filter(Boolean));
        } catch (err) {
            logger.error('fetchLenderAgreements error', err);
        } finally {
            setLenderAgreementsLoading(false);
        }
    }, [walletAddress, walletClient]);

    const fetchUpcomingPayments = useCallback(async () => {
        if (!token && !userProfile?.token) return;
        setUpcomingLoading(true);
        try {
            const res = await api.get('/loans/lender/upcoming-payments', {
                params: { walletAddress }
            });
            if (res.data.success) {
                setUpcomingPayments(res.data.data);
            }
        } catch (err) {
            logger.error('fetchUpcomingPayments error', err);
        } finally {
            setUpcomingLoading(false);
        }
    }, [walletAddress, token, userProfile]);

    const fetchBalance = useCallback(async () => {
        if (!walletAddress || !addresses.mockUSDT) return;
        try {
            const provider = walletClient
                ? new ethers.BrowserProvider(walletClient.transport)
                : getSharedProvider();
            const contract = new ethers.Contract(addresses.mockUSDT, tUSDTAbi, provider);
            const bal = await contract.balanceOf(walletAddress);
            const decimals = await contract.decimals();
            setTUSDTBalance(Number(ethers.formatUnits(bal, decimals)).toFixed(2));
        } catch (error) {
            logger.error("Failed to fetch tUSDT balance", error);
        }
    }, [walletAddress, walletClient]);

    const handleClaimFaucet = async () => {
        if (!walletClient) {
            toast.error('Connect your wallet first');
            return;
        }
        if (!addresses.mockUSDT) {
            toast.error('MockUSDT contract address not configured');
            return;
        }

        setClaimingFaucet(true);
        const tid = toast.loading('Preparing faucet claim...');
        try {
            const provider = new ethers.BrowserProvider(walletClient.transport);
            const signer = await provider.getSigner();
            const contract = new ethers.Contract(addresses.mockUSDT, tUSDTAbi, signer);

            // Get decimals then mint 1000 tokens
            const decimals = await contract.decimals();
            const amount = ethers.parseUnits('1000', decimals);

            toast.loading('Confirm in wallet...', { id: tid });
            const tx = await contract.mint(walletAddress, amount);

            toast.loading('Minting 1000 tUSDT on Sepolia...', { id: tid });
            await tx.wait();

            toast.success('1000 tUSDT minted to your wallet!', { id: tid });
            fetchBalance();
        } catch (err) {
            const msg = err?.reason || err?.message || 'Faucet mint failed';
            toast.error(msg.length > 80 ? 'Mint failed — check console' : msg, { id: tid });
            logger.error('Faucet mint error', err);
        } finally {
            setClaimingFaucet(false);
        }
    };


    useEffect(() => {
        if (walletAddress) {
            fetchLenderAgreements();
            fetchBalance();
            fetchUpcomingPayments();
        }
    }, [walletAddress, walletClient, fetchLenderAgreements, fetchBalance, fetchUpcomingPayments]);

    // Listen to Agreement Events (Lender View)
    const agreementAddresses = lenderAgreements.map(a => a.address).join(',');
    useEffect(() => {
        if (!lenderAgreements.length || !walletClient) return;
        const provider = new ethers.BrowserProvider(walletClient.transport);
        const activeListeners = [];

        lenderAgreements.forEach(agr => {
            const contract = new ethers.Contract(agr.address, agreementAbi, provider);

            const onPaid = () => {
                toast.success(`Installment received!`);
                fetchLenderAgreements();
            };

            const onMissed = () => {
                toast.error(`Borrower missed an installment! Penalty triggered.`);
                fetchLenderAgreements();
            };

            contract.on("InstallmentPaid", onPaid);
            contract.on("InstallmentMissed", onMissed);
            activeListeners.push({ contract, onPaid, onMissed });
        });

        return () => {
            activeListeners.forEach(({ contract, onPaid, onMissed }) => {
                contract.off("InstallmentPaid", onPaid);
                contract.off("InstallmentMissed", onMissed);
            });
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [agreementAddresses, walletClient, fetchLenderAgreements]);


    const handleFundLoan = async (loanId, smartContractId, borrowerWallet, amount) => {
        if (!isConnected) return toast.error("Please connect wallet");

        const tid = toast.loading('Initiating protocol deployment...');
        setActionLoading(loanId);

        try {
            const hasIdentity = await checkIdentityOwnership(walletAddress);
            if (!hasIdentity) {
                toast.error("No identity NFT detected", { id: tid });
                navigate("/onboarding");
                return;
            }

            const provider = new ethers.BrowserProvider(walletClient.transport);
            const signer = await provider.getSigner();

            // Verify Microfinance contract code exists
            const code = await signer.provider.getCode(addresses.microfinance);
            if (code === "0x" || code === "0x0") {
                throw new Error("Loan Contract (Microfinance) not found at configured address on Sepolia.");
            }

            const contract = new ethers.Contract(addresses.microfinance, microfinanceAbi, signer);
            const principal = ethers.parseEther(amount.toString());

            if (!smartContractId) {
                throw new Error("Unable to fund: Request not found on protocol node.");
            }

            toast.loading('Confirm in wallet...', { id: tid });
            const tx = await contract.fundLoan(smartContractId, { value: principal });

            toast.loading('Mining transaction...', { id: tid });
            await tx.wait();

            toast.loading('Synchronizing state...', { id: tid });
            await api.put(`/loans/${loanId}/fund`, {
                lenderId: userProfile._id
            });

            toast.success('Capital deployed successfully!', { id: tid });
            fetchLoans();
        } catch (error) {
            toast.error(parseBlockchainError(error), { id: tid });
        } finally {
            setActionLoading(null);
        }
    };

    return (
        <div className="space-y-6 md:space-y-8 p-1">
            <header className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
                <div>
                    <h1 className="text-2xl md:text-3xl font-bold text-text-primary">Lender Marketplace</h1>
                    <p className="text-sm text-text-secondary mt-1">Deploy capital into verified peer-to-peer loans.</p>
                </div>
                <div className="flex flex-col md:flex-row items-end gap-3">
                    <div className="flex flex-col items-end">
                        <span className="text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1">tUSDT Balance</span>
                        <div className="flex items-center gap-2">
                            <span className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--card-green-bg)] text-success border border-[var(--card-green-border)]">{tUSDTBalance} tUSDT</span>
                            <button
                                onClick={handleClaimFaucet}
                                disabled={claimingFaucet}
                                className="text-xs font-semibold px-3 py-1.5 rounded-lg transition-all disabled:opacity-50 bg-[var(--card-blue-bg)] text-brand-accent border border-[var(--card-blue-border)] hover:opacity-90"
                            >
                                {claimingFaucet ? 'Claiming...' : 'Claim 1000 tUSDT'}
                            </button>
                        </div>
                    </div>
                    <button
                        onClick={fetchLoans}
                        className="btn-ghost flex items-center gap-2 !text-xs"
                    >
                        <FiSearch className={loading ? 'animate-spin' : ''} size={14} />
                        Sync
                    </button>
                </div>
            </header>

            {/* ── Identity Status Pill Bar ── */}
            <div className="flex flex-wrap items-center gap-3">
                {identityChecking ? (
                    <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-border">
                        <FiLoader size={12} className="text-text-secondary animate-spin" />
                        <span className="text-xs font-medium text-text-secondary">Verifying Identity...</span>
                    </div>
                ) : hasIdentity ? (
                    <>
                        <a href={`https://sepolia.etherscan.io/token/${addresses.identity}?a=${walletAddress}`} target="_blank" rel="noopener noreferrer"
                            className="flex items-center gap-2 px-3 py-1.5 rounded-lg transition-all hover:opacity-80 bg-[var(--card-green-bg)] border border-[var(--card-green-border)]">
                            <FiCheckCircle size={12} className="text-success" />
                            <span className="text-xs font-semibold text-success">Verified SBT</span>
                        </a>
                        <a href={`https://sepolia.etherscan.io/address/${walletAddress}`} target="_blank" rel="noopener noreferrer"
                            className="flex items-center gap-2 px-3 py-1.5 rounded-lg transition-all hover:opacity-80 bg-[var(--card-blue-bg)] border border-[var(--card-blue-border)]">
                            <FiShield size={12} className="text-brand-accent" />
                            <span className="text-xs font-semibold text-brand-accent">Authorized</span>
                        </a>
                    </>
                ) : (
                    <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[var(--card-red-bg)] border border-[var(--card-red-border)]">
                        <FiAlertCircle size={12} className="text-danger" />
                        <span className="text-xs font-semibold text-danger">Identity Not Verified</span>
                    </div>
                )}
                {chainId && (
                    <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-border">
                        <div className={`w-1.5 h-1.5 rounded-full ${chainId === 11155111 ? 'animate-pulse' : ''} ${chainId === 11155111 ? 'bg-success' : 'bg-danger'}`} />
                        <span className={`text-xs font-semibold ${chainId === 11155111 ? 'text-success' : 'text-danger'}`}>{chainId === 11155111 ? 'Sepolia' : 'Wrong Network'}</span>
                    </div>
                )}
            </div>

            {loading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 md:gap-10">
                    {[1, 2, 3].map(i => (
                        <div key={i} className="premium-card animate-pulse h-96 rounded-3xl border border-border"></div>
                    ))}
                </div>
            ) : loans.length === 0 ? (
                <div className="premium-card text-center py-20 space-y-6 border-2 border-dashed border-border">
                    <div className="w-20 h-20 rounded-[2.5rem] flex items-center justify-center mx-auto text-text-primary">
                        <FiInfo size={40} />
                    </div>
                    <p className="text-text-secondary font-bold italic text-lg">Market is synchronized. No active requests.</p>
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {loans.map((loan) => (
                        <div key={loan._id} className="premium-card !p-6 flex flex-col justify-between border-l-4 border-success">
                            <div>
                                <div className="flex justify-between items-start mb-5">
                                    <div>
                                        <p className="text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1">Capital Required</p>
                                        <p className="text-2xl md:text-3xl font-bold text-text-primary">{loan.amountRequested} <span className="text-sm font-normal text-text-secondary">{addresses.mockUSDT ? 'tUSDT' : 'ETH'}</span></p>
                                    </div>
                                    <span className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[var(--card-green-bg)] text-success border border-[var(--card-green-border)]">
                                        {loan.interestRate}% APY
                                    </span>
                                </div>

                                <div className="space-y-3 mb-5">
                                    <div className="flex items-center justify-between p-3 rounded-xl bg-card-bg border border-border">
                                        <div className="flex items-center gap-2">
                                            <FiTrendingUp size={14} className="text-brand-accent" />
                                            <span className="text-xs font-semibold text-text-secondary">Trust Score</span>
                                        </div>
                                        <div className="flex flex-col items-end gap-1">
                                            <span className="font-bold text-text-primary">{loan.onChainTrustScore}</span>
                                            <div className="flex gap-1.5">
                                                {loan.onChainTrustScore >= 300 && <span className="px-1.5 py-0.5 rounded text-xs font-semibold bg-[var(--card-amber-bg)] text-warning border border-[var(--card-amber-border)]">Elite</span>}
                                                {loan.onChainTrustScore >= 100 && loan.onChainTrustScore < 300 && <span className="px-1.5 py-0.5 rounded text-xs font-semibold bg-card-bg text-text-secondary border border-border">Verified</span>}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-2 gap-3">
                                        <div className="p-3 rounded-xl bg-[var(--card-green-bg)] border border-[var(--card-green-border)]">
                                            <p className="text-xs font-semibold text-text-secondary mb-1">Interest</p>
                                            <p className="font-bold text-sm text-success">+{(loan.amountRequested * (loan.interestRate / 100)).toFixed(3)}</p>
                                        </div>
                                        <div className="p-3 rounded-xl bg-[var(--card-blue-bg)] border border-[var(--card-blue-border)]">
                                            <p className="text-xs font-semibold text-text-secondary mb-1">Term</p>
                                            <p className="font-bold text-sm text-brand-accent">{loan.durationMonths}m</p>
                                        </div>
                                    </div>

                                    <div className="p-4 rounded-xl border border-dashed border-border">
                                        <p className="text-xs font-semibold text-text-secondary mb-2">Borrower Rationale</p>
                                        <p className="text-text-secondary text-xs line-clamp-2 leading-relaxed">"{loan.purpose}"</p>
                                    </div>
                                </div>
                            </div>

                            <div className="space-y-6 pt-6 border-t border-border">
                                <TransactionAccordion txHash={loan.simulatedSmartContractId ? `Protocol ID: ${loan.simulatedSmartContractId}` : null} />
                                <button
                                    onClick={() => handleFundLoan(loan._id, loan.simulatedSmartContractId, loan.borrower?.walletAddress, loan.amountRequested, loan.interestRate, loan.durationMonths)}
                                    disabled={actionLoading === loan._id || hasMismatch}
                                    title={hasMismatch ? "Wallet address mismatch. Switch accounts in wallet extension." : ""}
                                    className="btn-primary w-full !py-4 text-xs font-bold uppercase tracking-wider disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {hasMismatch 
                                        ? "Mismatched Wallet Address" 
                                        : actionLoading === loan._id 
                                            ? <><FiLoader className="animate-spin inline mr-2 text-white" /> Funding...</> 
                                            : 'Deploy Capital'
                                    }
                                </button>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {/* On-Chain Archive intentionally hidden from Lender view —
"Created by You" is always empty (lenders never create loans)
 and"Funded by You" duplicates the Funded Agreements section below. */}

            {/* ── Upcoming Receivables Section ── */}
            <section className="pt-8 border-t border-border">
                <div className="flex items-center justify-between mb-6">
                    <div>
                        <h2 className="text-xl font-semibold text-text-primary">Upcoming Receivables</h2>
                        <p className="text-sm text-text-secondary mt-1">Scheduled installments from borrowers across all active agreements.</p>
                    </div>
                    <div className="flex items-center gap-3">
                        {upcomingLoading && <FiLoader size={16} className="animate-spin text-brand-accent" />}
                        <span className="badge">{upcomingPayments.length} Active</span>
                    </div>
                </div>

                {upcomingPayments.length === 0 && !upcomingLoading ? (
                    <div className="premium-card py-14 text-center space-y-4 border-2 border-dashed border-border">
                        <div className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto text-text-primary">
                            <FiClock size={28} />
                        </div>
                        <p className="text-text-secondary font-bold italic">No upcoming payments.</p>
                        <p className="text-text-primary text-sm font-medium">Fund a loan request on the marketplace to start earning installments.</p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                        {upcomingPayments.map((payment) => {
                            const dueDate = payment.nextDueDate > 0
                                ? new Date(payment.nextDueDate * 1000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
                                : '—';
                            const daysUntil = payment.nextDueDate > 0
                                ? Math.ceil((payment.nextDueDate * 1000 - Date.now()) / (1000 * 60 * 60 * 24))
                                : null;
                            const isOverdue = payment.isOverdue || (daysUntil !== null && daysUntil < 0);

                            return (
                                <div key={payment.loanId} className={`premium-card !p-5 border-l-4 ${isOverdue ? 'border-danger' : daysUntil !== null && daysUntil <= 3 ? 'border-warning' : 'border-success'}`}>
                                    <div className="flex justify-between items-start mb-4">
                                        <div>
                                            <p className="text-xs font-semibold text-text-secondary uppercase tracking-wider mb-1">Installment</p>
                                            <p className="text-xl font-bold text-text-primary">{Number(payment.installmentAmount).toFixed(4)} <span className="text-text-secondary text-sm font-normal">{payment.loanMode}</span></p>
                                        </div>
                                        {isOverdue ? (
                                            <span className="badge-danger">Overdue</span>
                                        ) : daysUntil !== null && daysUntil <= 3 ? (
                                            <span className="badge-warning">Due Soon</span>
                                        ) : (
                                            <span className="badge-success">Scheduled</span>
                                        )}
                                    </div>

                                    {/* Details grid */}
                                    <div className="grid grid-cols-2 gap-3 rounded-xl p-3 mb-4 border border-border">
                                        <div>
                                            <p className="text-[10px] text-text-secondary font-semibold uppercase tracking-wider mb-1">Next Due</p>
                                            <p className="text-sm font-bold text-text-primary">{dueDate}</p>
                                            {daysUntil !== null && (
                                                <p className={`text-[10px] font-semibold mt-0.5 ${isOverdue ? 'text-red-600' : daysUntil <= 3 ? 'text-amber-600' : 'text-text-secondary'
                                                    }`}>
                                                    {isOverdue ? `${Math.abs(daysUntil)}d overdue` : daysUntil === 0 ? 'Today' : `in ${daysUntil}d`}
                                                </p>
                                            )}
                                        </div>
                                        <div>
                                            <p className="text-[8px] text-text-secondary font-black uppercase tracking-widest mb-1">Borrower</p>
                                            <p className="text-xs font-mono text-text-secondary">
                                                {payment.borrowerAddress
                                                    ? `${payment.borrowerAddress.slice(0, 6)}...${payment.borrowerAddress.slice(-4)}`
                                                    : '—'
                                                }
                                            </p>
                                            <p className="text-[9px] text-text-primary font-bold mt-0.5">{payment.remainingPayments} left</p>
                                        </div>
                                    </div>

                                    {/* Mode tag: Autopay or Manual */}
                                    <div className={`flex items-center gap-2 px-3 py-2 rounded-lg text-[10px] font-semibold uppercase tracking-wider ${payment.autopay
                                        ? 'bg-blue-50 border border-blue-100 text-blue-700'
                                        : 'bg-slate-50 border border-slate-100 text-slate-600'
                                        }`}>
                                        <FiZap size={12} className={payment.autopay ? 'text-blue-500' : 'text-slate-400'} />
                                        {payment.autopay ? 'Autopay Enabled' : 'Manual Repayment'}
                                        {payment.missedPayments > 0 && (
                                            <span className="ml-auto text-[10px] text-red-600 font-bold">{payment.missedPayments} missed</span>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </section>

            {/* ── Factory Funded Agreements (Lender view) ── */}
            {addresses.loanFactory && lenderAgreements.length > 0 && (
                <section className="pt-8 border-t border-border">
                    <div className="flex items-center justify-between mb-6">
                        <div>
                            <h2 className="text-xl font-semibold text-text-primary">Funded Agreements</h2>
                            <p className="text-sm text-text-secondary mt-1">P2P loan contracts you've funded — track installment returns.</p>
                        </div>
                        {lenderAgreementsLoading && <FiLoader size={16} className="animate-spin text-brand-accent" />}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        {lenderAgreements.map(agr => {
                            const paidSoFar = (agr.paymentsMade * Number(agr.monthlyPayment)).toFixed(6);
                            const totalExpected = (agr.totalDuration * Number(agr.monthlyPayment)).toFixed(6);
                            const progress = agr.totalDuration > 0 ? (agr.paymentsMade / agr.totalDuration) * 100 : 0;
                            return (
                                <div key={agr.address} className={`premium-card !p-6 border-l-4 ${agr.completed ? 'border-success' : agr.isOverdue ? 'border-danger' : 'border-brand-accent'}`}>
                                    <div className="flex justify-between items-start mb-5">
                                        <div>
                                            <p className="text-xs font-semibold text-text-secondary uppercase tracking-wider mb-0.5">Agreement</p>
                                            <p className="text-xs font-mono text-text-secondary">{agr.address.slice(0, 10)}...{agr.address.slice(-6)}</p>
                                        </div>
                                        <span className={agr.completed ? 'badge-success' : 'badge'}>
                                            {agr.completed ? 'Completed' : 'Active'}
                                        </span>
                                    </div>

                                    <div className="grid grid-cols-2 gap-3 mb-5">
                                        <div className="rounded-xl p-4 bg-[var(--card-green-bg)] border border-[var(--card-green-border)]">
                                            <p className="text-xs font-semibold text-text-secondary mb-1">Received So Far</p>
                                            <p className="font-bold text-success">{paidSoFar} <span className="text-text-secondary text-xs font-normal">{agr.mode === 0 ? 'ETH' : 'tUSDT'}</span></p>
                                        </div>
                                        <div className="rounded-xl p-4 bg-[var(--card-blue-bg)] border border-[var(--card-blue-border)]">
                                            <p className="text-xs font-semibold text-text-secondary mb-1">Total Expected</p>
                                            <p className="font-bold text-text-primary">{totalExpected} <span className="text-text-secondary text-xs font-normal">{agr.mode === 0 ? 'ETH' : 'tUSDT'}</span></p>
                                        </div>
                                    </div>

                                    {/* Configuration Details */}
                                    <div className="grid grid-cols-2 gap-4 mb-6 rounded-xl p-4 border border-border">
                                        <div>
                                            <p className="text-[10px] text-text-secondary font-semibold uppercase tracking-wider mb-1">Currency Mode</p>
                                            <p className="text-sm font-bold text-text-primary uppercase tracking-tight">{agr.mode === 0 ? 'Ethereum Base' : 'ERC20 (tUSDT)'}</p>
                                        </div>
                                        <div className="text-right">
                                            <p className="text-[10px] text-text-secondary font-semibold uppercase tracking-wider mb-1">Autopay Execution</p>
                                            {agr.mode === 1 ? (
                                                <span className="text-sm font-bold text-brand-accent uppercase flex items-center justify-end gap-1.5"><FiCheckCircle size={14} /> Enabled</span>
                                            ) : (
                                                <span className="text-sm font-bold text-text-secondary uppercase flex items-center justify-end gap-1.5">Disabled</span>
                                            )}
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-4 gap-2 mb-6 rounded-xl p-3 text-center bg-card-bg border border-border">
                                        <div>
                                            <p className="text-[10px] text-text-secondary font-semibold uppercase tracking-wider">Received</p>
                                            <p className="text-text-primary font-bold">{agr.paymentsMade}/{agr.totalDuration}</p>
                                        </div>
                                        <div className="border-x border-border">
                                            <p className="text-[10px] text-text-secondary font-semibold uppercase tracking-wider">Monthly</p>
                                            <p className="text-brand-accent font-bold text-xs">{agr.monthlyPayment} {agr.mode === 0 ? 'ETH' : 'tUSDT'}</p>
                                        </div>
                                        <div className="border-r border-border">
                                            <p className="text-[10px] text-text-secondary font-semibold uppercase tracking-wider">Remaining</p>
                                            <p className="text-brand-accent font-bold">{agr.remainingPayments}</p>
                                        </div>
                                        <div>
                                            <p className="text-[10px] text-text-secondary font-semibold uppercase tracking-wider">Missed</p>
                                            <p className="text-brand-accent font-bold">{agr.missedPayments}</p>
                                        </div>
                                    </div>

                                    <div>
                                        <div className="flex justify-between items-center mb-2">
                                            <p className="text-xs font-semibold text-text-secondary">Collection Progress</p>
                                            <p className="text-xs font-semibold text-text-secondary">{progress.toFixed(0)}%</p>
                                        </div>
                                        <div className="h-2 rounded-full overflow-hidden bg-border">
                                            <div className="h-full rounded-full transition-all duration-500 bg-brand-accent" style={{ width: `${progress}%` }} />
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </section>
            )}
        </div>
    );
};

export default LenderDashboard;
