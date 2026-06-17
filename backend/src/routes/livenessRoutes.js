'use strict';

const express = require('express');
const router = express.Router();
const container = require('../config/container');
const { protect } = require('../middleware/authMiddleware');

const { livenessController, userRepository } = container;
const auth = protect(userRepository);

router.post('/create-session', auth, livenessController.createSession);
router.post('/verify-session', auth, livenessController.verifySession);
router.get('/credentials', auth, livenessController.getCredentials);

module.exports = router;
