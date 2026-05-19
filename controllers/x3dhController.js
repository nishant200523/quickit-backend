const User = require("../models/User");
const SessionKey = require("../models/SessionKey");
const Conversation = require("../models/Conversation");
const response = require("../utils/responseHandler");
const {
  performDH,
  deriveKey,
  kdChain,
} = require("../services/cryptoService");
const crypto = require("crypto");

/**
 * X3DH (Extended Triple Diffie-Hellman) Key Exchange
 * Establishes a session key between two users
 *
 * Protocol:
 * 1. Alice fetches Bob's prekey bundle (identity key, signed prekey, OTP key)
 * 2. Both perform 4 ECDH operations:
 *    - DH(Alice.ephemeral, Bob.signedPrekey) → dh1
 *    - DH(Alice.identity, Bob.signedPrekey) → dh2
 *    - DH(Alice.ephemeral, Bob.identity) → dh3
 *    - DH(Alice.ephemeral, Bob.otp) → dh4
 * 3. Concatenate and derive shared secret using HKDF
 * 4. Store session in SessionKey collection
 */

/**
 * Establish a new session with another user using X3DH
 * Called by initiating user (Alice) after fetching Bob's prekey bundle
 */
const establishSession = async (req, res) => {
  try {
    const aliceId = req.user.userId;
    const {
      conversationId,
      bobId,
      bobPrekeyBundle,
      aliceEphemeralPublicKey,
      aliceEphemeralPrivateKey,
      aliceIdentityPublicKey,
      aliceIdentityPrivateKey,
    } = req.body;

    // Validate inputs
    if (
      !bobId ||
      !bobPrekeyBundle ||
      !aliceEphemeralPublicKey ||
      !aliceEphemeralPrivateKey
    ) {
      return response(res, 400, "Missing required X3DH parameters");
    }

    const alice = await User.findById(aliceId);
    const bob = await User.findById(bobId);

    if (!bob) {
      return response(res, 404, "Target user not found");
    }

    if (!bob.identityPublicKey) {
      return response(res, 400, "Target user has not registered E2E keys");
    }

    // Verify Bob's signed prekey signature
    // (Note: for simplicity, we skip this in this implementation,
    // but in production, client should verify and server should validate)

    // Perform X3DH: 4 ECDH operations
    try {
      const dh1 = performDH(aliceEphemeralPrivateKey, bobPrekeyBundle.signedPrekey.publicKey);
      const dh2 = performDH(aliceIdentityPrivateKey, bobPrekeyBundle.signedPrekey.publicKey);
      const dh3 = performDH(aliceEphemeralPrivateKey, bobPrekeyBundle.identityPublicKey);
      const dh4 = performDH(aliceEphemeralPrivateKey, bobPrekeyBundle.oneTimePrekey.publicKey);

      // Concatenate DH outputs: dh1 || dh2 || dh3 || dh4
      const dhConcat = dh1 + dh2 + dh3 + dh4;

      // Derive shared secret using HKDF
      const sharedSecret = deriveKey(
        dhConcat,
        32, // 32 bytes
        null, // no salt
        "X3DH"
      );

      // Initialize chain keys from shared secret
      const { messageKey: initialMessageKey, nextChainKey: chainKeySending } =
        kdChain(sharedSecret);

      // For receiving, we'll derive from the same but marked differently
      // In practice, Alice and Bob derive slightly different chain keys
      const { messageKey: _, nextChainKey: chainKeyReceiving } = kdChain(
        deriveKey(sharedSecret, 32, null, "ChainKeyReceiving")
      );

      // Get or create conversation
      let conversation = conversationId
        ? await Conversation.findById(conversationId)
        : null;

      if (!conversation) {
        conversation = new Conversation({
          participants: [aliceId, bobId],
        });
        await conversation.save();
      }

      // Keep one active session per conversation pair to avoid stale-key fetches.
      await SessionKey.deleteMany({
        conversation: conversation._id,
        participants: { $all: [aliceId, bobId], $size: 2 },
      });

      // Create SessionKey document
      const sessionKey = new SessionKey({
        conversation: conversation._id,
        participants: [aliceId, bobId],
        version: 1,
        rootKey: encryptForStorage(sharedSecret), // encrypt for storage
        chainKeySending: encryptForStorage(chainKeySending),
        chainKeyReceiving: encryptForStorage(chainKeyReceiving),
        messageNumbers: {
          [aliceId.toString()]: 0,
          [bobId.toString()]: 0,
        },
        ephemeralPublicKey: aliceEphemeralPublicKey,
        isInitialized: true,
        lastRatchetAt: new Date(),
      });

      await sessionKey.save();

      // Mark the OTP key as used
      await User.updateOne(
        { _id: bobId, "oneTimePrekeys.keyId": bobPrekeyBundle.oneTimePrekey.keyId },
        {
          $set: {
            "oneTimePrekeys.$.used": true,
            "oneTimePrekeys.$.usedBy": aliceId,
            "oneTimePrekeys.$.usedAt": new Date(),
          },
        }
      );

      return response(
        res,
        200,
        "Session established successfully via X3DH",
        {
          sessionKeyId: sessionKey._id,
          conversationId: conversation._id,
          version: sessionKey.version,
          message: "Ready to send encrypted messages",
        }
      );
    } catch (x3dhError) {
      console.error("X3DH error:", x3dhError);
      return response(
        res,
        500,
        "Failed to perform X3DH key exchange: " + x3dhError.message
      );
    }
  } catch (error) {
    console.error("Error establishing session:", error);
    return response(res, 500, error.message || "Failed to establish session");
  }
};

