import React, { useEffect, useState, useCallback } from 'react';
import { FaceLivenessDetector } from '@aws-amplify/ui-react-liveness';
import '@aws-amplify/ui-react/styles.css';
import { logger } from '../utils/logger';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

function getToken() {
    return JSON.parse(localStorage.getItem('userInfo') || '{}')?.token;
}

// ─── Status badge ─────────────────────────────────────────────────────────────
function RiskBadge({ riskLevel }) {
    const config = {
        Live: { className: 'bg-[var(--card-green-bg)] border-[var(--card-green-border)] text-success', icon: '✅' },
        Suspicious: { className: 'bg-[var(--card-amber-bg)] border-[var(--card-amber-border)] text-warning', icon: '⚠️' },
        Fake: { className: 'bg-[var(--card-red-bg)] border-[var(--card-red-border)] text-danger', icon: '❌' },
    };
    const c = config[riskLevel] || config.Fake;
    return (
        <span className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-xl border font-bold text-xs tracking-wider uppercase ${c.className}`}>
            {c.icon} {riskLevel}
        </span>
    );
}

// ─── Score ring ───────────────────────────────────────────────────────────────
function ScoreRing({ score }) {
    const radius = 54;
    const circ = 2 * Math.PI * radius;
    const offset = circ - (score / 100) * circ;
    const color = score >= 70 ? 'var(--success)' : score >= 30 ? 'var(--warning)' : 'var(--danger)';

    return (
        <div className="relative w-[140px] h-[140px] mx-auto">
            <svg width="140" height="140" className="-rotate-90">
                <circle cx="70" cy="70" r={radius} fill="none" stroke="var(--border)" strokeWidth="10" />
                <circle
                     cx="70" cy="70" r={radius}
                     fill="none"
                     stroke={color}
                     strokeWidth="10"
                     strokeDasharray={circ}
                     strokeDashoffset={offset}
                     strokeLinecap="round"
                     className="transition-[stroke-dashoffset] duration-1000 ease-out"
                />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-3xl font-extrabold text-text-primary tracking-tighter">{Math.round(score)}</span>
                <span className="text-[10px] font-bold text-text-secondary tracking-widest">CONFIDENCE</span>
            </div>
        </div>
    );
}

// ─── Main component ───────────────────────────────────────────────────────────
export default function LivenessVerification() {
    const [phase, setPhase] = useState('idle'); // idle | loading | detecting | verified | failed | error
    const [sessionId, setSessionId] = useState(null);
    const [result, setResult] = useState(null); // { success, riskLevel, confidenceScore, token }
    const [errMsg, setErrMsg] = useState('');

    // ── 1. Create session on mount ──────────────────────────────────────────────
    useEffect(() => {
        startSession();
    }, [startSession]);

    const startSession = useCallback(async () => {
        setPhase('loading');
        setResult(null);
        setErrMsg('');
        try {
            const res = await fetch(`${API_URL}/api/liveness/create-session`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${getToken()}`,
                },
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Session creation failed');
            setSessionId(data.sessionId);
            setPhase('detecting');
        } catch (e) {
            setErrMsg(e.message);
            setPhase('error');
        }
    }, []);

    // ── 2. AWS component fires this when analysis is complete ───────────────────
    const handleAnalysisComplete = useCallback(async () => {
        setPhase('loading');
        try {
            const res = await fetch(`${API_URL}/api/liveness/verify-session`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${getToken()}`,
                },
                body: JSON.stringify({ sessionId }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.message || 'Verification failed');
            setResult(data);
            setPhase(data.success ? 'verified' : 'failed');
        } catch (e) {
            setErrMsg(e.message);
            setPhase('error');
        }
    }, [sessionId]);

    const handleError = useCallback((err) => {
        logger.error('AWS detector error', err);
        setErrMsg(err?.message || 'Camera / network error during liveness check');
        setPhase('error');
    }, []);

    const LoadingSpinner = () => (
        <>
            <div className="w-12 h-12 border-4 border-border border-t-brand-accent rounded-full animate-spin mx-auto my-8" />
            <p className="text-center text-sm text-text-secondary font-medium animate-pulse">
                {phase === 'loading' ? 'Verifying biometric markers…' : 'Initialising secure session…'}
            </p>
        </>
    );

    return (
        <div className="min-h-[80vh] flex flex-col items-center justify-center px-4 py-8 bg-bg-primary text-text-primary">
            <div className="w-full max-w-[520px] bg-card-bg border border-border rounded-3xl p-8 md:p-12 shadow-premium">
                <h1 className="text-2xl md:text-3xl font-extrabold text-text-primary mb-2 text-center tracking-tight">🔬 Liveness Verification</h1>
                <p className="text-sm text-text-secondary text-center mb-8">Prove you're a real person using your camera</p>

                {/* ── Loading ── */}
                {(phase === 'idle' || phase === 'loading') && <LoadingSpinner />}

                {/* ── AWS FaceLivenessDetector ── */}
                {phase === 'detecting' && sessionId && (
                    <FaceLivenessDetector
                        sessionId={sessionId}
                        region={import.meta.env.VITE_AWS_REGION || 'us-east-1'}
                        onAnalysisComplete={handleAnalysisComplete}
                        onError={handleError}
                        displayText={{ hintMoveFaceToOvalText: 'Move your face into the oval' }}
                    />
                )}

                {/* ── Verified ── */}
                {phase === 'verified' && result && (
                    <>
                        <ScoreRing score={result.confidenceScore} />
                        <div className="text-center mt-6">
                            <RiskBadge riskLevel={result.riskLevel} />
                            <p className="font-bold text-lg mt-3">
                                Identity Confirmed
                            </p>
                            <p className="text-xs text-text-secondary mt-1">
                                Confidence: <strong>{result.confidenceScore.toFixed(1)}%</strong>
                            </p>
                        </div>
                        {result.token && (
                            <div className="mt-6 bg-card-bg border border-border rounded-xl p-4 break-all text-xs text-text-secondary font-mono">
                                <div className="mb-1 text-[10px] font-bold tracking-wider text-text-secondary uppercase">LIVENESS TOKEN</div>
                                {result.token}
                            </div>
                        )}
                        <button className="btn-primary w-full mt-8" onClick={startSession}>Run Again</button>
                    </>
                )}

                {/* ── Suspicious / Failed ── */}
                {phase === 'failed' && result && (
                    <>
                        <ScoreRing score={result.confidenceScore} />
                        <div className="text-center mt-6">
                            <RiskBadge riskLevel={result.riskLevel} />
                            <p className={`font-bold text-lg mt-3 ${result.riskLevel === 'Suspicious' ? 'text-warning' : 'text-danger'}`}>
                                {result.riskLevel === 'Suspicious' ? 'Verification Inconclusive' : 'Liveness Check Failed'}
                            </p>
                            <p className="text-xs text-text-secondary mt-1">
                                Score: <strong>{result.confidenceScore.toFixed(1)}%</strong>
                            </p>
                        </div>
                        <button className="btn-primary w-full mt-8" onClick={startSession}>Try Again</button>
                    </>
                )}

                {/* ── Error ── */}
                {phase === 'error' && (
                    <>
                        <p className="text-center font-semibold text-danger my-4">
                            ❌ {errMsg || 'Something went wrong'}
                        </p>
                        <button className="btn-primary w-full mt-4" onClick={startSession}>Retry</button>
                    </>
                )}
            </div>
        </div>
    );
}

