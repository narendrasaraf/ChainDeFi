import React from 'react';
import { FiWifiOff, FiRefreshCw } from 'react-icons/fi';

const OfflineBanner = ({ onRetry, message = "Unable to connect to the protocol servers. Please check your network connection." }) => {
    return (
        <div className="premium-card border-l-4 border-l-danger bg-[var(--card-red-bg)] border-[var(--card-red-border)] text-danger flex flex-col md:flex-row md:items-center justify-between gap-4 p-6">
            <div className="flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-red-100 dark:bg-red-950/20 text-danger flex items-center justify-center flex-shrink-0">
                    <FiWifiOff size={20} />
                </div>
                <div className="space-y-1">
                    <h4 className="font-bold text-sm text-red-800 dark:text-red-300">Connection Failed</h4>
                    <p className="text-xs text-red-700/80 dark:text-red-400/80 leading-relaxed">{message}</p>
                </div>
            </div>
            {onRetry && (
                <button
                    onClick={onRetry}
                    className="flex items-center justify-center gap-2 px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition-all flex-shrink-0 cursor-pointer shadow-md"
                >
                    <FiRefreshCw size={13} /> Retry Connection
                </button>
            )}
        </div>
    );
};

export default OfflineBanner;
