const express = require('express');
const router = express.Router();

const userController = require('../controllers/userController');
const { asyncHandler } = require('../utils/asyncHandler');

// POST /api/otp/send-otp
router.post('/send-otp', asyncHandler(userController.requestEmailOtp));

// POST /api/otp/verify-otp
router.post('/verify-otp', asyncHandler(userController.verifyEmailOtp));

module.exports = router;