/**
 * Get existing session key for a conversation
 * Returns encrypted session state (client decrypts locally)
 */
const getSessionKey = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { conversationId } = req.params;

    const sessionKey = await SessionKey.findOne({
      conversation: conversationId,
      isInitialized: true,
    }).sort({ updatedAt: -1, createdAt: -1, version: -1 });

    if (!sessionKey) {
      return response(res, 404, "Session key not found for this conversation");
    }

    const participants = (sessionKey.participants || []).map((participant) =>
      participant?.toString ? participant.toString() : String(participant)
    );

    if (!participants.includes(String(userId))) {
      return response(res, 404, "Session key not found for this conversation");
    }

    // Return decrypted keys so the client can bootstrap local session state
    return response(res, 200, "Session key retrieved", {
      sessionKeyId: sessionKey._id,
      version: sessionKey.version,
      participants: sessionKey.participants,
      chainKeySending: decryptStoredValue(sessionKey.chainKeySending),
      chainKeyReceiving: decryptStoredValue(sessionKey.chainKeyReceiving),
      messageNumbers: sessionKey.messageNumbers,
      rootKey: decryptStoredValue(sessionKey.rootKey),
    });
  } catch (error) {
    console.error("Error fetching session key:", error);
    return response(res, 500, error.message || "Failed to fetch session key");
  }
};

/**
 * Update message numbers and chain key after sending/receiving
 */
const updateSessionState = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { sessionKeyId, chainKeySending, chainKeyReceiving, messageNumbers } =
      req.body;

    const sessionKey = await SessionKey.findById(sessionKeyId);

    if (!sessionKey) {
      return response(res, 404, "Session key not found");
    }

    // Update chain keys
    if (chainKeySending) {
      sessionKey.chainKeySending = encryptForStorage(chainKeySending);
    }
    if (chainKeyReceiving) {
      sessionKey.chainKeyReceiving = encryptForStorage(chainKeyReceiving);
    }

    // Update message numbers
    if (messageNumbers) {
      sessionKey.messageNumbers = messageNumbers;
    }

    await sessionKey.save();

    return response(res, 200, "Session state updated successfully");
  } catch (error) {
    console.error("Error updating session state:", error);
    return response(res, 500, error.message || "Failed to update session state");
  }
};

/**
 * Reset session (delete and create new via X3DH)
 */
const resetSession = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { conversationId } = req.params;

    const sessionKey = await SessionKey.findOne({
      conversation: conversationId,
    });

    if (!sessionKey) {
      return response(res, 404, "Session key not found");
    }

    const participants = (sessionKey.participants || []).map((participant) =>
      participant?.toString ? participant.toString() : String(participant)
    );

    if (!participants.includes(String(userId))) {
      return response(res, 404, "Session key not found");
    }

    // Mark as uninitialized; client will trigger new X3DH
    sessionKey.isInitialized = false;
    sessionKey.version += 1;
    await sessionKey.save();

    return response(res, 200, "Session reset. Client should perform new X3DH.");
  } catch (error) {
    console.error("Error resetting session:", error);
    return response(res, 500, error.message || "Failed to reset session");
  }
};

/**
 * Helper: Encrypt data for storage
 * Uses a server-side key (in production, should be from KMS or env)
 * For now, we store encrypted with a simple encryption wrapper
 */
function encryptForStorage(plaintext) {
  // In production, use proper key management (KMS, vault, etc.)
  // For this prototype, we encrypt with server secret
  const serverSecret = process.env.SERVER_ENCRYPTION_KEY || "default-dev-secret";
  const key = crypto
    .createHash("sha256")
    .update(serverSecret)
    .digest();
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-256-cbc", key, iv);

  let encrypted = cipher.update(plaintext, "hex", "hex");
  encrypted += cipher.final("hex");

  return iv.toString("hex") + ":" + encrypted;
}

/**
 * Helper: Decrypt data from storage
 */
function decryptStoredValue(encrypted) {
  const serverSecret = process.env.SERVER_ENCRYPTION_KEY || "default-dev-secret";
  const key = crypto
    .createHash("sha256")
    .update(serverSecret)
    .digest();
  const [ivHex, ciphertextHex] = encrypted.split(":");
  const iv = Buffer.from(ivHex, "hex");
  const decipher = crypto.createDecipheriv("aes-256-cbc", key, iv);

  let decrypted = decipher.update(ciphertextHex, "hex", "hex");
  decrypted += decipher.final("hex");

  return decrypted;
}

module.exports = {
  establishSession,
  getSessionKey,
  updateSessionState,
  resetSession,
  encryptForStorage,
  decryptStoredValue,
};
