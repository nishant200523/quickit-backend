const express = require("express");
const router = express.Router();
const {
  registerKeys,
  getPrekeyBundle,
  markOtpKeyUsed,
  getKeyStats,
  regenerateOtpKeys,
} = require("../controllers/cryptoController");
const authMiddleware = require("../middleware/authMiddleware");

/**
 * E2E Encryption Routes
 */

// Register E2E keys (call once during signup/setup)
// POST /api/crypto/register-keys
router.post("/register-keys", authMiddleware, registerKeys);

// Get prekey bundle for another user (for key exchange)
// GET /api/crypto/prekeys/:userId
router.get("/prekeys/:userId", getPrekeyBundle);

// Mark an OTP key as used (internal, called after X3DH)
// POST /api/crypto/mark-otp-used
router.post("/mark-otp-used", authMiddleware, markOtpKeyUsed);

// Get key availability stats
// GET /api/crypto/key-stats
router.get("/key-stats", authMiddleware, getKeyStats);

// Regenerate OTP keys when count is low
// POST /api/crypto/regenerate-otp-keys
router.post("/regenerate-otp-keys", authMiddleware, regenerateOtpKeys);

module.exports = router;
