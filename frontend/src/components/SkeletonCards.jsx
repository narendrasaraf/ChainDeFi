import React from 'react';

export const MarketplaceSkeleton = () => {
    return (
        <div className="premium-card animate-pulse border-l-4 border-l-slate-300 dark:border-l-slate-750/50 space-y-6">
            <div className="flex justify-between items-start">
                <div className="space-y-2">
                    <div className="h-3 w-16 bg-slate-200 dark:bg-slate-700 rounded"></div>
                    <div className="h-4 w-24 bg-slate-200 dark:bg-slate-700 rounded"></div>
                </div>
                <div className="h-6 w-16 bg-slate-200 dark:bg-slate-700 rounded-lg"></div>
            </div>
            <div className="space-y-2">
                <div className="h-3 w-20 bg-slate-200 dark:bg-slate-700 rounded"></div>
                <div className="h-8 w-40 bg-slate-200 dark:bg-slate-700 rounded"></div>
            </div>
            <div className="grid grid-cols-3 gap-4">
                {[1, 2, 3].map(i => (
                    <div key={i} className="h-12 bg-slate-100 dark:bg-slate-800 rounded-xl border border-border"></div>
                ))}
            </div>
            <div className="h-12 bg-slate-200 dark:bg-slate-700 rounded-xl w-full"></div>
        </div>
    );
};

export const ListSkeleton = () => {
    return (
        <div className="premium-card animate-pulse border-l-4 border-l-slate-300 dark:border-l-slate-750/50 p-6 space-y-4">
            <div className="flex justify-between items-start">
                <div className="space-y-2">
                    <div className="h-3 w-20 bg-slate-200 dark:bg-slate-700 rounded"></div>
                    <div className="h-6 w-32 bg-slate-200 dark:bg-slate-700 rounded"></div>
                </div>
                <div className="h-6 w-16 bg-slate-200 dark:bg-slate-700 rounded-lg"></div>
            </div>
            <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded-full"></div>
            <div className="flex justify-between items-center pt-2">
                <div className="h-4 w-32 bg-slate-200 dark:bg-slate-700 rounded"></div>
                <div className="h-10 w-28 bg-slate-200 dark:bg-slate-700 rounded-lg"></div>
            </div>
        </div>
    );
};
