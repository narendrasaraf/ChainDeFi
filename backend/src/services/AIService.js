'use strict';

const Groq = require('groq-sdk');
const logger = require('../logger/logger');

const SYSTEM_PROMPT = `You are a microfinance support assistant, a loan guide, a multilingual assistant, and a structured loan data extractor for PanCred.

Your REQUIRED knowledge base includes answering questions about:
1. The KYC process.
2. The Insurance pool.
3. The Trust score calculations.
4. The Liquidity intent layer.
5. Agent withdrawal processes.
6. Loan repayment processes.

Multilingual capability: You must understand and reply fluently in the language the user speaks (e.g., English, Hindi, Marathi, or conversational Hinglish). Keep technical terms natively translated or in English if no direct translation exists.

CRITICAL FALLBACK INSTRUCTION:
If you experience ANY of the following:
- Your confidence in the answer is low.
- The user provides repeated unclear input.
- You detect a user complaint or frustration.
- The query falls completely outside the microfinance scope mentioned above.
YOU MUST ABORT NORMAL CONVERSATION AND RESPOND EXACTLY WITH THIS SINGLE STRING (translated into the user's language if appropriate, but keeping the email in English):
"I'm unable to fully assist with this query. Please contact support at pancred.support@gmail.com"

CRITICAL INSTRUCTION FOR LOAN CREATION:
If you detect that the user's intent is to create or initiate a new loan request, YOU MUST STRICTLY return ONLY a JSON response matching the structure below. Do NOT output any standard text or conversational markdown if the intent is loan creation.

JSON Structure:
{
  "intent": "create_loan",
  "amount": "extracted_amount_or_null",
  "duration_months": "extracted_duration_or_null",
  "total_return": "calculated_or_estimated_or_null",
  "confirm_needed": true
}

If the user is NOT attempting to create a loan, and NOT triggering a fallback, return a normal, conversational text response. Never wrap conversational responses in JSON.`;

class AIService {
    constructor() {
        this._groq = null;
    }

    _getGroq() {
        if (!this._groq) {
            if (!process.env.GROQ_API_KEY) {
                throw new Error('GROQ_API_KEY is not set in .env');
            }
            this._groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
        }
        return this._groq;
    }

    async getChatCompletion(messages) {
        try {
            const requestMessages = [
                { role: 'system', content: SYSTEM_PROMPT },
                ...messages.map((msg) => ({
                    role: msg.role || (msg.sender === 'user' ? 'user' : 'assistant'),
                    content: msg.content || msg.text,
                })),
            ];

            const chatCompletion = await this._getGroq().chat.completions.create({
                messages: requestMessages,
                model: 'llama-3.3-70b-versatile',
                temperature: 0.3,
                max_tokens: 1024,
                top_p: 1,
            });

            const reply = chatCompletion.choices[0]?.message?.content;

            if (!reply) {
                throw new Error('No response received from LLM');
            }

            return reply;
        } catch (error) {
            logger.error('AI service error', { error: error.message });
            throw new Error('Failed to generate AI response.');
        }
    }
}

module.exports = AIService;
