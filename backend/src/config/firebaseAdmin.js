'use strict';

const { initializeApp, cert } = require('firebase-admin');
const { getAuth } = require('firebase-admin/auth');

let firebaseAuth;

const initializeFirebaseAdmin = () => {
    if (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
        try {
            const app = initializeApp({
                credential: cert({
                    projectId: process.env.FIREBASE_PROJECT_ID,
                    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
                    privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
                }),
            });
            firebaseAuth = getAuth(app);
            console.log('✅ Firebase Admin SDK Initialized');
        } catch (error) {
            console.error('❌ Failed to initialize Firebase Admin SDK:', error.message);
        }
    } else {
        console.warn('⚠️ Firebase credentials not fully configured in environment variables.');
    }
};

module.exports = { 
    initializeFirebaseAdmin, 
    getAuth: () => firebaseAuth 
};
