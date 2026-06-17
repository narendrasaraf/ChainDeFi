'use strict';

const express = require('express');
const router = express.Router();
const container = require('../config/container');
const { protect } = require('../middleware/authMiddleware');

const { faucetController, userRepository } = container;
const auth = protect(userRepository);

router.post('/', auth, faucetController.claimFaucet);

module.exports = router;
