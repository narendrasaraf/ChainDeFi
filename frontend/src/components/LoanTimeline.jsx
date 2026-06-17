import React from 'react';
import { FiCheckCircle, FiCircle, FiLoader } from 'react-icons/fi';

const LoanTimeline = ({ status }) => {
    const steps = [
        { id: 'Pending', label: 'Created', color: '' },
        { id: 'Funded', label: 'Funded', },
        { id: 'Repaid', label: 'Repaid', }
    ];

    const currentStepIndex = steps.findIndex(s => s.id === status);

    return (
        <div className="w-full py-4">
            <div className="relative flex justify-between items-center w-full">
                {/* Background Line */}
                <div className="absolute top-1/2 left-0 w-full h-0.5 -translate-y-1/2 z-0 bg-border"></div>

                {/* Active Progress Line */}
                <div
                    className="absolute top-1/2 left-0 h-0.5 bg-brand-accent -translate-y-1/2 z-0 transition-all duration-1000"
                    style={{ width: `${(currentStepIndex / (steps.length - 1)) * 100}%` }}
                ></div>

                {steps.map((step, index) => {
                    const isActive = index <= currentStepIndex;

                    return (
                        <div key={step.id} 
                             aria-label={`Status: ${step.label} ${isActive ? "(Completed)" : ""}`}
                             className="relative z-10 flex flex-col items-center">
                            <div className={`w-8 h-8 rounded-full border-2 flex items-center justify-center transition-all duration-300 bg-card-bg ${isActive
                                ? 'border-brand-accent text-brand-accent'
                                : 'border-border text-text-secondary'
                                }`}>
                                {isActive ? (
                                    <FiCheckCircle size={16} />
                                ) : (
                                    <FiCircle size={16} />
                                )}
                            </div>
                            <span className={`text-[9px] md:text-[10px] font-semibold uppercase tracking-wider mt-2 transition-colors duration-300 text-center ${isActive ? 'text-text-primary font-bold' : 'text-text-secondary'
                                }`}>
                                {step.label}
                            </span>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export default LoanTimeline;
