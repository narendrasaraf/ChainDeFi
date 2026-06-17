const isProduction = import.meta.env.PROD || import.meta.env.MODE === 'production';

export const logger = {
    info: (message, ...args) => {
        if (!isProduction) {
            console.log(`[INFO] ${message}`, ...args);
        }
    },
    warn: (message, ...args) => {
        console.warn(`[WARN] ${message}`, ...args);
    },
    error: (message, ...args) => {
        console.error(`[ERROR] ${message}`, ...args);
    },
    debug: (message, ...args) => {
        if (!isProduction) {
            console.debug(`[DEBUG] ${message}`, ...args);
        }
    }
};
