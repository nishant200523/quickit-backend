const express = require("express");
const router = express.Router();
const {
  establishSession,
  getSessionKey,
  updateSessionState,
  resetSession,
} = require("../controllers/x3dhController");
const authMiddleware = require("../middleware/authMiddleware");

/**
 * X3DH Key Exchange Routes
 */

// Establish a new session with another user
// POST /api/x3dh/establish-session
router.post("/establish-session", authMiddleware, establishSession);

// Get session key for a conversation
// GET /api/x3dh/session-key/:conversationId
router.get("/session-key/:conversationId", authMiddleware, getSessionKey);

// Update session state (chain keys, message numbers)
// POST /api/x3dh/update-session
router.post("/update-session", authMiddleware, updateSessionState);

// Reset session (force new X3DH)
// POST /api/x3dh/reset-session/:conversationId
router.post("/reset-session/:conversationId", authMiddleware, resetSession);

module.exports = router;
